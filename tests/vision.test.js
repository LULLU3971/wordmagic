import test from 'node:test';
import assert from 'node:assert/strict';

import {
  canSee,
  getVisionProfile,
  VISION_PROFILES,
} from '../shared/vision.js';

const observer = { x: 100, y: 100, facing: 0 };

test('near vision sees targets behind the observer', () => {
  assert.equal(canSee(observer, { x: 35, y: 100 }, []), true);
});

test('forward cone sees a distant target in front', () => {
  assert.equal(canSee(observer, { x: 500, y: 120 }, []), true);
});

test('a target behind the observer and outside near vision is hidden', () => {
  assert.equal(canSee(observer, { x: -120, y: 100 }, []), false);
});

test('a structural wall blocks line of sight', () => {
  const walls = [{ x: 250, y: 40, width: 40, height: 140 }];
  assert.equal(canSee(observer, { x: 500, y: 100 }, walls), false);
});

test('targets beyond maximum forward range are hidden', () => {
  assert.equal(canSee(observer, { x: 700, y: 100 }, []), false);
});

test('server visibility exposes the shared student and teacher vision profiles', () => {
  assert.deepEqual(getVisionProfile({ role: 'student' }), VISION_PROFILES.student);
  assert.deepEqual(getVisionProfile({ role: 'teacher' }), VISION_PROFILES.teacher);
});

test('low furniture does not hide players but structural walls do', () => {
  const target = { x: 300, y: 100 };
  const furniture = [{
    x: 180,
    y: 60,
    width: 30,
    height: 80,
    kind: 'furniture',
    blocksVision: false,
  }];
  const structure = furniture.map((wall) => ({
    ...wall,
    kind: 'structure',
    blocksVision: true,
  }));

  assert.equal(canSee(observer, target, furniture), true);
  assert.equal(canSee(observer, target, structure), false);
});

test('장착한 시야 퍽과 위장 캐릭터 수정치를 서버 판정에도 적용한다', () => {
  const teacher = {
    x: 0,
    y: 0,
    facing: 0,
    role: 'teacher',
    modifiers: { visionRangeMultiplier: 1.12 },
  };
  assert.equal(canSee(teacher, { x: 560, y: 0 }, []), true);

  const student = {
    x: 0,
    y: 0,
    facing: 0,
    role: 'student',
    modifiers: { nearVisionMultiplier: 1.12 },
  };
  assert.equal(canSee(student, { x: -105, y: 0 }, []), true);

  const hiddenTarget = {
    x: 500,
    y: 0,
    modifiers: { stealthVisibilityMultiplier: 0.9 },
  };
  assert.equal(canSee({ x: 0, y: 0, facing: 0, role: 'teacher' }, hiddenTarget, []), false);
});
