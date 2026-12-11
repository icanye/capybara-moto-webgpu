export type FpsTier = 'good' | 'mid' | 'low';

/**
 * Pure rolling-window FPS counter (zero DOM/Three.js dependencies).
 * Samples frame timestamps over a configurable window (default 500ms)
 * for crisp, jitter-free real-time frame rate readout.
 */
export class FpsTracker {
  private readonly windowMs: number;
  private readonly timestamps: number[] = [];
  private currentFps = 0;

  constructor(windowMs = 500) {
    this.windowMs = Math.max(100, windowMs);
  }

  public sample(nowMs: number): number {
    this.timestamps.push(nowMs);
    const cutoff = nowMs - this.windowMs;
    while (this.timestamps.length > 2 && this.timestamps[0] < cutoff) {
      this.timestamps.shift();
    }

    if (this.timestamps.length >= 2) {
      const spanMs = this.timestamps[this.timestamps.length - 1] - this.timestamps[0];
      if (spanMs > 0) {
        const raw = ((this.timestamps.length - 1) * 1000) / spanMs;
        this.currentFps = Math.max(1, Math.min(240, Math.round(raw)));
      }
    }
    return this.currentFps;
  }

  public getFps(): number {
    return this.currentFps;
  }

  public getTier(): FpsTier {
    if (this.currentFps >= 45) return 'good';
    if (this.currentFps >= 24) return 'mid';
    return 'low';
  }

  public reset(): void {
    this.timestamps.length = 0;
    this.currentFps = 0;
  }
}
