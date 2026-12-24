'use strict';

const BUILTIN_SKINS = Object.freeze([
  Object.freeze({ id: 'gemini', label: 'Gemini 猫娘', file: 'assets/default.gif', displayName: 'IMG_1430.GIF' }),
  Object.freeze({ id: 'deepseek', label: 'DeepSeek 鲸鱼娘', file: 'assets/skins/deepseek.gif', displayName: 'deepseek_tailwag.gif' }),
  Object.freeze({ id: 'gpt', label: 'GPT 龙娘', file: 'assets/skins/gpt.gif', displayName: 'gpt_tailwag.gif' }),
  Object.freeze({ id: 'glm', label: 'GLM 狐娘', file: 'assets/skins/glm.gif', displayName: 'glm_tailwag.gif' }),
  Object.freeze({ id: 'all4', label: '四人同步', file: 'assets/skins/all4.gif', displayName: 'all4_ai_girls_sync.gif' }),
]);

const DEFAULT_CONFIG = Object.freeze({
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
});

const VALID_SIDES = new Set(['right', 'left']);
const VALID_IDLE_MODES = new Set(['min', 'slow', 'pause', 'normal']);
const VALID_CURVES = new Set(['sqrt', 'linear', 'log', 'quad']);
const VALID_SOURCES = new Set(['builtin', 'auto', 'neko', 'pulse']);
const VALID_SCOPES = new Set(['auto', 'active', 'any-working']);
const VALID_SKINS = new Set([...BUILTIN_SKINS.map((s) => s.id), 'custom']);

function getBuiltinSkin(id) {
  return BUILTIN_SKINS.find((s) => s.id === id) || BUILTIN_SKINS[0];
}

function clamp(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  if (num < min) return min;
  if (num > max) return max;
  return num;
}

function round2(num) {
  return Math.round(Number(num) * 100) / 100;
}

function sanitizePokeText(raw, fallback = DEFAULT_CONFIG.pokeText) {
  if (typeof raw !== 'string') return fallback;
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.replace(/[\u0000-\u001f\u007f]/g, '').trim())
    .filter(Boolean)
    .slice(0, 20)
    .map((line) => line.slice(0, 60));
  if (lines.length === 0) return fallback;
  return lines.join('\n');
}

function sanitizeGifName(raw, fallback = DEFAULT_CONFIG.gifName) {
  if (typeof raw !== 'string') return fallback;
  const base = raw.replace(/[\\/]/g, '/').split('/').pop() || '';
  const cleaned = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, 80);
}

function sanitizeConfig(input = {}, base = DEFAULT_CONFIG) {
  const src = input && typeof input === 'object' ? input : {};
  const b = { ...DEFAULT_CONFIG, ...(base && typeof base === 'object' ? base : {}) };

  const minSpeed = round2(clamp(src.minSpeed ?? b.minSpeed, 0.1, 2.0, DEFAULT_CONFIG.minSpeed));
  const rawMaxSpeed = round2(clamp(src.maxSpeed ?? b.maxSpeed, 1.0, 8.0, DEFAULT_CONFIG.maxSpeed));
  const maxSpeed = Math.max(minSpeed, rawMaxSpeed);

  const tpsFloor = Math.round(clamp(src.tpsFloor ?? b.tpsFloor, 0, 200, DEFAULT_CONFIG.tpsFloor));
  const rawCeiling = Math.round(clamp(src.tpsCeiling ?? b.tpsCeiling, 40, 1000, DEFAULT_CONFIG.tpsCeiling));
  const tpsCeiling = Math.max(tpsFloor + 1, rawCeiling);

  const side = VALID_SIDES.has(src.side) ? src.side : (VALID_SIDES.has(b.side) ? b.side : DEFAULT_CONFIG.side);
  const idleMode = VALID_IDLE_MODES.has(src.idleMode) ? src.idleMode : (VALID_IDLE_MODES.has(b.idleMode) ? b.idleMode : DEFAULT_CONFIG.idleMode);
  const curve = VALID_CURVES.has(src.curve) ? src.curve : (VALID_CURVES.has(b.curve) ? b.curve : DEFAULT_CONFIG.curve);
  const source = VALID_SOURCES.has(src.source) ? src.source : (VALID_SOURCES.has(b.source) ? b.source : DEFAULT_CONFIG.source);
  const scope = VALID_SCOPES.has(src.scope) ? src.scope : (VALID_SCOPES.has(b.scope) ? b.scope : DEFAULT_CONFIG.scope);
  const skin = VALID_SKINS.has(src.skin) ? src.skin : (VALID_SKINS.has(b.skin) ? b.skin : DEFAULT_CONFIG.skin);

  const gifVersionRaw = Number(src.gifVersion ?? b.gifVersion);
  const gifVersion = Number.isFinite(gifVersionRaw) && gifVersionRaw >= 1 ? Math.floor(gifVersionRaw) : DEFAULT_CONFIG.gifVersion;

  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : Boolean(b.enabled),
    skin,
    side,
    gapPx: Math.round(clamp(src.gapPx ?? b.gapPx, -40, 120, DEFAULT_CONFIG.gapPx)),
    offsetYPx: Math.round(clamp(src.offsetYPx ?? b.offsetYPx, -200, 400, DEFAULT_CONFIG.offsetYPx)),
    sizePx: Math.round(clamp(src.sizePx ?? b.sizePx, 56, 260, DEFAULT_CONFIG.sizePx)),
    idleMode,
    idleSpeed: round2(clamp(src.idleSpeed ?? b.idleSpeed, 0, 1.5, DEFAULT_CONFIG.idleSpeed)),
    minSpeed,
    maxSpeed,
    tpsFloor,
    tpsCeiling,
    curve,
    source,
    scope,
    showBadge: typeof src.showBadge === 'boolean' ? src.showBadge : Boolean(b.showBadge),
    flipX: typeof src.flipX === 'boolean' ? src.flipX : Boolean(b.flipX),
    autoFlipLeft: typeof src.autoFlipLeft === 'boolean' ? src.autoFlipLeft : Boolean(b.autoFlipLeft),
    opacity: round2(clamp(src.opacity ?? b.opacity, 0.25, 1.0, DEFAULT_CONFIG.opacity)),
    smoothing: round2(clamp(src.smoothing ?? b.smoothing, 0.05, 0.6, DEFAULT_CONFIG.smoothing)),
    pokeText: sanitizePokeText(src.pokeText ?? b.pokeText, DEFAULT_CONFIG.pokeText),
    pokeSpinEnabled: typeof src.pokeSpinEnabled === 'boolean' ? src.pokeSpinEnabled : Boolean(b.pokeSpinEnabled),
    gifName: sanitizeGifName(src.gifName ?? b.gifName, DEFAULT_CONFIG.gifName),
    gifVersion,
  };
}

function evaluateCurve(norm, curve = 'sqrt') {
  const x = clamp(norm, 0, 1, 0);
  switch (curve) {
    case 'linear':
      return x;
    case 'log':
      return Math.log1p(x * 9) / Math.log1p(9);
    case 'quad':
      return x * x;
    case 'sqrt':
    default:
      return Math.sqrt(x);
  }
}

function computeTargetSpeed(config, telemetry) {
  const cfg = sanitizeConfig(config);
  const tel = telemetry && typeof telemetry === 'object' ? telemetry : {};
  const isWorking = Boolean(tel.isWorking);
  const tps = Math.max(0, Number(tel.tokPerSec) || 0);

  if (!isWorking) {
    if (cfg.idleMode === 'pause') return 0;
    if (cfg.idleMode === 'normal') return 1;
    if (cfg.idleMode === 'slow') return round2(cfg.idleSpeed);
    return round2(cfg.minSpeed);
  }

  if (tps <= 0) {
    return round2(cfg.minSpeed);
  }

  const span = Math.max(1, cfg.tpsCeiling - cfg.tpsFloor);
  const norm = clamp((tps - cfg.tpsFloor) / span, 0, 1, 0);
  const k = evaluateCurve(norm, cfg.curve);
  return round2(cfg.minSpeed + (cfg.maxSpeed - cfg.minSpeed) * k);
}

module.exports = {
  BUILTIN_SKINS,
  DEFAULT_CONFIG,
  clamp,
  round2,
  getBuiltinSkin,
  sanitizePokeText,
  sanitizeGifName,
  sanitizeConfig,
  evaluateCurve,
  computeTargetSpeed,
};
