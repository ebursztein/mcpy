/** Weighted figures from evidence, and how sure they are. Used by every country's estimates. */

import { Confidence, type Estimate, type ValueBasis } from "../../schemas-realestate.js";

export interface Weighted {
  value: number;
  weight: number;
}

/** The value below which a share `q` of the weight lies, interpolated between neighbours. */
export function weightedQuantile(items: readonly Weighted[], q: number): number | undefined {
  const sorted = items.filter((i) => i.weight > 0).sort((a, b) => a.value - b.value);
  const total = sorted.reduce((s, i) => s + i.weight, 0);
  if (!sorted.length) return undefined;
  let before = 0;
  let previous: { at: number; value: number } | undefined;
  for (const item of sorted) {
    // Each item stands at the middle of its own weight.
    const at = (before + item.weight / 2) / total;
    if (at >= q) return previous ? previous.value + ((item.value - previous.value) * (q - previous.at)) / (at - previous.at) : item.value;
    previous = { at, value: item.value };
    before += item.weight;
  }
  return previous!.value;
}

export const median = (values: readonly number[]) => weightedQuantile(values.map((value) => ({ value, weight: 1 })), 0.5);

/** How many equal-weight items carry the same information: one dominant item counts as about one. */
export function effectiveCount(items: readonly Weighted[]): number {
  const total = items.reduce((s, i) => s + i.weight, 0);
  const squares = items.reduce((s, i) => s + i.weight ** 2, 0);
  return squares > 0 ? total ** 2 / squares : 0;
}

/** Fewer pieces of evidence than this are anecdotes: no estimate. */
export const MIN_EVIDENCE = 3;

export function confidenceOf(count: number, spread: number): Confidence {
  if (count >= 10 && spread <= 0.25) return Confidence.High;
  if (count >= 5 && spread <= 0.45) return Confidence.Medium;
  return Confidence.Low;
}

const RANK: readonly Confidence[] = [Confidence.Low, Confidence.Medium, Confidence.High];
export const atMost = (a: Confidence, cap: Confidence) => (RANK.indexOf(a) <= RANK.indexOf(cap) ? a : cap);

/** An estimate from weighted evidence: its median, with the middle 60% as the range. Undefined on too little. */
export function estimateFrom(items: readonly Weighted[], about: { basis: ValueBasis[]; method: string; asOf?: string; digits?: number; cap?: Confidence }): Estimate | undefined {
  if (items.length < MIN_EVIDENCE) return undefined;
  const round = rounder(about.digits ?? 0);
  const [low, value, high] = [0.2, 0.5, 0.8].map((q) => weightedQuantile(items, q)!) as [number, number, number];
  const confidence = confidenceOf(effectiveCount(items), (high - low) / value);
  return { value: round(value), low: round(low), high: round(high), confidence: atMost(confidence, about.cap ?? Confidence.High), basis: about.basis, evidence: items.length, ...(about.asOf ? { as_of: about.asOf } : {}), method: about.method };
}

/** An estimate per m² times an area. */
export function scaled(e: Estimate, factor: number, method: string): Estimate {
  return { ...e, value: Math.round(e.value * factor), low: Math.round(e.low * factor), high: Math.round(e.high * factor), method };
}

export function rounder(digits: number): (n: number) => number {
  return (n) => Math.round(n * 10 ** digits) / 10 ** digits;
}
