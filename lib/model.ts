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

/** A distribution of mcap/TVL multiples. */
interface MultipleBand {
  p25: number;
  p50: number;
  p75: number;
  n: number;
}

/** One TVL band's market multiples: context for the size curve, not the price itself. */
interface SizeBand {
  label: string;
  band: MultipleBand;
}

/** The fitted log-log size curve, the central half of its misses, and a leave-one-out test. */
interface SizeCurve {
  a: number;
  b: number;
  n: number;
  r2: number;
  q25: number;
  q75: number;
  loo: { median: number; p75: number; within2: number; within3: number };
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
  comp_floor: 0.005,
  comp_cap: 6,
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
  farm: {
    ticket_usd: number;
    gas_usd: number;
    open: string;
    hold: string;
    summary: string;
    short: string;
    verdict: 'farm' | 'watch' | 'thin';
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

const SIZE_BANDS: { label: string; min: number; max: number }[] = [
  { label: 'under $100M', min: 0, max: 1e8 },
  { label: '$100M-$500M', min: 1e8, max: 5e8 },
  { label: '$500M-$1B', min: 5e8, max: 1e9 },
  { label: '$1B-$2B', min: 1e9, max: 2e9 },
  { label: '$2B and up', min: 2e9, max: Infinity },
];

/** A live-token protocol with a positive TVL: one training point for the size curve. */
interface Comparable {
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
}

/** The live-token comparables, the whole market's multiple band, and the same market cut by TVL. */
function comparables(protocols: SnapshotProtocol[]): { global: MultipleBand; sizeBands: SizeBand[]; live: Comparable[] } {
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
function sizeCurve(rows: Comparable[]): SizeCurve {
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
function multipleAt(curve: SizeCurve, tvl: number): number {
  return predictedMcap(curve, tvl) / tvl;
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
function score(p: SnapshotProtocol, snapshot: Snapshot, curve: SizeCurve, spec: ModelSpec) {
  const predicted = multipleAt(curve, p.tvl_usd);
  const comp = clamp(predicted, spec.comp_floor, spec.comp_cap);
  const low = clamp(predicted * curve.q25, spec.comp_floor, spec.comp_cap);
  const high = clamp(predicted * curve.q75, spec.comp_floor, spec.comp_cap);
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
    comp_n: curve.n,
    comp_source: 'the fitted size curve',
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

/** An all-in cost estimate for a deposit-and-withdraw cycle on the plan's first chain, in dollars. */
function cycleCost(tvl: number, chain: string): number {
  const c = chain.toLowerCase();
  const base = c.includes('ethereum') ? 45
    : /base|arbitrum|optimism|ink|unichain|polygon|bnb/.test(c) ? 6
    : /solana|tron/.test(c) ? 2
    : 12;
  const size = tvl >= 1e9 ? 10 : tvl >= 2e8 ? 5 : 2;
  return base + size;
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
  ticketUsd: number;
  ticket: string;
  gas: string;
  weeks: string;
  tvl: string;
  open: string;
  hold: string;
  summary: string;
  short: string;
}

function shortUsd(n: number): string {
  return n >= 1000 ? `$${n / 1000}K` : `$${n}`;
}

function openFor(group: Group): string {
  switch (group) {
    case 'vault':
    case 'restaking':
      return '20-30 min';
    case 'platform':
    case 'staking':
      return '10 min';
    case 'prediction':
      return '15 min';
    case 'lending':
    case 'derivatives':
      return '30 min';
    case 'bridge':
    case 'liquidity':
      return '20-40 min';
    case 'rwa':
      return '20-60 min';
    case 'cdp':
      return '30 min';
    default:
      return '20-40 min';
  }
}

function holdShortFor(tvl: number): string {
  if (tvl >= 5e9) return '2-3 wk';
  if (tvl >= 1e9) return '3-4 wk';
  return '4-6 wk';
}

function planContext(p: SnapshotProtocol): PlanContext {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const secondary = p.chains.length > 1 ? p.chains[1]! : chain;
  const group = groupOf(p.category);
  const ticket = group === 'platform' ? 250 : ticketFor(p.tvl_usd);
  const gas = cycleCost(p.tvl_usd, chain);
  const open = openFor(group);
  const hold = holdShortFor(p.tvl_usd);
  return {
    name: p.name,
    chain,
    secondary,
    ticketUsd: ticket,
    ticket: ticket.toLocaleString('en-US'),
    gas: `$${gas.toLocaleString('en-US')}`,
    weeks: weeksFor(p.tvl_usd),
    tvl: `$${Math.round(p.tvl_usd / 1e6).toLocaleString('en-US')}M`,
    open,
    hold,
    summary: `$${ticket.toLocaleString('en-US')} ticket · $${gas.toLocaleString('en-US')} gas · ${open} · ${hold} hold`,
    short: `${shortUsd(ticket)} · ${hold}`,
  };
}

/** Farm steps for a protocol, chosen by what its category actually asks a user to do. */
function platformAction(category: string | null): string {
  switch (category) {
    case 'Launchpad':
      return 'complete one launch or join one sale';
    case 'Payments':
      return 'route one payment';
    case 'Privacy':
      return 'make one private transfer';
    case 'Token Locker':
      return 'lock a small position for the minimum term';
    case 'OTC Marketplace':
      return 'quote or fill one OTC trade';
    case 'NFT Marketplace':
      return 'list or buy one item';
    case 'Insurance':
      return 'buy one cover policy';
    case 'Crypto Card Issuer':
      return 'spend a small amount on the card';
    case 'CeDeFi':
      return 'use the product with a small balance';
    case 'DOR':
      return 'join one DOR round';
    case 'Governance Incentives':
      return 'delegate or vote once';
    case 'Stablecoin Wrapper':
      return 'wrap and hold a small stablecoin balance';
    case 'Chain':
      return 'use one app on the chain';
    default:
      return 'use its product';
  }
}

/** Farm steps for a protocol, chosen by what its category actually asks a user to do. */
function farmPlan(p: SnapshotProtocol): FarmStep[] {
  const c = planContext(p);
  const group = groupOf(p.category);
  const steps: FarmStep[] = [];

  if (group === 'vault') {
    steps.push({
      text: `Open ${c.name}'s own vault page and pick the vault or basket it runs on ${c.chain}; deposit $${c.ticket}. The manager earns fees on assets it manages, so a deposit into the vault is the position a token would reward — not a trade against it.`,
      cost: `${c.gas} in gas and any deposit or withdrawal fee`,
      time: '20-30 min',
    });
    steps.push({
      text: `Hold through at least one full monthly fee cycle and keep the position in one vault; moving between vaults resets the depositor record and can put you in a withdrawal queue.`,
      cost: 'no fee to hold; the vault keeps its own management fee',
      time: `${c.hold} of holding`,
    });
    steps.push({
      text: `Read ${c.name}'s docs for a points or token plan before adding size: with no announced programme the deposit is a bet on the curator's TVL and fees, not a farm.`,
      cost: 'no fee',
      time: '20 min',
    });
  } else if (group === 'platform') {
    steps.push({
      text: `Use ${c.name} for its own product once a week: ${platformAction(p.category)}. A platform token usually follows repeat usage and volume, not a deposit, so keep a $${c.ticket} activity budget and the rhythm regular.`,
      cost: `${c.gas} in gas and fees`,
      time: '10-20 min a week',
    });
    steps.push({
      text: `Keep the same wallet and a steady rhythm for ${c.hold}: a burst of activity in the last week before a snapshot is the pattern most programmes exclude.`,
      cost: 'no fee',
      time: '10 min a week',
    });
    steps.push({
      text: `Check ${c.name}'s own docs for a programme before adding volume; with no announcement, the activity is a product test, not a farm.`,
      cost: 'no fee',
      time: '20 min',
    });
  } else if (group === 'restaking') {
    steps.push({
      text: `Deposit $${c.ticket} of the collateral ${c.name} accepts — ETH, a liquid staking token, or BTC where supported — and pick one operator or vault with a fee you can read; a position across two operators is the safer way to count secured value.`,
      cost: `${c.gas} in gas and any vault fee`,
      time: '20-30 min',
    });
    steps.push({
      text: `Hold through one full reward or slashing cycle and keep the position in one operator; moving it resets the record, and a slashing event can cost more than the points.`,
      cost: 'the operator or vault fee, usually 5-15% of rewards',
      time: `${c.hold} of holding`,
    });
    steps.push({
      text: `Read the restaking programme's eligibility rules before adding size: several only count deposits made before a snapshot date, and a late deposit earns nothing.`,
      cost: 'no fee',
      time: '20 min',
    });
  } else if (group === 'cdp') {
    steps.push({
      text: `Open a CDP through ${c.name} on ${c.chain} and lock $${c.ticket} of the collateral it accepts; mint the stablecoin at 60-70% of the collateral's value. A CDP token follows stablecoin supply and active positions, not a deposit parked in a pool.`,
      cost: `${c.gas} in gas to open and mint`,
      time: '30 min',
    });
    steps.push({
      text: `Keep the collateral ratio above 1.6 and set an alert before you mint; a drop through the liquidation line costs the collateral, not just the points.`,
      cost: 'the stability fee, usually 2-8% a year on the minted amount',
      time: `${c.hold} of holding`,
    });
    steps.push({
      text: `Read ${c.name}'s docs for a points or token plan before adding collateral; with no announced programme, the mint is a bet on stablecoin supply, not a farm.`,
      cost: 'no fee',
      time: '20 min',
    });
  } else if (group === 'liquidity') {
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
  } else if (group === 'rwa') {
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

type Group = 'liquidity' | 'lending' | 'derivatives' | 'prediction' | 'bridge' | 'rwa' | 'staking' | 'vault' | 'platform' | 'restaking' | 'cdp';

/** Every category the snapshot carries, by what it asks a user to do; a category with no board row still belongs here. */
const GROUPS: Record<string, Group> = {
  Dexs: 'liquidity',
  'Liquidity Manager': 'vault',
  Yield: 'vault',
  'Yield Aggregator': 'vault',
  Farm: 'vault',
  'Leveraged Farming': 'vault',
  'Basis Trading': 'vault',
  Indexes: 'vault',
  'Onchain Capital Allocator': 'vault',
  'Risk Curators': 'vault',
  'Collateral Management': 'vault',
  Launchpad: 'platform',
  Lending: 'lending',
  CDP: 'cdp',
  'CDP Manager': 'cdp',
  'Uncollateralized Lending': 'lending',
  'Collateral Markets': 'restaking',
  'Interest Rate Derivatives': 'lending',
  'Algo-Stables': 'cdp',
  'Dual-Token Stablecoin': 'cdp',
  'Stablecoin Issuer': 'cdp',
  'Reserve Currency': 'cdp',
  Derivatives: 'derivatives',
  Options: 'derivatives',
  'Options Vault': 'derivatives',
  Synthetics: 'derivatives',
  'Prediction Market': 'prediction',
  Bridge: 'bridge',
  'Cross Chain Bridge': 'bridge',
  'Canonical Bridge': 'bridge',
  Chain: 'platform',
  Payments: 'platform',
  Privacy: 'platform',
  'Token Locker': 'platform',
  'OTC Marketplace': 'platform',
  'NFT Marketplace': 'platform',
  Insurance: 'platform',
  'Crypto Card Issuer': 'platform',
  CeDeFi: 'platform',
  DOR: 'platform',
  'Decentralized BTC': 'bridge',
  'Anchor BTC': 'bridge',
  'Governance Incentives': 'platform',
  'Stablecoin Wrapper': 'platform',
  RWA: 'rwa',
  'Decentralized AI': 'platform',
  'AI Agents': 'platform',
  Restaking: 'restaking',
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
    const plan = farmPlan(p);
    const c = planContext(p);
    const verdict: 'farm' | 'watch' | 'thin' =
      p.tvl_usd >= 2.5e8 && (scored.age ?? 0) >= 365 ? 'farm' : p.tvl_usd >= 5e7 ? 'watch' : 'thin';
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
        gas_usd: cycleCost(p.tvl_usd, p.chains[0] ?? ''),
        open: c.open,
        hold: c.hold,
        summary: c.summary,
        short: c.short,
        verdict,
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
