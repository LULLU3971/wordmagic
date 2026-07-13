import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createHealthState,
  applyHit,
  heal,
  revive,
  rescue,
  tickHealth,
} from '../shared/health-system.js';

test('건강 메타데이터는 정상 상태와 비활성 타이머로 초기화된다', () => {
  assert.deepEqual(createHealthState(), {
    healthState: 'healthy',
    escapeBoostRemaining: 0,
    escapeBoostMultiplier: 1,
    hitProtectionRemaining: 0,
  });
});

test('첫 피격과 두 번째 유효 피격의 결과가 각각 부상과 쓰러짐이다', () => {
  const survivor = createHealthState();

  assert.equal(applyHit(survivor), 'injured');
  assert.equal(survivor.healthState, 'injured');
  assert.equal(applyHit(survivor), 'protected');

  tickHealth(survivor, 1.21);
  assert.equal(applyHit(survivor), 'downed');
  assert.equal(survivor.healthState, 'downed');
});

test('치료는 부상을 정상으로, 부축과 구출은 쓰러짐을 부상으로 회복한다', () => {
  const survivor = createHealthState();
  survivor.healthState = 'injured';
  assert.equal(heal(survivor), true);
  assert.equal(survivor.healthState, 'healthy');

  survivor.healthState = 'downed';
  assert.equal(revive(survivor), true);
  assert.equal(survivor.healthState, 'injured');

  survivor.healthState = 'downed';
  assert.equal(rescue(survivor), true);
  assert.equal(survivor.healthState, 'injured');
});

test('유효하지 않은 경과 시간은 건강 타이머를 변경하지 않는다', () => {
  const survivor = createHealthState();
  applyHit(survivor);
  const before = { ...survivor };

  tickHealth(survivor, -1);
  assert.deepEqual(survivor, before);
});
