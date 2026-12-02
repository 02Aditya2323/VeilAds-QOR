// Attention scoring. The Oracle's result is authoritative (it holds the answer
// keys); the device runs the same maths to animate the multiplier optimistically.
//
// Design rule from the brief: never punish a single miss harshly. The score is
// an exponentially weighted average, so it is a statistical signal over many
// moments, not a gotcha.
import { MULT_MAX_BPS, MULT_MIN_BPS } from "./auction.ts";
import type { QualitySignals } from "./receipts.ts";

export interface AttentionState {
  /** EWMA of correctness in [0, 1]; starts neutral. */
  accuracy: number;
  streak: number;
  bestStreak: number;
  answered: number;
  correct: number;
  tooFast: number;
}

export const initialAttention = (): AttentionState => ({ accuracy: 0.6, streak: 0, bestStreak: 0, answered: 0, correct: 0, tooFast: 0 });

/** Faster than this is not a human reading a question (counted, never trusted). */
export const TOO_FAST_MS = 350;

export function applyAnswer(s: AttentionState, correct: boolean, rtMs: number): AttentionState {
  const tooFast = rtMs < TOO_FAST_MS;
  const hit = correct && !tooFast;
  const alpha = 0.25;
  const streak = hit ? s.streak + 1 : 0;
  return {
    accuracy: (1 - alpha) * s.accuracy + alpha * (hit ? 1 : 0),
    streak,
    bestStreak: Math.max(s.bestStreak, streak),
    answered: s.answered + 1,
    correct: s.correct + (hit ? 1 : 0),
    tooFast: s.tooFast + (tooFast ? 1 : 0),
  };
}

/**
 * Multiplier in basis points (5000 = 0.5x … 14000 = 1.4x).
 * 1.0x at the neutral starting accuracy; streaks add up to +0.2x.
 */
export function multiplierBps(s: AttentionState): bigint {
  const base = 0.55 + 0.75 * s.accuracy; // 0.6 -> 1.0x
  const streakBonus = Math.min(s.streak, 10) * 0.02;
  const fastPenalty = Math.min(s.tooFast, 5) * 0.06;
  const m = base + streakBonus - fastPenalty;
  const bps = BigInt(Math.round(m * 10_000));
  return bps < MULT_MIN_BPS ? MULT_MIN_BPS : bps > MULT_MAX_BPS ? MULT_MAX_BPS : bps;
}

export const formatMultiplier = (bps: bigint) => `${(Number(bps) / 10_000).toFixed(2)}×`;

// ------------------------------------------------------- view quality

/** Off-device check of the device's view-quality signals. Returns reasons when rejected. */
export function checkQuality(q: QualitySignals): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const need = Math.min(q.durationMs, 15_000) * 0.8;
  if (q.watchedMs < need) reasons.push("watched too little of the ad");
  if (q.visibleMs < need * 0.9) reasons.push("tab not visible for the view");
  if (q.playbackRate > 1.05 || q.playbackRate < 0.95) reasons.push("abnormal playback speed");
  if (q.seeks > 0) reasons.push("skipped ahead");
  if (q.inView < 0.6) reasons.push("ad mostly off screen");
  return { ok: reasons.length === 0, reasons };
}
