import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const {
  BUILTIN_SKINS,
  DEFAULT_CONFIG,
  sanitizeConfig,
  sanitizePokeText,
  computeTargetSpeed,
} = require(path.join(ROOT, 'src', 'speed_core.js'));
const {
  fetchFromBuiltinLs,
  getAggregatedTelemetry,
  parseDurationMs,
  calcMedian,
} = require(path.join(ROOT, 'src', 'ls_telemetry.js'));
const {
  readAsarLayout,
  patchAsarArchive,
  validateAsarCandidate,
} = require(path.join(ROOT, 'src', 'asar_patcher.js'));

const ALLOWED_PLUGIN_KEYS = new Set([
  'name',
  'displayName',
  'version',
  'description',
  'logo',
  'suggestedPrompts',
  'author',
  'homepage',
  'repository',
  'disabled',
]);

function findFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

async function waitHealth(port, timeoutMs = 5000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (res.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

// 1. Manifests
const pluginJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin.json'), 'utf8'));
assert.equal(pluginJson.name, 'tps-gif-pet');
assert.equal(pluginJson.version, '2.1.0');
for (const k of Object.keys(pluginJson)) {
  assert.ok(ALLOWED_PLUGIN_KEYS.has(k), `Unexpected plugin.json field: ${k}`);
}
assert.ok(fs.existsSync(path.join(ROOT, pluginJson.logo)));
assert.equal(BUILTIN_SKINS.length, 5);
for (const sk of BUILTIN_SKINS) {
  const fp = path.join(ROOT, sk.file);
  assert.ok(fs.existsSync(fp), `skin file missing: ${sk.file}`);
  const sig = fs.readFileSync(fp).subarray(0, 6).toString('ascii');
  assert.ok(sig === 'GIF87a' || sig === 'GIF89a', `invalid GIF header for ${sk.id}: ${sig}`);
}

const sidecarJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'sidecars', 'tps-gif', 'sidecar.json'), 'utf8'));
assert.equal(sidecarJson.has_web_ui, true);
assert.equal(sidecarJson.ui_config.views[0].entrypoint, 'SIDECAR_UI_ENTRYPOINT_AUX_PANE');
console.log('[PASS] manifests valid (v2.0.0)');

// 2. Syntax checks
const jsFiles = [
  'src/asar_patcher.js',
  'src/speed_core.js',
  'src/ls_telemetry.js',
  'hud/main_bridge.js',
  'hud/preload_widget.js',
  'setup.cjs',
  'sidecars/tps-gif/server.mjs',
];
for (const rel of jsFiles) {
  execFileSync(process.execPath, ['--check', path.join(ROOT, rel)]);
}
const uiHtml = fs.readFileSync(path.join(ROOT, 'sidecars', 'tps-gif', 'ui.html'), 'utf8');
const scriptMatch = uiHtml.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(scriptMatch);
new vm.Script(scriptMatch[1], { filename: 'ui.html' });
assert.ok(uiHtml.includes('dotBuiltin') && uiHtml.includes('previewBubble') && uiHtml.includes('pokeText') && uiHtml.includes('skinBar'));
console.log('[PASS] syntax checks passed (all 7 JS/CJS/MJS files + ui.html)');

// 3. Shared speed_core & helper unit tests
assert.equal(DEFAULT_CONFIG.source, 'builtin');
assert.equal(DEFAULT_CONFIG.skin, 'gemini');
assert.equal(DEFAULT_CONFIG.gapPx, 0);
assert.equal(DEFAULT_CONFIG.idleMode, 'min');
assert.equal(DEFAULT_CONFIG.pokeText, '干嘛。。。');
assert.equal(DEFAULT_CONFIG.pokeSpinEnabled, true);
assert.equal(DEFAULT_CONFIG.autoFlipLeft, true);
assert.equal(computeTargetSpeed(DEFAULT_CONFIG, { isWorking: false, tokPerSec: 200 }), DEFAULT_CONFIG.minSpeed);
assert.equal(computeTargetSpeed({ ...DEFAULT_CONFIG, idleMode: 'pause' }, { isWorking: false, tokPerSec: 200 }), 0);
assert.equal(computeTargetSpeed({ ...DEFAULT_CONFIG, idleMode: 'slow', idleSpeed: 0.2 }, { isWorking: false, tokPerSec: 0 }), 0.2);
assert.equal(computeTargetSpeed({ ...DEFAULT_CONFIG, idleMode: 'normal' }, { isWorking: false, tokPerSec: 0 }), 1);
assert.equal(sanitizePokeText('  \n '), '干嘛。。。');
assert.equal(sanitizePokeText(' 干嘛。。。 \r\n 别戳了 '), '干嘛。。。\n别戳了');
assert.equal(sanitizePokeText(Array.from({ length: 25 }, (_, i) => `l${i}`).join('\n')).split('\n').length, 20);
assert.equal(sanitizeConfig({ gapPx: -999 }).gapPx, -40);
assert.equal(sanitizeConfig({ gapPx: 999 }).gapPx, 120);
assert.equal(Math.round(parseDurationMs('0.838209200s')), 838);
assert.equal(calcMedian([100, 300, 150]), 150);
assert.equal(calcMedian([100, 200]), 150);

for (const curve of ['sqrt', 'linear', 'log', 'quad']) {
  const cfg = sanitizeConfig({ ...DEFAULT_CONFIG, curve, minSpeed: 0.5, maxSpeed: 5.0, tpsFloor: 15, tpsCeiling: 260 });
  const vals = [0, 15, 50, 100, 180, 260, 400].map((tokPerSec) => computeTargetSpeed(cfg, { isWorking: true, tokPerSec }));
  assert.equal(vals[0], 0.5);
  assert.equal(vals[vals.length - 1], 5.0);
  for (let i = 1; i < vals.length; i++) assert.ok(vals[i] >= vals[i - 1]);
}
console.log('[PASS] speed_core & duration/median unit tests verified');

// 4. Live standalone builtin LS telemetry test (zero neko/pulse dependency)
const lsDirect = await fetchFromBuiltinLs('', 'auto');
assert.equal(lsDirect.ok, true, `expected builtin LS reachable, got: ${JSON.stringify(lsDirect)}`);
assert.equal(lsDirect.source, 'builtin');
const aggBuiltin = await getAggregatedTelemetry({ source: 'builtin', scope: 'auto' }, '');
assert.equal(aggBuiltin.telemetry.source, 'builtin');
assert.equal(aggBuiltin.upstream.neko.reachable, false, 'neko should be skipped in builtin mode');
assert.equal(aggBuiltin.upstream.pulse.reachable, false, 'pulse should be skipped in builtin mode');
console.log(`[PASS] standalone builtin LS telemetry: port=:${lsDirect.port} via=${lsDirect.via} working=${lsDirect.isWorking} tps=${lsDirect.tokPerSec} model=${lsDirect.modelLabel}`);

// 5. Real app.asar dry-run patch + coexist + strip validation (in temp dir ONLY)
const realAsar = path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Antigravity', 'resources', 'app.asar');
if (fs.existsSync(realAsar)) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tgp-asar-test-'));
  try {
    const srcCopy = path.join(tmpDir, 'src.asar');
    const patched = path.join(tmpDir, 'patched.asar');
    const stripped = path.join(tmpDir, 'stripped.asar');
    fs.copyFileSync(realAsar, srcCopy);
    const mainBridge = fs.readFileSync(path.join(ROOT, 'hud', 'main_bridge.js'), 'utf8').trim();
    const preloadWidget = fs.readFileSync(path.join(ROOT, 'hud', 'preload_widget.js'), 'utf8').trim();
    const stripRe = (s, b, e) => s.replace(new RegExp(`\\r?\\n?${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${e.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\r?\\n?`, 'g'), '\n').trimEnd();

    const mod = patchAsarArchive(srcCopy, patched, new Map([
      ['dist/main.js', (o) => stripRe(o, '// ===== TPS_GIF_PET_MAIN_BEGIN =====', '// ===== TPS_GIF_PET_MAIN_END =====') + '\n\n' + mainBridge + '\n'],
      ['dist/preload.js', (o) => stripRe(o, '// ===== TPS_GIF_PET_PRELOAD_BEGIN =====', '// ===== TPS_GIF_PET_PRELOAD_END =====') + '\n\n' + preloadWidget + '\n'],
    ]));
    validateAsarCandidate(srcCopy, patched, ['dist/main.js', 'dist/preload.js'], [
      { file: 'dist/main.js', marker: 'TPS_GIF_PET_MAIN_BEGIN' },
      { file: 'dist/preload.js', marker: 'TPS_GIF_PET_PRELOAD_BEGIN' },
    ]);
    for (const [rel, buf] of mod.entries()) {
      const ck = path.join(tmpDir, path.basename(rel));
      fs.writeFileSync(ck, buf);
      execFileSync(process.execPath, ['--check', ck], { stdio: 'pipe' });
    }
    const afterLayout = readAsarLayout(patched);
    const pMain = afterLayout.files.get('dist/main.js').body.toString('utf8');
    const pUtils = afterLayout.files.get('dist/utils.js').body.toString('utf8');
    assert.ok(pMain.includes('GEMINI_NEKO_HUD_BEGIN'), 'coexistence failed: neko marker lost');
    assert.ok(pUtils.includes('custom-theme-main'), 'coexistence failed: custom_theme marker lost');

    patchAsarArchive(patched, stripped, new Map([
      ['dist/main.js', (o) => stripRe(o, '// ===== TPS_GIF_PET_MAIN_BEGIN =====', '// ===== TPS_GIF_PET_MAIN_END =====') + '\n'],
      ['dist/preload.js', (o) => stripRe(o, '// ===== TPS_GIF_PET_PRELOAD_BEGIN =====', '// ===== TPS_GIF_PET_PRELOAD_END =====') + '\n'],
    ]));
    validateAsarCandidate(patched, stripped, ['dist/main.js', 'dist/preload.js'], []);
    const sLayout = readAsarLayout(stripped);
    const sMain = sLayout.files.get('dist/main.js').body.toString('utf8');
    assert.ok(!sMain.includes('TPS_GIF_PET_MAIN_BEGIN'), 'strip did not remove main hook');
    assert.ok(sMain.includes('GEMINI_NEKO_HUD_BEGIN'), 'strip damaged neko hook');
    console.log('[PASS] real app.asar dry-run patch, syntax, coexistence (neko + custom_theme), and strip verified');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// 6. preload_widget.js mock-DOM + mock Electron IPC test (zero HTTP fetch!)
{
  const preloadSrc = fs.readFileSync(path.join(ROOT, 'hud', 'preload_widget.js'), 'utf8');
  const nodes = new Map();
  const ipcCalls = [];
  const makeEl = (tag) => ({
    tagName: tag.toUpperCase(),
    id: '',
    className: '',
    textContent: '',
    innerHTML: '',
    style: { setProperty() {} },
    children: [],
    classList: {
      _set: new Set(),
      add(...cs) { cs.forEach((c) => this._set.add(c)); },
      remove(...cs) { cs.forEach((c) => this._set.delete(c)); },
      toggle(c, f) { if (f === undefined) { this._set.has(c) ? this._set.delete(c) : this._set.add(c); } else if (f) this._set.add(c); else this._set.delete(c); },
      contains(c) { return this._set.has(c); },
    },
    append(...xs) { this.children.push(...xs); },
    appendChild(x) { this.children.push(x); if (x.id) nodes.set(x.id, x); return x; },
    remove() { if (this.id) nodes.delete(this.id); },
    addEventListener() {},
    removeEventListener() {},
    getBoundingClientRect() { return { left: 200, top: 400, right: 900, bottom: 520, width: 700, height: 120 }; },
    getAttribute() { return ''; },
    closest() { return null; },
    contains() { return false; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getContext() {
      return { clearRect() {}, save() {}, restore() {}, translate() {}, scale() {}, drawImage() {}, imageSmoothingEnabled: true, imageSmoothingQuality: 'high' };
    },
  });
  const body = makeEl('body');
  const head = makeEl('head');
  const composer = makeEl('div');
  const sandbox = {
    window: null,
    globalThis: null,
    require: (id) => {
      if (id === 'electron') {
        return {
          ipcRenderer: {
            invoke: async (channel, arg) => {
              ipcCalls.push(channel);
              if (channel === 'tps-gif:get-state') {
                return { ok: true, config: DEFAULT_CONFIG, telemetry: { ok: true, source: 'builtin', tokPerSec: 120, isWorking: false }, upstream: {}, gif: { name: 'IMG_1430.GIF', isCustom: false, version: 1, size: 100 } };
              }
              if (channel === 'tps-gif:save-config') return { ok: true, config: { ...DEFAULT_CONFIG, ...arg } };
              if (channel === 'tps-gif:get-gif') return { ok: false, error: 'mock_skip' };
              return { ok: true };
            },
          },
        };
      }
      throw new Error('Unexpected require: ' + id);
    },
    document: {
      readyState: 'complete',
      documentElement: makeEl('html'),
      body,
      head,
      hidden: false,
      createElement: makeEl,
      getElementById: (id) => nodes.get(id) || null,
      querySelector: () => null,
      querySelectorAll: (sel) => sel.includes('surface-composer') ? [composer] : [],
      addEventListener() {},
      removeEventListener() {},
    },
    location: { pathname: '/', search: '', hash: '' },
    localStorage: { getItem: () => null, setItem() {} },
    addEventListener() {},
    removeEventListener() {},
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    AbortController,
    fetch: async () => { throw new Error('HTTP fetch MUST NOT be called when Electron IPC is present'); },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    setInterval: () => 1,
    clearInterval() {},
    setTimeout: () => 1,
    clearTimeout() {},
    devicePixelRatio: 1,
    innerWidth: 1440,
    innerHeight: 900,
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.top = sandbox;
  vm.runInNewContext(preloadSrc, sandbox, { filename: 'preload_widget.js' });
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(nodes.has('tps-gif-pet-stage'));
  assert.equal(nodes.get('tps-gif-pet-stage').style.left, '900px');
  assert.ok(preloadSrc.includes('autoFlipLeft') && preloadSrc.includes('getEffectiveFlipX') && preloadSrc.includes('computeGifPadding'));
  assert.ok(preloadSrc.includes('maxViewportSize') && !preloadSrc.includes('Math.min(desiredSize, 76)'), 'must not silently shrink widget to 76px in narrow panes');
  assert.ok(preloadSrc.includes('tgp-skin') && preloadSrc.includes('deepseek') && preloadSrc.includes('all4'), 'widget missing skin switcher');
  assert.ok(ipcCalls.includes('tps-gif:get-state'), 'preload did not call Electron IPC');
  assert.ok(ipcCalls.includes('tps-gif:get-gif'), 'preload did not fetch GIF over Electron IPC');
  sandbox.__tpsGifPetCleanup();
  assert.ok(!nodes.has('tps-gif-pet-stage'));
  console.log(`[PASS] preload_widget.js Electron IPC mode verified (calls: ${[...new Set(ipcCalls)].join(', ')})`);
}

// 7. Sidecar server.mjs ephemeral integration test (reusing shared src/* cores)
const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tps-gif-pet-v2-test-'));
const port = await findFreePort();
const child = spawn(process.execPath, [path.join(ROOT, 'sidecars', 'tps-gif', 'server.mjs')], {
  env: {
    ...process.env,
    ANTIGRAVITY_SIDECAR_WEB_PORT: String(port),
    TPS_GIF_DISABLE_BRIDGE: '1',
    TPS_GIF_DATA_DIR: tempDataDir,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

try {
  assert.ok(await waitHealth(port), 'server failed healthz');
  const defaultBuf = fs.readFileSync(path.join(ROOT, 'assets', 'default.gif'));
  const gotGif = Buffer.from(await (await fetch(`http://127.0.0.1:${port}/api/gif`)).arrayBuffer());
  assert.ok(gotGif.equals(defaultBuf));

  const state = await (await fetch(`http://127.0.0.1:${port}/api/state`)).json();
  assert.equal(state.ok, true);
  assert.equal(state.config.source, 'builtin');
  assert.equal(state.telemetry.source, 'builtin');
  assert.equal(state.config.idleMode, 'min');
  assert.equal(state.config.pokeText, '干嘛。。。');
  console.log(`[PASS] Sidecar /api/state (standalone builtin): working=${state.telemetry.isWorking} tps=${state.telemetry.tokPerSec} targetSpeed=${state.targetSpeed}x`);

  const ping = await (await fetch(`http://127.0.0.1:${port}/api/status-ping`)).json();
  assert.equal(ping.ok, true);
  assert.equal(ping.builtin.reachable, true);

  const cfgOut = await (await fetch(`http://127.0.0.1:${port}/api/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ side: 'left', pokeText: ' 干嘛啦！ \n 别戳啦 ', pokeSpinEnabled: false, sizePx: 999 }),
  })).json();
  assert.equal(cfgOut.config.side, 'left');
  assert.equal(cfgOut.config.autoFlipLeft, true);
  assert.equal(cfgOut.config.sizePx, 260);
  assert.equal(cfgOut.config.pokeText, '干嘛啦！\n别戳啦');
  assert.equal(cfgOut.config.pokeSpinEnabled, false);

  const badUpload = await fetch(`http://127.0.0.1:${port}/api/gif`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'bad.gif', dataBase64: Buffer.from('nope').toString('base64') }),
  });
  assert.equal(badUpload.status, 400);

  const fakeGif = Buffer.concat([Buffer.from('GIF89a', 'ascii'), Buffer.alloc(128, 0x33)]);
  const okUp = await (await fetch(`http://127.0.0.1:${port}/api/gif`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'custom_v2.gif', dataBase64: `data:image/gif;base64,${fakeGif.toString('base64')}` }),
  })).json();
  assert.equal(okUp.gif.isCustom, true);
  assert.equal(okUp.gif.skin, 'custom');

  // Switch through all 5 built-in skins and verify exact bytes served
  for (const sk of BUILTIN_SKINS) {
    const sw = await (await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ skin: sk.id }),
    })).json();
    assert.equal(sw.config.skin, sk.id);
    const gotSkin = Buffer.from(await (await fetch(`http://127.0.0.1:${port}/api/gif`)).arrayBuffer());
    assert.ok(gotSkin.equals(fs.readFileSync(path.join(ROOT, sk.file))), `served GIF mismatch for skin ${sk.id}`);
  }

  const reset = await (await fetch(`http://127.0.0.1:${port}/api/reset-gif`, { method: 'POST' })).json();
  assert.equal(reset.gif.isCustom, false);
  assert.equal(reset.gif.skin, 'gemini');
  console.log('[PASS] Sidecar config, all 5 built-in skins, GIF upload/reset, and builtin ping verified');
} finally {
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  fs.rmSync(tempDataDir, { recursive: true, force: true });
}

console.log('\nALL STANDALONE V2 VERIFICATIONS PASSED!');
