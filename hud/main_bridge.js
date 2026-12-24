// ===== TPS_GIF_PET_MAIN_BEGIN =====
(function () {
  try {
    const electron = require('electron');
    const ipcMain = electron && electron.ipcMain;
    if (!ipcMain || globalThis.__TPS_GIF_PET_MAIN_BRIDGE__) return;
    globalThis.__TPS_GIF_PET_MAIN_BRIDGE__ = true;

    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');

    const PLUGIN_DIR = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'tps-gif-pet');
    const APP_DATA_DIR = (process.env.ANTIGRAVITY_APP_DATA_DIR || '').trim() || path.join(os.homedir(), '.gemini', 'antigravity');
    const DATA_DIR = path.join(APP_DATA_DIR, 'sidecar_data', 'tps-gif-pet', 'tps-gif', 'data');
    const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
    const CUSTOM_GIF_PATH = path.join(DATA_DIR, 'custom.gif');
    const DEFAULT_GIF_PATH = path.join(PLUGIN_DIR, 'assets', 'default.gif');
    const MAX_GIF_BYTES = 12 * 1024 * 1024;

    const loadPluginMod = (rel) => {
      try {
        const fp = path.join(PLUGIN_DIR, rel);
        if (!fs.existsSync(fp)) return null;
        return require(fp);
      } catch (err) {
        console.error('[tps-gif-pet] failed loading', rel, err && err.message);
        return null;
      }
    };

    const speedCore = loadPluginMod(path.join('src', 'speed_core.js'));
    const lsTelemetry = loadPluginMod(path.join('src', 'ls_telemetry.js'));
    if (!speedCore || !lsTelemetry) return;

    function atomicWrite(fp, content) {
      fs.mkdirSync(path.dirname(fp), { recursive: true });
      const tmp = `${fp}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, content);
      let errLast = null;
      for (let i = 0; i < 4; i++) {
        try {
          fs.renameSync(tmp, fp);
          return;
        } catch (err) {
          errLast = err;
          if (err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES')) {
            const end = Date.now() + 20 * (i + 1);
            while (Date.now() < end) {}
            continue;
          }
          break;
        }
      }
      try { fs.writeFileSync(fp, content); } finally { try { fs.unlinkSync(tmp); } catch {} }
      if (errLast && !fs.existsSync(fp)) throw errLast;
    }

    function readConfig() {
      try {
        if (!fs.existsSync(CONFIG_PATH)) return speedCore.sanitizeConfig(speedCore.DEFAULT_CONFIG);
        const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
        if (parsed && !parsed.skin && fs.existsSync(CUSTOM_GIF_PATH)) {
          parsed.skin = 'custom';
        }
        return speedCore.sanitizeConfig(parsed, speedCore.DEFAULT_CONFIG);
      } catch {
        return speedCore.sanitizeConfig(speedCore.DEFAULT_CONFIG);
      }
    }

    function saveConfigPatch(patch) {
      const cur = readConfig();
      const merged = { ...patch };
      if (merged.skin && merged.skin !== 'custom' && merged.skin !== cur.skin) {
        const skinDef = speedCore.getBuiltinSkin(merged.skin);
        merged.skin = skinDef.id;
        merged.gifName = skinDef.displayName;
        merged.gifVersion = Math.max(Date.now(), (cur.gifVersion || 0) + 1);
      }
      const next = speedCore.sanitizeConfig(merged, cur);
      atomicWrite(CONFIG_PATH, JSON.stringify(next, null, 2) + '\n');
      lsTelemetry.clearTelemetryCache();
      return next;
    }

    function getGifMeta(cfg) {
      if (cfg.skin === 'custom' && fs.existsSync(CUSTOM_GIF_PATH)) {
        let size = 0;
        try { size = fs.statSync(CUSTOM_GIF_PATH).size; } catch {}
        return {
          filePath: CUSTOM_GIF_PATH,
          skin: 'custom',
          isCustom: true,
          name: speedCore.sanitizeGifName(cfg.gifName, 'custom.gif'),
          version: cfg.gifVersion || 1,
          size,
        };
      }
      const skinDef = speedCore.getBuiltinSkin(cfg.skin === 'custom' ? 'gemini' : cfg.skin);
      const skinPath = path.join(PLUGIN_DIR, skinDef.file);
      const filePath = fs.existsSync(skinPath) ? skinPath : DEFAULT_GIF_PATH;
      let size = 0;
      try { size = fs.statSync(filePath).size; } catch {}
      return {
        filePath,
        skin: skinDef.id,
        isCustom: false,
        name: skinDef.displayName,
        version: cfg.gifVersion || 1,
        size,
      };
    }

    function isValidGif(buf) {
      if (!Buffer.isBuffer(buf) || buf.length <= 64 || buf.length > MAX_GIF_BYTES) return false;
      const sig = buf.subarray(0, 6).toString('ascii');
      return sig === 'GIF87a' || sig === 'GIF89a';
    }

    ipcMain.handle('tps-gif:get-state', async (_event, convId) => {
      const cfg = readConfig();
      const { telemetry, upstream } = await lsTelemetry.getAggregatedTelemetry(cfg, typeof convId === 'string' ? convId : '');
      const targetSpeed = speedCore.computeTargetSpeed(cfg, telemetry);
      const gifMeta = getGifMeta(cfg);
      return {
        ok: true,
        ts: Date.now(),
        transport: 'electron-ipc',
        config: cfg,
        telemetry,
        targetSpeed,
        upstream,
        skins: speedCore.BUILTIN_SKINS.map(({ id, label, displayName }) => ({ id, label, displayName })),
        gif: {
          skin: gifMeta.skin,
          name: gifMeta.name,
          isCustom: gifMeta.isCustom,
          version: gifMeta.version,
          size: gifMeta.size,
        },
      };
    });

    ipcMain.handle('tps-gif:save-config', async (_event, patch) => {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        return { ok: false, error: 'invalid_config_body' };
      }
      const safePatch = { ...patch };
      delete safePatch.gifVersion;
      if (!('gifName' in safePatch)) delete safePatch.gifName;
      return { ok: true, config: saveConfigPatch(safePatch) };
    });

    ipcMain.handle('tps-gif:get-gif', async () => {
      const cfg = readConfig();
      const meta = getGifMeta(cfg);
      if (!fs.existsSync(meta.filePath)) return { ok: false, error: 'gif_not_found' };
      const buf = fs.readFileSync(meta.filePath);
      return {
        ok: true,
        skin: meta.skin,
        name: meta.name,
        isCustom: meta.isCustom,
        version: meta.version,
        size: buf.length,
        bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
      };
    });

    ipcMain.handle('tps-gif:upload-gif', async (_event, payload) => {
      if (!payload || typeof payload !== 'object' || typeof payload.dataBase64 !== 'string') {
        return { ok: false, error: 'missing_dataBase64' };
      }
      const b64 = payload.dataBase64.replace(/^data:image\/gif;base64,/i, '').trim();
      if (!b64 || b64.length > Math.ceil(MAX_GIF_BYTES * 1.38)) {
        return { ok: false, error: 'invalid_gif_size' };
      }
      const buf = Buffer.from(b64, 'base64');
      if (!isValidGif(buf)) return { ok: false, error: 'not_a_valid_gif' };
      const cur = readConfig();
      const gifName = speedCore.sanitizeGifName(payload.name || 'custom.gif', 'custom.gif');
      const nextVersion = Math.max(Date.now(), (cur.gifVersion || 0) + 1);
      atomicWrite(CUSTOM_GIF_PATH, buf);
      const saved = saveConfigPatch({ skin: 'custom', gifName, gifVersion: nextVersion });
      const meta = getGifMeta(saved);
      return {
        ok: true,
        gif: { skin: 'custom', name: meta.name, isCustom: true, version: meta.version, size: meta.size },
        config: saved,
      };
    });

    ipcMain.handle('tps-gif:reset-gif', async () => {
      if (fs.existsSync(CUSTOM_GIF_PATH)) {
        try { fs.unlinkSync(CUSTOM_GIF_PATH); } catch {}
      }
      const cur = readConfig();
      const nextVersion = Math.max(Date.now(), (cur.gifVersion || 0) + 1);
      const saved = saveConfigPatch({ skin: 'gemini', gifName: 'IMG_1430.GIF', gifVersion: nextVersion });
      const meta = getGifMeta(saved);
      return {
        ok: true,
        gif: { skin: meta.skin, name: meta.name, isCustom: false, version: meta.version, size: meta.size },
        config: saved,
      };
    });

    ipcMain.handle('tps-gif:ping', async () => lsTelemetry.pingAllSources());
  } catch (err) {
    try { console.error('[tps-gif-pet] main_bridge error:', err && err.message); } catch {}
  }
})();
// ===== TPS_GIF_PET_MAIN_END =====
