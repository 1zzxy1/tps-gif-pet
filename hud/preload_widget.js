// ===== TPS_GIF_PET_PRELOAD_BEGIN =====
(() => {
  'use strict';

  try {
    if (window.top !== window) return;
  } catch (_) {
    return;
  }

  const CLEANUP_KEY = '__tpsGifPetCleanup';
  if (typeof window[CLEANUP_KEY] === 'function') {
    try { window[CLEANUP_KEY](); } catch (_) {}
  }

  const ipcRenderer = (() => {
    try {
      if (typeof require === 'function') {
        const electron = require('electron');
        if (electron && electron.ipcRenderer && typeof electron.ipcRenderer.invoke === 'function') {
          return electron.ipcRenderer;
        }
      }
    } catch (_) {}
    return null;
  })();

  const BRIDGE_BASE = 'http://127.0.0.1:47329';
  const CFG_STORE_KEY = 'tps-gif-pet:cfg:v2';
  const POLL_MS = 650;
  const FETCH_TIMEOUT_MS = 1200;
  const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

  function bootWhenDomReady(startFn) {
    if (document.body && document.head) {
      startFn();
      return;
    }
    let started = false;
    const tryStart = () => {
      if (started) return;
      if (document.body && document.head) {
        started = true;
        startFn();
      } else {
        setTimeout(tryStart, 60);
      }
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', tryStart, { once: true });
    }
    setTimeout(tryStart, 60);
  }

  bootWhenDomReady(() => {

  const IDS = {
    style: 'tps-gif-pet-style',
    stage: 'tps-gif-pet-stage',
    snapGuide: 'tps-gif-pet-snap-guide',
    menu: 'tps-gif-pet-menu',
    panel: 'tps-gif-pet-panel',
  };

  const BUILTIN_SKINS = [
    { id: 'gemini', label: 'Gemini 猫娘', short: 'Gemini', displayName: 'IMG_1430.GIF' },
    { id: 'deepseek', label: 'DeepSeek 鲸鱼娘', short: 'DS', displayName: 'deepseek_tailwag.gif' },
    { id: 'gpt', label: 'GPT 龙娘', short: 'GPT', displayName: 'gpt_tailwag.gif' },
    { id: 'glm', label: 'GLM 狐娘', short: 'GLM', displayName: 'glm_tailwag.gif' },
    { id: 'all4', label: '四人同步', short: '四人', displayName: 'all4_ai_girls_sync.gif' },
  ];
  const VALID_SKINS = new Set([...BUILTIN_SKINS.map((s) => s.id), 'custom']);

  const DEFAULT_CFG = {
    enabled: true,
    skin: 'gemini',
    side: 'right',
    gapPx: 0,
    offsetYPx: 0,
    sizePx: 116,
    idleMode: 'min',
    idleSpeed: 0.25,
    minSpeed: 0.5,
    maxSpeed: 4.5,
    tpsFloor: 15,
    tpsCeiling: 260,
    curve: 'sqrt',
    source: 'builtin',
    scope: 'auto',
    showBadge: true,
    flipX: false,
    autoFlipLeft: true,
    opacity: 1.0,
    smoothing: 0.18,
    pokeText: '干嘛。。。',
    pokeSpinEnabled: true,
    gifName: 'IMG_1430.GIF',
    gifVersion: 1,
  };

  const clamp = (v, lo, hi, fb) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fb;
    return n < lo ? lo : n > hi ? hi : n;
  };
  const round2 = (v) => Math.round(Number(v) * 100) / 100;

  function sanitizePokeText(raw, fallback) {
    if (typeof raw !== 'string') return fallback;
    const lines = raw
      .split(/\r?\n/)
      .map((s) => s.replace(/[\u0000-\u001f\u007f]/g, '').trim())
      .filter(Boolean)
      .slice(0, 20)
      .map((s) => s.slice(0, 60));
    return lines.length > 0 ? lines.join('\n') : fallback;
  }

  function getPokeLines() {
    const raw = sanitizePokeText(cfg.pokeText, DEFAULT_CFG.pokeText);
    return raw.split('\n').filter(Boolean);
  }

  function sanitizeCfg(input, base) {
    const src = input && typeof input === 'object' ? input : {};
    const b = { ...DEFAULT_CFG, ...(base && typeof base === 'object' ? base : {}) };
    const minSpeed = round2(clamp(src.minSpeed ?? b.minSpeed, 0.1, 2.0, DEFAULT_CFG.minSpeed));
    const maxSpeed = Math.max(minSpeed, round2(clamp(src.maxSpeed ?? b.maxSpeed, 1.0, 8.0, DEFAULT_CFG.maxSpeed)));
    const tpsFloor = Math.round(clamp(src.tpsFloor ?? b.tpsFloor, 0, 200, DEFAULT_CFG.tpsFloor));
    const tpsCeiling = Math.max(tpsFloor + 1, Math.round(clamp(src.tpsCeiling ?? b.tpsCeiling, 40, 1000, DEFAULT_CFG.tpsCeiling)));
    return {
      enabled: typeof src.enabled === 'boolean' ? src.enabled : Boolean(b.enabled),
      skin: VALID_SKINS.has(src.skin) ? src.skin : (VALID_SKINS.has(b.skin) ? b.skin : DEFAULT_CFG.skin),
      side: src.side === 'left' || src.side === 'right' ? src.side : b.side,
      gapPx: Math.round(clamp(src.gapPx ?? b.gapPx, -40, 120, DEFAULT_CFG.gapPx)),
      offsetYPx: Math.round(clamp(src.offsetYPx ?? b.offsetYPx, -200, 400, DEFAULT_CFG.offsetYPx)),
      sizePx: Math.round(clamp(src.sizePx ?? b.sizePx, 56, 260, DEFAULT_CFG.sizePx)),
      idleMode: ['min', 'slow', 'pause', 'normal'].includes(src.idleMode) ? src.idleMode : b.idleMode,
      idleSpeed: round2(clamp(src.idleSpeed ?? b.idleSpeed, 0, 1.5, DEFAULT_CFG.idleSpeed)),
      minSpeed,
      maxSpeed,
      tpsFloor,
      tpsCeiling,
      curve: ['sqrt', 'linear', 'log', 'quad'].includes(src.curve) ? src.curve : b.curve,
      source: ['builtin', 'auto', 'neko', 'pulse'].includes(src.source) ? src.source : b.source,
      scope: ['auto', 'active', 'any-working'].includes(src.scope) ? src.scope : b.scope,
      showBadge: typeof src.showBadge === 'boolean' ? src.showBadge : Boolean(b.showBadge),
      flipX: typeof src.flipX === 'boolean' ? src.flipX : Boolean(b.flipX),
      autoFlipLeft: typeof src.autoFlipLeft === 'boolean' ? src.autoFlipLeft : Boolean(b.autoFlipLeft),
      opacity: round2(clamp(src.opacity ?? b.opacity, 0.25, 1.0, DEFAULT_CFG.opacity)),
      smoothing: round2(clamp(src.smoothing ?? b.smoothing, 0.05, 0.6, DEFAULT_CFG.smoothing)),
      pokeText: sanitizePokeText(src.pokeText ?? b.pokeText, DEFAULT_CFG.pokeText),
      pokeSpinEnabled: typeof src.pokeSpinEnabled === 'boolean' ? src.pokeSpinEnabled : Boolean(b.pokeSpinEnabled),
      gifName: typeof src.gifName === 'string' && src.gifName.trim() ? src.gifName.trim().slice(0, 80) : b.gifName,
      gifVersion: Number.isFinite(Number(src.gifVersion)) && Number(src.gifVersion) >= 1 ? Math.floor(Number(src.gifVersion)) : b.gifVersion,
    };
  }

  function evalCurve(norm, curve) {
    const x = clamp(norm, 0, 1, 0);
    if (curve === 'linear') return x;
    if (curve === 'log') return Math.log1p(x * 9) / Math.log1p(9);
    if (curve === 'quad') return x * x;
    return Math.sqrt(x);
  }

  function calcTargetSpeed(c, tps, working) {
    if (!working) {
      if (c.idleMode === 'pause') return 0;
      if (c.idleMode === 'normal') return 1;
      if (c.idleMode === 'slow') return round2(c.idleSpeed);
      return round2(c.minSpeed);
    }
    const r = Math.max(0, Number(tps) || 0);
    if (r <= 0) return round2(c.minSpeed);
    const norm = clamp((r - c.tpsFloor) / Math.max(1, c.tpsCeiling - c.tpsFloor), 0, 1, 0);
    return round2(c.minSpeed + (c.maxSpeed - c.minSpeed) * evalCurve(norm, c.curve));
  }

  // ===== Pure-JS GIF87a/89a LZW fallback decoder =====
  function decodeGifFallback(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    if (bytes.length < 14) throw new Error('GIF too short');
    const sig = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
    if (sig !== 'GIF87a' && sig !== 'GIF89a') throw new Error('Invalid GIF header');

    const u16 = (off) => bytes[off] | (bytes[off + 1] << 8);
    const readPalette = (off, count) => {
      const pal = new Uint8Array(count * 4);
      for (let i = 0; i < count; i++) {
        const p = off + i * 3;
        pal[i * 4] = bytes[p] || 0;
        pal[i * 4 + 1] = bytes[p + 1] || 0;
        pal[i * 4 + 2] = bytes[p + 2] || 0;
        pal[i * 4 + 3] = 255;
      }
      return pal;
    };

    const width = u16(6);
    const height = u16(8);
    const lsdPacked = bytes[10];
    const hasGct = (lsdPacked & 0x80) !== 0;
    const gctCount = hasGct ? (1 << ((lsdPacked & 0x07) + 1)) : 0;
    let pos = 13;
    const gct = hasGct ? readPalette(pos, gctCount) : null;
    pos += gctCount * 3;

    const lzwDecode = (minCodeSize, data) => {
      const clearCode = 1 << minCodeSize;
      const eoiCode = clearCode + 1;
      let codeSize = minCodeSize + 1;
      let codeMask = (1 << codeSize) - 1;
      let nextCode = eoiCode + 1;
      const prefix = new Int32Array(4096);
      const suffix = new Uint8Array(4096);
      const stack = new Uint8Array(4096);
      for (let i = 0; i < clearCode; i++) suffix[i] = i;

      let bitPos = 0;
      const totalBits = data.length * 8;
      const readCode = () => {
        if (bitPos + codeSize > totalBits) return -1;
        let val = 0;
        let shift = 0;
        let rem = codeSize;
        while (rem > 0) {
          const byteIdx = bitPos >> 3;
          const bitOff = bitPos & 7;
          const take = Math.min(rem, 8 - bitOff);
          val |= ((data[byteIdx] >> bitOff) & ((1 << take) - 1)) << shift;
          bitPos += take;
          shift += take;
          rem -= take;
        }
        return val & codeMask;
      };

      const out = [];
      let prevCode = -1;
      let firstChar = 0;
      while (true) {
        const code = readCode();
        if (code < 0 || code === eoiCode) break;
        if (code === clearCode) {
          codeSize = minCodeSize + 1;
          codeMask = (1 << codeSize) - 1;
          nextCode = eoiCode + 1;
          prevCode = -1;
          continue;
        }
        let sp = 0;
        let cur = code;
        if (cur >= nextCode) {
          if (prevCode === -1) break;
          stack[sp++] = firstChar;
          cur = prevCode;
        }
        while (cur >= clearCode && sp < 4096) {
          stack[sp++] = suffix[cur];
          cur = prefix[cur];
        }
        firstChar = suffix[cur];
        stack[sp++] = firstChar;
        for (let i = sp - 1; i >= 0; i--) out.push(stack[i]);

        if (prevCode !== -1 && nextCode < 4096) {
          prefix[nextCode] = prevCode;
          suffix[nextCode] = firstChar;
          nextCode += 1;
          if (nextCode === (1 << codeSize) && codeSize < 12) {
            codeSize += 1;
            codeMask = (1 << codeSize) - 1;
          }
        }
        prevCode = code;
      }
      return out;
    };

    const skipSubBlocks = () => {
      while (pos < bytes.length) {
        const sz = bytes[pos++];
        if (sz === 0) break;
        pos += sz;
      }
    };

    const compCanvas = document.createElement('canvas');
    compCanvas.width = width;
    compCanvas.height = height;
    const compCtx = compCanvas.getContext('2d', { willReadFrequently: true });
    let gce = { disposal: 0, transparent: false, transIdx: 0, delayMs: 70 };
    const frames = [];

    while (pos < bytes.length) {
      const introducer = bytes[pos++];
      if (introducer === 0x3B) break;
      if (introducer === 0x21) {
        const label = bytes[pos++];
        if (label === 0xF9 && bytes[pos] === 4) {
          pos += 1;
          const packed = bytes[pos++];
          const delayCs = u16(pos);
          pos += 2;
          const transIdx = bytes[pos++];
          pos += 1; // terminator
          gce = {
            disposal: (packed >> 2) & 0x07,
            transparent: (packed & 0x01) !== 0,
            transIdx,
            delayMs: Math.max(20, delayCs > 0 ? delayCs * 10 : 70),
          };
        } else {
          skipSubBlocks();
        }
        continue;
      }
      if (introducer === 0x2C) {
        const fx = u16(pos);
        const fy = u16(pos + 2);
        const fw = u16(pos + 4);
        const fh = u16(pos + 6);
        const fPacked = bytes[pos + 8];
        pos += 9;
        const hasLct = (fPacked & 0x80) !== 0;
        const interlaced = (fPacked & 0x40) !== 0;
        const lctCount = hasLct ? (1 << ((fPacked & 0x07) + 1)) : 0;
        const pal = hasLct ? readPalette(pos, lctCount) : gct;
        pos += lctCount * 3;
        const minCodeSize = bytes[pos++];
        const blocks = [];
        let totalLen = 0;
        while (pos < bytes.length) {
          const sz = bytes[pos++];
          if (sz === 0) break;
          blocks.push(bytes.subarray(pos, pos + sz));
          totalLen += sz;
          pos += sz;
        }
        const raw = new Uint8Array(totalLen);
        let wp = 0;
        for (let i = 0; i < blocks.length; i++) {
          raw.set(blocks[i], wp);
          wp += blocks[i].length;
        }
        const indices = lzwDecode(minCodeSize, raw);
        const prevBackup = gce.disposal === 3 ? compCtx.getImageData(0, 0, width, height) : null;
        if (fw > 0 && fh > 0 && pal) {
          const imgData = compCtx.getImageData(fx, fy, fw, fh);
          const px = imgData.data;
          let srcIdx = 0;
          const mapRow = (row) => row;
          const writeRow = (dstY) => {
            if (dstY >= fh) { srcIdx += fw; return; }
            for (let x = 0; x < fw; x++) {
              const ci = indices[srcIdx++];
              if (ci === undefined) continue;
              if (gce.transparent && ci === gce.transIdx) continue;
              const po = ci * 4;
              const di = (dstY * fw + x) * 4;
              px[di] = pal[po];
              px[di + 1] = pal[po + 1];
              px[di + 2] = pal[po + 2];
              px[di + 3] = pal[po + 3];
            }
          };
          if (!interlaced) {
            for (let y = 0; y < fh; y++) writeRow(mapRow(y));
          } else {
            const starts = [0, 4, 2, 1];
            const steps = [8, 8, 4, 2];
            for (let p = 0; p < 4; p++) {
              for (let y = starts[p]; y < fh; y += steps[p]) writeRow(y);
            }
          }
          compCtx.putImageData(imgData, fx, fy);
        }

        const frameCanvas = document.createElement('canvas');
        frameCanvas.width = width;
        frameCanvas.height = height;
        frameCanvas.getContext('2d').drawImage(compCanvas, 0, 0);
        frames.push({ canvas: frameCanvas, delayMs: gce.delayMs });

        if (gce.disposal === 2) {
          compCtx.clearRect(fx, fy, fw, fh);
        } else if (gce.disposal === 3 && prevBackup) {
          compCtx.putImageData(prevBackup, 0, 0);
        }
        gce = { disposal: 0, transparent: false, transIdx: 0, delayMs: 70 };
        continue;
      }
    }

    if (frames.length === 0) throw new Error('No frames decoded');
    const totalMs = frames.reduce((acc, f) => acc + f.delayMs, 0);
    return { width, height, frames, totalMs };
  }

  function computeGifPadding(frames, width, height) {
    const empty = { leftRatio: 0, rightRatio: 0, bottomRatio: 0 };
    if (!frames || frames.length === 0 || width <= 0 || height <= 0) return empty;
    try {
      const lefts = [];
      const rights = [];
      const bottoms = [];
      const step = Math.max(2, Math.floor(Math.max(width, height) / 140));
      for (let i = 0; i < frames.length; i++) {
        const c = frames[i].canvas;
        const cctx = c && c.getContext ? c.getContext('2d', { willReadFrequently: true }) : null;
        if (!cctx || !cctx.getImageData) return empty;
        const data = cctx.getImageData(0, 0, width, height).data;
        let minX = width;
        let maxX = -1;
        let maxY = -1;
        for (let y = 0; y < height; y += step) {
          const rowOff = y * width * 4;
          for (let x = 0; x < width; x += step) {
            if (data[rowOff + x * 4 + 3] > 20) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y > maxY) maxY = y;
            }
          }
        }
        if (maxX >= minX) {
          lefts.push(minX / width);
          rights.push((width - 1 - maxX) / width);
          bottoms.push((height - 1 - maxY) / height);
        }
      }
      if (lefts.length === 0) return empty;
      const med = (arr) => {
        const s = [...arr].sort((a, b) => a - b);
        return s[Math.floor(s.length / 2)];
      };
      return {
        leftRatio: Math.min(0.35, Math.max(0, med(lefts))),
        rightRatio: Math.min(0.35, Math.max(0, med(rights))),
        bottomRatio: Math.min(0.25, Math.max(0, med(bottoms))),
      };
    } catch (_) {
      return empty;
    }
  }

  async function decodeGif(arrayBuffer) {
    if (typeof window.ImageDecoder === 'function') {
      let decoder = null;
      try {
        decoder = new window.ImageDecoder({ data: arrayBuffer.slice(0), type: 'image/gif' });
        await decoder.tracks.ready;
        const track = decoder.tracks.selectedTrack;
        const frameCount = Math.max(1, (track && track.frameCount) || 1);
        const frames = [];
        let width = 1;
        let height = 1;
        for (let i = 0; i < frameCount; i++) {
          const res = await decoder.decode({ frameIndex: i });
          const vf = res.image;
          width = vf.displayWidth || vf.codedWidth || width;
          height = vf.displayHeight || vf.codedHeight || height;
          const fc = document.createElement('canvas');
          fc.width = width;
          fc.height = height;
          fc.getContext('2d').drawImage(vf, 0, 0, width, height);
          const durUs = Number(vf.duration) || 70000;
          vf.close();
          frames.push({ canvas: fc, delayMs: Math.max(20, Math.round(durUs / 1000)) });
        }
        try { decoder.close(); } catch (_) {}
        const totalMs = frames.reduce((acc, f) => acc + f.delayMs, 0);
        const pad = computeGifPadding(frames, width, height);
        return { width, height, frames, totalMs, pad };
      } catch (_) {
        if (decoder) { try { decoder.close(); } catch (_) {} }
      }
    }
    const fb = decodeGifFallback(arrayBuffer);
    fb.pad = computeGifPadding(fb.frames, fb.width, fb.height);
    return fb;
  }

  // ===== State =====
  let cfg = sanitizeCfg(DEFAULT_CFG);
  try {
    const cached = localStorage.getItem(CFG_STORE_KEY);
    if (cached) cfg = sanitizeCfg(JSON.parse(cached), DEFAULT_CFG);
  } catch (_) {}

  let disposed = false;
  let manualPaused = false;
  let simEnabled = false;
  let simTps = 140;
  let bridgeOnline = false;
  let lastLoadedGifVersion = null;
  let lastLoadedSkin = null;
  let gifLoading = false;
  let decodedGif = null;

  let telemetry = {
    ok: false,
    source: 'init',
    tokPerSec: 0,
    isWorking: false,
    modelLabel: '',
    title: '',
    convId: '',
  };
  let upstream = {
    neko: { reachable: false, port: null },
    pulse: { reachable: false, port: null },
  };
  let targetSpeed = calcTargetSpeed(cfg, 0, false);
  let currentSpeed = targetSpeed;
  let cycleMs = 0;
  let lastFrameIdx = -1;
  let lastDrawnKey = '';
  let lastRafTs = 0;
  let rafId = 0;
  let pollTimer = 0;
  let layoutRaf = 0;
  let toastTimer = 0;
  let bubbleTimer = 0;
  let idlePokeCount = 0;
  let lastPokeAt = 0;
  let pokeBoost = 0;
  let spinAngle = 0;
  let spinVel = 0;
  let lastPokeLineIdx = -1;
  let isDragging = false;
  let dragMoved = false;
  let dragStart = null;
  let dragPreviewSide = null;
  let panelOpen = false;
  let menuOpen = false;
  let currentRenderSize = cfg.sizePx;
  let composerObs = null;
  let columnObs = null;
  let observedComposer = null;
  let observedColumn = null;
  let mutObs = null;

  // ===== Styles =====
  function injectStyle() {
    const old = document.getElementById(IDS.style);
    if (old) old.remove();
    const st = document.createElement('style');
    st.id = IDS.style;
    st.textContent = `
      #${IDS.stage} {
        position: fixed;
        z-index: 9420;
        display: none;
        flex-direction: column;
        align-items: center;
        user-select: none;
        -webkit-user-select: none;
        pointer-events: none;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
        transition: opacity 0.18s ease;
      }
      #${IDS.stage}.tgp-visible { display: flex; }
      #${IDS.stage} .tgp-hit {
        position: relative;
        display: flex;
        align-items: flex-end;
        justify-content: center;
        pointer-events: auto;
        cursor: grab;
        border-radius: 12px;
        transform-origin: center bottom;
        transition: transform 0.14s cubic-bezier(0.22, 1, 0.36, 1);
      }
      #${IDS.stage} .tgp-hit.tgp-dragging { cursor: grabbing; }
      #${IDS.stage} .tgp-hit.tgp-bounce {
        animation: tgp-squash 0.34s cubic-bezier(0.22, 1, 0.36, 1);
      }
      @keyframes tgp-squash {
        0% { transform: scale(1, 1); }
        30% { transform: scale(1.12, 0.86); }
        65% { transform: scale(0.95, 1.07); }
        100% { transform: scale(1, 1); }
      }
      #${IDS.stage} .tgp-canvas {
        display: block;
        pointer-events: none;
        transform-origin: center center;
        will-change: transform;
        filter: drop-shadow(0 4px 10px rgba(70, 52, 120, 0.22));
      }
      #${IDS.stage} .tgp-placeholder {
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 11px;
        color: #9b87d9;
        background: rgba(139, 92, 246, 0.12);
        border: 1px dashed rgba(139, 92, 246, 0.42);
        border-radius: 12px;
        pointer-events: auto;
      }
      #${IDS.stage} .tgp-badge {
        margin-top: 2px;
        padding: 2px 7px;
        border-radius: 999px;
        font-size: 10px;
        line-height: 1.3;
        font-weight: 600;
        letter-spacing: 0.01em;
        white-space: nowrap;
        pointer-events: auto;
        cursor: pointer;
        color: #2e244d;
        background: rgba(255, 255, 255, 0.82);
        border: 1px solid rgba(124, 92, 224, 0.24);
        box-shadow: 0 2px 8px rgba(46, 36, 77, 0.12);
        backdrop-filter: blur(8px);
        transition: background 0.2s, border-color 0.2s, color 0.2s, transform 0.15s;
      }
      #${IDS.stage}.tgp-dark .tgp-badge {
        color: #ede9fe;
        background: rgba(24, 22, 36, 0.82);
        border-color: rgba(167, 139, 250, 0.30);
      }
      #${IDS.stage} .tgp-badge.tgp-fast {
        border-color: rgba(236, 72, 153, 0.55);
        color: #be185d;
      }
      #${IDS.stage}.tgp-dark .tgp-badge.tgp-fast {
        color: #f9a8d4;
      }
      #${IDS.stage} .tgp-badge.tgp-turbo {
        border-color: rgba(245, 158, 11, 0.72);
        color: #b45309;
      }
      #${IDS.stage}.tgp-dark .tgp-badge.tgp-turbo {
        color: #fcd34d;
      }
      #${IDS.stage} .tgp-badge.tgp-paused {
        opacity: 0.72;
      }
      #${IDS.stage} .tgp-toolbar {
        position: absolute;
        top: -24px;
        left: 50%;
        transform: translateX(-50%) translateY(4px);
        display: flex;
        gap: 3px;
        padding: 2px 4px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.92);
        border: 1px solid rgba(124, 92, 224, 0.24);
        box-shadow: 0 3px 10px rgba(0, 0, 0, 0.14);
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.15s ease, transform 0.15s ease;
        backdrop-filter: blur(8px);
      }
      #${IDS.stage}.tgp-dark .tgp-toolbar {
        background: rgba(28, 25, 42, 0.94);
        border-color: rgba(167, 139, 250, 0.30);
      }
      #${IDS.stage}:hover .tgp-toolbar,
      #${IDS.stage}.tgp-show-tools .tgp-toolbar {
        opacity: 1;
        transform: translateX(-50%) translateY(0);
        pointer-events: auto;
      }
      #${IDS.stage} .tgp-tool-btn {
        appearance: none;
        border: 0;
        background: transparent;
        color: #4c3f7a;
        width: 20px;
        height: 18px;
        border-radius: 999px;
        font-size: 11px;
        line-height: 18px;
        padding: 0;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      #${IDS.stage}.tgp-dark .tgp-tool-btn { color: #ddd6fe; }
      #${IDS.stage} .tgp-tool-btn:hover { background: rgba(139, 92, 246, 0.18); }
      #${IDS.stage} .tgp-toast {
        position: absolute;
        bottom: calc(100% + 26px);
        left: 50%;
        transform: translateX(-50%) translateY(4px);
        padding: 4px 9px;
        border-radius: 8px;
        font-size: 10.5px;
        white-space: nowrap;
        color: #f8f7ff;
        background: rgba(34, 26, 62, 0.92);
        border: 1px solid rgba(196, 181, 253, 0.35);
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.24);
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.16s, transform 0.16s;
      }
      #${IDS.stage} .tgp-toast.tgp-open {
        opacity: 1;
        transform: translateX(-50%) translateY(0);
      }
      #${IDS.stage} .tgp-bubble {
        position: absolute;
        bottom: calc(100% + 12px);
        left: 50%;
        max-width: 210px;
        padding: 6px 11px;
        border-radius: 13px;
        font-size: 12.5px;
        line-height: 1.35;
        font-weight: 700;
        text-align: center;
        white-space: pre-wrap;
        word-break: break-word;
        color: #2d1f4f;
        background: rgba(255, 255, 255, 0.96);
        border: 1.5px solid rgba(139, 92, 246, 0.48);
        box-shadow: 0 8px 22px rgba(76, 48, 138, 0.20);
        transform: translateX(-50%) translateY(6px) scale(0.75);
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.16s ease, transform 0.22s cubic-bezier(0.22, 1.35, 0.36, 1);
      }
      #${IDS.stage} .tgp-bubble::after {
        content: "";
        position: absolute;
        top: 100%;
        left: 50%;
        margin-left: -6px;
        border: 6px solid transparent;
        border-top-color: rgba(139, 92, 246, 0.48);
      }
      #${IDS.stage} .tgp-bubble::before {
        content: "";
        position: absolute;
        top: calc(100% - 1.5px);
        left: 50%;
        margin-left: -5px;
        border: 5px solid transparent;
        border-top-color: rgba(255, 255, 255, 0.96);
        z-index: 1;
      }
      #${IDS.stage}.tgp-dark .tgp-bubble {
        color: #f5f0ff;
        background: rgba(34, 28, 52, 0.96);
        border-color: rgba(196, 181, 253, 0.52);
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.42);
      }
      #${IDS.stage}.tgp-dark .tgp-bubble::after { border-top-color: rgba(196, 181, 253, 0.52); }
      #${IDS.stage}.tgp-dark .tgp-bubble::before { border-top-color: rgba(34, 28, 52, 0.96); }
      #${IDS.stage} .tgp-bubble.tgp-open {
        opacity: 1;
        transform: translateX(-50%) translateY(0) scale(1);
      }
      #${IDS.stage} .tgp-bubble.tgp-shake {
        animation: tgp-bubble-shake 0.28s ease-in-out;
      }
      @keyframes tgp-bubble-shake {
        0%, 100% { transform: translateX(-50%) translateY(0) rotate(0deg) scale(1); }
        25% { transform: translateX(calc(-50% - 3px)) translateY(-1px) rotate(-3deg) scale(1.05); }
        75% { transform: translateX(calc(-50% + 3px)) translateY(-1px) rotate(3deg) scale(1.05); }
      }
      #${IDS.panel} textarea {
        width: 100%;
        min-height: 58px;
        resize: vertical;
        padding: 6px 8px;
        border-radius: 7px;
        border: 1px solid rgba(124, 92, 224, 0.28);
        background: rgba(139, 92, 246, 0.06);
        color: inherit;
        font-family: inherit;
        font-size: 11.5px;
        line-height: 1.4;
        box-sizing: border-box;
      }
      #${IDS.stage} .tgp-mini-pill {
        display: none;
        pointer-events: auto;
        cursor: pointer;
        align-items: center;
        gap: 4px;
        padding: 4px 8px;
        border-radius: 999px;
        font-size: 10.5px;
        font-weight: 600;
        color: #4c3f7a;
        background: rgba(255, 255, 255, 0.88);
        border: 1px solid rgba(124, 92, 224, 0.32);
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.14);
        backdrop-filter: blur(8px);
      }
      #${IDS.stage}.tgp-dark .tgp-mini-pill {
        color: #e9d5ff;
        background: rgba(26, 23, 39, 0.88);
        border-color: rgba(167, 139, 250, 0.38);
      }
      #${IDS.stage}.tgp-hidden-mode .tgp-hit,
      #${IDS.stage}.tgp-hidden-mode .tgp-badge,
      #${IDS.stage}.tgp-hidden-mode .tgp-toolbar { display: none !important; }
      #${IDS.stage}.tgp-hidden-mode .tgp-mini-pill { display: inline-flex; }

      #${IDS.snapGuide} {
        position: fixed;
        z-index: 9419;
        width: 4px;
        border-radius: 999px;
        background: linear-gradient(180deg, #8b5cf6, #ec4899);
        box-shadow: 0 0 12px rgba(168, 85, 247, 0.85);
        pointer-events: none;
        display: none;
      }

      #${IDS.menu}, #${IDS.panel} {
        position: fixed;
        z-index: 9600;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
        color: #1f1b2e;
        background: rgba(255, 255, 255, 0.96);
        border: 1px solid rgba(124, 92, 224, 0.25);
        border-radius: 12px;
        box-shadow: 0 12px 32px rgba(24, 18, 48, 0.22);
        backdrop-filter: blur(14px);
      }
      #${IDS.menu}.tgp-dark, #${IDS.panel}.tgp-dark {
        color: #f3f0ff;
        background: rgba(26, 23, 38, 0.96);
        border-color: rgba(167, 139, 250, 0.28);
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.48);
      }
      #${IDS.menu} {
        min-width: 176px;
        padding: 5px;
        display: none;
      }
      #${IDS.menu}.tgp-open { display: block; }
      #${IDS.menu} .tgp-mi {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        width: 100%;
        border: 0;
        background: transparent;
        color: inherit;
        font-size: 12px;
        padding: 6px 10px;
        border-radius: 7px;
        cursor: pointer;
        text-align: left;
      }
      #${IDS.menu} .tgp-mi:hover { background: rgba(139, 92, 246, 0.14); }
      #${IDS.menu} .tgp-mi-check { color: #8b5cf6; font-weight: 700; }
      #${IDS.menu} .tgp-sep {
        height: 1px;
        margin: 4px 6px;
        background: rgba(124, 92, 224, 0.16);
      }
      #${IDS.menu} .tgp-row-btns {
        display: flex;
        gap: 4px;
        padding: 3px 6px 5px;
      }
      #${IDS.menu} .tgp-chip {
        flex: 1;
        border: 1px solid rgba(124, 92, 224, 0.24);
        background: transparent;
        color: inherit;
        font-size: 11px;
        padding: 3px 0;
        border-radius: 6px;
        cursor: pointer;
      }
      #${IDS.menu} .tgp-chip.active, #${IDS.menu} .tgp-chip:hover {
        background: rgba(139, 92, 246, 0.18);
        border-color: rgba(139, 92, 246, 0.55);
      }

      #${IDS.panel} {
        width: 292px;
        max-height: min(560px, calc(100vh - 36px));
        overflow-y: auto;
        padding: 12px 13px;
        display: none;
        font-size: 12px;
      }
      #${IDS.panel}.tgp-open { display: block; }
      #${IDS.panel} .tgp-ph {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 10px;
      }
      #${IDS.panel} .tgp-title { font-size: 13px; font-weight: 700; }
      #${IDS.panel} .tgp-close {
        border: 0;
        background: transparent;
        color: inherit;
        cursor: pointer;
        font-size: 15px;
        width: 24px;
        height: 24px;
        border-radius: 6px;
      }
      #${IDS.panel} .tgp-close:hover { background: rgba(139, 92, 246, 0.15); }
      #${IDS.panel} .tgp-field { margin-bottom: 9px; }
      #${IDS.panel} .tgp-label {
        display: flex;
        justify-content: space-between;
        font-size: 11px;
        opacity: 0.85;
        margin-bottom: 3px;
      }
      #${IDS.panel} input[type="range"] { width: 100%; accent-color: #8b5cf6; }
      #${IDS.panel} select {
        width: 100%;
        padding: 4px 6px;
        border-radius: 7px;
        border: 1px solid rgba(124, 92, 224, 0.28);
        background: rgba(139, 92, 246, 0.06);
        color: inherit;
        font-size: 11.5px;
      }
      #${IDS.panel} .tgp-grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
      #${IDS.panel} .tgp-btn {
        border: 1px solid rgba(124, 92, 224, 0.30);
        background: rgba(139, 92, 246, 0.10);
        color: inherit;
        padding: 5px 8px;
        border-radius: 7px;
        font-size: 11.5px;
        cursor: pointer;
        font-weight: 600;
      }
      #${IDS.panel} .tgp-btn:hover { background: rgba(139, 92, 246, 0.20); }
      #${IDS.panel} .tgp-btn.primary {
        background: linear-gradient(135deg, #7c3aed, #db2777);
        border-color: transparent;
        color: #fff;
      }
      #${IDS.panel} .tgp-src-note {
        font-size: 10.5px;
        opacity: 0.72;
        padding: 6px 8px;
        border-radius: 8px;
        background: rgba(139, 92, 246, 0.08);
        margin-bottom: 9px;
        line-height: 1.4;
      }
    `;
    document.head.appendChild(st);
  }

  // ===== DOM creation =====
  injectStyle();

  const stage = document.createElement('div');
  stage.id = IDS.stage;
  stage.className = 'notranslate';

  const toolbar = document.createElement('div');
  toolbar.className = 'tgp-toolbar';
  const btnFlip = document.createElement('button');
  btnFlip.className = 'tgp-tool-btn';
  btnFlip.title = '切换左/右侧吸附';
  btnFlip.textContent = '⇆';
  const btnPause = document.createElement('button');
  btnPause.className = 'tgp-tool-btn';
  btnPause.title = '暂停 / 继续';
  btnPause.textContent = '⏸';
  const btnCfg = document.createElement('button');
  btnCfg.className = 'tgp-tool-btn';
  btnCfg.title = '设置';
  btnCfg.textContent = '⚙';
  toolbar.append(btnFlip, btnPause, btnCfg);

  const toastEl = document.createElement('div');
  toastEl.className = 'tgp-toast';

  const bubbleEl = document.createElement('div');
  bubbleEl.className = 'tgp-bubble';

  const hit = document.createElement('div');
  hit.className = 'tgp-hit';
  const canvas = document.createElement('canvas');
  canvas.className = 'tgp-canvas';
  const placeholder = document.createElement('div');
  placeholder.className = 'tgp-placeholder';
  placeholder.textContent = 'GIF';
  hit.append(canvas, placeholder);

  const badge = document.createElement('div');
  badge.className = 'tgp-badge';
  badge.title = '点击查看详情，右键菜单';

  const miniPill = document.createElement('div');
  miniPill.className = 'tgp-mini-pill';
  miniPill.title = '点击展开 TPS 变速 GIF 挂件';
  miniPill.innerHTML = '<span>✦</span><span>GIF</span>';

  stage.append(toolbar, toastEl, bubbleEl, hit, badge, miniPill);
  document.body.appendChild(stage);

  const snapGuide = document.createElement('div');
  snapGuide.id = IDS.snapGuide;
  document.body.appendChild(snapGuide);

  const menuEl = document.createElement('div');
  menuEl.id = IDS.menu;
  menuEl.className = 'notranslate';
  document.body.appendChild(menuEl);

  const panelEl = document.createElement('div');
  panelEl.id = IDS.panel;
  panelEl.className = 'notranslate';
  document.body.appendChild(panelEl);

  const ctx = canvas.getContext('2d');

  // ===== Helpers =====
  function isDarkTheme() {
    const r = document.documentElement;
    if (r.classList.contains('dark') || r.getAttribute('data-agy-dark') === '1') return true;
    if (document.body && document.body.classList.contains('theme-dark')) return true;
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) return true;
    return false;
  }

  function applyThemeClass() {
    const dark = isDarkTheme();
    stage.classList.toggle('tgp-dark', dark);
    menuEl.classList.toggle('tgp-dark', dark);
    panelEl.classList.toggle('tgp-dark', dark);
  }

  function showToast(text, ms = 2200) {
    toastEl.textContent = text;
    toastEl.classList.add('tgp-open');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('tgp-open'), ms);
  }

  function showSpeechBubble(text, ms = 2600, shake = false) {
    bubbleEl.textContent = text;
    toastEl.classList.remove('tgp-open');
    bubbleEl.classList.add('tgp-open');
    if (shake) {
      bubbleEl.classList.remove('tgp-shake');
      void bubbleEl.offsetWidth;
      bubbleEl.classList.add('tgp-shake');
    }
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(() => {
      bubbleEl.classList.remove('tgp-open', 'tgp-shake');
    }, ms);
  }

  function pickPokeLine() {
    const lines = getPokeLines();
    if (lines.length === 1) return lines[0];
    const nextIdx = (lastPokeLineIdx + 1) % lines.length;
    lastPokeLineIdx = nextIdx;
    return lines[nextIdx];
  }

  function triggerIdlePoke(forceDemo = false) {
    const now = Date.now();
    if (forceDemo) {
      idlePokeCount = Math.max(2, idlePokeCount + 1);
    } else if (now - lastPokeAt <= 1500) {
      idlePokeCount += 1;
    } else {
      idlePokeCount = 1;
    }
    lastPokeAt = now;

    hit.classList.remove('tgp-bounce');
    void hit.offsetWidth;
    hit.classList.add('tgp-bounce');

    if (idlePokeCount < 2) {
      return false;
    }

    pokeBoost = Math.min(7.5, 1.8 + (idlePokeCount - 2) * 1.35);
    if (cfg.pokeSpinEnabled) {
      spinVel = Math.min(1080, 240 + (idlePokeCount - 2) * 190);
    }
    showSpeechBubble(pickPokeLine(), 2600, idlePokeCount >= 3);
    recomputeSpeed();
    ensureRafRunning();
    return true;
  }

  function persistLocalCfg() {
    try { localStorage.setItem(CFG_STORE_KEY, JSON.stringify(cfg)); } catch (_) {}
  }

  async function saveConfigPatch(patch) {
    cfg = sanitizeCfg({ ...cfg, ...patch }, cfg);
    persistLocalCfg();
    recomputeSpeed();
    applyStageAppearance();
    scheduleLayout();
    try {
      let data = null;
      if (ipcRenderer) {
        data = await ipcRenderer.invoke('tps-gif:save-config', patch);
      } else {
        const controller = new AbortController();
        const t = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
        const res = await fetch(`${BRIDGE_BASE}/api/config`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
          signal: controller.signal,
        });
        clearTimeout(t);
        if (res.ok) data = await res.json();
      }
      if (data && data.config) {
        cfg = sanitizeCfg(data.config, cfg);
        persistLocalCfg();
      }
    } catch (_) {}
  }

  function isVisibleEl(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function findComposer() {
    const list = document.querySelectorAll('.surface-composer, [data-testid="agent-input-box"]');
    for (let i = 0; i < list.length; i++) {
      const el = list[i];
      if (!isVisibleEl(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width >= 180 && r.height >= 20 && r.top >= 60) return el;
    }
    return null;
  }

  function findColumnRect(composer) {
    const col = composer && composer.closest
      ? (composer.closest('[data-testid="conversation-view"]') || composer.closest('main'))
      : null;
    if (col && isVisibleEl(col)) return col.getBoundingClientRect();
    return { left: 0, right: window.innerWidth, top: 0, bottom: window.innerHeight, width: window.innerWidth, height: window.innerHeight };
  }

  function detectConvId() {
    const hrefMatch = `${location.pathname}${location.search}${location.hash}`.match(UUID_RE);
    if (hrefMatch) return hrefMatch[0].toLowerCase();
    const view = document.querySelector('[data-testid="conversation-view"][data-conversation-id], [data-conversation-id]');
    if (view) {
      const attr = view.getAttribute('data-conversation-id') || '';
      const m = attr.match(UUID_RE);
      if (m) return m[0].toLowerCase();
    }
    return '';
  }

  function detectDomBusy() {
    if (document.querySelector(
      'button[data-testid="input-stop-button"], [data-testid="running-items-card"], .surface-composer button[aria-label*="停止"], .surface-composer button[aria-label*="Stop"], .surface-composer button[aria-label*="Cancel"], .surface-composer button[aria-label*="取消"]'
    )) {
      return true;
    }
    const spins = document.querySelectorAll('main [class*="animate-spin"], main [class*="animate-pulse"]');
    for (let i = 0; i < spins.length; i++) {
      const el = spins[i];
      if (!el.closest(`#${IDS.stage}, #hakimi-muse-stage, #agy-pulse-drawer, #agy-codex-ctx-popover`)) return true;
    }
    return false;
  }

  function detectDomNekoTps() {
    const nodes = document.querySelectorAll('#gn-stats, .gn-stats, [id*="neko"] .gn-mono');
    for (let i = 0; i < nodes.length; i++) {
      const t = nodes[i].textContent || '';
      const m = t.match(/(\d+(?:\.\d+)?)\s*tok\/s/i);
      if (m) return parseFloat(m[1]);
    }
    return 0;
  }

  function recomputeSpeed() {
    if (manualPaused) {
      targetSpeed = 0;
    } else if (simEnabled) {
      targetSpeed = calcTargetSpeed(cfg, simTps, true);
    } else {
      const base = calcTargetSpeed(cfg, telemetry.tokPerSec, telemetry.isWorking);
      targetSpeed = telemetry.isWorking ? base : Math.min(10, round2(base + pokeBoost));
    }
    updateBadge();
    ensureRafRunning();
  }

  function updateBadge() {
    badge.style.display = cfg.showBadge ? 'inline-block' : 'none';
    const effTps = simEnabled ? simTps : telemetry.tokPerSec;
    const isWork = simEnabled ? true : telemetry.isWorking;
    const spdStr = `${(manualPaused ? 0 : targetSpeed).toFixed(targetSpeed >= 1 ? 1 : 2)}×`;
    badge.classList.remove('tgp-fast', 'tgp-turbo', 'tgp-paused');

    if (manualPaused) {
      badge.textContent = '已暂停';
      badge.classList.add('tgp-paused');
    } else if (simEnabled) {
      badge.textContent = `模拟 ${Math.round(effTps)} t/s · ${spdStr}`;
      if (targetSpeed >= 3.2) badge.classList.add('tgp-turbo');
      else if (targetSpeed >= 1.8) badge.classList.add('tgp-fast');
    } else if (isWork) {
      const tpsTxt = effTps > 0 ? `${Math.round(effTps)} t/s` : '思考中';
      badge.textContent = `${tpsTxt} · ${spdStr}`;
      if (targetSpeed >= 3.2) badge.classList.add('tgp-turbo');
      else if (targetSpeed >= 1.8) badge.classList.add('tgp-fast');
    } else if (pokeBoost > 0.2) {
      badge.textContent = `晕啦 · ${spdStr}`;
      if (targetSpeed >= 3.2) badge.classList.add('tgp-turbo');
      else badge.classList.add('tgp-fast');
    } else {
      const label = cfg.idleMode === 'pause' ? '暂停' : cfg.idleMode === 'normal' ? '原速' : '待机';
      badge.textContent = `${label} · ${spdStr}`;
    }
    btnPause.textContent = manualPaused ? '▶' : '⏸';
  }

  function applyStageAppearance() {
    stage.classList.toggle('tgp-hidden-mode', !cfg.enabled);
    stage.style.opacity = String(cfg.opacity);
    applyThemeClass();
    updateBadge();
  }

  function observeLayoutTargets(composer) {
    if (typeof ResizeObserver === 'undefined') return;
    const col = composer && composer.closest
      ? (composer.closest('[data-testid="conversation-view"]') || composer.closest('main'))
      : null;
    if (composer !== observedComposer) {
      if (composerObs) composerObs.disconnect();
      observedComposer = composer;
      if (composer) {
        composerObs = new ResizeObserver(() => scheduleLayout());
        composerObs.observe(composer);
      }
    }
    if (col !== observedColumn) {
      if (columnObs) columnObs.disconnect();
      observedColumn = col;
      if (col) {
        columnObs = new ResizeObserver(() => scheduleLayout());
        columnObs.observe(col);
      }
    }
  }

  function layoutStage() {
    layoutRaf = 0;
    if (disposed) return;
    applyThemeClass();

    const composer = findComposer();
    if (!composer) {
      stage.classList.remove('tgp-visible');
      snapGuide.style.display = 'none';
      return;
    }
    observeLayoutTargets(composer);

    const cr = composer.getBoundingClientRect();
    const pr = findColumnRect(composer);
    const activeSide = dragPreviewSide || cfg.side;

    if (!cfg.enabled) {
      const pillBottom = Math.round(clamp(window.innerHeight - cr.bottom + 8, 12, window.innerHeight - 38, 12));
      let pillLeft;
      if (activeSide === 'right') {
        pillLeft = Math.min(pr.right - 56, cr.right + 6);
        if (pillLeft + 52 > pr.right) pillLeft = cr.right - 54;
      } else {
        pillLeft = Math.max(pr.left + 4, cr.left - 54);
      }
      stage.style.left = `${Math.round(pillLeft)}px`;
      stage.style.bottom = `${pillBottom}px`;
      stage.classList.add('tgp-visible');
      return;
    }

    const gap = cfg.gapPx;
    const badgeH = cfg.showBadge ? 22 : 0;
    // Keep exact configured size uniform across all windows/panes; only cap against viewport bounds.
    const maxViewportSize = Math.max(56, Math.min(window.innerWidth - 16, window.innerHeight - badgeH - 28));
    const renderSize = Math.round(Math.min(cfg.sizePx, maxViewportSize));
    const effectiveFlip = getEffectiveFlipX();
    const pad = (decodedGif && decodedGif.pad) || { leftRatio: 0, rightRatio: 0, bottomRatio: 0 };

    let dw = renderSize;
    let dh = renderSize;
    let dx = 0;
    if (decodedGif && decodedGif.width > 0 && decodedGif.height > 0) {
      const sc = Math.min(renderSize / decodedGif.width, renderSize / decodedGif.height);
      dw = decodedGif.width * sc;
      dh = decodedGif.height * sc;
      dx = (renderSize - dw) / 2;
    }
    // Trim the facing side's transparent GIF margin so visible pixels hug the dialog box border.
    const facingPadPx = activeSide === 'right'
      ? (effectiveFlip ? dw * pad.rightRatio : dw * pad.leftRatio)
      : (effectiveFlip ? dw * pad.leftRatio : dw * pad.rightRatio);
    const bottomTrimPx = dh * pad.bottomRatio;

    const outerSpace = activeSide === 'right'
      ? (pr.right - cr.right - 6)
      : (cr.left - pr.left - 6);
    const hasOuterRoom = outerSpace >= renderSize * 0.55 + Math.max(0, gap);

    let left;
    let bottom;
    if (hasOuterRoom) {
      left = activeSide === 'right'
        ? (cr.right + gap - dx - facingPadPx)
        : (cr.left - renderSize - gap + dx + facingPadPx);
      bottom = window.innerHeight - cr.bottom + cfg.offsetYPx - bottomTrimPx;
    } else {
      // Narrow split pane: keep the exact same cfg.sizePx and lift above the composer edge instead of shrinking.
      left = activeSide === 'right'
        ? Math.max(pr.left + 8, cr.right - renderSize + dx + facingPadPx)
        : Math.min(pr.right - renderSize - 8, cr.left - dx - facingPadPx);
      bottom = window.innerHeight - cr.top + 6 + cfg.offsetYPx - bottomTrimPx;
    }

    left = Math.round(clamp(left, 4, Math.max(4, window.innerWidth - renderSize - 4), 4));
    bottom = Math.round(clamp(bottom, 10, Math.max(10, window.innerHeight - renderSize - badgeH - 12), 10));

    currentRenderSize = renderSize;
    hit.style.width = `${renderSize}px`;
    hit.style.height = `${renderSize}px`;
    canvas.style.width = `${renderSize}px`;
    canvas.style.height = `${renderSize}px`;
    placeholder.style.width = `${renderSize}px`;
    placeholder.style.height = `${renderSize}px`;

    stage.style.left = `${left}px`;
    stage.style.bottom = `${bottom}px`;
    stage.classList.add('tgp-visible');

    if (decodedGif) {
      canvas.style.display = 'block';
      placeholder.style.display = 'none';
      drawCurrentFrame(true);
    } else {
      canvas.style.display = 'none';
      placeholder.style.display = 'flex';
    }
  }

  function scheduleLayout() {
    if (layoutRaf || disposed) return;
    layoutRaf = requestAnimationFrame(layoutStage);
  }

  // ===== GIF rendering =====
  function pickFrameIndex(posMs) {
    if (!decodedGif || decodedGif.frames.length === 0) return 0;
    const total = decodedGif.totalMs || 1;
    let t = ((posMs % total) + total) % total;
    for (let i = 0; i < decodedGif.frames.length; i++) {
      t -= decodedGif.frames[i].delayMs;
      if (t < 0) return i;
    }
    return decodedGif.frames.length - 1;
  }

  function getEffectiveFlipX() {
    const activeSide = dragPreviewSide || cfg.side;
    return Boolean(cfg.flipX) !== Boolean(cfg.autoFlipLeft && activeSide === 'left');
  }

  function drawCurrentFrame(force = false) {
    if (!decodedGif || !ctx) return;
    const idx = pickFrameIndex(cycleMs);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetPx = Math.max(32, Math.round(currentRenderSize * dpr));
    const effectiveFlip = getEffectiveFlipX();
    const drawKey = `${idx}|${targetPx}|${effectiveFlip ? 1 : 0}|${lastLoadedGifVersion}`;
    if (!force && drawKey === lastDrawnKey && idx === lastFrameIdx) return;

    if (canvas.width !== targetPx || canvas.height !== targetPx) {
      canvas.width = targetPx;
      canvas.height = targetPx;
    }
    ctx.clearRect(0, 0, targetPx, targetPx);

    const frame = decodedGif.frames[idx];
    const scale = Math.min(targetPx / decodedGif.width, targetPx / decodedGif.height);
    const dw = decodedGif.width * scale;
    const dh = decodedGif.height * scale;
    const dx = (targetPx - dw) / 2;
    const dy = targetPx - dh; // bottom-align feet cleanly with dialog edge

    ctx.save();
    if (effectiveFlip) {
      ctx.translate(targetPx, 0);
      ctx.scale(-1, 1);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(frame.canvas, dx, dy, dw, dh);
    ctx.restore();

    lastFrameIdx = idx;
    lastDrawnKey = drawKey;
  }

  function tick(now) {
    rafId = 0;
    if (disposed || document.hidden || !cfg.enabled || !decodedGif) {
      lastRafTs = 0;
      return;
    }
    if (!lastRafTs) lastRafTs = now;
    const dt = Math.min(80, Math.max(0, now - lastRafTs));
    lastRafTs = now;

    // Decay idle poke boost & spin gracefully after 1.3s without clicks
    const sincePoke = Date.now() - lastPokeAt;
    if (telemetry.isWorking || simEnabled || manualPaused) {
      if (pokeBoost > 0 || spinVel > 0) {
        pokeBoost = Math.max(0, pokeBoost - dt * 0.008);
        spinVel = Math.max(0, spinVel - dt * 1.2);
        if (pokeBoost === 0) idlePokeCount = 0;
        recomputeSpeed();
      }
    } else if (sincePoke > 1300) {
      if (pokeBoost > 0) {
        const nextBoost = pokeBoost * Math.pow(0.18, dt / 1000);
        pokeBoost = nextBoost < 0.05 ? 0 : nextBoost;
        if (pokeBoost === 0) idlePokeCount = 0;
        const base = calcTargetSpeed(cfg, telemetry.tokPerSec, false);
        targetSpeed = Math.min(10, round2(base + pokeBoost));
        updateBadge();
      }
      if (spinVel > 0) {
        spinVel *= Math.pow(0.22, dt / 1000);
        if (spinVel < 8) spinVel = 0;
      }
    }

    // Smooth canvas rotation and upright snap when spin slows to rest
    if (spinVel > 0.1) {
      spinAngle = (spinAngle + (spinVel * dt) / 1000) % 360;
      canvas.style.transform = `rotate(${spinAngle.toFixed(1)}deg)`;
    } else if (spinAngle !== 0) {
      const rem = spinAngle > 180 ? spinAngle - 360 : spinAngle;
      const step = rem * Math.min(1, dt * 0.012);
      const nextRem = rem - step;
      if (Math.abs(nextRem) < 0.6) {
        spinAngle = 0;
        canvas.style.transform = '';
      } else {
        spinAngle = (nextRem + 360) % 360;
        canvas.style.transform = `rotate(${spinAngle.toFixed(1)}deg)`;
      }
    }

    const diff = targetSpeed - currentSpeed;
    currentSpeed += diff * cfg.smoothing;
    if (targetSpeed === 0 && Math.abs(currentSpeed) < 0.015) currentSpeed = 0;
    else if (Math.abs(diff) < 0.005) currentSpeed = targetSpeed;

    if (currentSpeed > 0.001) {
      cycleMs = (cycleMs + dt * currentSpeed) % (decodedGif.totalMs || 1);
      drawCurrentFrame(false);
    } else if (lastFrameIdx < 0) {
      drawCurrentFrame(true);
    }

    if (currentSpeed > 0.001 || targetSpeed > 0.001 || spinVel > 0.1 || spinAngle !== 0 || pokeBoost > 0) {
      rafId = requestAnimationFrame(tick);
    } else {
      lastRafTs = 0;
    }
  }

  function ensureRafRunning() {
    if (disposed || rafId || document.hidden || !cfg.enabled || !decodedGif) return;
    if (currentSpeed > 0.001 || targetSpeed > 0.001 || lastFrameIdx < 0 || spinVel > 0.1 || spinAngle !== 0 || pokeBoost > 0) {
      lastRafTs = 0;
      rafId = requestAnimationFrame(tick);
    }
  }

  async function loadGifFromBridge(version) {
    if (gifLoading) return;
    gifLoading = true;
    try {
      let buf = null;
      if (ipcRenderer) {
        const res = await ipcRenderer.invoke('tps-gif:get-gif');
        if (!res || !res.ok || !res.bytes) throw new Error((res && res.error) || 'ipc_gif_missing');
        const u8 = res.bytes instanceof Uint8Array ? res.bytes : new Uint8Array(res.bytes);
        buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
      } else {
        const controller = new AbortController();
        const t = setTimeout(() => controller.abort(), 5000);
        const url = `${BRIDGE_BASE}/api/gif?v=${encodeURIComponent(String(version || 1))}`;
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(t);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        buf = await res.arrayBuffer();
      }
      const nextDecoded = await decodeGif(buf);
      if (disposed) return;
      decodedGif = nextDecoded;
      lastLoadedGifVersion = version || 1;
      lastLoadedSkin = cfg.skin || 'gemini';
      lastFrameIdx = -1;
      lastDrawnKey = '';
      cycleMs = 0;
      scheduleLayout();
      ensureRafRunning();
    } catch (_) {
      // retry on next poll
    } finally {
      gifLoading = false;
    }
  }

  // ===== Multi-layer TPS polling =====
  function applyFallbackTelemetry() {
    const busy = detectDomBusy();
    const m = window.__agyLastTelemetry && window.__agyLastTelemetry.metrics;
    const pulseTps = m ? Number(m.latestStepTokPerSec || m.avgTokPerSec || 0) : 0;
    const nekoDomTps = detectDomNekoTps();
    if (nekoDomTps > 0) {
      telemetry = {
        ok: true,
        source: 'neko-dom',
        tokPerSec: Math.round(nekoDomTps * 10) / 10,
        isWorking: busy,
        modelLabel: (m && m.activeModelLabel) || '',
        title: '',
        convId: detectConvId(),
      };
    } else if (pulseTps > 0) {
      telemetry = {
        ok: true,
        source: 'pulse-window',
        tokPerSec: Math.round(pulseTps * 10) / 10,
        isWorking: busy,
        modelLabel: (m && m.activeModelLabel) || '',
        title: '',
        convId: detectConvId(),
      };
    } else {
      telemetry = {
        ok: false,
        source: 'dom-only',
        tokPerSec: 0,
        isWorking: busy,
        modelLabel: '',
        title: '',
        convId: detectConvId(),
      };
    }
    recomputeSpeed();
  }

  async function pollOnce() {
    if (disposed) return;
    const convId = detectConvId();
    try {
      let data = null;
      if (ipcRenderer) {
        data = await ipcRenderer.invoke('tps-gif:get-state', convId);
      } else {
        const controller = new AbortController();
        const t = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
        const q = convId ? `?convId=${encodeURIComponent(convId)}` : '';
        const res = await fetch(`${BRIDGE_BASE}/api/state${q}`, { signal: controller.signal });
        clearTimeout(t);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        data = await res.json();
      }
      if (disposed || !data || !data.ok) return;

      bridgeOnline = true;
      if (!isDragging && data.config) {
        const nextCfg = sanitizeCfg(data.config, cfg);
        const layoutChanged =
          nextCfg.side !== cfg.side ||
          nextCfg.skin !== cfg.skin ||
          nextCfg.gapPx !== cfg.gapPx ||
          nextCfg.offsetYPx !== cfg.offsetYPx ||
          nextCfg.sizePx !== cfg.sizePx ||
          nextCfg.showBadge !== cfg.showBadge ||
          nextCfg.enabled !== cfg.enabled ||
          nextCfg.autoFlipLeft !== cfg.autoFlipLeft ||
          nextCfg.flipX !== cfg.flipX;
        cfg = nextCfg;
        persistLocalCfg();
        if (layoutChanged) {
          applyStageAppearance();
          scheduleLayout();
        } else {
          stage.style.opacity = String(cfg.opacity);
        }
      }
      if (data.upstream) upstream = data.upstream;
      if (data.telemetry) telemetry = data.telemetry;
      if (data.gif && (data.gif.version !== lastLoadedGifVersion || (data.gif.skin && data.gif.skin !== lastLoadedSkin))) {
        void loadGifFromBridge(data.gif.version);
      } else if (!decodedGif && !gifLoading) {
        void loadGifFromBridge(data.gif ? data.gif.version : 1);
      }
      recomputeSpeed();
      if (panelOpen) updatePanelLiveReadout();
    } catch (_) {
      bridgeOnline = false;
      applyFallbackTelemetry();
    }
  }

  // ===== Context menu & Settings panel =====
  function closeMenu() {
    menuOpen = false;
    menuEl.classList.remove('tgp-open');
  }

  function closePanel() {
    panelOpen = false;
    panelEl.classList.remove('tgp-open');
  }

  function openMenu(clientX, clientY) {
    closePanel();
    menuEl.innerHTML = '';
    const mkItem = (label, checked, onClick) => {
      const b = document.createElement('button');
      b.className = 'tgp-mi';
      b.innerHTML = `<span>${label}</span><span class="tgp-mi-check">${checked ? '✓' : ''}</span>`;
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        closeMenu();
        onClick();
      });
      return b;
    };
    const mkSep = () => {
      const d = document.createElement('div');
      d.className = 'tgp-sep';
      return d;
    };

    const skinRow = document.createElement('div');
    skinRow.className = 'tgp-row-btns';
    BUILTIN_SKINS.forEach((sk) => {
      const chip = document.createElement('button');
      chip.className = `tgp-chip${cfg.skin === sk.id ? ' active' : ''}`;
      chip.title = sk.label;
      chip.textContent = sk.short;
      chip.addEventListener('click', (e) => {
        e.stopPropagation();
        closeMenu();
        void saveConfigPatch({ skin: sk.id, gifName: sk.displayName, gifVersion: Math.max(Date.now(), (cfg.gifVersion || 0) + 1) });
      });
      skinRow.appendChild(chip);
    });

    menuEl.append(
      skinRow,
      mkSep(),
      mkItem('吸附在对话右侧', cfg.side === 'right', () => saveConfigPatch({ side: 'right' })),
      mkItem('吸附在对话左侧', cfg.side === 'left', () => saveConfigPatch({ side: 'left' })),
      mkSep(),
      mkItem('空闲：最低速度', cfg.idleMode === 'min', () => saveConfigPatch({ idleMode: 'min' })),
      mkItem('空闲：自定义慢速', cfg.idleMode === 'slow', () => saveConfigPatch({ idleMode: 'slow' })),
      mkItem('空闲：暂停', cfg.idleMode === 'pause', () => saveConfigPatch({ idleMode: 'pause' })),
      mkItem('空闲：原速 1×', cfg.idleMode === 'normal', () => saveConfigPatch({ idleMode: 'normal' })),
      mkSep(),
    );

    const sizeRow = document.createElement('div');
    sizeRow.className = 'tgp-row-btns';
    [80, 116, 156, 200].forEach((sz) => {
      const chip = document.createElement('button');
      chip.className = `tgp-chip${cfg.sizePx === sz ? ' active' : ''}`;
      chip.textContent = `${sz}`;
      chip.addEventListener('click', (e) => {
        e.stopPropagation();
        closeMenu();
        saveConfigPatch({ sizePx: sz });
      });
      sizeRow.appendChild(chip);
    });
    menuEl.append(
      sizeRow,
      mkItem('吸附在左侧时自动镜像', cfg.autoFlipLeft, () => saveConfigPatch({ autoFlipLeft: !cfg.autoFlipLeft })),
      mkItem('额外水平镜像翻转', cfg.flipX, () => saveConfigPatch({ flipX: !cfg.flipX })),
      mkItem('显示速度角标', cfg.showBadge, () => saveConfigPatch({ showBadge: !cfg.showBadge })),
      mkItem('贴紧当前侧底角', false, () => saveConfigPatch({ gapPx: 0, offsetYPx: 0 })),
      mkItem('恢复默认位置', false, () => saveConfigPatch({ side: 'right', gapPx: 0, offsetYPx: 0 })),
      mkSep(),
      mkItem('打开调速设置面板…', false, () => openPanel()),
      mkItem('收起为迷你胶囊', false, () => saveConfigPatch({ enabled: false })),
    );

    menuEl.style.left = '0px';
    menuEl.style.top = '0px';
    menuEl.classList.add('tgp-open');
    const r = menuEl.getBoundingClientRect();
    const lx = Math.min(window.innerWidth - r.width - 8, Math.max(8, clientX));
    const ly = Math.min(window.innerHeight - r.height - 8, Math.max(8, clientY));
    menuEl.style.left = `${Math.round(lx)}px`;
    menuEl.style.top = `${Math.round(ly)}px`;
    menuOpen = true;
  }

  function updatePanelLiveReadout() {
    const el = panelEl.querySelector('#tgp-live-info');
    if (!el) return;
    const eff = simEnabled ? simTps : telemetry.tokPerSec;
    const mode = simEnabled ? '模拟预览' : (telemetry.isWorking ? '工作中' : '空闲');
    const src = bridgeOnline ? telemetry.source : `${telemetry.source} (离线回退)`;
    el.textContent = `${mode} · ${eff.toFixed(1)} tok/s → ${targetSpeed.toFixed(2)}× · 来源: ${src}`;
  }

  function openPanel() {
    closeMenu();
    panelEl.innerHTML = `
      <div class="tgp-ph">
        <span class="tgp-title">TPS 变速 GIF 设置</span>
        <button class="tgp-close" id="tgp-p-close" title="关闭">×</button>
      </div>
      <div class="tgp-src-note" id="tgp-live-info">读取中…</div>
      <div class="tgp-field">
        <div class="tgp-label"><span>模拟测速预览</span><span id="tgp-sim-val">${simEnabled ? simTps + ' t/s' : '关'}</span></div>
        <div style="display:flex;align-items:center;gap:6px;">
          <input type="checkbox" id="tgp-sim-on" ${simEnabled ? 'checked' : ''} />
          <input type="range" id="tgp-sim-rng" min="0" max="400" step="5" value="${simTps}" />
        </div>
      </div>
      <div class="tgp-field">
        <div class="tgp-label"><span>角色皮肤</span><span id="tgp-skin-cur">${cfg.skin === 'custom' ? '自定义 GIF' : (BUILTIN_SKINS.find((s) => s.id === cfg.skin)?.label || 'Gemini 猫娘')}</span></div>
        <select id="tgp-skin">
          ${BUILTIN_SKINS.map((s) => `<option value="${s.id}" ${cfg.skin === s.id ? 'selected' : ''}>${s.label}</option>`).join('')}
          ${cfg.skin === 'custom' ? '<option value="custom" selected>自定义 GIF</option>' : ''}
        </select>
      </div>
      <div class="tgp-grid2">
        <div class="tgp-field">
          <div class="tgp-label"><span>吸附侧</span></div>
          <select id="tgp-side">
            <option value="right" ${cfg.side === 'right' ? 'selected' : ''}>对话框右侧</option>
            <option value="left" ${cfg.side === 'left' ? 'selected' : ''}>对话框左侧</option>
          </select>
        </div>
        <div class="tgp-field">
          <div class="tgp-label"><span>空闲模式</span></div>
          <select id="tgp-idle">
            <option value="min" ${cfg.idleMode === 'min' ? 'selected' : ''}>最低速度</option>
            <option value="slow" ${cfg.idleMode === 'slow' ? 'selected' : ''}>自定义慢速</option>
            <option value="pause" ${cfg.idleMode === 'pause' ? 'selected' : ''}>暂停</option>
            <option value="normal" ${cfg.idleMode === 'normal' ? 'selected' : ''}>原速 1×</option>
          </select>
        </div>
      </div>
      <div class="tgp-grid2">
        <div class="tgp-field">
          <div class="tgp-label"><span>加速曲线</span></div>
          <select id="tgp-curve">
            <option value="sqrt" ${cfg.curve === 'sqrt' ? 'selected' : ''}>平方根 (推荐)</option>
            <option value="linear" ${cfg.curve === 'linear' ? 'selected' : ''}>线性</option>
            <option value="log" ${cfg.curve === 'log' ? 'selected' : ''}>对数</option>
            <option value="quad" ${cfg.curve === 'quad' ? 'selected' : ''}>平方</option>
          </select>
        </div>
        <div class="tgp-field">
          <div class="tgp-label"><span>数据源</span></div>
          <select id="tgp-source">
            <option value="builtin" ${cfg.source === 'builtin' ? 'selected' : ''}>内置独立 LS (推荐)</option>
            <option value="auto" ${cfg.source === 'auto' ? 'selected' : ''}>自动 (内置优先)</option>
            <option value="neko" ${cfg.source === 'neko' ? 'selected' : ''}>neko-cockpit</option>
            <option value="pulse" ${cfg.source === 'pulse' ? 'selected' : ''}>gemini-pulse</option>
          </select>
        </div>
      </div>
      <div class="tgp-field">
        <div class="tgp-label"><span>尺寸</span><span id="tgp-sz-v">${cfg.sizePx}px</span></div>
        <input type="range" id="tgp-size" min="56" max="260" step="2" value="${cfg.sizePx}" />
      </div>
      <div class="tgp-field">
        <div class="tgp-label"><span>最低倍率 (含默认空闲)</span><span id="tgp-min-v">${cfg.minSpeed}×</span></div>
        <input type="range" id="tgp-min" min="0.1" max="2.0" step="0.05" value="${cfg.minSpeed}" />
      </div>
      <div class="tgp-field">
        <div class="tgp-label"><span>最高倍率</span><span id="tgp-max-v">${cfg.maxSpeed}×</span></div>
        <input type="range" id="tgp-max" min="1.0" max="8.0" step="0.1" value="${cfg.maxSpeed}" />
      </div>
      <div class="tgp-grid2">
        <div class="tgp-field">
          <div class="tgp-label"><span>起始 TPS</span><span id="tgp-fl-v">${cfg.tpsFloor}</span></div>
          <input type="range" id="tgp-floor" min="0" max="200" step="5" value="${cfg.tpsFloor}" />
        </div>
        <div class="tgp-field">
          <div class="tgp-label"><span>满速 TPS</span><span id="tgp-cl-v">${cfg.tpsCeiling}</span></div>
          <input type="range" id="tgp-ceil" min="40" max="600" step="10" value="${cfg.tpsCeiling}" />
        </div>
      </div>
      <div class="tgp-field">
        <div class="tgp-label"><span>透明度</span><span id="tgp-op-v">${Math.round(cfg.opacity * 100)}%</span></div>
        <input type="range" id="tgp-opacity" min="0.25" max="1.0" step="0.05" value="${cfg.opacity}" />
      </div>
      <div class="tgp-field">
        <div class="tgp-label"><span>待机连击气泡台词（每行一条）</span></div>
        <textarea id="tgp-poke-text" placeholder="干嘛。。。">${String(cfg.pokeText || '干嘛。。。').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</textarea>
        <div style="display:flex;align-items:center;justify-content:space-between;margin-top:5px;gap:6px;">
          <label style="display:flex;align-items:center;gap:4px;font-size:11px;cursor:pointer;">
            <input type="checkbox" id="tgp-poke-spin" ${cfg.pokeSpinEnabled ? 'checked' : ''} /> 连击加速旋转
          </label>
          <div style="display:flex;gap:4px;">
            <button class="tgp-btn" id="tgp-poke-demo" type="button">试戳一下</button>
            <button class="tgp-btn" id="tgp-poke-save" type="button">保存台词</button>
          </div>
        </div>
      </div>
      <div class="tgp-grid2" style="margin-top:6px;">
        <button class="tgp-btn primary" id="tgp-pick-gif">更换 GIF…</button>
        <button class="tgp-btn" id="tgp-reset-gif">恢复默认 GIF</button>
      </div>
      <input type="file" id="tgp-file-inp" accept="image/gif,.gif" style="display:none;" />
    `;

    const bind = (sel, evt, fn) => {
      const node = panelEl.querySelector(sel);
      if (node) node.addEventListener(evt, fn);
    };

    bind('#tgp-p-close', 'click', closePanel);
    bind('#tgp-sim-on', 'change', (e) => {
      simEnabled = e.target.checked;
      panelEl.querySelector('#tgp-sim-val').textContent = simEnabled ? `${simTps} t/s` : '关';
      recomputeSpeed();
      updatePanelLiveReadout();
    });
    bind('#tgp-sim-rng', 'input', (e) => {
      simTps = Number(e.target.value);
      if (!simEnabled) {
        simEnabled = true;
        panelEl.querySelector('#tgp-sim-on').checked = true;
      }
      panelEl.querySelector('#tgp-sim-val').textContent = `${simTps} t/s`;
      recomputeSpeed();
      updatePanelLiveReadout();
    });
    bind('#tgp-skin', 'change', (e) => {
      const val = e.target.value;
      if (val === 'custom') return;
      const sk = BUILTIN_SKINS.find((s) => s.id === val) || BUILTIN_SKINS[0];
      const lbl = panelEl.querySelector('#tgp-skin-cur');
      if (lbl) lbl.textContent = sk.label;
      void saveConfigPatch({ skin: sk.id, gifName: sk.displayName, gifVersion: Math.max(Date.now(), (cfg.gifVersion || 0) + 1) });
    });
    bind('#tgp-side', 'change', (e) => saveConfigPatch({ side: e.target.value }));
    bind('#tgp-idle', 'change', (e) => saveConfigPatch({ idleMode: e.target.value }));
    bind('#tgp-curve', 'change', (e) => saveConfigPatch({ curve: e.target.value }));
    bind('#tgp-source', 'change', (e) => saveConfigPatch({ source: e.target.value }));
    bind('#tgp-size', 'input', (e) => {
      const v = Number(e.target.value);
      panelEl.querySelector('#tgp-sz-v').textContent = `${v}px`;
      void saveConfigPatch({ sizePx: v });
    });
    bind('#tgp-min', 'input', (e) => {
      const v = Number(e.target.value);
      panelEl.querySelector('#tgp-min-v').textContent = `${v}×`;
      void saveConfigPatch({ minSpeed: v });
    });
    bind('#tgp-max', 'input', (e) => {
      const v = Number(e.target.value);
      panelEl.querySelector('#tgp-max-v').textContent = `${v}×`;
      void saveConfigPatch({ maxSpeed: v });
    });
    bind('#tgp-floor', 'input', (e) => {
      const v = Number(e.target.value);
      panelEl.querySelector('#tgp-fl-v').textContent = `${v}`;
      void saveConfigPatch({ tpsFloor: v });
    });
    bind('#tgp-ceil', 'input', (e) => {
      const v = Number(e.target.value);
      panelEl.querySelector('#tgp-cl-v').textContent = `${v}`;
      void saveConfigPatch({ tpsCeiling: v });
    });
    bind('#tgp-opacity', 'input', (e) => {
      const v = Number(e.target.value);
      panelEl.querySelector('#tgp-op-v').textContent = `${Math.round(v * 100)}%`;
      void saveConfigPatch({ opacity: v });
    });
    bind('#tgp-poke-spin', 'change', (e) => void saveConfigPatch({ pokeSpinEnabled: e.target.checked }));
    const commitPokeText = async () => {
      const inp = panelEl.querySelector('#tgp-poke-text');
      if (!inp) return;
      const cleaned = sanitizePokeText(inp.value, DEFAULT_CFG.pokeText);
      inp.value = cleaned;
      await saveConfigPatch({ pokeText: cleaned });
      showToast('已保存气泡台词', 1500);
    };
    bind('#tgp-poke-save', 'click', () => void commitPokeText());
    bind('#tgp-poke-text', 'blur', () => {
      const inp = panelEl.querySelector('#tgp-poke-text');
      if (!inp) return;
      const cleaned = sanitizePokeText(inp.value, DEFAULT_CFG.pokeText);
      if (cleaned !== cfg.pokeText) void saveConfigPatch({ pokeText: cleaned });
    });
    bind('#tgp-poke-demo', 'click', () => {
      const inp = panelEl.querySelector('#tgp-poke-text');
      if (inp) cfg.pokeText = sanitizePokeText(inp.value, DEFAULT_CFG.pokeText);
      triggerIdlePoke(true);
    });
    bind('#tgp-pick-gif', 'click', () => panelEl.querySelector('#tgp-file-inp').click());
    bind('#tgp-file-inp', 'change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          let out = null;
          if (ipcRenderer) {
            out = await ipcRenderer.invoke('tps-gif:upload-gif', { name: file.name, dataBase64: String(reader.result || '') });
          } else {
            const res = await fetch(`${BRIDGE_BASE}/api/gif`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: file.name, dataBase64: String(reader.result || '') }),
            });
            out = await res.json();
          }
          if (out && out.ok && out.gif) {
            cfg.skin = 'custom';
            cfg.gifName = out.gif.name;
            cfg.gifVersion = out.gif.version;
            await loadGifFromBridge(out.gif.version);
            showToast(`已切换 GIF: ${out.gif.name}`);
          } else {
            showToast('上传失败：请确保是有效的 GIF');
          }
        } catch (_) {
          showToast('上传失败：请确认文件有效');
        }
      };
      reader.readAsDataURL(file);
    });
    bind('#tgp-reset-gif', 'click', async () => {
      try {
        let out = null;
        if (ipcRenderer) {
          out = await ipcRenderer.invoke('tps-gif:reset-gif');
        } else {
          const res = await fetch(`${BRIDGE_BASE}/api/reset-gif`, { method: 'POST' });
          out = await res.json();
        }
        if (out && out.ok && out.gif) {
          cfg.skin = out.gif.skin || 'gemini';
          cfg.gifName = out.gif.name;
          cfg.gifVersion = out.gif.version;
          await loadGifFromBridge(out.gif.version);
          showToast('已恢复默认 Gemini 猫娘');
        }
      } catch (_) {
        showToast('恢复失败');
      }
    });

    const sr = stage.getBoundingClientRect();
    panelEl.classList.add('tgp-open');
    const pr = panelEl.getBoundingClientRect();
    let px = cfg.side === 'right' ? (sr.left - pr.width - 10) : (sr.right + 10);
    if (px < 12) px = Math.min(window.innerWidth - pr.width - 12, sr.right + 10);
    if (px + pr.width > window.innerWidth - 12) px = Math.max(12, window.innerWidth - pr.width - 12);
    const py = clamp(sr.bottom - pr.height, 14, Math.max(14, window.innerHeight - pr.height - 14), 14);
    panelEl.style.left = `${Math.round(px)}px`;
    panelEl.style.top = `${Math.round(py)}px`;
    panelOpen = true;
    updatePanelLiveReadout();
  }

  // ===== Event bindings =====
  btnFlip.addEventListener('click', (e) => {
    e.stopPropagation();
    void saveConfigPatch({ side: cfg.side === 'right' ? 'left' : 'right' });
  });
  btnPause.addEventListener('click', (e) => {
    e.stopPropagation();
    manualPaused = !manualPaused;
    recomputeSpeed();
    showToast(manualPaused ? '已手动暂停' : '已恢复跟随 TPS');
  });
  btnCfg.addEventListener('click', (e) => {
    e.stopPropagation();
    if (panelOpen) closePanel();
    else openPanel();
  });
  miniPill.addEventListener('click', (e) => {
    e.stopPropagation();
    void saveConfigPatch({ enabled: true });
    ensureRafRunning();
  });

  function showBriefReadout() {
    hit.classList.remove('tgp-bounce');
    void hit.offsetWidth;
    hit.classList.add('tgp-bounce');
    const eff = simEnabled ? simTps : telemetry.tokPerSec;
    const src = telemetry.source || 'offline';
    const statusTxt = manualPaused ? '手动暂停' : (simEnabled ? '模拟' : (telemetry.isWorking ? '工作中' : '空闲最低速'));
    showToast(`${statusTxt} · ${eff.toFixed(1)} tok/s · ${targetSpeed.toFixed(2)}× · ${src}`);
  }

  badge.addEventListener('click', (e) => {
    e.stopPropagation();
    showBriefReadout();
  });

  hit.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    openMenu(e.clientX, e.clientY);
  });
  badge.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    openMenu(e.clientX, e.clientY);
  });

  hit.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    isDragging = true;
    dragMoved = false;
    dragPreviewSide = null;
    dragStart = { x: e.clientX, y: e.clientY, offsetY: cfg.offsetYPx, side: cfg.side };
    hit.classList.add('tgp-dragging');
    try { hit.setPointerCapture(e.pointerId); } catch (_) {}
  });

  hit.addEventListener('pointermove', (e) => {
    if (!isDragging || !dragStart) return;
    const dx = e.clientX - dragStart.x;
    const dy = e.clientY - dragStart.y;
    if (Math.hypot(dx, dy) > 4) dragMoved = true;
    if (!dragMoved) return;

    const composer = findComposer();
    if (composer) {
      const cr = composer.getBoundingClientRect();
      const midX = cr.left + cr.width / 2;
      const candidateSide = e.clientX >= midX ? 'right' : 'left';
      dragPreviewSide = candidateSide;
      snapGuide.style.display = 'block';
      snapGuide.style.top = `${Math.round(cr.top + 6)}px`;
      snapGuide.style.height = `${Math.round(Math.max(24, cr.height - 12))}px`;
      snapGuide.style.left = `${Math.round(candidateSide === 'right' ? cr.right + 2 : cr.left - 6)}px`;
    }
    const rawOffset = Math.round(clamp(dragStart.offsetY - dy, -200, 400, 0));
    cfg.offsetYPx = Math.abs(rawOffset) <= 18 ? 0 : rawOffset;
    scheduleLayout();
  });

  const endDrag = () => {
    if (!isDragging) return;
    isDragging = false;
    hit.classList.remove('tgp-dragging');
    snapGuide.style.display = 'none';
    const moved = dragMoved;
    const nextSide = dragPreviewSide || cfg.side;
    dragPreviewSide = null;
    dragStart = null;
    if (!moved) {
      const isIdle = !manualPaused && !simEnabled && !telemetry.isWorking;
      if (isIdle && triggerIdlePoke(false)) {
        return;
      }
      showBriefReadout();
    } else {
      void saveConfigPatch({ side: nextSide, offsetYPx: cfg.offsetYPx });
      showToast(nextSide === 'right' ? '已吸附到对话右侧' : '已吸附到对话左侧', 1500);
    }
  };
  hit.addEventListener('pointerup', endDrag);
  hit.addEventListener('pointercancel', endDrag);

  const onDocClick = (e) => {
    if (menuOpen && !menuEl.contains(e.target)) closeMenu();
    if (panelOpen && !panelEl.contains(e.target) && !btnCfg.contains(e.target)) closePanel();
  };
  const onDocKey = (e) => {
    if (e.key === 'Escape') { closeMenu(); closePanel(); }
  };
  const onResize = () => scheduleLayout();
  const onVisibility = () => {
    if (!document.hidden) {
      ensureRafRunning();
      void pollOnce();
    }
  };
  const onFocus = () => {
    if (!document.hidden) void pollOnce();
  };

  document.addEventListener('pointerdown', onDocClick);
  document.addEventListener('keydown', onDocKey);
  window.addEventListener('resize', onResize);
  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onVisibility);

  mutObs = new MutationObserver((records) => {
    for (let i = 0; i < records.length; i++) {
      const t = records[i].target;
      if (t && t.closest && t.closest(`#${IDS.stage}, #${IDS.menu}, #${IDS.panel}, #${IDS.snapGuide}`)) {
        continue;
      }
      scheduleLayout();
      break;
    }
  });
  mutObs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-agy-dark', 'style'] });

  // ===== Boot =====
  applyStageAppearance();
  layoutStage();
  void loadGifFromBridge(cfg.gifVersion || 1);
  void pollOnce();
  pollTimer = setInterval(() => {
    if (!document.hidden) void pollOnce();
  }, POLL_MS);

  window[CLEANUP_KEY] = () => {
    disposed = true;
    clearInterval(pollTimer);
    clearTimeout(toastTimer);
    clearTimeout(bubbleTimer);
    if (rafId) cancelAnimationFrame(rafId);
    if (layoutRaf) cancelAnimationFrame(layoutRaf);
    if (composerObs) composerObs.disconnect();
    if (columnObs) columnObs.disconnect();
    if (mutObs) mutObs.disconnect();
    document.removeEventListener('pointerdown', onDocClick);
    document.removeEventListener('keydown', onDocKey);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onVisibility);
    [IDS.stage, IDS.snapGuide, IDS.menu, IDS.panel, IDS.style].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.remove();
    });
    delete window[CLEANUP_KEY];
  };
  });
})();
// ===== TPS_GIF_PET_PRELOAD_END =====
