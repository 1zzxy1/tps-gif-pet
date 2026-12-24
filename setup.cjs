#!/usr/bin/env node
'use strict';

// Standalone installer / ASAR patcher / uninstaller for tps-gif-pet (v2.0.0).
// Reference pattern: gemini-neko-cockpit setup.cjs (non-destructive delimited blocks,
// SHA-256 integrity validation, staged swap when Antigravity locks app.asar).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { readAsarLayout, patchAsarArchive, validateAsarCandidate } = require('./src/asar_patcher');

const REPO_ROOT = __dirname;
const PLUGIN_ID = 'tps-gif-pet';
const GEMINI_CONFIG_DIR = process.env.ANTIGRAVITY_CONFIG_DIR
  ? path.resolve(process.env.ANTIGRAVITY_CONFIG_DIR)
  : path.join(os.homedir(), '.gemini', 'config');

const PLUGIN_DEST_DIR = path.join(GEMINI_CONFIG_DIR, 'plugins', PLUGIN_ID);
const MAIN_BEGIN = '// ===== TPS_GIF_PET_MAIN_BEGIN =====';
const MAIN_END = '// ===== TPS_GIF_PET_MAIN_END =====';
const PRELOAD_BEGIN = '// ===== TPS_GIF_PET_PRELOAD_BEGIN =====';
const PRELOAD_END = '// ===== TPS_GIF_PET_PRELOAD_END =====';

function resolveNodeExecutable() {
  const execPath = process.execPath;
  if (execPath && /^node(\.exe)?$/i.test(path.basename(execPath)) && fs.existsSync(execPath)) {
    return execPath.replace(/\\/g, '/');
  }
  return 'node';
}

function resolveAntigravityResourcesDir(explicitDir) {
  if (explicitDir && fs.existsSync(path.join(explicitDir, 'app.asar'))) return explicitDir;
  const candidates = [];
  if (process.platform === 'win32') {
    const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    candidates.push(
      path.join(localApp, 'Programs', 'antigravity', 'resources'),
      path.join(localApp, 'Programs', 'Antigravity', 'resources')
    );
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Antigravity.app/Contents/Resources');
  } else {
    candidates.push(
      '/opt/Antigravity/resources',
      '/usr/share/antigravity/resources',
      path.join(os.homedir(), '.local', 'share', 'antigravity', 'resources')
    );
  }
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'app.asar'))) return dir;
  }
  return '';
}

function stripDelimited(text, begin, end) {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\r?\\n?${esc(begin)}[\\s\\S]*?${esc(end)}\\r?\\n?`, 'g');
  return String(text || '').replace(re, '\n').trimEnd();
}

function copyPluginFile(relPath, destRoot = PLUGIN_DEST_DIR) {
  const src = path.join(REPO_ROOT, relPath);
  const dst = path.join(destRoot, relPath);
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

function deployPluginFiles() {
  const nodeBin = resolveNodeExecutable();
  const files = [
    'plugin.json',
    'README.md',
    'setup.cjs',
    '双击安装挂件补丁.bat',
    '双击卸载挂件补丁.bat',
    path.join('assets', 'default.gif'),
    path.join('assets', 'logo.png'),
    path.join('assets', 'skins', 'deepseek.gif'),
    path.join('assets', 'skins', 'gpt.gif'),
    path.join('assets', 'skins', 'glm.gif'),
    path.join('assets', 'skins', 'all4.gif'),
    path.join('src', 'asar_patcher.js'),
    path.join('src', 'speed_core.js'),
    path.join('src', 'ls_telemetry.js'),
    path.join('hud', 'main_bridge.js'),
    path.join('hud', 'preload_widget.js'),
    path.join('sidecars', 'tps-gif', 'server.mjs'),
    path.join('sidecars', 'tps-gif', 'ui.html'),
  ];
  for (const rel of files) copyPluginFile(rel);

  const sidecarDestDir = path.join(PLUGIN_DEST_DIR, 'sidecars', 'tps-gif');
  fs.mkdirSync(sidecarDestDir, { recursive: true });
  const sidecarManifest = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'sidecars', 'tps-gif', 'sidecar.json'), 'utf8')
  );
  sidecarManifest.command = nodeBin;
  fs.writeFileSync(
    path.join(sidecarDestDir, 'sidecar.json'),
    JSON.stringify(sidecarManifest, null, 2) + '\n',
    'utf8'
  );

  // Remove deprecated v1 helper files from installed plugin dir if present
  for (const oldRel of ['renderer-widget.js', path.join('sidecars', 'tps-gif', 'speed.mjs')]) {
    try { fs.rmSync(path.join(PLUGIN_DEST_DIR, oldRel), { force: true }); } catch {}
  }

  return { nodeBin, pluginDir: PLUGIN_DEST_DIR, sidecarDir: sidecarDestDir };
}

function removeLegacyCustomThemeHook() {
  const rendererPath = path.join(os.homedir(), '.gemini', 'antigravity', 'custom_theme', 'app', 'renderer.js');
  if (!fs.existsSync(rendererPath)) return { found: false, removed: false };
  const raw = fs.readFileSync(rendererPath, 'utf8');
  if (!raw.includes('/* TPS-GIF-PET v1 BEGIN */')) return { found: false, removed: false };
  const cleaned = raw.replace(/\r?\n?\/\* TPS-GIF-PET v1 BEGIN \*\/[\s\S]*?\/\* TPS-GIF-PET v1 END \*\/\r?\n?/g, '\n');
  const tmpCheck = path.join(os.tmpdir(), `tgp_clean_chk_${process.pid}_${Date.now()}.js`);
  const tmpOut = `${rendererPath}.tgp.tmp`;
  try {
    fs.writeFileSync(tmpCheck, `function _chk(){\n${cleaned}\n}\n`, 'utf8');
    execFileSync(process.execPath, ['--check', tmpCheck], { stdio: 'pipe' });
    fs.writeFileSync(tmpOut, cleaned, 'utf8');
    fs.renameSync(tmpOut, rendererPath);
    return { found: true, removed: true, path: rendererPath };
  } catch (err) {
    try { fs.rmSync(tmpOut, { force: true }); } catch {}
    return { found: true, removed: false, error: err && err.message };
  } finally {
    try { fs.rmSync(tmpCheck, { force: true }); } catch {}
  }
}

function buildPatchedAsar(resourcesDir, stripOnly = false) {
  const asarPath = path.join(resourcesDir, 'app.asar');
  const stagedPath = path.join(resourcesDir, 'app.asar.tps-gif-staged');
  const bakPath = path.join(resourcesDir, 'app.asar.tps-gif.bak');

  if (!fs.existsSync(asarPath)) {
    return { ok: false, error: `app.asar not found in ${resourcesDir}` };
  }

  const mainBridge = fs.readFileSync(path.join(REPO_ROOT, 'hud', 'main_bridge.js'), 'utf8').trim();
  const preloadWidget = fs.readFileSync(path.join(REPO_ROOT, 'hud', 'preload_widget.js'), 'utf8').trim();

  const buildDir = fs.mkdtempSync(path.join(resourcesDir, '.tps-gif-build-'));
  try {
    const sourceCopy = path.join(buildDir, 'source.asar');
    fs.copyFileSync(asarPath, sourceCopy);
    if (!fs.existsSync(bakPath) && !stripOnly) {
      fs.copyFileSync(asarPath, bakPath);
    }
    const candidatePath = path.join(buildDir, 'candidate.asar');

    const modifierMap = new Map([
      [
        'dist/main.js',
        (orig) => {
          const cleaned = stripDelimited(orig, MAIN_BEGIN, MAIN_END);
          return stripOnly ? cleaned + '\n' : cleaned + '\n\n' + mainBridge + '\n';
        },
      ],
      [
        'dist/preload.js',
        (orig) => {
          const cleaned = stripDelimited(orig, PRELOAD_BEGIN, PRELOAD_END);
          return stripOnly ? cleaned + '\n' : cleaned + '\n\n' + preloadWidget + '\n';
        },
      ],
    ]);

    const modified = patchAsarArchive(sourceCopy, candidatePath, modifierMap);
    if (!modified.has('dist/main.js') || !modified.has('dist/preload.js')) {
      throw new Error('app.asar is missing dist/main.js or dist/preload.js');
    }

    const requiredMarkers = stripOnly
      ? []
      : [
          { file: 'dist/main.js', marker: MAIN_BEGIN },
          { file: 'dist/preload.js', marker: PRELOAD_BEGIN },
        ];
    validateAsarCandidate(sourceCopy, candidatePath, ['dist/main.js', 'dist/preload.js'], requiredMarkers);

    for (const [relPath, buf] of modified.entries()) {
      const checkPath = path.join(buildDir, path.basename(relPath));
      fs.writeFileSync(checkPath, buf);
      execFileSync(process.execPath, ['--check', checkPath], { stdio: 'pipe' });
    }

    fs.copyFileSync(candidatePath, stagedPath);
    return { ok: true, asarPath, stagedPath, bakPath };
  } finally {
    try { fs.rmSync(buildDir, { recursive: true, force: true }); } catch {}
  }
}

function isAntigravityRunning() {
  if (process.platform !== 'win32') return false;
  try {
    const out = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-Command', "(Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue).Count"],
      { encoding: 'utf8', timeout: 4000 }
    ).trim();
    return parseInt(out, 10) > 0;
  } catch {
    return false;
  }
}

function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {}
  }
}

function trySwapStagedAsar(asarPath, stagedPath, allowKill = false) {
  if (!fs.existsSync(stagedPath)) return { applied: false, reason: 'no_staged_asar' };
  if (allowKill && process.platform === 'win32' && isAntigravityRunning()) {
    try {
      execFileSync('taskkill.exe', ['/f', '/im', 'Antigravity.exe', '/t'], { stdio: 'ignore', timeout: 6000 });
    } catch {}
  }
  const attempts = allowKill ? 20 : 1;
  let lastErr = null;
  for (let i = 0; i < attempts; i++) {
    const tmpPrev = `${asarPath}.tgp-prev.${Date.now()}`;
    try {
      const fd = fs.openSync(asarPath, 'r+');
      fs.closeSync(fd);
      fs.copyFileSync(asarPath, tmpPrev);
      fs.copyFileSync(stagedPath, asarPath);
      fs.rmSync(stagedPath, { force: true });
      fs.rmSync(tmpPrev, { force: true });
      return { applied: true };
    } catch (err) {
      lastErr = err;
      try {
        if (fs.existsSync(tmpPrev)) {
          fs.copyFileSync(tmpPrev, asarPath);
          fs.rmSync(tmpPrev, { force: true });
        }
      } catch {}
      if (i + 1 < attempts && err && (err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES')) {
        sleepSync(200);
        continue;
      }
      break;
    }
  }
  return { applied: false, locked: true, reason: (lastErr && (lastErr.code || lastErr.message)) || 'swap_failed' };
}

function relaunchAntigravity(resourcesDir) {
  if (process.platform !== 'win32' || !resourcesDir) return;
  const exe = path.join(path.dirname(resourcesDir), 'Antigravity.exe');
  if (!fs.existsSync(exe)) return;
  try {
    const child = spawn(exe, [], { detached: true, stdio: 'ignore', windowsHide: false });
    child.unref();
  } catch {}
}

function checkStatus(resourcesDir) {
  const result = {
    pluginInstalled: fs.existsSync(path.join(PLUGIN_DEST_DIR, 'plugin.json')),
    pluginDir: PLUGIN_DEST_DIR,
    resourcesDir: resourcesDir || null,
    mainPatched: false,
    preloadPatched: false,
    stagedExists: false,
    coexistsWithNeko: false,
    coexistsWithCustomTheme: false,
    legacyCustomThemeHook: false,
  };
  const rendererPath = path.join(os.homedir(), '.gemini', 'antigravity', 'custom_theme', 'app', 'renderer.js');
  if (fs.existsSync(rendererPath)) {
    try {
      result.legacyCustomThemeHook = fs.readFileSync(rendererPath, 'utf8').includes('/* TPS-GIF-PET v1 BEGIN */');
    } catch {}
  }
  if (!resourcesDir) return result;
  const asarPath = path.join(resourcesDir, 'app.asar');
  const stagedPath = path.join(resourcesDir, 'app.asar.tps-gif-staged');
  result.stagedExists = fs.existsSync(stagedPath);
  if (fs.existsSync(asarPath)) {
    const layout = readAsarLayout(asarPath);
    const mainBuf = layout.files.get('dist/main.js')?.body;
    const preBuf = layout.files.get('dist/preload.js')?.body;
    const utilsBuf = layout.files.get('dist/utils.js')?.body;
    result.mainPatched = Boolean(mainBuf && mainBuf.includes(Buffer.from(MAIN_BEGIN, 'utf8')));
    result.preloadPatched = Boolean(preBuf && preBuf.includes(Buffer.from(PRELOAD_BEGIN, 'utf8')));
    result.coexistsWithNeko = Boolean(mainBuf && mainBuf.includes(Buffer.from('GEMINI_NEKO_HUD_BEGIN', 'utf8')));
    result.coexistsWithCustomTheme = Boolean(utilsBuf && utilsBuf.includes(Buffer.from('custom-theme-main', 'utf8')));
  }
  return result;
}

function parseArgs(argv) {
  const out = {
    check: false,
    uninstall: false,
    removeFiles: false,
    sidecarOnly: false,
    forceKill: false,
    relaunch: false,
    installDir: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--check') out.check = true;
    else if (a === '--uninstall') out.uninstall = true;
    else if (a === '--remove-files') out.removeFiles = true;
    else if (a === '--sidecar-only') out.sidecarOnly = true;
    else if (a === '--force-kill') out.forceKill = true;
    else if (a === '--relaunch') out.relaunch = true;
    else if (a === '--install-dir' && argv[i + 1]) out.installDir = argv[++i];
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const resourcesDir = resolveAntigravityResourcesDir(args.installDir);

  if (args.check) {
    console.log(JSON.stringify(checkStatus(resourcesDir), null, 2));
    return;
  }

  if (args.uninstall) {
    const legacy = removeLegacyCustomThemeHook();
    let swap = null;
    if (resourcesDir) {
      const built = buildPatchedAsar(resourcesDir, true);
      if (built.ok) {
        swap = trySwapStagedAsar(built.asarPath, built.stagedPath, args.forceKill);
        if (swap.applied && args.relaunch) relaunchAntigravity(resourcesDir);
      }
    }
    if (args.removeFiles && fs.existsSync(PLUGIN_DEST_DIR)) {
      fs.rmSync(PLUGIN_DEST_DIR, { recursive: true, force: true });
    }
    console.log(JSON.stringify({ ok: true, action: 'uninstall', legacyHookRemoved: legacy.removed, swap }, null, 2));
    return;
  }

  const deployed = deployPluginFiles();
  const legacy = removeLegacyCustomThemeHook();

  if (args.sidecarOnly) {
    console.log(JSON.stringify({ ok: true, action: 'sidecar-only', deployed, legacyHookRemoved: legacy.removed }, null, 2));
    return;
  }

  if (!resourcesDir) {
    console.log(JSON.stringify({
      ok: true,
      action: 'deploy-no-asar',
      deployed,
      legacyHookRemoved: legacy.removed,
      warning: 'Antigravity resources/app.asar not found; sidecar installed.',
    }, null, 2));
    return;
  }

  const built = buildPatchedAsar(resourcesDir, false);
  if (!built.ok) {
    console.error(JSON.stringify({ ok: false, error: built.error }, null, 2));
    process.exit(1);
  }
  const swap = trySwapStagedAsar(built.asarPath, built.stagedPath, args.forceKill);
  if (swap.applied && args.relaunch) relaunchAntigravity(resourcesDir);

  console.log(JSON.stringify({
    ok: true,
    action: swap.applied ? 'installed' : 'staged',
    deployed,
    legacyHookRemoved: legacy.removed,
    asarPath: built.asarPath,
    stagedPath: swap.applied ? null : built.stagedPath,
    swap,
    status: checkStatus(resourcesDir),
  }, null, 2));
}

main();
