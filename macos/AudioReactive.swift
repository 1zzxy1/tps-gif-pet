import CoreAudio
import Foundation
import os

enum MusicSensitivity: String, CaseIterable {
    case soft
    case normal
    case aggressive

    var gain: Double {
        switch self {
        case .soft: return 0.80
        case .normal: return 1.0
        case .aggressive: return 1.28
        }
    }

    var title: String {
        switch self {
        case .soft: return "柔和（更难触发旋转）"
        case .normal: return "标准（推荐）"
        case .aggressive: return "激进（更容易狂转）"
        }
    }
}

enum MusicMode: String {
    case off
    case silent
    case chill
    case groovy
    case hardcore
}

struct AudioSnapshot {
    var enabled: Bool = false
    var running: Bool = false
    var active: Bool = false
    var mode: MusicMode = .off
    var energy: Double = 0
    var speed: Double = 0.5
    var spinVel: Double = 0
    var db: Double = -80
    var subEnergy: Double = 0
    var kickDensity: Double = 0
    var hardcoreScore: Double = 0
    var errorMessage: String? = nil
}

/// Version 2: Clean, responsive 2nd-order 28Hz-125Hz sub-bass bandpass analyzer.
/// Simple 4-stage mapping (silent / chill / groovy / hardcore) with stable hysteresis.
final class SystemAudioReactiveMonitor {
    private var tapID: AudioObjectID = kAudioObjectUnknown
    private var aggregateDeviceID: AudioObjectID = kAudioObjectUnknown
    private var ioProcID: AudioDeviceIOProcID?

    private var lock = os_unfair_lock_s()
    private var snapshot = AudioSnapshot()
    private var sensitivityGain: Double = MusicSensitivity.normal.gain

    // Audio DSP state (accessed only on Core Audio IO thread while running)
    private var sampleRate: Double = 48_000
    private var channels: Int = 1
    private var isFloat32: Bool = true
    private var isNonInterleaved: Bool = false

    // Filters: DC blocker (28Hz) + 2nd-order sub-bass LP (125Hz) + 1st-order high HP (2600Hz)
    private var dcHpState: Double = 0
    private var dcPrevX: Double = 0
    private var subLp1: Double = 0
    private var subLp2: Double = 0
    private var highHpState: Double = 0
    private var prevSample: Double = 0

    // Envelope & onset trackers
    private var prevRmsSub: Double = 0
    private var prevRmsTotal: Double = 0
    private var avgSubFlux: Double = 0.004
    private var avgTotalFlux: Double = 0.006
    private var kickDensity: Double = 0
    private var generalBeatDensity: Double = 0
    private var sinceLastKick: Double = 1.0
    private var sinceLastGeneralBeat: Double = 1.0

    private var smoothIntensity: Double = 0
    private var smoothHardcore: Double = 0
    private var smoothSubEnergy: Double = 0
    private var silenceElapsed: Double = 10.0
    private var hardcoreHold: Double = 0
    private var hardcoreRelease: Double = 0
    private var inHardcore: Bool = false

    func setSensitivity(_ sensitivity: MusicSensitivity) {
        os_unfair_lock_lock(&lock)
        sensitivityGain = sensitivity.gain
        os_unfair_lock_unlock(&lock)
    }

    func currentSnapshot() -> AudioSnapshot {
        os_unfair_lock_lock(&lock)
        let copy = snapshot
        os_unfair_lock_unlock(&lock)
        return copy
    }

    @discardableResult
    func start() -> Bool {
        stop()

        if #available(macOS 14.2, *) {
            resetDSPState()

            let tapDesc = CATapDescription(monoGlobalTapButExcludeProcesses: [])
            tapDesc.uuid = UUID()
            tapDesc.name = "TPS GIF Pet Audio Tap"
            tapDesc.muteBehavior = .unmuted
            tapDesc.isPrivate = true

            var newTapID = AudioObjectID(kAudioObjectUnknown)
            let tapStatus = AudioHardwareCreateProcessTap(tapDesc, &newTapID)
            guard tapStatus == noErr, newTapID != kAudioObjectUnknown else {
                setError("创建系统音频监听失败 (OSStatus \(tapStatus))")
                return false
            }
            tapID = newTapID

            var asbd = AudioStreamBasicDescription()
            var propSize = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
            var formatAddr = AudioObjectPropertyAddress(
                mSelector: kAudioTapPropertyFormat,
                mScope: kAudioObjectPropertyScopeGlobal,
                mElement: kAudioObjectPropertyElementMain
            )
            if AudioObjectGetPropertyData(tapID, &formatAddr, 0, nil, &propSize, &asbd) == noErr {
                if asbd.mSampleRate > 8000 {
                    sampleRate = asbd.mSampleRate
                }
                if asbd.mChannelsPerFrame >= 1 {
                    channels = Int(asbd.mChannelsPerFrame)
                }
                isFloat32 = (asbd.mFormatFlags & kAudioFormatFlagIsFloat) != 0
                isNonInterleaved = (asbd.mFormatFlags & kAudioFormatFlagIsNonInterleaved) != 0
            }

            let aggUID = "com.tps-gif-pet.macos-widget.agg.\(UUID().uuidString)"
            let aggDesc: [String: Any] = [
                kAudioAggregateDeviceNameKey as String: "TPS GIF Pet Tap Device",
                kAudioAggregateDeviceUIDKey as String: aggUID,
                kAudioAggregateDeviceIsPrivateKey as String: true,
                kAudioAggregateDeviceIsStackedKey as String: false,
                kAudioAggregateDeviceTapAutoStartKey as String: true,
                kAudioAggregateDeviceTapListKey as String: [
                    [
                        kAudioSubTapUIDKey as String: tapDesc.uuid.uuidString,
                        kAudioSubTapDriftCompensationKey as String: true,
                    ],
                ],
            ]

            var newAggID = AudioObjectID(kAudioObjectUnknown)
            let aggStatus = AudioHardwareCreateAggregateDevice(aggDesc as CFDictionary, &newAggID)
            guard aggStatus == noErr, newAggID != kAudioObjectUnknown else {
                AudioHardwareDestroyProcessTap(tapID)
                tapID = kAudioObjectUnknown
                setError("创建虚拟监听设备失败 (OSStatus \(aggStatus))")
                return false
            }
            aggregateDeviceID = newAggID

            var newIOProcID: AudioDeviceIOProcID?
            let ioStatus = AudioDeviceCreateIOProcIDWithBlock(&newIOProcID, aggregateDeviceID, nil) {
                [weak self] _, inInputData, _, _, _ in
                self?.processAudioBufferList(inInputData)
            }
            guard ioStatus == noErr, let procID = newIOProcID else {
                cleanupHandles()
                setError("注册音频回调失败 (OSStatus \(ioStatus))")
                return false
            }
            ioProcID = procID

            let startStatus = AudioDeviceStart(aggregateDeviceID, procID)
            guard startStatus == noErr else {
                cleanupHandles()
                setError("启动音频监听失败 (OSStatus \(startStatus))")
                return false
            }

            os_unfair_lock_lock(&lock)
            snapshot = AudioSnapshot(
                enabled: true,
                running: true,
                active: false,
                mode: .silent,
                energy: 0,
                speed: 0.5,
                spinVel: 0,
                db: -80,
                subEnergy: 0,
                kickDensity: 0,
                hardcoreScore: 0,
                errorMessage: nil
            )
            os_unfair_lock_unlock(&lock)
            return true
        } else {
            setError("需要 macOS 14.2 及以上版本")
            return false
        }
    }

    func stop() {
        cleanupHandles()
        os_unfair_lock_lock(&lock)
        snapshot = AudioSnapshot(
            enabled: false,
            running: false,
            active: false,
            mode: .off,
            energy: 0,
            speed: 0.5,
            spinVel: 0,
            db: -80,
            subEnergy: 0,
            kickDensity: 0,
            hardcoreScore: 0,
            errorMessage: nil
        )
        os_unfair_lock_unlock(&lock)
    }

    deinit {
        cleanupHandles()
    }

    private func cleanupHandles() {
        if let procID = ioProcID, aggregateDeviceID != kAudioObjectUnknown {
            AudioDeviceStop(aggregateDeviceID, procID)
            AudioDeviceDestroyIOProcID(aggregateDeviceID, procID)
            ioProcID = nil
        }
        if aggregateDeviceID != kAudioObjectUnknown {
            AudioHardwareDestroyAggregateDevice(aggregateDeviceID)
            aggregateDeviceID = kAudioObjectUnknown
        }
        if tapID != kAudioObjectUnknown {
            if #available(macOS 14.2, *) {
                AudioHardwareDestroyProcessTap(tapID)
            }
            tapID = kAudioObjectUnknown
        }
    }

    private func setError(_ msg: String) {
        os_unfair_lock_lock(&lock)
        snapshot.enabled = false
        snapshot.running = false
        snapshot.active = false
        snapshot.mode = .off
        snapshot.errorMessage = msg
        os_unfair_lock_unlock(&lock)
    }

    private func resetDSPState() {
        dcHpState = 0
        dcPrevX = 0
        subLp1 = 0
        subLp2 = 0
        highHpState = 0
        prevSample = 0
        prevRmsSub = 0
        prevRmsTotal = 0
        avgSubFlux = 0.004
        avgTotalFlux = 0.006
        kickDensity = 0
        generalBeatDensity = 0
        sinceLastKick = 1.0
        sinceLastGeneralBeat = 1.0
        smoothIntensity = 0
        smoothHardcore = 0
        smoothSubEnergy = 0
        silenceElapsed = 10.0
        hardcoreHold = 0
        hardcoreRelease = 0
        inHardcore = false
    }

    private func processAudioBufferList(_ bufferListPtr: UnsafePointer<AudioBufferList>) {
        let abl = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: bufferListPtr))
        guard let firstBuf = abl.first, let rawData = firstBuf.mData, firstBuf.mDataByteSize > 0 else {
            return
        }

        let sr = max(8_000.0, sampleRate)
        let alphaDC = sr / (sr + 2.0 * Double.pi * 28.0)
        let alphaSub = (2.0 * Double.pi * 125.0) / (2.0 * Double.pi * 125.0 + sr)
        let alphaHigh = sr / (sr + 2.0 * Double.pi * 2600.0)

        var sumTotalSq: Double = 0
        var sumSubSq: Double = 0
        var sumHighSq: Double = 0
        var frameCount: Int = 0

        let processSample: (Double) -> Void = { rawX in
            let x = rawX.isFinite ? rawX : 0.0
            self.dcHpState = alphaDC * (self.dcHpState + x - self.dcPrevX)
            self.dcPrevX = x
            self.subLp1 += alphaSub * (self.dcHpState - self.subLp1)
            self.subLp2 += alphaSub * (self.subLp1 - self.subLp2)

            self.highHpState = alphaHigh * (self.highHpState + x - self.prevSample)
            self.prevSample = x

            sumTotalSq += x * x
            sumSubSq += self.subLp2 * self.subLp2
            sumHighSq += self.highHpState * self.highHpState
        }

        if isFloat32 {
            let stride = isNonInterleaved ? 1 : max(1, Int(firstBuf.mNumberChannels))
            let totalFloats = Int(firstBuf.mDataByteSize) / MemoryLayout<Float>.size
            frameCount = totalFloats / stride
            let ptr = rawData.assumingMemoryBound(to: Float.self)

            for i in 0..<frameCount {
                if stride == 1 {
                    processSample(Double(ptr[i]))
                } else {
                    var sum: Double = 0
                    let base = i * stride
                    for c in 0..<stride { sum += Double(ptr[base + c]) }
                    processSample(sum / Double(stride))
                }
            }
        } else {
            let stride = isNonInterleaved ? 1 : max(1, Int(firstBuf.mNumberChannels))
            let totalSamples = Int(firstBuf.mDataByteSize) / MemoryLayout<Int16>.size
            frameCount = totalSamples / stride
            let ptr = rawData.assumingMemoryBound(to: Int16.self)

            for i in 0..<frameCount {
                if stride == 1 {
                    processSample(Double(ptr[i]) / 32768.0)
                } else {
                    var sum: Double = 0
                    let base = i * stride
                    for c in 0..<stride { sum += Double(ptr[base + c]) / 32768.0 }
                    processSample(sum / Double(stride))
                }
            }
        }

        guard frameCount > 0 else { return }
        let dt = Double(frameCount) / sr

        let rmsTotal = sqrt(sumTotalSq / Double(frameCount))
        let rmsSub = sqrt(sumSubSq / Double(frameCount))
        let rmsHigh = sqrt(sumHighSq / Double(frameCount))

        let db = 20.0 * log10(max(rmsTotal, 1e-6))
        let subRatio = rmsSub / max(rmsTotal, 1e-5)

        let subFlux = max(0.0, rmsSub - prevRmsSub)
        let totalFlux = max(0.0, rmsTotal - prevRmsTotal)
        prevRmsSub = rmsSub
        prevRmsTotal = rmsTotal

        os_unfair_lock_lock(&lock)
        let gain = sensitivityGain
        os_unfair_lock_unlock(&lock)

        // 1. Kick / double-bass onset detector (strictly sub-bass gated)
        avgSubFlux = avgSubFlux * 0.94 + subFlux * 0.06
        sinceLastKick += dt
        kickDensity *= exp(-dt / 1.45)

        let kickThresh = max(0.0095 / gain, avgSubFlux * 1.55)
        if subFlux > kickThresh && rmsSub > (0.018 / gain) && subRatio >= 0.22 && sinceLastKick >= 0.11 {
            let weight = min(1.5, max(0.75, subFlux / max(kickThresh, 1e-5)))
            kickDensity = min(14.0, kickDensity + weight)
            sinceLastKick = 0
        }

        // 2. General rhythm onset detector
        avgTotalFlux = avgTotalFlux * 0.94 + totalFlux * 0.06
        sinceLastGeneralBeat += dt
        generalBeatDensity *= exp(-dt / 1.4)

        let genThresh = max(0.011 / gain, avgTotalFlux * 1.6)
        if totalFlux > genThresh && rmsTotal > (0.012 / gain) && sinceLastGeneralBeat >= 0.16 {
            generalBeatDensity = min(10.0, generalBeatDensity + 1.0)
            sinceLastGeneralBeat = 0
        }

        // Silence gate
        let isSilentFrame = db < (-52.0 / max(0.85, gain))
        if isSilentFrame {
            silenceElapsed += dt
        } else {
            silenceElapsed = 0
        }
        let activeAudio = silenceElapsed < 0.65

        let clamp01: (Double) -> Double = { max(0.0, min(1.0, $0)) }

        let loudness = clamp01(((db + 48.0) / 38.0) * gain)
        let subEnergy = clamp01((rmsSub * 5.2) * gain)
        let highEnergy = clamp01((rmsHigh * 4.5) * gain)
        let subPresence = clamp01((subRatio - 0.14) / 0.26)
        let kickRateNorm = clamp01((kickDensity / 5.4) * gain)
        let generalRhythmNorm = clamp01((generalBeatDensity / 5.5) * gain)

        smoothSubEnergy += (subEnergy - smoothSubEnergy) * min(1.0, dt * 6.0)

        let rawIntensity = activeAudio
            ? clamp01(
                loudness * 0.28 +
                subEnergy * 0.24 +
                kickRateNorm * 0.28 +
                generalRhythmNorm * 0.14 +
                highEnergy * 0.06
            )
            : 0.0
        let intAlpha = rawIntensity > smoothIntensity ? min(1.0, dt * 7.0) : min(1.0, dt * 2.8)
        smoothIntensity += (rawIntensity - smoothIntensity) * intAlpha

        let fullSpectrumWall = min(1.0, subEnergy * 0.65 + highEnergy * 0.35)
        let rawHardcore = activeAudio
            ? clamp01(subPresence * (kickRateNorm * 0.50 + fullSpectrumWall * 0.30 + loudness * 0.20))
            : 0.0
        let hcAlpha = rawHardcore > smoothHardcore ? min(1.0, dt * 4.5) : min(1.0, dt * 2.4)
        smoothHardcore += (rawHardcore - smoothHardcore) * hcAlpha

        if !inHardcore {
            if activeAudio && smoothHardcore >= 0.76 && subPresence >= 0.55 && kickDensity >= 4.0 && loudness >= 0.62 {
                hardcoreHold += dt
                if hardcoreHold >= 0.60 {
                    inHardcore = true
                    hardcoreRelease = 0
                }
            } else {
                hardcoreHold = max(0.0, hardcoreHold - dt * 2.2)
            }
        } else {
            if !activeAudio || smoothHardcore < 0.56 || subPresence < 0.35 || loudness < 0.40 {
                hardcoreRelease += dt
                if hardcoreRelease >= 0.50 {
                    inHardcore = false
                    hardcoreHold = 0
                }
            } else {
                hardcoreRelease = 0
            }
        }

        let mode: MusicMode
        let speed: Double
        let spinVel: Double

        if !activeAudio {
            mode = .silent
            speed = 0.5
            spinVel = 0
        } else if inHardcore {
            mode = .hardcore
            let over = clamp01((smoothHardcore - 0.62) / 0.38)
            speed = 3.5 + over * 2.1
            spinVel = 360.0 + over * 720.0
        } else if smoothIntensity < 0.34 {
            mode = .chill
            let k = smoothIntensity / 0.34
            speed = 0.65 + k * 0.75
            spinVel = 0
        } else {
            mode = .groovy
            let k = clamp01((smoothIntensity - 0.34) / 0.66)
            speed = 1.40 + pow(k, 1.05) * 1.55
            spinVel = 0
        }

        os_unfair_lock_lock(&lock)
        snapshot = AudioSnapshot(
            enabled: true,
            running: true,
            active: activeAudio,
            mode: mode,
            energy: smoothIntensity,
            speed: speed,
            spinVel: spinVel,
            db: db,
            subEnergy: smoothSubEnergy,
            kickDensity: kickDensity,
            hardcoreScore: smoothHardcore,
            errorMessage: nil
        )
        os_unfair_lock_unlock(&lock)
    }
}
