export interface Rate { k: number; n: number; rate: number; low: number; high: number }

/** Wilson score interval at 95%: honest for small samples and for 0 or 100%. */
export function wilson(k: number, n: number): Rate {
  if (n <= 0 || k < 0 || k > n) throw new RangeError(`not a proportion: ${k}/${n}`);
  const z = 1.959964;
  const p = k / n;
  const denominator = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denominator;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denominator;
  return { k, n, rate: p, low: k === 0 ? 0 : Math.max(0, centre - half), high: k === n ? 1 : Math.min(1, centre + half) };
}
