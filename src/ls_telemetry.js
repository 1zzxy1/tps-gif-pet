'use strict';

// Standalone Antigravity LanguageServer TPS & activity collector.
// Zero required dependency on gemini-neko-cockpit or gemini-pulse:
//   1. Primary ("builtin"): connects directly to Antigravity LanguageServerService
//      via ANTIGRAVITY_LS_ADDRESS/ANTIGRAVITY_CSRF_TOKEN env or ~/.gemini/antigravity/daemon/hub_*.json
//      and computes median tok/s from responseOutputTokens / streamingDuration.
//   2. Optional fallback ("neko" / "pulse"): only used if user explicitly selects them
//      or selects "auto" and the builtin LS endpoint is unreachable.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const APP_DATA_DIR = (process.env.ANTIGRAVITY_APP_DATA_DIR || '').trim() || path.join(os.homedir(), '.gemini', 'antigravity');
const DAEMON_DIR = path.join(APP_DATA_DIR, 'daemon');
const NEKO_RUNTIME_PATH = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'gemini-neko-cockpit', 'runtime_server.json');
const PULSE_PORT_PATH = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'gemini-pulse', 'sidecars', 'pulse', 'port.txt');

const TELEMETRY_CACHE_TTL_MS = 350;
const GM_CACHE_TTL_MS = 650;
const UPSTREAM_TIMEOUT_MS = 1400;

const telemetryCache = new Map();
const gmCache = new Map();
const pulseActivityTracker = new Map();
let cachedHub = null;
let cachedHubAt = 0;

function isPidAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === 'EPERM');
  }
}

function parseDurationMs(val) {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val > 1000 ? val : val * 1000;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    const sMatch = trimmed.match(/^(-?\d+(?:\.\d+)?)s$/i);
    if (sMatch) return Math.max(0, parseFloat(sMatch[1]) * 1000);
    const msMatch = trimmed.match(/^(-?\d+(?:\.\d+)?)ms$/i);
    if (msMatch) return Math.max(0, parseFloat(msMatch[1]));
  }
  if (val && typeof val === 'object') {
    const secs = Number(val.seconds) || 0;
    const nanos = Number(val.nanos) || 0;
    return Math.max(0, secs * 1000 + nanos / 1e6);
  }
  return 0;
}

function calcMedian(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const raw = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(raw * 10) / 10;
}

function parseTimestampMs(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const t = Date.parse(raw.trim());
    if (Number.isFinite(t) && t > 0) return t;
  }
  return 0;
}

function getEnvLsEndpoint() {
  const rawAddr = (process.env.ANTIGRAVITY_LS_ADDRESS || '').trim();
  const csrfToken = (process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim();
  if (!rawAddr || !csrfToken) return null;
  const baseUrl = /^https?:\/\//i.test(rawAddr) ? rawAddr : `http://${rawAddr}`;
  try {
    const u = new URL(baseUrl);
    const port = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    const host = u.hostname === 'localhost' ? '127.0.0.1' : u.hostname;
    if (host !== '127.0.0.1' && host !== '::1') return null;
    return {
      source: 'env',
      host,
      httpPort: u.protocol === 'http:' ? port : 0,
      httpsPort: u.protocol === 'https:' ? port : 0,
      csrfToken,
    };
  } catch {
    return null;
  }
}

function discoverDaemonHub(forceRefresh = false) {
  if (!forceRefresh && cachedHub && Date.now() - cachedHubAt < 5000 && isPidAlive(cachedHub.pid)) {
    return cachedHub;
  }
  try {
    if (!fs.existsSync(DAEMON_DIR)) return null;
    const files = fs.readdirSync(DAEMON_DIR)
      .filter((n) => n.startsWith('hub_') && n.endsWith('.json'))
      .map((n) => {
        const fp = path.join(DAEMON_DIR, n);
        let mtimeMs = 0;
        try { mtimeMs = fs.statSync(fp).mtimeMs; } catch {}
        return { fp, mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const item of files) {
      try {
        const info = JSON.parse(fs.readFileSync(item.fp, 'utf8'));
        const httpPort = Number(info && info.httpPort) || 0;
        const httpsPort = Number(info && info.httpsPort) || 0;
        const csrfToken = typeof (info && info.csrfToken) === 'string' ? info.csrfToken.trim() : '';
        if (csrfToken && (httpPort > 0 || httpsPort > 0) && isPidAlive(info.pid)) {
          cachedHub = {
            source: 'daemon',
            pid: Number(info.pid),
            host: '127.0.0.1',
            httpPort,
            httpsPort,
            csrfToken,
            file: path.basename(item.fp),
          };
          cachedHubAt = Date.now();
          return cachedHub;
        }
      } catch {}
    }
  } catch {}
  cachedHub = null;
  cachedHubAt = Date.now();
  return null;
}

function rpcRequestOnce(protocol, host, port, csrfToken, method, payload, timeoutMs) {
  const client = protocol === 'https:' ? https : http;
  const bodyBuf = Buffer.from(JSON.stringify(payload || {}), 'utf8');
  return new Promise((resolve) => {
    const req = client.request(
      {
        hostname: host,
        port,
        path: `/exa.language_server_pb.LanguageServerService/${method}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-codeium-csrf-token': csrfToken,
          'Content-Length': bodyBuf.length,
        },
        timeout: timeoutMs,
        rejectUnauthorized: false,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8').trim();
          if (res.statusCode < 200 || res.statusCode >= 300) {
            resolve({ ok: false, statusCode: res.statusCode, error: `HTTP ${res.statusCode}` });
            return;
          }
          if (!raw) {
            resolve({ ok: true, data: {} });
            return;
          }
          try {
            resolve({ ok: true, data: JSON.parse(raw) });
          } catch {
            resolve({ ok: false, error: 'invalid_json' });
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, error: 'timeout' });
    });
    req.on('error', (err) => {
      resolve({ ok: false, error: err && err.message ? err.message : 'connect_error' });
    });
    req.write(bodyBuf);
    req.end();
  });
}

async function callLsRpc(method, payload = {}, timeoutMs = UPSTREAM_TIMEOUT_MS) {
  const candidates = [];
  const envEp = getEnvLsEndpoint();
  if (envEp) candidates.push(envEp);
  const hubEp = discoverDaemonHub(false);
  if (hubEp && (!envEp || envEp.httpPort !== hubEp.httpPort || envEp.httpsPort !== hubEp.httpsPort)) {
    candidates.push(hubEp);
  }
  if (candidates.length === 0) {
    return { ok: false, error: 'ls_endpoint_not_found', port: null };
  }

  let lastErr = 'connect_error';
  let lastPort = null;
  for (const ep of candidates) {
    if (ep.httpPort > 0) {
      lastPort = ep.httpPort;
      const r = await rpcRequestOnce('http:', ep.host, ep.httpPort, ep.csrfToken, method, payload, timeoutMs);
      if (r.ok) return { ...r, port: ep.httpPort, via: ep.source };
      lastErr = r.error || lastErr;
    }
    if (ep.httpsPort > 0) {
      lastPort = ep.httpsPort;
      const r = await rpcRequestOnce('https:', ep.host, ep.httpsPort, ep.csrfToken, method, payload, timeoutMs);
      if (r.ok) return { ...r, port: ep.httpsPort, via: ep.source };
      lastErr = r.error || lastErr;
    }
  }
  // One retry with forced hub refresh in case Antigravity restarted on a new port
  const freshHub = discoverDaemonHub(true);
  if (freshHub && freshHub.httpPort > 0) {
    const r = await rpcRequestOnce('http:', freshHub.host, freshHub.httpPort, freshHub.csrfToken, method, payload, timeoutMs);
    if (r.ok) return { ...r, port: freshHub.httpPort, via: freshHub.source };
    lastErr = r.error || lastErr;
    lastPort = freshHub.httpPort;
  }
  return { ok: false, error: lastErr, port: lastPort };
}

function isRunningSummary(summary) {
  if (!summary || typeof summary !== 'object') return false;
  if (summary.killed) return false;
  const st = typeof summary.status === 'string' ? summary.status : '';
  return (
    st === 'CASCADE_RUN_STATUS_RUNNING' ||
    st === 'CASCADE_RUN_STATUS_BUSY' ||
    Boolean(summary.hasActiveChildren)
  );
}

async function computeConversationSpeed(convId, stepCount, isWorking) {
  const cleanId = String(convId || '').toLowerCase();
  if (!UUID_RE.test(cleanId)) return { tokPerSec: 0, modelLabel: '' };
  const prev = gmCache.get(cleanId);
  const now = Date.now();
  const minAge = isWorking ? GM_CACHE_TTL_MS : 4000;
  if (prev && prev.stepCount === stepCount && now - prev.ts < minAge) {
    return { tokPerSec: prev.tokPerSec, modelLabel: prev.modelLabel };
  }

  const res = await callLsRpc('GetCascadeTrajectoryGeneratorMetadata', {
    cascadeId: cleanId,
    generatorMetadataOffset: 0,
    includeMessages: false,
  }, 1800);
  if (!res.ok) {
    return { tokPerSec: prev ? prev.tokPerSec : 0, modelLabel: prev ? prev.modelLabel : '' };
  }

  const list = Array.isArray(res.data && res.data.generatorMetadata)
    ? res.data.generatorMetadata
    : (Array.isArray(res.data && res.data.data && res.data.data.generatorMetadata)
      ? res.data.data.generatorMetadata
      : []);

  const speedSamples = [];
  const fallbackSamples = [];
  let modelLabel = '';

  for (let i = list.length - 1; i >= 0; i--) {
    const item = list[i];
    if (!item || !item.chatModel) continue;
    const cm = item.chatModel;
    if (!modelLabel) {
      modelLabel =
        (typeof cm.modelDisplayName === 'string' && cm.modelDisplayName.trim()) ||
        (item.plannerConfig && typeof item.plannerConfig.modelName === 'string' && item.plannerConfig.modelName.trim()) ||
        '';
    }
    const streamMs = parseDurationMs(cm.streamingDuration);
    const usage = cm.usage || {};
    const respOut = Number(usage.responseOutputTokens) || 0;
    const thinkOut = Number(usage.thinkingOutputTokens) || 0;
    const outTok = respOut > 0 ? respOut : (thinkOut === 0 ? (Number(usage.outputTokens) || 0) : 0);
    if (streamMs > 0 && outTok > 0) {
      const instSpd = Math.round((outTok / (streamMs / 1000)) * 10) / 10;
      if (instSpd > 0 && instSpd <= 600) {
        if (streamMs >= 800 && speedSamples.length < 5) {
          speedSamples.push(instSpd);
        } else if (streamMs >= 450 && fallbackSamples.length < 3) {
          fallbackSamples.push(instSpd);
        }
      }
    }
    if (modelLabel && speedSamples.length >= 5) break;
  }

  const tokPerSec = speedSamples.length > 0
    ? calcMedian(speedSamples)
    : (fallbackSamples.length > 0 ? calcMedian(fallbackSamples) : (prev ? prev.tokPerSec : 0));

  gmCache.set(cleanId, { tokPerSec, modelLabel, stepCount, ts: now });
  if (gmCache.size > 32) {
    const oldest = gmCache.keys().next().value;
    if (oldest) gmCache.delete(oldest);
  }
  return { tokPerSec, modelLabel };
}

async function fetchFromBuiltinLs(convId = '', scope = 'auto') {
  const res = await callLsRpc('GetAllCascadeTrajectories', { excludeSubtrajectories: true }, UPSTREAM_TIMEOUT_MS);
  if (!res.ok) {
    return { ok: false, error: res.error || 'ls_unavailable', port: res.port ?? null };
  }
  const summaries =
    (res.data && res.data.trajectorySummaries && typeof res.data.trajectorySummaries === 'object' && res.data.trajectorySummaries) ||
    (res.data && res.data.data && res.data.data.trajectorySummaries && typeof res.data.data.trajectorySummaries === 'object' && res.data.data.trajectorySummaries) ||
    {};

  const rows = [];
  for (const [rawId, summary] of Object.entries(summaries)) {
    const cleanId = rawId.trim().toLowerCase();
    if (!UUID_RE.test(cleanId) || !summary || typeof summary !== 'object') continue;
    const title =
      (summary.annotations && typeof summary.annotations.title === 'string' && summary.annotations.title.trim()) ||
      (typeof summary.summary === 'string' && summary.summary.trim()) ||
      '';
    const updatedAt =
      parseTimestampMs(summary.lastModifiedTime) ||
      parseTimestampMs(summary.lastModifiedMs) ||
      parseTimestampMs(summary.updatedAt) ||
      0;
    rows.push({
      id: cleanId,
      title,
      stepCount: Number(summary.stepCount) || 0,
      isWorking: isRunningSummary(summary),
      status: typeof summary.status === 'string' ? summary.status : '',
      updatedAt,
    });
  }
  rows.sort((a, b) => (b.updatedAt - a.updatedAt) || (b.stepCount - a.stepCount));

  const validConv = UUID_RE.test(convId || '') ? convId.toLowerCase() : '';
  let chosen = null;
  if (scope === 'active' && validConv) {
    chosen = rows.find((r) => r.id === validConv) || null;
  } else if (scope === 'any-working') {
    chosen = rows.find((r) => r.isWorking) || rows[0] || null;
  } else {
    if (validConv) {
      const exact = rows.find((r) => r.id === validConv);
      if (exact && exact.isWorking) chosen = exact;
      else chosen = rows.find((r) => r.isWorking) || exact || rows[0] || null;
    } else {
      chosen = rows.find((r) => r.isWorking) || rows[0] || null;
    }
  }

  if (!chosen) {
    return {
      ok: true,
      source: 'builtin',
      port: res.port ?? null,
      via: res.via || 'ls',
      tokPerSec: 0,
      isWorking: false,
      waitState: '',
      modelLabel: '',
      title: '',
      convId: validConv || '',
      steps: 0,
      rounds: 0,
      updatedAt: Date.now(),
    };
  }

  const speedInfo = await computeConversationSpeed(chosen.id, chosen.stepCount, chosen.isWorking);
  return {
    ok: true,
    source: 'builtin',
    port: res.port ?? null,
    via: res.via || 'ls',
    tokPerSec: speedInfo.tokPerSec,
    isWorking: chosen.isWorking,
    waitState: '',
    modelLabel: speedInfo.modelLabel,
    title: chosen.title,
    convId: chosen.id,
    steps: chosen.stepCount,
    rounds: 0,
    updatedAt: chosen.updatedAt || Date.now(),
  };
}

function readNekoEndpoint() {
  try {
    if (!fs.existsSync(NEKO_RUNTIME_PATH)) return null;
    const raw = JSON.parse(fs.readFileSync(NEKO_RUNTIME_PATH, 'utf8'));
    const host = typeof raw.host === 'string' && raw.host.trim() ? raw.host.trim() : '127.0.0.1';
    if (host !== '127.0.0.1' && host !== 'localhost') return null;
    const port = Number(raw.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    const token = typeof raw.token === 'string' ? raw.token.trim() : '';
    return { host, port, token };
  } catch {
    return null;
  }
}

function readPulseEndpoint() {
  try {
    if (!fs.existsSync(PULSE_PORT_PATH)) return null;
    const raw = fs.readFileSync(PULSE_PORT_PATH, 'utf8').trim();
    if (!/^\d{1,5}$/.test(raw)) return null;
    const port = Number(raw);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    return { host: '127.0.0.1', port };
  } catch {
    return null;
  }
}

function httpGetJson(urlStr, headers = {}, timeoutMs = 1200) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch (err) { reject(err); return; }
    const req = http.request(
      {
        hostname: u.hostname === 'localhost' ? '127.0.0.1' : u.hostname,
        port: u.port,
        path: u.pathname + u.search,
        method: 'GET',
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`HTTP ${res.statusCode}`));
            return;
          }
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.on('error', reject);
    req.end();
  });
}

async function fetchFromNeko(convId = '', scope = 'auto') {
  const ep = readNekoEndpoint();
  if (!ep) return { ok: false, error: 'runtime_server_missing', port: null };
  const headers = ep.token ? { 'X-Sidecar-Token': ep.token } : {};
  const validConv = UUID_RE.test(convId || '') ? convId.toLowerCase() : '';
  const mkUrl = (p, params = {}) => {
    const u = new URL(`http://${ep.host}:${ep.port}${p}`);
    for (const [k, v] of Object.entries(params)) {
      if (v) u.searchParams.set(k, String(v));
    }
    if (ep.token) u.searchParams.set('token', ep.token);
    return u.toString();
  };
  try {
    const sParams = {};
    if (validConv && (scope === 'active' || scope === 'auto')) {
      sParams.convId = validConv;
      if (scope === 'active') sParams.strict = '1';
    }
    const summary = await httpGetJson(mkUrl('/api/hud-summary', sParams), headers);
    let c = summary && summary.conv ? summary.conv : null;
    if (scope === 'any-working' || (scope === 'auto' && (!c || !c.isThinking))) {
      try {
        const st = await httpGetJson(mkUrl('/api/status'), headers);
        const list = Array.isArray(st && st.conversations) ? st.conversations : [];
        const working = list.filter((x) => x && x.isThinking).sort((a, b) => (Number(b.lastModifiedMs) || 0) - (Number(a.lastModifiedMs) || 0));
        if (working[0]) c = working[0];
        else if (!c && list[0]) c = list[0];
      } catch {}
    }
    const tps = c ? Number(c.tokPerSec) : 0;
    return {
      ok: true,
      source: 'neko-cockpit',
      port: ep.port,
      tokPerSec: Number.isFinite(tps) && tps > 0 ? Math.round(tps * 10) / 10 : 0,
      isWorking: Boolean(c && c.isThinking),
      waitState: c && typeof c.waitState === 'string' ? c.waitState : '',
      modelLabel: c && typeof c.modelLabel === 'string' ? c.modelLabel : '',
      title: c && typeof c.title === 'string' ? c.title : '',
      convId: c && typeof c.id === 'string' ? c.id : validConv,
      steps: c ? Number(c.steps) || 0 : 0,
      rounds: c ? Number(c.rounds) || 0 : 0,
      updatedAt: (c && Number(c.lastModifiedMs)) || Date.now(),
    };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : 'fetch_failed', port: ep.port };
  }
}

async function fetchFromPulse(convId = '', scope = 'auto') {
  const ep = readPulseEndpoint();
  if (!ep) return { ok: false, error: 'port_file_missing', port: null };
  const validConv = UUID_RE.test(convId || '') ? convId.toLowerCase() : '';
  const u = new URL(`http://${ep.host}:${ep.port}/api/metrics`);
  u.searchParams.set('view', 'compact');
  if (validConv && scope === 'active') u.searchParams.set('conv', validConv);
  try {
    const data = await httpGetJson(u.toString());
    const m = data && data.metrics ? data.metrics : {};
    const cid = String(data.activeConversationId || validConv || 'auto');
    const tpsRaw = Number(m.latestStepTokPerSec || m.avgTokPerSec || 0);
    const tps = Number.isFinite(tpsRaw) && tpsRaw > 0 ? Math.round(tpsRaw * 10) / 10 : 0;
    const steps = Number(m.steps) || 0;
    const totalOutput = Number(m.totalOutput) || 0;
    const updatedMs = m.updatedAt ? Date.parse(m.updatedAt) : 0;
    const now = Date.now();
    const prev = pulseActivityTracker.get(cid);
    const progressed = Boolean(prev && (steps > prev.steps || totalOutput > prev.totalOutput));
    const lastProgressAt = progressed ? now : (prev ? prev.lastProgressAt : 0);
    pulseActivityTracker.set(cid, { steps, totalOutput, lastProgressAt });
    const isWorking = (Number.isFinite(updatedMs) && updatedMs > 0 && now - updatedMs <= 6000) || (lastProgressAt > 0 && now - lastProgressAt <= 6000);
    return {
      ok: true,
      source: 'gemini-pulse',
      port: ep.port,
      tokPerSec: tps,
      isWorking,
      waitState: '',
      modelLabel: typeof m.activeModelLabel === 'string' ? m.activeModelLabel : (typeof m.activeModel === 'string' ? m.activeModel : ''),
      title: typeof data.activeTitle === 'string' ? data.activeTitle : '',
      convId: cid,
      steps,
      rounds: Number(m.turns) || 0,
      updatedAt: Number.isFinite(updatedMs) && updatedMs > 0 ? updatedMs : now,
    };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : 'fetch_failed', port: ep.port };
  }
}

async function getAggregatedTelemetry(config = {}, convId = '') {
  const sourcePref = (config && config.source) || 'builtin';
  const scope = (config && config.scope) || 'auto';
  const key = `${sourcePref}:${scope}:${convId || ''}`;
  const cached = telemetryCache.get(key);
  if (cached && Date.now() - cached.ts < TELEMETRY_CACHE_TTL_MS) {
    return cached.value;
  }

  let builtin = { ok: false, port: null, error: 'skipped' };
  let neko = { ok: false, port: null, error: 'skipped' };
  let pulse = { ok: false, port: null, error: 'skipped' };
  let chosen = null;

  if (sourcePref === 'neko') {
    neko = await fetchFromNeko(convId, scope);
    chosen = neko.ok ? neko : null;
  } else if (sourcePref === 'pulse') {
    pulse = await fetchFromPulse(convId, scope);
    chosen = pulse.ok ? pulse : null;
  } else if (sourcePref === 'auto') {
    builtin = await fetchFromBuiltinLs(convId, scope);
    if (builtin.ok) {
      chosen = builtin;
    } else {
      neko = await fetchFromNeko(convId, scope);
      if (neko.ok) chosen = neko;
      else {
        pulse = await fetchFromPulse(convId, scope);
        chosen = pulse.ok ? pulse : null;
      }
    }
  } else {
    // 'builtin' (default — 100% standalone, zero dependency on other plugins!)
    builtin = await fetchFromBuiltinLs(convId, scope);
    chosen = builtin.ok ? builtin : null;
  }

  const telemetry = chosen ? {
    ok: true,
    source: chosen.source,
    tokPerSec: chosen.tokPerSec,
    isWorking: chosen.isWorking,
    waitState: chosen.waitState || '',
    modelLabel: chosen.modelLabel || '',
    title: chosen.title || '',
    convId: chosen.convId || '',
    steps: chosen.steps || 0,
    rounds: chosen.rounds || 0,
    updatedAt: chosen.updatedAt || Date.now(),
  } : {
    ok: false,
    source: 'offline',
    tokPerSec: 0,
    isWorking: false,
    waitState: '',
    modelLabel: '',
    title: '',
    convId: convId || '',
    steps: 0,
    rounds: 0,
    updatedAt: Date.now(),
  };

  const value = {
    telemetry,
    upstream: {
      builtin: { reachable: Boolean(builtin.ok), port: builtin.port ?? null, via: builtin.via || null, error: builtin.ok ? null : (builtin.error || null) },
      neko: { reachable: Boolean(neko.ok), port: neko.port ?? null, error: neko.ok ? null : (neko.error || null) },
      pulse: { reachable: Boolean(pulse.ok), port: pulse.port ?? null, error: pulse.ok ? null : (pulse.error || null) },
    },
  };
  telemetryCache.set(key, { ts: Date.now(), value });
  if (telemetryCache.size > 16) {
    const oldest = telemetryCache.keys().next().value;
    if (oldest) telemetryCache.delete(oldest);
  }
  return value;
}

async function pingAllSources() {
  const [builtin, neko, pulse] = await Promise.all([
    fetchFromBuiltinLs('', 'auto'),
    fetchFromNeko('', 'auto'),
    fetchFromPulse('', 'auto'),
  ]);
  return {
    ok: true,
    builtin: {
      reachable: Boolean(builtin.ok),
      port: builtin.port ?? null,
      via: builtin.via || null,
      tokPerSec: builtin.ok ? builtin.tokPerSec : 0,
      isWorking: builtin.ok ? builtin.isWorking : false,
      error: builtin.ok ? null : (builtin.error || null),
    },
    neko: {
      reachable: Boolean(neko.ok),
      port: neko.port ?? null,
      tokPerSec: neko.ok ? neko.tokPerSec : 0,
      isWorking: neko.ok ? neko.isWorking : false,
      error: neko.ok ? null : (neko.error || null),
    },
    pulse: {
      reachable: Boolean(pulse.ok),
      port: pulse.port ?? null,
      tokPerSec: pulse.ok ? pulse.tokPerSec : 0,
      isWorking: pulse.ok ? pulse.isWorking : false,
      error: pulse.ok ? null : (pulse.error || null),
    },
  };
}

function clearTelemetryCache() {
  telemetryCache.clear();
}

module.exports = {
  parseDurationMs,
  calcMedian,
  discoverDaemonHub,
  fetchFromBuiltinLs,
  getAggregatedTelemetry,
  pingAllSources,
  clearTelemetryCache,
};
