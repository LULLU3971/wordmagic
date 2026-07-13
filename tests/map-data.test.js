import test from 'node:test';
import assert from 'node:assert/strict';

import { SCHOOL_MAP } from '../shared/map-data.js';
import { findPath } from '../shared/pathfinding.js';
import { canSee } from '../shared/vision.js';

const ORIGINAL_AREA = 1000 * 720;

function contains(zone, point) {
  return point.x > zone.x
    && point.x < zone.x + zone.width
    && point.y > zone.y
    && point.y < zone.y + zone.height;
}

function pathLength(path) {
  let total = 0;
  for (let index = 1; index < path.length; index += 1) {
    total += Math.hypot(
      path[index].x - path[index - 1].x,
      path[index].y - path[index - 1].y,
    );
  }
  return total;
}

function pointOverlapsObstacle(point, obstacle, padding) {
  return point.x >= obstacle.x - padding
    && point.x <= obstacle.x + obstacle.width + padding
    && point.y >= obstacle.y - padding
    && point.y <= obstacle.y + obstacle.height + padding;
}

test('the school map has exactly ten times the original playable area', () => {
  assert.equal(SCHOOL_MAP.bounds.width, 3200);
  assert.equal(SCHOOL_MAP.bounds.height, 2250);
  assert.equal(
    SCHOOL_MAP.bounds.width * SCHOOL_MAP.bounds.height,
    ORIGINAL_AREA * 10,
  );
});

test('the map defines at least ten named rooms and three distinct corridors', () => {
  const rooms = SCHOOL_MAP.zones.filter(({ kind }) => kind === 'room');
  const corridors = SCHOOL_MAP.zones.filter(({ kind }) => kind === 'corridor');

  assert.ok(rooms.length >= 10);
  assert.ok(corridors.length >= 3);
  assert.equal(new Set(rooms.map(({ id }) => id)).size, rooms.length);
  assert.ok(rooms.every(({ label }) => typeof label === 'string' && label.length > 0));
});

test('structural walls, furniture, and room door gaps are explicitly distinguished', () => {
  const structures = SCHOOL_MAP.walls.filter(({ kind }) => kind === 'structure');
  const furniture = SCHOOL_MAP.walls.filter(({ kind }) => kind === 'furniture');

  assert.ok(structures.length > 0);
  assert.ok(furniture.length > 0);
  assert.ok(SCHOOL_MAP.doors.length >= 10);
  assert.ok(SCHOOL_MAP.doors.every(({ roomId, width }) => roomId && width >= 100));
});

test('students start in different rooms and the teacher starts in a separate room', () => {
  const rooms = new Map(
    SCHOOL_MAP.zones
      .filter(({ kind }) => kind === 'room')
      .map((zone) => [zone.id, zone]),
  );
  const studentRooms = SCHOOL_MAP.studentSpawns.map(({ roomId }) => roomId);

  assert.equal(new Set(studentRooms).size, SCHOOL_MAP.studentSpawns.length);
  assert.equal(studentRooms.includes(SCHOOL_MAP.teacherSpawn.roomId), false);
  for (const spawn of SCHOOL_MAP.studentSpawns) {
    assert.ok(contains(rooms.get(spawn.roomId), spawn));
  }
  assert.ok(contains(rooms.get(SCHOOL_MAP.teacherSpawn.roomId), SCHOOL_MAP.teacherSpawn));
});

test('every student spawn has a safe, wall-hidden route at least 1600 units from the teacher', () => {
  for (const spawn of SCHOOL_MAP.studentSpawns) {
    assert.equal(canSee(SCHOOL_MAP.teacherSpawn, spawn, SCHOOL_MAP.walls), false);
    const path = findPath(spawn, SCHOOL_MAP.teacherSpawn, SCHOOL_MAP.walls, {
      bounds: SCHOOL_MAP.bounds,
      cellSize: 60,
      padding: 23,
    });

    assert.ok(path.length >= 2, `no route from ${spawn.roomId} to teacher spawn`);
    assert.ok(
      pathLength(path) >= 1600,
      `route from ${spawn.roomId} was shorter than 1600`,
    );
  }
});

test('every teacher patrol point clears obstacles and connects to both neighbors', () => {
  const teacherClearance = 20 + 3;
  const { patrolPoints } = SCHOOL_MAP;

  for (let index = 0; index < patrolPoints.length; index += 1) {
    const point = patrolPoints[index];
    const previous = patrolPoints[(index - 1 + patrolPoints.length) % patrolPoints.length];
    const next = patrolPoints[(index + 1) % patrolPoints.length];

    for (const obstacle of SCHOOL_MAP.walls) {
      assert.equal(
        pointOverlapsObstacle(point, obstacle, teacherClearance),
        false,
        `patrol point ${index} overlaps ${obstacle.furnitureType ?? obstacle.kind}`,
      );
    }

    for (const [label, neighbor] of [['previous', previous], ['next', next]]) {
      const path = findPath(point, neighbor, SCHOOL_MAP.walls, {
        bounds: SCHOOL_MAP.bounds,
        cellSize: 60,
        padding: teacherClearance,
      });
      assert.ok(path.length >= 2, `patrol point ${index} cannot reach ${label} point`);
    }
  }
});
