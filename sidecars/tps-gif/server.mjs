import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');

const {
  BUILTIN_SKINS,
  DEFAULT_CONFIG,
  getBuiltinSkin,
  sanitizeConfig,
  sanitizeGifName,
  computeTargetSpeed,
} = require(path.join(PLUGIN_ROOT, 'src', 'speed_core.js'));
const {
  getAggregatedTelemetry,
  pingAllSources,
  clearTelemetryCache,
} = require(path.join(PLUGIN_ROOT, 'src', 'ls_telemetry.js'));

const DEFAULT_GIF_PATH = path.join(PLUGIN_ROOT, 'assets', 'default.gif');
const UI_HTML_PATH = path.join(__dirname, 'ui.html');

const BIND_HOST = '127.0.0.1';
const DEFAULT_BRIDGE_PORT = Number.parseInt(process.env.TPS_GIF_BRIDGE_PORT || '47329', 10) || 47329;
const MAX_CONFIG_BODY = 64 * 1024;
const MAX_GIF_BODY = 20 * 1024 * 1024;
const MAX_GIF_BYTES = 12 * 1024 * 1024;

function resolveDataDir() {
  const explicit = (process.env.TPS_GIF_DATA_DIR || process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR || '').trim();
  const candidates = [];
  if (explicit) candidates.push(explicit);
  const appDataDir = (process.env.ANTIGRAVITY_APP_DATA_DIR || '').trim() || path.join(os.homedir(), '.gemini', 'antigravity');
  candidates.push(path.join(appDataDir, 'sidecar_data', 'tps-gif-pet', 'tps-gif', 'data'));
  candidates.push(path.join(os.tmpdir(), 'tps-gif-pet-data'));

  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const probe = path.join(dir, `.probe_${process.pid}_${Date.now()}`);
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
      return dir;
    } catch {}
  }
  return os.tmpdir();
}

const DATA_DIR = resolveDataDir();
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const CUSTOM_GIF_PATH = path.join(DATA_DIR, 'custom.gif');

function sleepSync(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {}
}

function atomicWriteFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  fs.writeFileSync(tmpPath, content);
  let lastErr = null;
  for (let i = 0; i < 4; i++) {
    try {
      fs.renameSync(tmpPath, filePath);
      return;
    } catch (err) {
      lastErr = err;
      if (err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES')) {
        sleepSync(25 * (i + 1));
        continue;
      }
      break;
    }
  }
  try {
    fs.writeFileSync(filePath, content);
  } finally {
    try { fs.unlinkSync(tmpPath); } catch {}
  }
  if (lastErr && !fs.existsSync(filePath)) throw lastErr;
}

function loadConfig() {
  try {
    if (!fs.existsSync(CONFIG_PATH)) return sanitizeConfig(DEFAULT_CONFIG);
    const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    if (parsed && !parsed.skin && fs.existsSync(CUSTOM_GIF_PATH)) {
      parsed.skin = 'custom';
    }
    return sanitizeConfig(parsed, DEFAULT_CONFIG);
  } catch {
    return sanitizeConfig(DEFAULT_CONFIG);
  }
}

function saveConfigPatch(patch) {
  const latest = loadConfig();
  const merged = { ...patch };
  if (merged.skin && merged.skin !== 'custom' && merged.skin !== latest.skin) {
    const skinDef = getBuiltinSkin(merged.skin);
    merged.skin = skinDef.id;
    merged.gifName = skinDef.displayName;
    merged.gifVersion = Math.max(Date.now(), (latest.gifVersion || 0) + 1);
  }
  const saved = sanitizeConfig(merged, latest);
  atomicWriteFile(CONFIG_PATH, JSON.stringify(saved, null, 2) + '\n');
  clearTelemetryCache();
  return saved;
}

function getActiveGifMeta(cfg) {
  if (cfg.skin === 'custom' && fs.existsSync(CUSTOM_GIF_PATH)) {
    let size = 0;
    try { size = fs.statSync(CUSTOM_GIF_PATH).size; } catch {}
    return {
      filePath: CUSTOM_GIF_PATH,
      skin: 'custom',
      name: sanitizeGifName(cfg.gifName, 'custom.gif'),
      isCustom: true,
      version: cfg.gifVersion || 1,
      size,
    };
  }
  const skinDef = getBuiltinSkin(cfg.skin === 'custom' ? 'gemini' : cfg.skin);
  const skinPath = path.join(PLUGIN_ROOT, skinDef.file);
  const filePath = fs.existsSync(skinPath) ? skinPath : DEFAULT_GIF_PATH;
  let size = 0;
  try { size = fs.statSync(filePath).size; } catch {}
  return {
    filePath,
    skin: skinDef.id,
    name: skinDef.displayName,
    isCustom: false,
    version: cfg.gifVersion || 1,
    size,
  };
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function readRequestBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let aborted = false;
    req.on('data', (chunk) => {
      if (aborted) return;
      total += chunk.length;
      if (total > maxBytes) {
        aborted = true;
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!aborted) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (err) => {
      if (!aborted) reject(err);
    });
  });
}

function isValidGifHeader(buf) {
  if (!Buffer.isBuffer(buf) || buf.length <= 64 || buf.length > MAX_GIF_BYTES) return false;
  const sig = buf.subarray(0, 6).toString('ascii');
  return sig === 'GIF87a' || sig === 'GIF89a';
}

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Sidecar-Token, X-Tps-Gif-Token');
}

function createHandler(activeBridgePort) {
  return async function handleRequest(req, res) {
    setCorsHeaders(res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const hostHeader = req.headers.host || `${BIND_HOST}:${activeBridgePort}`;
    let urlObj;
    try {
      urlObj = new URL(req.url || '/', `http://${hostHeader}`);
    } catch {
      sendJson(res, 400, { ok: false, error: 'invalid_url' });
      return;
    }
    const pathname = urlObj.pathname;

    if (req.method === 'GET' && pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('ok');
      return;
    }

    if (req.method === 'GET' && (pathname === '/' || pathname === '/ui.html')) {
      try {
        const html = fs.readFileSync(UI_HTML_PATH, 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(html);
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`Failed to load ui.html: ${err.message}`);
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/state') {
      const cfg = loadConfig();
      const convId = (urlObj.searchParams.get('convId') || '').trim();
      const { telemetry, upstream } = await getAggregatedTelemetry(cfg, convId);
      const targetSpeed = computeTargetSpeed(cfg, telemetry);
      const gifMeta = getActiveGifMeta(cfg);
      sendJson(res, 200, {
        ok: true,
        ts: Date.now(),
        transport: 'http',
        bridgePort: activeBridgePort,
        config: cfg,
        telemetry,
        targetSpeed,
        upstream,
        skins: BUILTIN_SKINS.map(({ id, label, displayName }) => ({ id, label, displayName })),
        gif: {
          skin: gifMeta.skin,
          name: gifMeta.name,
          isCustom: gifMeta.isCustom,
          version: gifMeta.version,
          size: gifMeta.size,
        },
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/status-ping') {
      sendJson(res, 200, await pingAllSources());
      return;
    }

    if (req.method === 'GET' && pathname === '/api/config') {
      sendJson(res, 200, { ok: true, config: loadConfig() });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/config') {
      try {
        const raw = await readRequestBody(req, MAX_CONFIG_BODY);
        const parsed = raw ? JSON.parse(raw) : {};
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          sendJson(res, 400, { ok: false, error: 'invalid_config_body' });
          return;
        }
        const patch = { ...parsed };
        delete patch.gifVersion;
        if (!('gifName' in patch)) delete patch.gifName;
        sendJson(res, 200, { ok: true, config: saveConfigPatch(patch) });
      } catch (err) {
        sendJson(res, err && err.statusCode ? err.statusCode : 400, {
          ok: false,
          error: err && err.message ? err.message : 'invalid_json',
        });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/gif') {
      const cfg = loadConfig();
      const meta = getActiveGifMeta(cfg);
      const etag = `"tgp-${meta.skin}-${meta.version}-${meta.size}-${meta.isCustom ? 'c' : 'd'}"`;
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' });
        res.end();
        return;
      }
      try {
        const buf = fs.readFileSync(meta.filePath);
        res.writeHead(200, {
          'Content-Type': 'image/gif',
          'Content-Length': String(buf.length),
          'Cache-Control': 'no-cache',
          ETag: etag,
          'X-Gif-Name': encodeURIComponent(meta.name),
          'X-Gif-Version': String(meta.version),
          'X-Gif-Custom': meta.isCustom ? '1' : '0',
        });
        res.end(buf);
      } catch (err) {
        sendJson(res, 404, { ok: false, error: err && err.message ? err.message : 'gif_not_found' });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/gif') {
      try {
        const raw = await readRequestBody(req, MAX_GIF_BODY);
        const parsed = raw ? JSON.parse(raw) : {};
        if (!parsed || typeof parsed !== 'object' || typeof parsed.dataBase64 !== 'string') {
          sendJson(res, 400, { ok: false, error: 'missing_dataBase64' });
          return;
        }
        const b64 = parsed.dataBase64.replace(/^data:image\/gif;base64,/i, '').trim();
        if (!b64 || b64.length > Math.ceil(MAX_GIF_BYTES * 1.38)) {
          sendJson(res, 400, { ok: false, error: 'invalid_gif_size' });
          return;
        }
        const buf = Buffer.from(b64, 'base64');
        if (!isValidGifHeader(buf)) {
          sendJson(res, 400, { ok: false, error: 'not_a_valid_gif' });
          return;
        }
        const cur = loadConfig();
        const gifName = sanitizeGifName(parsed.name || 'custom.gif', 'custom.gif');
        atomicWriteFile(CUSTOM_GIF_PATH, buf);
        const nextVersion = Math.max(Date.now(), (cur.gifVersion || 0) + 1);
        const saved = saveConfigPatch({ skin: 'custom', gifName, gifVersion: nextVersion });
        const meta = getActiveGifMeta(saved);
        sendJson(res, 200, {
          ok: true,
          gif: { skin: 'custom', name: meta.name, isCustom: true, version: meta.version, size: meta.size },
          config: saved,
        });
      } catch (err) {
        sendJson(res, err && err.statusCode ? err.statusCode : 400, {
          ok: false,
          error: err && err.message ? err.message : 'gif_upload_failed',
        });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/reset-gif') {
      try {
        if (fs.existsSync(CUSTOM_GIF_PATH)) fs.unlinkSync(CUSTOM_GIF_PATH);
        const cur = loadConfig();
        const nextVersion = Math.max(Date.now(), (cur.gifVersion || 0) + 1);
        const saved = saveConfigPatch({ skin: 'gemini', gifName: 'IMG_1430.GIF', gifVersion: nextVersion });
        const meta = getActiveGifMeta(saved);
        sendJson(res, 200, {
          ok: true,
          gif: { skin: meta.skin, name: meta.name, isCustom: false, version: meta.version, size: meta.size },
          config: saved,
        });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err && err.message ? err.message : 'reset_failed' });
      }
      return;
    }

    sendJson(res, 404, { ok: false, error: 'not_found' });
  };
}

function listenServer(port, label, activeBridgePort) {
  return new Promise((resolve) => {
    const srv = http.createServer(createHandler(activeBridgePort));
    srv.on('error', (err) => {
      if (label === 'bridge' && err && err.code === 'EADDRINUSE') {
        console.warn(`[tps-gif-pet] bridge port ${port} already in use, skipping companion listener.`);
        resolve(null);
        return;
      }
      console.error(`[tps-gif-pet] ${label} server error on ${BIND_HOST}:${port}:`, err && err.message ? err.message : err);
      resolve(null);
    });
    srv.listen(port, BIND_HOST, () => {
      const addr = srv.address();
      const actualPort = addr && typeof addr === 'object' ? addr.port : port;
      console.log(`[tps-gif-pet] ${label} listening at http://${BIND_HOST}:${actualPort} (standalone LS mode, data: ${DATA_DIR})`);
      resolve({ server: srv, port: actualPort });
    });
  });
}

async function main() {
  const envPortRaw = (process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || '').trim();
  const hasEnvPort = envPortRaw !== '' && /^\d{1,5}$/.test(envPortRaw);
  const primaryPort = hasEnvPort ? Number.parseInt(envPortRaw, 10) : DEFAULT_BRIDGE_PORT;
  const disableBridge = process.env.TPS_GIF_DISABLE_BRIDGE === '1';

  const servers = [];
  const primary = await listenServer(primaryPort, 'primary', disableBridge ? primaryPort : DEFAULT_BRIDGE_PORT);
  if (!primary) {
    process.exit(1);
    return;
  }
  servers.push(primary.server);

  if (!disableBridge && hasEnvPort && primary.port !== DEFAULT_BRIDGE_PORT) {
    const bridge = await listenServer(DEFAULT_BRIDGE_PORT, 'bridge', DEFAULT_BRIDGE_PORT);
    if (bridge) servers.push(bridge.server);
  }

  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    const forceTimer = setTimeout(() => process.exit(0), 1500);
    forceTimer.unref();
    let remaining = servers.length;
    if (remaining === 0) process.exit(0);
    for (const s of servers) {
      s.close(() => {
        remaining -= 1;
        if (remaining <= 0) process.exit(0);
      });
    }
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

void main();
