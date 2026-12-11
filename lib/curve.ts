// The market's size curve: one log-log fit on the live-token comparables, with the bands that
// show the spread and a leave-one-out test. The model prices every pre-token protocol here; no
// multiple is typed in.

export interface MultipleBand {
  p25: number;
  p50: number;
  p75: number;
  n: number;
}

export interface SizeBand {
  label: string;
  band: MultipleBand;
}

export interface SizeCurve {
  a: number;
  b: number;
  n: number;
  r2: number;
  q25: number;
  q75: number;
  loo: { median: number; p75: number; within2: number; within3: number };
}

export interface ComparableInput {
  tvl_usd: number;
  mcap_usd: number | null;
}

export interface Comparable {
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
}

const SIZE_BANDS: { label: string; min: number; max: number }[] = [
  { label: 'under $100M', min: 0, max: 1e8 },
  { label: '$100M-$500M', min: 1e8, max: 5e8 },
  { label: '$500M-$1B', min: 5e8, max: 1e9 },
  { label: '$1B-$2B', min: 1e9, max: 2e9 },
  { label: '$2B and up', min: 2e9, max: Infinity },
];

function fail(message: string): never {
  throw new Error(`token radar: ${message}`);
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const low = Math.floor(pos);
  const high = Math.ceil(pos);
  const weight = pos - low;
  return sorted[low]! * (1 - weight) + sorted[high]! * weight;
}

/** The multiple band of a set of mcap/TVL ratios. */
function band(ratios: number[]): MultipleBand {
  const sorted = [...ratios].sort((a, b) => a - b);
  return {
    p25: quantile(sorted, 0.25),
    p50: quantile(sorted, 0.5),
    p75: quantile(sorted, 0.75),
    n: sorted.length,
  };
}

/** The live-token comparables, the whole market's multiple band, and the same market cut by TVL. */
export function comparables(protocols: ComparableInput[]): { global: MultipleBand; sizeBands: SizeBand[]; live: Comparable[] } {
  const live: Comparable[] = [];
  for (const p of protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0 || p.mcap_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio)) continue;
    live.push({ tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, ratio });
  }
  if (live.length < 8) fail(`only ${live.length} live-token protocols: the size curve needs at least 8`);
  const sizeBands = SIZE_BANDS.map((b) => ({
    label: b.label,
    band: band(live.filter((x) => x.tvl_usd >= b.min && x.tvl_usd < b.max).map((x) => x.ratio)),
  }));
  return { global: band(live.map((x) => x.ratio)), sizeBands, live };
}

/** Fit log(mcap) = a + b log(tvl) on a set of live-token protocols. */
function fitCurve(rows: Comparable[]): { a: number; b: number; r2: number } {
  if (rows.length < 8) fail(`a size curve needs 8 live-token protocols, not ${rows.length}`);
  const xs = rows.map((p) => Math.log(p.tvl_usd));
  const ys = rows.map((p) => Math.log(p.mcap_usd));
  const mx = xs.reduce((s, x) => s + x, 0) / xs.length;
  const my = ys.reduce((s, y) => s + y, 0) / ys.length;
  let num = 0;
  let den = 0;
  xs.forEach((x, i) => {
    num += (x - mx) * (ys[i]! - my);
    den += (x - mx) ** 2;
  });
  if (!(den > 0)) fail('every live-token protocol has the same TVL: no size curve');
  const b = num / den;
  const a = my - b * mx;
  let ssRes = 0;
  let ssTot = 0;
  xs.forEach((x, i) => {
    const e = ys[i]! - (a + b * x);
    ssRes += e * e;
    ssTot += (ys[i]! - my) ** 2;
  });
  return { a, b, r2: ssTot > 0 ? 1 - ssRes / ssTot : 0 };
}

function predictedMcap(curve: { a: number; b: number }, tvl: number): number {
  return Math.exp(curve.a + curve.b * Math.log(tvl));
}

/** The curve, the central half of its misses, and a leave-one-out test of the same fit. */
export function sizeCurve(rows: Comparable[]): SizeCurve {
  const fit = fitCurve(rows);
  const residuals = rows.map((p) => p.mcap_usd / predictedMcap(fit, p.tvl_usd)).sort((a, b) => a - b);
  const misses: number[] = [];
  for (const p of rows) {
    const fold = fitCurve(rows.filter((x) => x !== p));
    const predicted = predictedMcap(fold, p.tvl_usd);
    const miss = Math.max(p.mcap_usd / predicted, predicted / p.mcap_usd);
    if (Number.isFinite(miss)) misses.push(miss);
  }
  misses.sort((a, b) => a - b);
  return {
    ...fit,
    n: rows.length,
    q25: quantile(residuals, 0.25),
    q75: quantile(residuals, 0.75),
    loo: {
      median: quantile(misses, 0.5),
      p75: quantile(misses, 0.75),
      within2: misses.filter((x) => x <= 2).length / misses.length,
      within3: misses.filter((x) => x <= 3).length / misses.length,
    },
  };
}

/** The curve's predicted mcap/TVL multiple at one TVL. */
export function multipleAt(curve: SizeCurve, tvl: number): number {
  return predictedMcap(curve, tvl) / tvl;
}
