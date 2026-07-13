import { blocksVision, getVisionProfile } from './vision.js';

const TAU = Math.PI * 2;
const EPSILON = 1e-9;

function positiveInteger(value, fallback) {
  return Number.isInteger(value) && value >= 8 ? value : fallback;
}

function rayRectangleDistance(origin, direction, rectangle, maximumDistance) {
  const minimumX = Math.min(rectangle.x, rectangle.x + rectangle.width);
  const maximumX = Math.max(rectangle.x, rectangle.x + rectangle.width);
  const minimumY = Math.min(rectangle.y, rectangle.y + rectangle.height);
  const maximumY = Math.max(rectangle.y, rectangle.y + rectangle.height);
  let entry = 0;
  let exit = maximumDistance;

  for (const [coordinate, delta, minimum, maximum] of [
    [origin.x, direction.x, minimumX, maximumX],
    [origin.y, direction.y, minimumY, maximumY],
  ]) {
    if (Math.abs(delta) <= EPSILON) {
      if (coordinate < minimum || coordinate > maximum) return null;
      continue;
    }

    let near = (minimum - coordinate) / delta;
    let far = (maximum - coordinate) / delta;
    if (near > far) [near, far] = [far, near];
    entry = Math.max(entry, near);
    exit = Math.min(exit, far);
    if (entry > exit) return null;
  }

  if (exit < 0 || entry > maximumDistance) return null;
  return Math.max(0, entry);
}

function potentiallyReachable(origin, wall, maximumDistance) {
  const closestX = Math.max(
    Math.min(wall.x, wall.x + wall.width),
    Math.min(origin.x, Math.max(wall.x, wall.x + wall.width)),
  );
  const closestY = Math.max(
    Math.min(wall.y, wall.y + wall.height),
    Math.min(origin.y, Math.max(wall.y, wall.y + wall.height)),
  );
  return Math.hypot(origin.x - closestX, origin.y - closestY) <= maximumDistance;
}

export function castVisionRay(origin, angle, maximumDistance, walls = []) {
  const safeDistance = Number.isFinite(maximumDistance)
    ? Math.max(0, maximumDistance)
    : 0;
  const direction = { x: Math.cos(angle), y: Math.sin(angle) };
  let distance = safeDistance;

  for (const wall of Array.isArray(walls) ? walls : []) {
    if (!blocksVision(wall) || !potentiallyReachable(origin, wall, safeDistance)) continue;
    const hitDistance = rayRectangleDistance(origin, direction, wall, safeDistance);
    if (hitDistance !== null) distance = Math.min(distance, hitDistance);
  }

  return {
    x: origin.x + direction.x * distance,
    y: origin.y + direction.y * distance,
  };
}

export function buildVisibilityPolygons(observer, walls = [], options = {}) {
  const profile = getVisionProfile(observer);
  const nearRadius = Number.isFinite(options.nearRadius)
    ? Math.max(0, options.nearRadius)
    : profile.nearRadius;
  const forwardRange = Number.isFinite(options.forwardRange)
    ? Math.max(0, options.forwardRange)
    : profile.forwardRange;
  const halfAngle = Number.isFinite(options.halfAngle)
    ? Math.max(0, Math.min(Math.PI, options.halfAngle))
    : profile.halfAngle;
  const nearRayCount = positiveInteger(options.nearRayCount, 96);
  const forwardRayCount = positiveInteger(options.forwardRayCount, 100);
  const facing = Number.isFinite(observer?.facing) ? observer.facing : 0;
  const origin = {
    x: Number.isFinite(observer?.x) ? observer.x : 0,
    y: Number.isFinite(observer?.y) ? observer.y : 0,
  };

  const near = [];
  for (let index = 0; index < nearRayCount; index += 1) {
    const angle = (index / nearRayCount) * TAU;
    near.push(castVisionRay(origin, angle, nearRadius, walls));
  }

  const forward = [{ ...origin }];
  for (let index = 0; index <= forwardRayCount; index += 1) {
    const ratio = index / forwardRayCount;
    const angle = facing - halfAngle + ratio * halfAngle * 2;
    forward.push(castVisionRay(origin, angle, forwardRange, walls));
  }

  return {
    near,
    forward,
    profile,
  };
}
