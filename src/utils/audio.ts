/**
 * Subtle classic museum sound effects synthesized via Web Audio API.
 * No external audio files required; automatically respects mute state.
 */
class SalonAudio {
  private ctx: AudioContext | null = null;
  private muted = false;

  public setMuted(muted: boolean) {
    this.muted = muted;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  private getContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private playTone(
    freq: number,
    duration: number,
    type: OscillatorType = 'triangle',
    gainPeak = 0.08,
    delay = 0,
  ) {
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  /** Soft wooden click when revealing a canvas tile. */
  public playReveal() {
    this.playTone(320, 0.085, 'triangle', 0.055, 0);
    this.playTone(540, 0.06, 'sine', 0.03, 0.012);
  }

  /** Delicate brass bell chime when a player hits their buzz button. */
  public playBuzz() {
    this.playTone(659.25, 0.36, 'sine', 0.08, 0);
    this.playTone(987.77, 0.28, 'triangle', 0.04, 0.03);
  }

  /** Warm classical major triad on correct answer. */
  public playCorrect() {
    this.playTone(392.0, 0.42, 'triangle', 0.075, 0);
    this.playTone(493.88, 0.46, 'triangle', 0.07, 0.08);
    this.playTone(587.33, 0.55, 'sine', 0.08, 0.16);
    this.playTone(783.99, 0.72, 'sine', 0.065, 0.24);
  }

  /** Muted low cello-like minor drop on incorrect answer. */
  public playWrong() {
    this.playTone(220.0, 0.32, 'triangle', 0.08, 0);
    this.playTone(196.0, 0.45, 'sawtooth', 0.035, 0.11);
  }

  /** Subtle chord when revealing without a guess. */
  public playShowSolution() {
    this.playTone(293.66, 0.36, 'triangle', 0.06, 0);
    this.playTone(440.0, 0.48, 'sine', 0.05, 0.08);
  }

  /** Warm celebratory cadence at game completion. */
  public playFinale() {
    this.playTone(261.63, 0.45, 'triangle', 0.07, 0);
    this.playTone(329.63, 0.45, 'triangle', 0.065, 0.1);
    this.playTone(392.0, 0.52, 'triangle', 0.07, 0.2);
    this.playTone(523.25, 0.85, 'sine', 0.085, 0.32);
  }
}

export const salonAudio = new SalonAudio();
