// Token Radar's model: one sealed snapshot in, one ranked board out.
//
// The board ranks pre-token protocols by an implied value built from the snapshot's own figures and
// nothing else: no protocol name is special-cased, and the multiple that converts TVL into a token's
// value is measured on the snapshot's live-token protocols rather than written down as a constant.
//
//   comp     = a log-log size curve fitted on the live-token protocols' mcap_usd / tvl_usd:
//              predicted mcap = exp(a) x tvl_usd^b, so the multiple falls as TVL rises
//   growth   = clamp(change_7d, -60, +150) per cent
//   tenure   = days the protocol has run tokenless at or above the floor, from listed_at to as_of
//   implied  = tvl_usd x comp x (1 + growth/100 x GROWTH_WEIGHT) x tenurePremium(tenure)
//
// The page recomputes the same arithmetic in app.js from the figures data.js carries, so the board and
// the dashboard cannot disagree.

import { comparables, multipleAt, sizeCurve } from './curve.ts';
import type { MultipleBand, SizeBand, SizeCurve } from './curve.ts';
import { farmPlan, planContext, stepText } from './plans.ts';
import type { FarmStep } from './plans.ts';

/** One protocol of the sealed snapshot: exactly the ten fields the input carries. */
interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, stated on the page and adjustable in the model sandbox. */
interface ModelSpec {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  growth_mult_floor: number;
  growth_mult_cap: number;
  tenure_floor: number;
  tenure_range: number;
  tenure_days: number;
  unknown_age_days: number;
  comp_floor: number;
  comp_cap: number;
  value_floor: number;
  farm_tvl_floor: number;
  farm_age_days: number;
  watch_tvl_floor: number;
}

const MODEL: ModelSpec = {
  growth_weight: 0.35,
  growth_floor: -60,
  growth_cap: 150,
  growth_mult_floor: 0.55,
  growth_mult_cap: 1.6,
  tenure_floor: 0.78,
  tenure_range: 0.44,
  tenure_days: 1460,
  unknown_age_days: 540,
  comp_floor: 0.005,
  comp_cap: 6,
  value_floor: 1,
  farm_tvl_floor: 2.5e8,
  farm_age_days: 365,
  watch_tvl_floor: 5e7,
};

/** The model's version label. */
const MODEL_VERSION = 'radar-3';

/** The house's reading of "not a launch candidate": a version marker at the end of the name. */
const VERSION_MARKER = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whole words that mark a wrapped, staked or staking product of a token that already trades. */
const PRODUCT_WORD = /\b(wrapped|staked|staking)\b/i;

/** Exchange-branded products, which are a venue's product rather than a protocol of its own. */
const EXCHANGE_BRAND = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

/** Categories that are a bridge, a staking wrapper or a venue, never a token launch of their own. */
const PRODUCT_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** One row of board.json. */
interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  token_status: 'pre-token';
  on_watchlist: boolean;
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  model: {
    comp: number;
    comp_source: string;
    comp_n: number;
    growth_pct: number;
    growth_multiplier: number;
    tenure_multiplier: number;
  };
  farm: {
    ticket_usd: number;
    gas_usd: number;
    open: string;
    hold: string;
    summary: string;
    short: string;
    verdict: 'farm' | 'watch' | 'thin';
    group: string;
    action: string;
  };
  farm_steps: string[];
}

/** The dashboard's copy of a row: the plan is carried as text/cost/time triples. */
interface RadarRow extends Omit<BoardRow, 'farm_steps'> {
  farm_plan: FarmStep[];
}

/** A live-token protocol: the comparables that price every category. */
interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
  change_7d: number | null;
}

/** A pre-token protocol the radar sets aside, with the reason. */
interface SidelinedRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  reason: string;
}

/** Everything main.ts writes into data.js. */
interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: {
    version: string;
    spec: ModelSpec;
    global: MultipleBand;
    curve: SizeCurve;
    size_bands: SizeBand[];
  };
  stats: {
    scanned: number;
    pre_token: number;
    live_token: number;
    accounted: number;
    watchlist: number;
    watchlist_on_board: number;
    on_board: number;
    sidelined: number;
    comparables: number;
    total_implied: number;
  };
  board: RadarRow[];
  live: LiveRow[];
  sidelined: SidelinedRow[];
}

function fail(message: string): never {
  throw new Error(`token radar: ${message}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Read and validate the sealed snapshot. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    fail('the snapshot is not JSON');
  }
  if (!isRecord(raw)) fail('the snapshot is not an object');
  if (!Array.isArray(raw.protocols)) fail('the snapshot has no protocols array');
  const protocols: SnapshotProtocol[] = [];
  for (const entry of raw.protocols) {
    if (!isRecord(entry)) continue;
    const slug = typeof entry.slug === 'string' ? entry.slug : '';
    const name = typeof entry.name === 'string' ? entry.name : '';
    const tvl = typeof entry.tvl_usd === 'number' && Number.isFinite(entry.tvl_usd) ? entry.tvl_usd : 0;
    if (slug === '' || name === '') continue;
    protocols.push({
      slug,
      name,
      category: typeof entry.category === 'string' ? entry.category : null,
      chains: Array.isArray(entry.chains) ? entry.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: tvl,
      change_7d: typeof entry.change_7d === 'number' && Number.isFinite(entry.change_7d) ? entry.change_7d : null,
      mcap_usd: typeof entry.mcap_usd === 'number' && Number.isFinite(entry.mcap_usd) ? entry.mcap_usd : null,
      listed_at: typeof entry.listed_at === 'string' ? entry.listed_at : null,
      gecko_id: typeof entry.gecko_id === 'string' ? entry.gecko_id : null,
      symbol: typeof entry.symbol === 'string' ? entry.symbol : null,
    });
  }
  return {
    as_of: typeof raw.as_of === 'string' ? raw.as_of : '',
    source: typeof raw.source === 'string' ? raw.source : '',
    floor_usd: typeof raw.floor_usd === 'number' ? raw.floor_usd : 0,
    protocols,
    watchlist: Array.isArray(raw.watchlist) ? raw.watchlist.filter((s): s is string => typeof s === 'string') : [],
  };
}

/** Whole days from a YYYY-MM-DD day to another; null when either cannot be read. */
function daysBetween(from: string | null, to: string): number | null {
  if (from === null) return null;
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

/** A protocol records no token: every token field the snapshot carries is null. */
function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Why the radar sets a pre-token protocol aside, or null when it is a launch candidate. */
function sidelineReason(p: SnapshotProtocol): string | null {
  if (VERSION_MARKER.test(p.name)) return 'a version marker in the name: this is a later cut of a protocol, not a protocol of its own';
  if (PRODUCT_WORD.test(p.name)) return 'a wrapped or staked product of a token that already trades';
  if (EXCHANGE_BRAND.test(p.name)) return 'an exchange-branded product, not a protocol of its own';
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return `a ${p.category}: a bridge, staking wrapper or venue, not a launch of its own`;
  return null;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** The tenure premium: the longer a protocol has run tokenless at size, the more value waits on a token. */
function tenurePremium(ageDays: number | null, spec: ModelSpec): number {
  const age = ageDays === null ? spec.unknown_age_days : ageDays;
  return spec.tenure_floor + (clamp(age, 0, spec.tenure_days) / spec.tenure_days) * spec.tenure_range;
}

/** The growth multiplier: seven-day TVL growth, clamped and weighted. */
function growthMultiplier(change: number | null, spec: ModelSpec): { pct: number; mult: number } {
  const pct = clamp(change === null ? 0 : change, spec.growth_floor, spec.growth_cap);
  return { pct, mult: clamp(1 + (pct / 100) * spec.growth_weight, spec.growth_mult_floor, spec.growth_mult_cap) };
}

/** Score one pre-token protocol: the implied value and the components that produced it. */
function score(p: SnapshotProtocol, snapshot: Snapshot, curve: SizeCurve, spec: ModelSpec) {
  const predicted = multipleAt(curve, p.tvl_usd);
  const comp = clamp(predicted, spec.comp_floor, spec.comp_cap);
  const low = clamp(predicted * curve.q25, spec.comp_floor, spec.comp_cap);
  const high = clamp(predicted * curve.q75, spec.comp_floor, spec.comp_cap);
  const growth = growthMultiplier(p.change_7d, spec);
  const age = daysBetween(p.listed_at, snapshot.as_of);
  const tenure = tenurePremium(age, spec);
  const value = Math.max(spec.value_floor, Math.round(p.tvl_usd * comp * growth.mult * tenure));
  return {
    implied: value,
    low: Math.max(spec.value_floor, Math.round(p.tvl_usd * low * growth.mult * tenure)),
    high: Math.max(spec.value_floor, Math.round(p.tvl_usd * high * growth.mult * tenure)),
    age,
    comp,
    comp_n: curve.n,
    comp_source: 'the fitted size curve',
    growth_pct: growth.pct,
    growth_mult: growth.mult,
    tenure_mult: tenure,
  };
}

/** Build the ranked board and the dashboard data from one snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const comps = comparables(snapshot.protocols);
  const curve = sizeCurve(comps.live);
  const watchlist = new Set(snapshot.watchlist);
  const board: BoardRow[] = [];
  const plans = new Map<string, FarmStep[]>();
  const sidelined: SidelinedRow[] = [];
  const live: LiveRow[] = [];
  let preToken = 0;

  for (const p of snapshot.protocols) {
    if (!recordsNoToken(p)) {
      if (p.mcap_usd !== null && p.tvl_usd > 0 && p.mcap_usd > 0) {
        live.push({
          slug: p.slug,
          name: p.name,
          category: p.category,
          chains: p.chains,
          tvl_usd: p.tvl_usd,
          mcap_usd: p.mcap_usd,
          ratio: p.mcap_usd / p.tvl_usd,
          change_7d: p.change_7d,
        });
      }
      continue;
    }
    preToken += 1;
    const reason = sidelineReason(p);
    if (reason !== null && !watchlist.has(p.slug)) {
      sidelined.push({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, reason });
      continue;
    }
    const scored = score(p, snapshot, curve, MODEL);
    const c = planContext(p);
    const plan = farmPlan(p, c);
    const verdict: 'farm' | 'watch' | 'thin' =
      p.tvl_usd >= MODEL.farm_tvl_floor && (scored.age ?? 0) >= MODEL.farm_age_days
        ? 'farm'
        : p.tvl_usd >= MODEL.watch_tvl_floor
          ? 'watch'
          : 'thin';
    plans.set(p.slug, plan);
    board.push({
      rank: 0,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      age_days: scored.age,
      token_status: 'pre-token',
      on_watchlist: watchlist.has(p.slug),
      implied_value_usd: scored.implied,
      implied_low_usd: scored.low,
      implied_high_usd: scored.high,
      model: {
        comp: scored.comp,
        comp_source: scored.comp_source,
        comp_n: scored.comp_n,
        growth_pct: scored.growth_pct,
        growth_multiplier: scored.growth_mult,
        tenure_multiplier: scored.tenure_mult,
      },
      farm: {
        ticket_usd: c.ticketUsd,
        gas_usd: c.gasUsd,
        open: c.open,
        hold: c.hold,
        summary: c.summary,
        short: c.short,
        verdict,
        group: c.group,
        action: c.action,
      },
      farm_steps: plan.map(stepText),
    });
  }

  board.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || a.slug.localeCompare(b.slug));
  board.forEach((row, i) => {
    row.rank = i + 1;
  });

  live.sort((a, b) => b.mcap_usd - a.mcap_usd);
  sidelined.sort((a, b) => b.tvl_usd - a.tvl_usd);

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: {
      version: MODEL_VERSION,
      spec: MODEL,
      global: comps.global,
      curve,
      size_bands: comps.sizeBands,
    },
    stats: {
      scanned: snapshot.protocols.length,
      pre_token: preToken,
      live_token: snapshot.protocols.length - preToken,
      accounted: snapshot.protocols.length,
      watchlist: snapshot.watchlist.length,
      watchlist_on_board: board.filter((row) => row.on_watchlist).length,
      on_board: board.length,
      sidelined: sidelined.length,
      comparables: curve.n,
      total_implied: board.reduce((sum, row) => sum + row.implied_value_usd, 0),
    },
    board: board.map((row) => ({ ...row, farm_plan: plans.get(row.slug) ?? [] })),
    live,
    sidelined,
  };

  return { board, radar };
}

/** What the gate refuses, checked here first so a bad board fails locally. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100) return `only ${board.length} rows: the gate takes 100 to 4000`;
  if (board.length > 4000) return `${board.length} rows: the gate takes at most 4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  const values = new Set<number>();
  for (const row of board) {
    if (!slugs.has(row.slug)) return `row ${row.rank} names ${row.slug}, which the snapshot does not list`;
    if (seen.has(row.slug)) return `row ${row.rank} repeats ${row.slug}`;
    seen.add(row.slug);
    if (!(row.implied_value_usd > 0)) return `row ${row.rank} has a non-positive implied value`;
    if (row.implied_value_usd > 100_000_000_000_000) return `row ${row.rank} is over the value cap`;
    values.add(row.implied_value_usd);
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${row.rank} has ${row.farm_steps.length} farm steps`;
    for (const step of row.farm_steps) {
      const text = step.trim();
      if (text.length < 20 || text.length > 600) return `row ${row.rank} has a farm step of ${text.length} characters`;
    }
  }
  if (values.size < 2) return 'every implied value is the same: the board ranks nothing';
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `the watchlist's ${slug} is not on the board`;
  }
  return null;
}

/** The dashboard's data as a script that index.html loads beside it. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
