import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeThreatIntensity,
  createFootstepEvent,
  getThreatVisuals,
} from '../shared/threat.js';

test('선생님이 가까워질수록 발걸음 위협 강도가 단조 증가한다', () => {
  const far = computeThreatIntensity({ distance: 650, moving: true });
  const middle = computeThreatIntensity({ distance: 380, moving: true });
  const near = computeThreatIntensity({ distance: 90, moving: true });

  assert.ok(far < middle);
  assert.ok(middle < near);
  assert.equal(near, 1);
});

test('선생님이 멈추거나 감지 범위 밖이면 위협 강도는 0이다', () => {
  assert.equal(computeThreatIntensity({ distance: 100, moving: false }), 0);
  assert.equal(computeThreatIntensity({ distance: 721, moving: true }), 0);
});

test('벽 차폐 계수가 발걸음 위협 강도를 낮춘다', () => {
  const open = computeThreatIntensity({ distance: 260, moving: true });
  const blocked = computeThreatIntensity({
    distance: 260,
    moving: true,
    occlusion: 0.4,
  });

  assert.ok(blocked < open);
  assert.ok(blocked > 0);
});

test('가장자리 효과는 화면을 가리지 않는 상한을 지킨다', () => {
  const desktop = getThreatVisuals(1, { width: 1920, height: 1080 });
  const mobile = getThreatVisuals(1, { width: 375, height: 667 });

  assert.ok(desktop.edgeWidth <= Math.min(36, 1080 * 0.045));
  assert.ok(mobile.edgeWidth <= Math.min(36, 375 * 0.045));
  assert.ok(desktop.opacity <= 0.3);
  assert.ok(mobile.opacity <= 0.3);
});

test('동작 감소 설정은 강도를 유지하되 움직이는 맥동을 끈다', () => {
  const normal = getThreatVisuals(0.7, { width: 1280, height: 720 });
  const reduced = getThreatVisuals(0.7, {
    width: 1280,
    height: 720,
    reducedMotion: true,
  });

  assert.equal(reduced.intensity, normal.intensity);
  assert.equal(normal.animated, true);
  assert.equal(reduced.animated, false);
});

test('하나의 발걸음 이벤트가 소리와 화면을 동기화하되 좌표는 숨긴다', () => {
  const event = createFootstepEvent({
    sequence: 12,
    serverTick: 420,
    distance: 220,
    moving: true,
    gait: 'chase',
  });

  assert.equal(event.type, 'teacher-step');
  assert.equal(event.audio.intensity, event.visual.intensity);
  assert.equal(event.sequence, 12);
  assert.equal('x' in event, false);
  assert.equal('y' in event, false);
});

test('발소리 이벤트 강도는 거리 역산을 어렵게 하도록 6단계로 양자화한다', () => {
  const allowedIntensities = new Set([0, 0.2, 0.4, 0.6, 0.8, 1]);
  const observed = new Set();

  for (let distance = 0; distance <= 900; distance += 5) {
    const event = createFootstepEvent({
      sequence: distance,
      serverTick: 1,
      distance,
      moving: true,
    });
    observed.add(event.audio.intensity);
    assert.equal(allowedIntensities.has(event.audio.intensity), true);
    assert.equal(event.visual.intensity, event.audio.intensity);
  }

  assert.deepEqual([...observed].sort((a, b) => a - b), [...allowedIntensities]);
});
