export const FRAME_LIMITS = [0, 30, 45, 60, 90, 120] as const;
export type FrameLimit = typeof FRAME_LIMITS[number];

export function parseFrameLimit(value: unknown): FrameLimit {
  return FRAME_LIMITS.find(limit => limit === value) ?? 0;
}

// Only gate 3D draws. Input, prediction, audio and the HUD run
// independently. Deadlines retain fractions across refresh rates (e.g. 45/60).
export class FramePacing {
  fps = 0;
  scale = 1;
  private deadline = 0;
  private previous = -1;
  private sampleStart = 0;
  private frames = 0;
  private callbacks = 0;
  private refresh = 60;
  private slow = 0;
  private stable = 0;
  private canRaiseAt = 0;

  pixelRatio(base: number, native: number): number {
    // Never render above physical resolution or bank unused scale increases.
    this.scale = Math.min(this.scale, native / base);
    return base * this.scale;
  }

  reset(): void {
    this.previous = -1;
    this.scale = 1;
    this.refresh = 60;
    this.canRaiseAt = 0;
    this.fps = 0;
  }

  shouldDraw(now: number, limit: FrameLimit, adaptive: boolean): boolean {
    if (this.previous < 0 || now - this.previous > 500 || now < this.previous) {
      this.deadline = this.sampleStart = now;
      this.frames = this.callbacks = this.slow = this.stable = 0;
    }
    this.previous = now;
    const elapsed = now - this.sampleStart;
    if (elapsed >= 1000) {
      this.fps = Math.round(1000 * this.frames / elapsed);
      // A 120 FPS selection on a 60 Hz display must not force minimum quality.
      const hz = this.callbacks * 1000 / elapsed;
      if (hz >= 110) this.refresh = 120;
      else if (hz >= 82) this.refresh = Math.max(this.refresh, 90);
      if (adaptive) this.adapt(now, Math.min(limit || 60, this.refresh));
      this.frames = this.callbacks = 0;
      this.sampleStart = now;
    }
    this.callbacks++;
    if (limit) {
      if (now + 0.5 < this.deadline) return false;
      const interval = 1000 / limit;
      this.deadline = now - this.deadline >= interval ? now + interval : this.deadline + interval;
    }
    this.frames++;
    return true;
  }

  private adapt(now: number, target: number): void {
    this.slow = this.fps < target * 0.9 ? this.slow + 1 : 0;
    this.stable = this.fps >= target * 0.97 ? this.stable + 1 : 0;
    if (this.slow >= 2) {
      this.scale = Math.max(0.7, Math.round(this.scale * 10 - 1) / 10);
      this.slow = 0;
      this.canRaiseAt = now + 10000;
    } else if (this.stable >= 4 && now >= this.canRaiseAt) {
      this.scale = Math.min(1.5, Math.round(this.scale * 10 + 1) / 10);
      this.stable = 0;
    }
  }
}
