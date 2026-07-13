import test from 'node:test';
import assert from 'node:assert/strict';

import { GameAudio } from '../public/audio.js';

test('브라우저 오디오 재개가 지연돼도 게임 시작 흐름을 막지 않는다', async () => {
  const originalWindow = globalThis.window;
  class SuspendedAudioContext {
    constructor() {
      this.state = 'suspended';
      this.destination = {};
    }

    createGain() {
      return { gain: { value: 0 }, connect() {} };
    }

    resume() {
      return new Promise(() => {});
    }
  }
  globalThis.window = { AudioContext: SuspendedAudioContext };

  try {
    const audio = new GameAudio();
    const completed = await Promise.race([
      audio.unlock().then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), 40)),
    ]);
    assert.equal(completed, true);
  } finally {
    globalThis.window = originalWindow;
  }
});
