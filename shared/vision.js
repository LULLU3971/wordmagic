export const VISION_PROFILES = Object.freeze({
  student: Object.freeze({
    nearRadius: 96,
    forwardRange: 430,
    halfAngle: Math.PI / 3.6,
  }),
  teacher: Object.freeze({
    nearRadius: 118,
    forwardRange: 520,
    halfAngle: Math.PI / 4,
  }),
});

function isFinitePoint(point) {
  return point
    && Number.isFinite(point.x)
    && Number.isFinite(point.y);
}

function validRectangle(rectangle) {
  return rectangle
    && Number.isFinite(rectangle.x)
    && Number.isFinite(rectangle.y)
    && Number.isFinite(rectangle.width)
    && Number.isFinite(rectangle.height);
}

export function blocksVision(wall) {
  return validRectangle(wall) && wall.blocksVision !== false;
}

export function getVisionProfile(observer) {
  const base = observer?.role === 'teacher'
    ? VISION_PROFILES.teacher
    : VISION_PROFILES.student;
  const modifiers = observer?.modifiers ?? {};
  return {
    nearRadius: base.nearRadius * (modifiers.nearVisionMultiplier ?? 1),
    forwardRange: base.forwardRange * (modifiers.visionRangeMultiplier ?? 1),
    halfAngle: base.halfAngle,
  };
}

export function segmentIntersectsRectangle(start, end, rectangle) {
  if (!isFinitePoint(start) || !isFinitePoint(end) || !validRectangle(rectangle)) {
    return false;
  }

  const left = Math.min(rectangle.x, rectangle.x + rectangle.width);
  const right = Math.max(rectangle.x, rectangle.x + rectangle.width);
  const top = Math.min(rectangle.y, rectangle.y + rectangle.height);
  const bottom = Math.max(rectangle.y, rectangle.y + rectangle.height);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  let entry = 0;
  let exit = 1;

  for (const [direction, distance] of [
    [-dx, start.x - left],
    [dx, right - start.x],
    [-dy, start.y - top],
    [dy, bottom - start.y],
  ]) {
    if (direction === 0) {
      if (distance < 0) return false;
      continue;
    }

    const ratio = distance / direction;
    if (direction < 0) entry = Math.max(entry, ratio);
    else exit = Math.min(exit, ratio);
    if (entry > exit) return false;
  }

  return true;
}

export function hasClearLineOfSight(observer, target, walls = []) {
  const safeWalls = Array.isArray(walls) ? walls : [];
  return !safeWalls.some((wall) => (
    blocksVision(wall) && segmentIntersectsRectangle(observer, target, wall)
  ));
}

export function canSee(observer, target, walls = []) {
  if (!isFinitePoint(observer) || !isFinitePoint(target)) return false;

  const dx = target.x - observer.x;
  const dy = target.y - observer.y;
  const distance = Math.hypot(dx, dy);
  const profile = getVisionProfile(observer);
  const stealthMultiplier = target?.modifiers?.stealthVisibilityMultiplier ?? 1;
  const nearRadius = profile.nearRadius * stealthMultiplier;
  const forwardRange = profile.forwardRange * stealthMultiplier;

  if (!hasClearLineOfSight(observer, target, walls)) return false;
  if (distance <= nearRadius) return true;
  if (distance > forwardRange) return false;

  const facing = Number.isFinite(observer.facing) ? observer.facing : 0;
  const targetAngle = Math.atan2(dy, dx);
  const angleDifference = Math.atan2(
    Math.sin(targetAngle - facing),
    Math.cos(targetAngle - facing),
  );

  return Math.abs(angleDifference) <= profile.halfAngle;
}
