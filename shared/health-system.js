export const HEALTH_STATES = Object.freeze({
  HEALTHY: 'healthy',
  INJURED: 'injured',
  DOWNED: 'downed',
});

export const DEFAULT_HIT_EFFECTS = Object.freeze({
  escapeBoostSeconds: 1.4,
  escapeBoostMultiplier: 1.25,
  hitProtectionSeconds: 1.2,
});

function finitePositive(value, fallback) {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function clearTemporaryEffects(survivor) {
  survivor.escapeBoostRemaining = 0;
  survivor.escapeBoostMultiplier = 1;
  survivor.hitProtectionRemaining = 0;
}

export function createHealthState() {
  return {
    healthState: HEALTH_STATES.HEALTHY,
    escapeBoostRemaining: 0,
    escapeBoostMultiplier: 1,
    hitProtectionRemaining: 0,
  };
}

export function applyHit(survivor, options = {}) {
  if (!survivor || survivor.healthState === HEALTH_STATES.DOWNED) {
    return 'ignored';
  }

  if (survivor.hitProtectionRemaining > 0) return 'protected';

  if (survivor.healthState === HEALTH_STATES.HEALTHY) {
    survivor.healthState = HEALTH_STATES.INJURED;
    survivor.escapeBoostRemaining = finitePositive(
      options.escapeBoostSeconds,
      DEFAULT_HIT_EFFECTS.escapeBoostSeconds,
    );
    survivor.escapeBoostMultiplier = finitePositive(
      options.escapeBoostMultiplier,
      DEFAULT_HIT_EFFECTS.escapeBoostMultiplier,
    );
    survivor.hitProtectionRemaining = finitePositive(
      options.hitProtectionSeconds,
      DEFAULT_HIT_EFFECTS.hitProtectionSeconds,
    );
    return 'injured';
  }

  survivor.healthState = HEALTH_STATES.DOWNED;
  clearTemporaryEffects(survivor);
  return 'downed';
}

export function heal(survivor) {
  if (!survivor || survivor.healthState !== HEALTH_STATES.INJURED) return false;
  survivor.healthState = HEALTH_STATES.HEALTHY;
  clearTemporaryEffects(survivor);
  return true;
}

export function revive(survivor) {
  if (!survivor || survivor.healthState !== HEALTH_STATES.DOWNED) return false;
  survivor.healthState = HEALTH_STATES.INJURED;
  clearTemporaryEffects(survivor);
  return true;
}

export function rescue(survivor) {
  if (!survivor) return false;
  survivor.healthState = HEALTH_STATES.INJURED;
  clearTemporaryEffects(survivor);
  return true;
}

export function tickHealth(survivor, dt) {
  if (!survivor || !Number.isFinite(dt) || dt <= 0) return survivor;

  survivor.escapeBoostRemaining = Math.max(
    0,
    (survivor.escapeBoostRemaining || 0) - dt,
  );
  survivor.hitProtectionRemaining = Math.max(
    0,
    (survivor.hitProtectionRemaining || 0) - dt,
  );
  if (survivor.escapeBoostRemaining === 0) survivor.escapeBoostMultiplier = 1;
  return survivor;
}
