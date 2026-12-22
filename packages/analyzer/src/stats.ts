import type { ConfidenceInterval } from "./types.js";

/** Wilson score interval for a binomial proportion. */
export function wilsonInterval(successes: number, n: number, z = 1.96): ConfidenceInterval | null {
  if (n <= 0) return null;
  const p = successes / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = p + z2 / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n);
  return {
    low: Number(Math.max(0, (center - margin) / denom).toFixed(4)),
    high: Number(Math.min(1, (center + margin) / denom).toFixed(4)),
  };
}

export function rate(successes: number, n: number): number | null {
  if (n <= 0) return null;
  return Number((successes / n).toFixed(4));
}

export function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  const total = values.reduce((sum, value) => sum + value, 0);
  return Number((total / values.length).toFixed(2));
}
