import test from 'node:test';
import assert from 'node:assert/strict';

import { findPath } from '../shared/pathfinding.js';

const options = {
  bounds: { x: 0, y: 0, width: 400, height: 300 },
  cellSize: 20,
  padding: 8,
};

function inside(point, rect) {
  return point.x > rect.x
    && point.x < rect.x + rect.width
    && point.y > rect.y
    && point.y < rect.y + rect.height;
}

test('열린 공간에서는 시작점과 도착점을 잇는 경로를 반환한다', () => {
  const path = findPath({ x: 20, y: 20 }, { x: 360, y: 260 }, [], options);

  assert.ok(path.length >= 2);
  assert.deepEqual(path[0], { x: 20, y: 20 });
  assert.deepEqual(path.at(-1), { x: 360, y: 260 });
});

test('가로막는 직사각형을 통과하지 않고 우회한다', () => {
  const wall = { x: 170, y: 0, width: 60, height: 220 };
  const path = findPath(
    { x: 40, y: 80 },
    { x: 360, y: 80 },
    [wall],
    options,
  );

  assert.ok(path.length > 2);
  assert.equal(path.some((point) => inside(point, wall)), false);
  assert.ok(path.some((point) => point.y > wall.y + wall.height));
});

test('맵을 완전히 가로막는 벽 너머는 도달 불가로 반환한다', () => {
  const wall = { x: 180, y: 0, width: 40, height: 300 };
  const path = findPath(
    { x: 40, y: 150 },
    { x: 360, y: 150 },
    [wall],
    options,
  );

  assert.deepEqual(path, []);
});
