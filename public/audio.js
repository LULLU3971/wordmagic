export class GameAudio {
  constructor() {
    this.context = null;
    this.master = null;
  }

  async unlock() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    if (!this.context) {
      this.context = new AudioContextClass();
      this.master = this.context.createGain();
      this.master.gain.value = 0.6;
      this.master.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') {
      try {
        const resumeResult = this.context.resume();
        resumeResult?.catch?.(() => {});
      } catch {
        // Audio feedback is optional; gameplay must never wait for it.
      }
    }
  }

  playTeacherStep(intensity = 0, gait = 'walk') {
    if (!this.context || !this.master || intensity <= 0) return;

    const now = this.context.currentTime;
    const duration = gait === 'chase' ? 0.16 : 0.21;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    const filter = this.context.createBiquadFilter();

    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(gait === 'chase' ? 92 : 76, now);
    oscillator.frequency.exponentialRampToValueAtTime(38, now + duration);
    filter.type = 'lowpass';
    filter.frequency.value = 240 + (intensity * 220);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.08 + (intensity * 0.25), now + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    oscillator.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    oscillator.start(now);
    oscillator.stop(now + duration + 0.02);
  }

  playUiTone(kind = 'confirm') {
    if (!this.context || !this.master) return;
    const now = this.context.currentTime;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = 'triangle';
    oscillator.frequency.value = kind === 'warning' ? 180 : 420;
    gain.gain.setValueAtTime(0.05, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    oscillator.connect(gain);
    gain.connect(this.master);
    oscillator.start(now);
    oscillator.stop(now + 0.13);
  }
}
