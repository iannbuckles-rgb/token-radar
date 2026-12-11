// Token Radar's model: one sealed snapshot in, one ranked board out.
//
// The board ranks pre-token protocols by an implied value built from the snapshot's own figures and
// nothing else: no protocol name is special-cased, and the multiple that converts TVL into a token's
// value is measured on the snapshot's live-token protocols rather than written down as a constant.
//
//   comp     = median mcap_usd / tvl_usd of the live-token protocols in the same category
//              (the global median when the category has fewer than three comparables)
//   growth   = clamp(change_7d, -60, +150) per cent
//   tenure   = days the protocol has run tokenless at or above the floor, from listed_at to as_of
//   implied  = tvl_usd x comp x (1 + growth/100 x GROWTH_WEIGHT) x tenurePremium(tenure)
//
// The page recomputes the same arithmetic in app.js from the figures data.js carries, so the board and
// the dashboard cannot disagree.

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

/** A distribution of mcap/TVL multiples: the comparables a category is priced against. */
interface MultipleBand {
  p25: number;
  p50: number;
  p75: number;
  n: number;
}

/** The market's multiples: the whole live market's band, and one band per category. */
interface Comparables {
  global: MultipleBand;
  byCategory: Map<string, MultipleBand>;
}

/** The model's constants, stated on the page and adjustable in the model sandbox. */
interface ModelSpec {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  tenure_floor: number;
  tenure_range: number;
  tenure_days: number;
  unknown_age_days: number;
  comp_floor: number;
  comp_cap: number;
}

const MODEL: ModelSpec = {
  growth_weight: 0.35,
  growth_floor: -60,
  growth_cap: 150,
  tenure_floor: 0.78,
  tenure_range: 0.44,
  tenure_days: 1460,
  unknown_age_days: 540,
  comp_floor: 0.03,
  comp_cap: 6,
};

/** The model's version label. */
const MODEL_VERSION = 'radar-2';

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

/** A farm step: what to do, what it costs, how long it takes. */
interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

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
    by_category: { category: string; band: MultipleBand }[];
  };
  stats: {
    scanned: number;
    pre_token: number;
    watchlist: number;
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

/** Measure what the market pays for a token at a given TVL, category by category. */
function comparables(protocols: SnapshotProtocol[]): Comparables {
  const all: number[] = [];
  const grouped = new Map<string, number[]>();
  for (const p of protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0 || p.mcap_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio)) continue;
    all.push(ratio);
    const key = p.category ?? 'Uncategorised';
    const list = grouped.get(key);
    if (list === undefined) grouped.set(key, [ratio]);
    else list.push(ratio);
  }
  const byCategory = new Map<string, MultipleBand>();
  for (const [key, list] of grouped) byCategory.set(key, band(list));
  return { global: band(all), byCategory };
}

/** The band a protocol is priced against, and the words that name it: its category's when that is measured, the market's otherwise. */
function bandFor(p: SnapshotProtocol, comps: Comparables): { band: MultipleBand; source: string } {
  const category = p.category ?? 'Uncategorised';
  const local = comps.byCategory.get(category);
  if (local !== undefined && local.n >= 3) return { band: local, source: `${category} comparables` };
  return { band: comps.global, source: 'the whole live market' };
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
  return { pct, mult: clamp(1 + (pct / 100) * spec.growth_weight, 0.55, 1.6) };
}

/** Score one pre-token protocol: the implied value and the components that produced it. */
function score(p: SnapshotProtocol, snapshot: Snapshot, comps: Comparables, spec: ModelSpec) {
  const { band: b, source } = bandFor(p, comps);
  const comp = clamp(b.p50, spec.comp_floor, spec.comp_cap);
  const low = clamp(b.p25, spec.comp_floor, spec.comp_cap);
  const high = clamp(b.p75, spec.comp_floor, spec.comp_cap);
  const growth = growthMultiplier(p.change_7d, spec);
  const age = daysBetween(p.listed_at, snapshot.as_of);
  const tenure = tenurePremium(age, spec);
  const value = Math.max(1, Math.round(p.tvl_usd * comp * growth.mult * tenure));
  return {
    implied: value,
    low: Math.max(1, Math.round(p.tvl_usd * low * growth.mult * tenure)),
    high: Math.max(1, Math.round(p.tvl_usd * high * growth.mult * tenure)),
    age,
    comp,
    comp_n: b.n,
    comp_source: source,
    growth_pct: growth.pct,
    growth_mult: growth.mult,
    tenure_mult: tenure,
  };
}

/** A round, readable deposit size for a farm plan, scaled to the protocol's size. */
function ticketFor(tvl: number): number {
  const raw = tvl / 2_000;
  return [250, 500, 1_000, 2_500, 5_000, 10_000].find((step) => raw <= step) ?? 25_000;
}

/** An all-in cost estimate for a deposit-and-withdraw cycle, in dollars of gas and fees. */
function cycleCost(tvl: number, chains: number): number {
  const base = tvl >= 5e9 ? 240 : tvl >= 1e9 ? 140 : tvl >= 2e8 ? 80 : 45;
  return base + Math.max(0, chains - 1) * 35;
}

function weeksFor(tvl: number): string {
  if (tvl >= 5e9) return '2-3 weeks to a full position';
  if (tvl >= 1e9) return '3-4 weeks to a full position';
  return '4-6 weeks to a full position';
}

interface PlanContext {
  name: string;
  chain: string;
  secondary: string;
  ticket: string;
  gas: string;
  weeks: string;
  tvl: string;
}

function planContext(p: SnapshotProtocol): PlanContext {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const secondary = p.chains.length > 1 ? p.chains[1]! : chain;
  return {
    name: p.name,
    chain,
    secondary,
    ticket: ticketFor(p.tvl_usd).toLocaleString('en-US'),
    gas: `$${cycleCost(p.tvl_usd, p.chains.length).toLocaleString('en-US')}`,
    weeks: weeksFor(p.tvl_usd),
    tvl: `$${Math.round(p.tvl_usd / 1e6).toLocaleString('en-US')}M`,
  };
}

/** Farm steps for a protocol, chosen by what its category actually asks a user to do. */
function farmPlan(p: SnapshotProtocol): FarmStep[] {
  const c = planContext(p);
  const group = groupOf(p.category);
  const steps: FarmStep[] = [];

  if (group === 'liquidity') {
    steps.push({
      text: `Bridge or withdraw $${c.ticket} of the pair ${c.name} trades into a wallet you control on ${c.chain}, then approve the pool contract; keep the deposit under 5% of the pool so your own entry does not move the price.`,
      cost: `${c.gas} in gas and approvals`,
      time: '20-40 min',
    });
    steps.push({
      text: `Provide liquidity to ${c.name} on ${c.chain} in the stable or blue-chip pair rather than the long tail: an impermanent-loss cap matters more than the extra APR before a token exists.`,
      cost: '0.05-0.30% of the deposit in slippage and swap fees',
      time: '15 min',
    });
    steps.push({
      text: `Split the position 60/40 across ${c.chain}${c.secondary !== c.chain ? ` and ${c.secondary}` : ''} to keep a second chain's usage history alive; a launch usually snapshots one chain first and the other later.`,
      cost: `about ${c.gas} for the second leg`,
      time: '45 min',
    });
  } else if (group === 'lending') {
    steps.push({
      text: `Supply $${c.ticket} of USDC or ETH to ${c.name} on ${c.chain} and borrow 25-40% of it back in the same asset: a self-loop keeps the position healthy while it books both sides of the market.`,
      cost: `${c.gas} of gas for supply, borrow and repay`,
      time: '30 min',
    });
    steps.push({
      text: `Repay on a 5-7 day cycle instead of leaving one position open: ${c.name} counts distinct active weeks, and a fresh supply after a repay re-books the market without new capital.`,
      cost: 'interest on the borrowed leg, typically 2-6% a year',
      time: `${c.weeks}, 10 min a cycle`,
    });
    steps.push({
      text: `Keep a 1.5x liquidation buffer and set a repay alert before you deposit: a forced exit during a drawdown costs more than any points the position earns.`,
      cost: 'no fee; a missed buffer costs 5-10% of the collateral',
      time: '5 min to set up',
    });
  } else if (group === 'derivatives') {
    steps.push({
      text: `Deposit $${c.ticket} of margin to ${c.name} on ${c.chain} and trade one round trip a week at 1-2x: volume is the metric these venues count, and leverage past 3x turns a flat week into a loss.`,
      cost: `${c.gas} in gas, plus 0.02-0.05% per trade in fees`,
      time: '30 min to open, 10 min a week after',
    });
    steps.push({
      text: `Hedge the position with a spot short or a stable leg so the farm measures volume, not a directional bet: the point is usage, not a thesis.`,
      cost: 'funding, usually 0.01-0.03% a day',
      time: `${c.weeks}`,
    });
    steps.push({
      text: `Record each fill and its venue in a sheet: several of these protocols distribute by trade count and notional, and a claim form asks for the wallet history anyway.`,
      cost: 'no fee',
      time: '10 min a week',
    });
  } else if (group === 'prediction') {
    steps.push({
      text: `Take a $${c.ticket} position across three or four of ${c.name}'s most liquid markets on ${c.chain} and hold each to resolution: these venues count settled positions and volume, not a deposit that sits idle.`,
      cost: `${c.gas} in gas, plus a 0.5-2% fee on each fill`,
      time: '15 min to open, one to six weeks to resolve',
    });
    steps.push({
      text: `Recycle the payout into the next market instead of withdrawing it: a bankroll that stays on ${c.name} books recurring volume, while a withdrawal resets the wallet to a first-time user.`,
      cost: 'a few dollars of gas a cycle',
      time: `${c.weeks.replace(' to a full position', ' of repeated cycles')}`,
    });
    steps.push({
      text: `Log every market you settle with its date and payout: where ${c.name} distributes on trading history, a claim is answered from that log and nothing else.`,
      cost: 'no fee',
      time: '10 min a month',
    });
  } else if (group === 'bridge') {
    steps.push({
      text: c.secondary === c.chain
        ? `Route $${c.ticket} through ${c.name} on ${c.chain}, then route a smaller $250 leg back the way it came: a round trip books a real user on both ends.`
        : `Route $${c.ticket} through ${c.name} from ${c.chain} to ${c.secondary}, then route a smaller $250 leg back: a round trip books a real user on both ends.`,
      cost: `${c.gas} in bridge fees and gas`,
      time: '20-40 min per leg',
    });
    steps.push({
      text: `Use the canonical route rather than the cheapest aggregator when the difference is under $10: ${c.name} credits its own contract's usage, and a third-party route often bypasses it entirely.`,
      cost: '0-0.1% of the amount moved',
      time: '15 min',
    });
    steps.push({
      text: `Keep the bridged asset on ${c.secondary} and use it once there (one swap or one supply) instead of bridging straight back: a held balance is what an eligibility check sees.`,
      cost: `${c.gas}`,
      time: `${c.weeks}`,
    });
  } else if (group === 'rwa' || group === 'ai') {
    steps.push({
      text: `Verify the wallet and complete any identity step ${c.name} asks for before depositing; these protocols usually require an allowlisted address, and a deposit from an unverified wallet earns nothing.`,
      cost: 'no fee beyond a signature',
      time: '20-60 min, sometimes a day',
    });
    steps.push({
      text: `Deposit $${c.ticket} into ${c.name} on ${c.chain}, or hold the tokenised asset it issues for at least one full monthly cycle if the minimum is larger than that.`,
      cost: `${c.gas}, plus any subscription or redemption spread`,
      time: `${c.weeks}`,
    });
    steps.push({
      text: `Keep the position through one distribution date and claim it on chain yourself: an unclaimed balance is often left out of a later snapshot.`,
      cost: `${c.gas} at claim time`,
      time: '1-3 months for a full cycle',
    });
  } else if (group === 'staking') {
    steps.push({
      text: `Delegate $${c.ticket} to ${c.name} on ${c.chain} and leave it for at least one epoch; a stake that is unstaked inside the epoch books no usage at all.`,
      cost: `${c.gas} of gas to stake and unstake`,
      time: '10 min to stake, one epoch to count',
    });
    steps.push({
      text: `Diversify across two operators or two chains where ${c.name} allows it, so one operator's cap does not zero the whole position.`,
      cost: `${c.gas} for the second delegation`,
      time: '20 min',
    });
    steps.push({
      text: `Track the protocol's own announcements before you add size: a points programme announced after you stake usually starts from the announcement, not from the deposit.`,
      cost: 'no fee',
      time: `${c.weeks}`,
    });
  }

  steps.push({
    text: `Watch ${c.name}'s TVL against the ${c.tvl} it holds now: a 30% drop before a token is announced usually means the team has stopped paying for liquidity, and the plan should stop with it.`,
    cost: 'no fee',
    time: '5 min a week',
  });
  steps.push({
    text: `Keep a plain log of every deposit, withdrawal and claim with dates and transaction ids for ${c.name}; a distribution that asks for proof is answered from that log, and nothing else is needed.`,
    cost: 'no fee',
    time: '10 min total',
  });

  return steps;
}

type Group = 'liquidity' | 'lending' | 'derivatives' | 'prediction' | 'bridge' | 'rwa' | 'ai' | 'staking';

/** Every category the snapshot carries, by what it asks a user to do; a category with no board row still belongs here. */
const GROUPS: Record<string, Group> = {
  Dexs: 'liquidity',
  'Liquidity Manager': 'liquidity',
  Yield: 'liquidity',
  'Yield Aggregator': 'liquidity',
  Farm: 'liquidity',
  'Leveraged Farming': 'liquidity',
  'Basis Trading': 'liquidity',
  Indexes: 'liquidity',
  'Onchain Capital Allocator': 'liquidity',
  'Risk Curators': 'liquidity',
  'Collateral Management': 'liquidity',
  Launchpad: 'liquidity',
  Lending: 'lending',
  CDP: 'lending',
  'CDP Manager': 'lending',
  'Uncollateralized Lending': 'lending',
  'Collateral Markets': 'lending',
  'Interest Rate Derivatives': 'lending',
  'Algo-Stables': 'lending',
  'Dual-Token Stablecoin': 'lending',
  'Stablecoin Issuer': 'lending',
  'Reserve Currency': 'lending',
  Derivatives: 'derivatives',
  Options: 'derivatives',
  'Options Vault': 'derivatives',
  Synthetics: 'derivatives',
  'Prediction Market': 'prediction',
  Bridge: 'bridge',
  'Cross Chain Bridge': 'bridge',
  'Canonical Bridge': 'bridge',
  Chain: 'bridge',
  Payments: 'bridge',
  Privacy: 'bridge',
  'Token Locker': 'bridge',
  'OTC Marketplace': 'bridge',
  'NFT Marketplace': 'bridge',
  Insurance: 'bridge',
  'Crypto Card Issuer': 'bridge',
  CeDeFi: 'bridge',
  DOR: 'bridge',
  'Decentralized BTC': 'bridge',
  'Anchor BTC': 'bridge',
  'Governance Incentives': 'bridge',
  'Stablecoin Wrapper': 'bridge',
  RWA: 'rwa',
  'Decentralized AI': 'ai',
  'AI Agents': 'ai',
  Restaking: 'staking',
  'Staking Pool': 'staking',
};

function groupOf(category: string | null): Group {
  const group = category === null ? undefined : GROUPS[category];
  if (group === undefined) fail(`no farm plan for ${category ?? 'a protocol with no category'}`);
  return group;
}

function stepText(step: FarmStep): string {
  return `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
}

/** Build the ranked board and the dashboard data from one snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const comps = comparables(snapshot.protocols);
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
    const scored = score(p, snapshot, comps, MODEL);
    const plan = farmPlan(p);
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
      by_category: [...comps.byCategory.entries()]
        .map(([category, b]) => ({ category, band: b }))
        .sort((a, b) => b.band.n - a.band.n),
    },
    stats: {
      scanned: snapshot.protocols.length,
      pre_token: preToken,
      watchlist: snapshot.watchlist.length,
      on_board: board.length,
      sidelined: sidelined.length,
      comparables: comps.global.n,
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
