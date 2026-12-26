import AppKit
import Foundation
import WebKit

final class PetPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

struct SyncedState {
    var skin: String = "gemini"
    var sizePx: Int = 116
    var flipX: Bool = false
    var showBadge: Bool = true
    var pokeSpinEnabled: Bool = true
    var tps: Double = 0
    var isWorking: Bool = false
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKScriptMessageHandler, NSMenuDelegate {
    private let bridgeBase = "http://127.0.0.1:47329"
    private let defaults = UserDefaults.standard
    private let keyPosX = "tpsGifPet.posX"
    private let keyPosY = "tpsGifPet.posY"
    private let keyAlwaysOnTop = "tpsGifPet.alwaysOnTop"
    private let keyMusicReactive = "tpsGifPet.musicReactiveEnabled"
    private let keyMusicSensitivity = "tpsGifPet.musicSensitivity"

    private var panel: PetPanel!
    private var webView: WKWebView!
    private var statusItem: NSStatusItem!
    private var statusMenu: NSMenu!
    private var managedServerProcess: Process?

    private let audioMonitor = SystemAudioReactiveMonitor()
    private var audioTimer: Timer?
    private var musicReactiveEnabled: Bool = true
    private var musicSensitivity: MusicSensitivity = .normal
    private var lastPushedInactiveAudio: Bool = false

    private var dragStartMouse: NSPoint?
    private var dragStartOrigin: NSPoint?
    private var dragLocalMonitor: Any?
    private var dragGlobalMonitor: Any?
    private var isAlwaysOnTop: Bool = true
    private var state = SyncedState()

    private let skins: [(id: String, title: String)] = [
        ("gemini", "Gemini 猫娘"),
        ("deepseek", "DeepSeek 鲸鱼娘"),
        ("gpt", "GPT 龙娘"),
        ("glm", "GLM 狐娘"),
        ("all4", "四人同步"),
    ]

    private let sizePresets: [(px: Int, title: String)] = [
        (88, "小 (88px)"),
        (116, "中 (116px)"),
        (152, "大 (152px)"),
        (196, "特大 (196px)"),
    ]

    func applicationDidFinishLaunching(_ notification: Notification) {
        if defaults.object(forKey: keyAlwaysOnTop) != nil {
            isAlwaysOnTop = defaults.bool(forKey: keyAlwaysOnTop)
        }
        if defaults.object(forKey: keyMusicReactive) != nil {
            musicReactiveEnabled = defaults.bool(forKey: keyMusicReactive)
        }
        if let rawSens = defaults.string(forKey: keyMusicSensitivity),
           let sens = MusicSensitivity(rawValue: rawSens) {
            musicSensitivity = sens
        }
        audioMonitor.setSensitivity(musicSensitivity)

        setupPanel()
        setupStatusItem()
        ensureBackendThenLoad()
        applyAudioReactiveSetting()
    }

    func applicationWillTerminate(_ notification: Notification) {
        audioTimer?.invalidate()
        audioTimer = nil
        audioMonitor.stop()
        if let proc = managedServerProcess, proc.isRunning {
            proc.terminate()
        }
    }

    private func setupStatusItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = statusItem.button {
            if let sym = NSImage(systemSymbolName: "sparkles", accessibilityDescription: "TPS GIF 挂件") {
                sym.isTemplate = true
                button.image = sym
            } else {
                button.title = "GIF"
            }
            button.toolTip = "TPS 变速 GIF 挂件"
        }
        statusMenu = NSMenu()
        statusMenu.delegate = self
        statusItem.menu = statusMenu
        populateMenu(statusMenu)
    }

    func menuWillOpen(_ menu: NSMenu) {
        populateMenu(menu)
    }

    private func setupPanel() {
        let initialSize = panelSize(for: state.sizePx)
        let origin = loadSavedOrigin(for: initialSize)
        let rect = NSRect(origin: origin, size: initialSize)

        panel = PetPanel(
            contentRect: rect,
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.ignoresMouseEvents = false
        panel.level = isAlwaysOnTop ? .floating : .normal
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]

        let userContent = WKUserContentController()
        userContent.add(self, name: "pet")

        let config = WKWebViewConfiguration()
        config.userContentController = userContent
        config.suppressesIncrementalRendering = false

        webView = WKWebView(frame: NSRect(origin: .zero, size: initialSize), configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.setValue(false, forKey: "drawsBackground")
        webView.enclosingScrollView?.drawsBackground = false

        panel.contentView = webView
        panel.orderFrontRegardless()
    }

    private func applyAudioReactiveSetting() {
        audioTimer?.invalidate()
        audioTimer = nil
        lastPushedInactiveAudio = false

        if musicReactiveEnabled {
            _ = audioMonitor.start()
            audioTimer = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { [weak self] _ in
                self?.pushAudioSnapshotToWebView(force: false)
            }
            if let timer = audioTimer {
                RunLoop.main.add(timer, forMode: .common)
            }
        } else {
            audioMonitor.stop()
            pushAudioSnapshotToWebView(force: true)
        }
    }

    private func pushAudioSnapshotToWebView(force: Bool = false) {
        guard webView != nil else { return }
        if !force && !(panel?.isVisible ?? true) {
            return
        }
        let snap = audioMonitor.currentSnapshot()
        let effectivelyInactive = !snap.enabled || !snap.active || state.isWorking
        if !force && effectivelyInactive {
            if lastPushedInactiveAudio {
                return
            }
            lastPushedInactiveAudio = true
        } else if !effectivelyInactive {
            lastPushedInactiveAudio = false
        }

        let js = String(
            format: "window.__tpsPetAudio && window.__tpsPetAudio({enabled:%@,running:%@,active:%@,mode:'%@',energy:%.3f,speed:%.3f,spinVel:%.1f,db:%.1f})",
            snap.enabled ? "true" : "false",
            snap.running ? "true" : "false",
            snap.active ? "true" : "false",
            snap.mode.rawValue,
            snap.energy,
            snap.speed,
            snap.spinVel,
            snap.db
        )
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    private func panelSize(for sizePx: Int) -> NSSize {
        let clamped = max(56, min(260, sizePx))
        let w = CGFloat(max(clamped + 44, 156))
        let h = CGFloat(clamped + 78)
        return NSSize(width: w, height: h)
    }

    private func defaultOrigin(for size: NSSize) -> NSPoint {
        let frame = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        return NSPoint(
            x: frame.maxX - size.width - 24,
            y: frame.minY + 24
        )
    }

    private func loadSavedOrigin(for size: NSSize) -> NSPoint {
        guard defaults.object(forKey: keyPosX) != nil, defaults.object(forKey: keyPosY) != nil else {
            return defaultOrigin(for: size)
        }
        let saved = NSPoint(x: defaults.double(forKey: keyPosX), y: defaults.double(forKey: keyPosY))
        let screens = NSScreen.screens
        let visible = screens.contains { $0.visibleFrame.intersects(NSRect(origin: saved, size: size)) }
        return visible ? saved : defaultOrigin(for: size)
    }

    private func saveOrigin(_ origin: NSPoint) {
        defaults.set(Double(origin.x), forKey: keyPosX)
        defaults.set(Double(origin.y), forKey: keyPosY)
    }

    private func loadWidgetHTML() {
        let htmlPath: String? = Bundle.main.path(forResource: "widget", ofType: "html")
            ?? {
                let exeDir = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
                let candidate = exeDir.appendingPathComponent("widget.html").path
                return FileManager.default.fileExists(atPath: candidate) ? candidate : nil
            }()

        guard let path = htmlPath, let html = try? String(contentsOfFile: path, encoding: .utf8) else {
            let fallback = "<html><body style='color:white;background:rgba(0,0,0,0.7);padding:8px;border-radius:8px;font:12px sans-serif'>widget.html missing</body></html>"
            webView.loadHTMLString(fallback, baseURL: URL(string: bridgeBase))
            return
        }
        webView.loadHTMLString(html, baseURL: URL(string: bridgeBase))
    }

    private func ensureBackendThenLoad() {
        checkHealth { [weak self] healthy in
            guard let self = self else { return }
            if healthy {
                DispatchQueue.main.async { self.loadWidgetHTML() }
                return
            }
            self.startManagedBackend()
            DispatchQueue.global(qos: .utility).async {
                for _ in 0..<25 {
                    Thread.sleep(forTimeInterval: 0.12)
                    let sema = DispatchSemaphore(value: 0)
                    var ok = false
                    self.checkHealth { res in
                        ok = res
                        sema.signal()
                    }
                    _ = sema.wait(timeout: .now() + 0.5)
                    if ok { break }
                }
                DispatchQueue.main.async { self.loadWidgetHTML() }
            }
        }
    }

    private func checkHealth(completion: @escaping (Bool) -> Void) {
        guard let url = URL(string: "\(bridgeBase)/healthz") else {
            completion(false)
            return
        }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 0.8)
        req.httpMethod = "GET"
        URLSession.shared.dataTask(with: req) { data, resp, _ in
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            let body = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
            completion(code == 200 && body.trimmingCharacters(in: .whitespacesAndNewlines) == "ok")
        }.resume()
    }

    private func startManagedBackend() {
        if let proc = managedServerProcess, proc.isRunning { return }
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let serverPath = "\(home)/.gemini/config/plugins/tps-gif-pet/sidecars/tps-gif/server.mjs"
        guard FileManager.default.fileExists(atPath: serverPath) else { return }

        let nodeCandidates = [
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
            "/usr/bin/node",
        ]
        guard let nodeBin = nodeCandidates.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) else {
            return
        }

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: nodeBin)
        proc.arguments = [serverPath]
        proc.standardOutput = FileHandle.nullDevice
        proc.standardError = FileHandle.nullDevice
        do {
            try proc.run()
            managedServerProcess = proc
        } catch {
            // Widget retries /api/state automatically if Antigravity starts Sidecar later.
        }
    }

    private func audioStatusSummary() -> String {
        let snap = audioMonitor.currentSnapshot()
        if !musicReactiveEnabled {
            return "音乐律动：已关闭"
        }
        if let err = snap.errorMessage {
            return "音乐律动：\(err)"
        }
        if state.isWorking {
            return "音乐律动：AI 工作中（优先 tok/s）"
        }
        switch snap.mode {
        case .hardcore:
            return String(format: "音乐律动：⚡ HARDCORE %.1f×（底鼓 %.0f%% · 鼓点 %.1f · 燃度 %.0f%%）", snap.speed, snap.subEnergy * 100, snap.kickDensity, snap.hardcoreScore * 100)
        case .groovy:
            return String(format: "音乐律动：♫ 律动 %.1f×（底鼓 %.0f%% · 鼓点 %.1f · 燃度 %.0f%%）", snap.speed, snap.subEnergy * 100, snap.kickDensity, snap.hardcoreScore * 100)
        case .chill:
            return String(format: "音乐律动：♪ 舒缓 %.1f×（底鼓 %.0f%% · 鼓点 %.1f）", snap.speed, snap.subEnergy * 100, snap.kickDensity)
        case .silent:
            return "音乐律动：监听中（静音休眠中）"
        case .off:
            return "音乐律动：未启动"
        }
    }

    private func populateMenu(_ menu: NSMenu) {
        menu.removeAllItems()

        let headerTitle = state.isWorking
            ? String(format: "AI 实时速度：%.1f tok/s", state.tps)
            : "AI 状态：待机中"
        let header = NSMenuItem(title: headerTitle, action: nil, keyEquivalent: "")
        header.isEnabled = false
        menu.addItem(header)

        let audioHeader = NSMenuItem(title: audioStatusSummary(), action: nil, keyEquivalent: "")
        audioHeader.isEnabled = false
        menu.addItem(audioHeader)

        menu.addItem(.separator())

        let musicItem = NSMenuItem(title: "待机音乐律动（一般变速 / Hardcore 狂转）", action: #selector(toggleMusicReactive), keyEquivalent: "")
        musicItem.target = self
        musicItem.state = musicReactiveEnabled ? .on : .off
        menu.addItem(musicItem)

        let sensMenu = NSMenu()
        for s in MusicSensitivity.allCases {
            let item = NSMenuItem(title: s.title, action: #selector(selectSensitivity(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = s.rawValue
            item.state = (musicSensitivity == s) ? .on : .off
            sensMenu.addItem(item)
        }
        let sensRoot = NSMenuItem(title: "音乐律动灵敏度", action: nil, keyEquivalent: "")
        sensRoot.submenu = sensMenu
        menu.addItem(sensRoot)

        let permItem = NSMenuItem(title: "系统音频权限设置…", action: #selector(openAudioPermissionSettings), keyEquivalent: "")
        permItem.target = self
        menu.addItem(permItem)

        menu.addItem(.separator())

        let skinMenu = NSMenu()
        for s in skins {
            let item = NSMenuItem(title: s.title, action: #selector(selectSkin(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = s.id
            item.state = (state.skin == s.id) ? .on : .off
            skinMenu.addItem(item)
        }
        let skinRoot = NSMenuItem(title: "切换皮肤", action: nil, keyEquivalent: "")
        skinRoot.submenu = skinMenu
        menu.addItem(skinRoot)

        let sizeMenu = NSMenu()
        for preset in sizePresets {
            let item = NSMenuItem(title: preset.title, action: #selector(selectSize(_:)), keyEquivalent: "")
            item.target = self
            item.tag = preset.px
            item.state = (abs(state.sizePx - preset.px) <= 4) ? .on : .off
            sizeMenu.addItem(item)
        }
        let sizeRoot = NSMenuItem(title: "挂件尺寸", action: nil, keyEquivalent: "")
        sizeRoot.submenu = sizeMenu
        menu.addItem(sizeRoot)

        menu.addItem(.separator())

        let flipItem = NSMenuItem(title: "水平镜像", action: #selector(toggleFlipX), keyEquivalent: "")
        flipItem.target = self
        flipItem.state = state.flipX ? .on : .off
        menu.addItem(flipItem)

        let badgeItem = NSMenuItem(title: "显示速度角标", action: #selector(toggleBadge), keyEquivalent: "")
        badgeItem.target = self
        badgeItem.state = state.showBadge ? .on : .off
        menu.addItem(badgeItem)

        let spinItem = NSMenuItem(title: "待机连击旋转", action: #selector(toggleSpin), keyEquivalent: "")
        spinItem.target = self
        spinItem.state = state.pokeSpinEnabled ? .on : .off
        menu.addItem(spinItem)

        let topItem = NSMenuItem(title: "窗口始终置顶", action: #selector(toggleAlwaysOnTop), keyEquivalent: "")
        topItem.target = self
        topItem.state = isAlwaysOnTop ? .on : .off
        menu.addItem(topItem)

        menu.addItem(.separator())

        let visTitle = (panel?.isVisible ?? true) ? "隐藏挂件" : "显示挂件"
        let visItem = NSMenuItem(title: visTitle, action: #selector(toggleVisible), keyEquivalent: "")
        visItem.target = self
        menu.addItem(visItem)

        let resetPosItem = NSMenuItem(title: "归位到右下角", action: #selector(resetPosition), keyEquivalent: "")
        resetPosItem.target = self
        menu.addItem(resetPosItem)

        let openUiItem = NSMenuItem(title: "在浏览器打开完整控制台…", action: #selector(openConsole), keyEquivalent: "")
        openUiItem.target = self
        menu.addItem(openUiItem)

        menu.addItem(.separator())

        let quitItem = NSMenuItem(title: "退出 TPS 挂件", action: #selector(quitApp), keyEquivalent: "q")
        quitItem.target = self
        menu.addItem(quitItem)
    }

    private func postConfigPatch(_ patch: [String: Any]) {
        guard let url = URL(string: "\(bridgeBase)/api/config"),
              let body = try? JSONSerialization.data(withJSONObject: patch) else { return }
        var req = URLRequest(url: url, timeoutInterval: 2.0)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = body
        URLSession.shared.dataTask(with: req) { [weak self] _, _, _ in
            DispatchQueue.main.async {
                self?.webView.evaluateJavaScript("window.__tpsPetRefresh && window.__tpsPetRefresh()", completionHandler: nil)
            }
        }.resume()
    }

    @objc private func toggleMusicReactive() {
        musicReactiveEnabled.toggle()
        defaults.set(musicReactiveEnabled, forKey: keyMusicReactive)
        applyAudioReactiveSetting()
    }

    @objc private func selectSensitivity(_ sender: NSMenuItem) {
        guard let raw = sender.representedObject as? String,
              let sens = MusicSensitivity(rawValue: raw) else { return }
        musicSensitivity = sens
        defaults.set(raw, forKey: keyMusicSensitivity)
        audioMonitor.setSensitivity(sens)
    }

    @objc private func openAudioPermissionSettings() {
        let urls = [
            "x-apple.systempreferences:com.apple.preference.security?Privacy_AudioCapture",
            "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
        ]
        for s in urls {
            if let url = URL(string: s), NSWorkspace.shared.open(url) {
                return
            }
        }
    }

    @objc private func selectSkin(_ sender: NSMenuItem) {
        guard let skinId = sender.representedObject as? String else { return }
        state.skin = skinId
        postConfigPatch(["skin": skinId])
    }

    @objc private func selectSize(_ sender: NSMenuItem) {
        let px = sender.tag
        state.sizePx = px
        resizePanelKeepingBottomCenter(sizePx: px)
        postConfigPatch(["sizePx": px])
    }

    @objc private func toggleFlipX() {
        state.flipX.toggle()
        postConfigPatch(["flipX": state.flipX])
    }

    @objc private func toggleBadge() {
        state.showBadge.toggle()
        postConfigPatch(["showBadge": state.showBadge])
    }

    @objc private func toggleSpin() {
        state.pokeSpinEnabled.toggle()
        postConfigPatch(["pokeSpinEnabled": state.pokeSpinEnabled])
    }

    @objc private func toggleAlwaysOnTop() {
        isAlwaysOnTop.toggle()
        defaults.set(isAlwaysOnTop, forKey: keyAlwaysOnTop)
        panel.level = isAlwaysOnTop ? .floating : .normal
    }

    @objc private func toggleVisible() {
        if panel.isVisible {
            panel.orderOut(nil)
        } else {
            panel.orderFrontRegardless()
        }
    }

    @objc private func resetPosition() {
        let origin = defaultOrigin(for: panel.frame.size)
        panel.setFrameOrigin(origin)
        saveOrigin(origin)
        panel.orderFrontRegardless()
    }

    @objc private func openConsole() {
        if let url = URL(string: "\(bridgeBase)/ui.html") {
            NSWorkspace.shared.open(url)
        }
    }

    @objc private func quitApp() {
        NSApplication.shared.terminate(nil)
    }

    private func resizePanelKeepingBottomCenter(sizePx: Int) {
        let newSize = panelSize(for: sizePx)
        let old = panel.frame
        guard abs(old.size.width - newSize.width) > 0.5 || abs(old.size.height - newSize.height) > 0.5 else {
            return
        }
        let newX = old.midX - newSize.width / 2.0
        let newY = old.minY
        let newFrame = NSRect(origin: NSPoint(x: newX, y: newY), size: newSize)
        panel.setFrame(newFrame, display: true)
        saveOrigin(newFrame.origin)
    }

    private func updatePanelDragPosition() {
        guard let startMouse = dragStartMouse, let startOrigin = dragStartOrigin else { return }
        let cur = NSEvent.mouseLocation
        let nextOrigin = NSPoint(
            x: startOrigin.x + (cur.x - startMouse.x),
            y: startOrigin.y + (cur.y - startMouse.y)
        )
        panel.setFrameOrigin(nextOrigin)
    }

    private func ensureDragMonitors() {
        if dragLocalMonitor == nil {
            dragLocalMonitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDragged, .leftMouseUp]) { [weak self] event in
                guard let self = self else { return event }
                if event.type == .leftMouseDragged {
                    self.updatePanelDragPosition()
                } else if event.type == .leftMouseUp {
                    self.finishDrag()
                }
                return event
            }
        }
        if dragGlobalMonitor == nil {
            dragGlobalMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDragged, .leftMouseUp]) { [weak self] event in
                guard let self = self else { return }
                if event.type == .leftMouseDragged {
                    self.updatePanelDragPosition()
                } else if event.type == .leftMouseUp {
                    self.finishDrag()
                }
            }
        }
    }

    private func stopDragMonitors() {
        if let m = dragLocalMonitor {
            NSEvent.removeMonitor(m)
            dragLocalMonitor = nil
        }
        if let m = dragGlobalMonitor {
            NSEvent.removeMonitor(m)
            dragGlobalMonitor = nil
        }
    }

    private func finishDrag() {
        stopDragMonitors()
        if dragStartOrigin != nil {
            saveOrigin(panel.frame.origin)
        }
        dragStartMouse = nil
        dragStartOrigin = nil
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }

        switch type {
        case "dragStart":
            stopDragMonitors()
            dragStartMouse = NSEvent.mouseLocation
            dragStartOrigin = panel.frame.origin

        case "dragMove":
            ensureDragMonitors()
            updatePanelDragPosition()

        case "dragEnd":
            finishDrag()

        case "resize":
            if let px = body["sizePx"] as? Int {
                resizePanelKeepingBottomCenter(sizePx: px)
            } else if let px = body["sizePx"] as? Double {
                resizePanelKeepingBottomCenter(sizePx: Int(px))
            }

        case "stateSync":
            if let skin = body["skin"] as? String { state.skin = skin }
            if let px = body["sizePx"] as? Int { state.sizePx = px }
            else if let px = body["sizePx"] as? Double { state.sizePx = Int(px) }
            if let flip = body["flipX"] as? Bool { state.flipX = flip }
            if let badge = body["showBadge"] as? Bool { state.showBadge = badge }
            if let spin = body["pokeSpinEnabled"] as? Bool { state.pokeSpinEnabled = spin }
            if let tps = body["tps"] as? Double { state.tps = tps }
            if let working = body["isWorking"] as? Bool { state.isWorking = working }

        case "contextMenu":
            let menu = NSMenu()
            populateMenu(menu)
            let mouse = NSEvent.mouseLocation
            menu.popUp(positioning: nil, at: mouse, in: nil)

        default:
            break
        }
    }
}

// Single-instance guard
let bundleId = Bundle.main.bundleIdentifier ?? "com.tps-gif-pet.macos-widget"
let existing = NSRunningApplication.runningApplications(withBundleIdentifier: bundleId)
    .filter { $0.processIdentifier != ProcessInfo.processInfo.processIdentifier }
if !existing.isEmpty {
    exit(0)
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = AppDelegate()
app.delegate = delegate
app.run()
