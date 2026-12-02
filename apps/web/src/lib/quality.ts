// View-quality signals, collected on the device during one ad.
// No client-side check can prove a human watched (the client belongs to the
// user); these make automation harder and give the Oracle a signal.
import type { QualitySignals } from "@veilads/core";

export class QualityTracker {
  private watched = 0;
  private visible = 0;
  private focused = 0;
  private inViewSum = 0;
  private inViewN = 0;
  private lastT = -1;
  private lastWall = 0;
  private maxRate = 1;
  private minRate = 1;
  private seeks = 0;
  private interactions = 0;
  private ratio = 1;
  private io?: IntersectionObserver;
  private cleanup: (() => void)[] = [];
  readonly startedAt = Date.now();

  constructor(
    private video: HTMLVideoElement,
    container: HTMLElement,
  ) {
    const onTime = () => {
      const t = video.currentTime;
      const now = performance.now();
      if (this.lastT >= 0) {
        const dt = t - this.lastT;
        const wall = (now - this.lastWall) / 1000;
        if (dt > 0 && dt < 1.5 && wall < 2) {
          this.watched += dt * 1000;
          const vis = document.visibilityState === "visible";
          if (vis) this.visible += dt * 1000;
          if (vis && document.hasFocus()) this.focused += dt * 1000;
          this.inViewSum += this.ratio;
          this.inViewN++;
        } else if (dt > 1.5) this.seeks++;
      }
      this.lastT = t;
      this.lastWall = now;
      this.maxRate = Math.max(this.maxRate, video.playbackRate);
      this.minRate = Math.min(this.minRate, video.playbackRate);
    };
    video.addEventListener("timeupdate", onTime);
    this.cleanup.push(() => video.removeEventListener("timeupdate", onTime));
    const onAct = () => this.interactions++;
    for (const ev of ["pointerdown", "touchstart", "wheel", "keydown", "pointermove"] as const) {
      window.addEventListener(ev, onAct, { passive: true });
      this.cleanup.push(() => window.removeEventListener(ev, onAct));
    }
    this.io = new IntersectionObserver((es) => es.forEach((e) => (this.ratio = e.intersectionRatio)), { threshold: [0, 0.25, 0.5, 0.75, 1] });
    this.io.observe(container);
  }

  /** Restart counting (the ad looped back to its start). */
  get watchedMs() {
    return this.watched;
  }

  snapshot(): QualitySignals {
    const durationMs = Math.round((Number.isFinite(this.video.duration) ? this.video.duration : 0) * 1000);
    return {
      durationMs,
      watchedMs: Math.round(this.watched),
      visibleMs: Math.round(this.visible),
      focusedMs: Math.round(this.focused),
      inView: this.inViewN ? Math.round((this.inViewSum / this.inViewN) * 100) / 100 : 0,
      playbackRate: this.maxRate !== 1 ? this.maxRate : this.minRate,
      seeks: this.seeks,
      interactions: Math.min(this.interactions, 9999),
      completed: durationMs > 0 && this.watched >= durationMs * 0.95,
    };
  }

  stop() {
    this.io?.disconnect();
    for (const f of this.cleanup) f();
  }
}
