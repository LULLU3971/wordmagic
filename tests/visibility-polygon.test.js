import test from 'node:test';
import assert from 'node:assert/strict';

import { buildVisibilityPolygons } from '../shared/visibility-polygon.js';

const observer = { x: 100, y: 100, facing: 0, role: 'teacher' };

function pointOnHorizontalRay(points) {
  return points.find((point) => Math.abs(point.y - observer.y) < 1e-6 && point.x > observer.x);
}

test('the circular near-vision polygon stops at a structural wall', () => {
  const wall = { x: 140, y: 40, width: 20, height: 120, kind: 'structure' };
  const polygons = buildVisibilityPolygons(observer, [wall], {
    nearRayCount: 36,
    forwardRayCount: 36,
  });
  const endpoint = pointOnHorizontalRay(polygons.near);

  assert.ok(endpoint);
  assert.ok(Math.abs(endpoint.x - wall.x) < 1e-6);
});

test('the forward vision fan stops at a structural wall', () => {
  const wall = { x: 250, y: 40, width: 20, height: 120, kind: 'structure' };
  const polygons = buildVisibilityPolygons(observer, [wall], {
    nearRayCount: 36,
    forwardRayCount: 36,
  });
  const endpoint = pointOnHorizontalRay(polygons.forward);

  assert.ok(endpoint);
  assert.ok(Math.abs(endpoint.x - wall.x) < 1e-6);
});

test('vision continues through a doorway between two wall segments', () => {
  const walls = [
    { x: 250, y: 20, width: 20, height: 70, kind: 'structure' },
    { x: 250, y: 110, width: 20, height: 70, kind: 'structure' },
  ];
  const polygons = buildVisibilityPolygons(observer, walls, {
    nearRayCount: 36,
    forwardRayCount: 36,
  });
  const endpoint = pointOnHorizontalRay(polygons.forward);

  assert.ok(endpoint.x > 500);
});

test('low furniture can block movement without blocking the visibility mask', () => {
  const furniture = {
    x: 140,
    y: 40,
    width: 20,
    height: 120,
    kind: 'furniture',
    blocksVision: false,
  };
  const polygons = buildVisibilityPolygons(observer, [furniture], {
    nearRayCount: 36,
    forwardRayCount: 36,
  });

  assert.ok(pointOnHorizontalRay(polygons.near).x > furniture.x + furniture.width);
});

