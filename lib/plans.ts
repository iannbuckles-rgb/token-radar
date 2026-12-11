// The farm plan: one category-to-group map, one plan context per row, and one record of plan
// content. The board, the page and the regression check all read the same facts.

export type Group =
  | 'liquidity'
  | 'lending'
  | 'derivatives'
  | 'prediction'
  | 'bridge'
  | 'rwa'
  | 'staking'
  | 'vault'
  | 'platform'
  | 'restaking'
  | 'cdp';

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

export interface PlanProtocol {
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
}

export interface PlanContext {
  group: Group;
  action: string;
  name: string;
  chain: string;
  secondary: string;
  ticketUsd: number;
  ticket: string;
  gasUsd: number;
  gas: string;
  weeks: string;
  tvl: string;
  open: string;
  hold: string;
  summary: string;
  short: string;
}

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

function fail(message: string): never {
  throw new Error(`token radar: ${message}`);
}

export function groupOf(category: string | null): Group {
  const group = category === null ? undefined : GROUPS[category];
  if (group === undefined) fail(`no farm plan for ${category ?? 'a protocol with no category'}`);
  return group;
}

/** The one action a platform category asks a user to repeat. */
export function platformAction(category: string | null): string {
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

/** A round, readable deposit size for a farm plan, scaled to the protocol's size. */
export function ticketFor(tvl: number): number {
  const raw = tvl / 2_000;
  return [250, 500, 1_000, 2_500, 5_000, 10_000].find((step) => raw <= step) ?? 25_000;
}

/** An all-in cost estimate for a deposit-and-withdraw cycle on the plan's first chain, in dollars. */
export function cycleCost(tvl: number, chain: string): number {
  const c = chain.toLowerCase();
  const base = c.includes('ethereum') ? 45
    : /base|arbitrum|optimism|ink|unichain|polygon|bnb/.test(c) ? 6
    : /solana|tron/.test(c) ? 2
    : 12;
  const size = tvl >= 1e9 ? 10 : tvl >= 2e8 ? 5 : 2;
  return base + size;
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

function weeksFor(tvl: number): string {
  if (tvl >= 5e9) return '2-3 weeks to a full position';
  if (tvl >= 1e9) return '3-4 weeks to a full position';
  return '4-6 weeks to a full position';
}

/** One context per board row: the plan, the summary and the numbers all read from this. */
export function planContext(p: PlanProtocol): PlanContext {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const secondary = p.chains.length > 1 ? p.chains[1]! : chain;
  const group = groupOf(p.category);
  const action = group === 'platform' ? platformAction(p.category) : '';
  const ticket = group === 'platform' ? 250 : ticketFor(p.tvl_usd);
  const gas = cycleCost(p.tvl_usd, chain);
  const open = openFor(group);
  const hold = holdShortFor(p.tvl_usd);
  return {
    group,
    action,
    name: p.name,
    chain,
    secondary,
    ticketUsd: ticket,
    ticket: ticket.toLocaleString('en-US'),
    gasUsd: gas,
    gas: `$${gas.toLocaleString('en-US')}`,
    weeks: weeksFor(p.tvl_usd),
    tvl: `$${Math.round(p.tvl_usd / 1e6).toLocaleString('en-US')}M`,
    open,
    hold,
    summary: `$${ticket.toLocaleString('en-US')} ticket · $${gas.toLocaleString('en-US')} gas · ${open} · ${hold} hold`,
    short: `${shortUsd(ticket)} · ${hold}`,
  };
}

/** The first three steps of each group, in one record; the two shared steps are appended below. */
const PLAN_STEPS: Record<Group, (c: PlanContext) => FarmStep[]> = {
  vault: (c) => [
    {
      text: `Open ${c.name}'s own vault page and pick the vault or basket it runs on ${c.chain}; deposit $${c.ticket}. The manager earns fees on assets it manages, so a deposit into the vault is the position a token would reward — not a trade against it.`,
      cost: `${c.gas} in gas and any deposit or withdrawal fee`,
      time: '20-30 min',
    },
    {
      text: `Hold through at least one full monthly fee cycle and keep the position in one vault; moving between vaults resets the depositor record and can put you in a withdrawal queue.`,
      cost: 'no fee to hold; the vault keeps its own management fee',
      time: `${c.hold} of holding`,
    },
    {
      text: `Read ${c.name}'s docs for a points or token plan before adding size: with no announced programme the deposit is a bet on the manager's TVL and fees, not a farm.`,
      cost: 'no fee',
      time: '20 min',
    },
  ],
  platform: (c) => [
    {
      text: `Use ${c.name} on ${c.chain} for its own product once a week: ${c.action}. A platform token usually follows repeat usage and volume, not a deposit, so keep a $${c.ticket} activity budget and the rhythm regular.`,
      cost: `${c.gas} in gas and fees`,
      time: '10-20 min a week',
    },
    {
      text: `Keep the same wallet and a steady rhythm for ${c.hold}: a burst of activity in the last week before a snapshot is the pattern most programmes exclude.`,
      cost: 'no fee',
      time: '10 min a week',
    },
    {
      text: `Check ${c.name}'s own docs for a programme before adding volume; with no announcement, the activity is a product test, not a farm.`,
      cost: 'no fee',
      time: '20 min',
    },
  ],
  restaking: (c) => [
    {
      text: `Deposit $${c.ticket} of the collateral ${c.name} accepts on ${c.chain} — ETH, a liquid staking token, or BTC where supported — and pick one operator or vault with a fee you can read; a position across two operators is the safer way to count secured value.`,
      cost: `${c.gas} in gas and any vault fee`,
      time: '20-30 min',
    },
    {
      text: `Hold through one full reward or slashing cycle and keep the position in one operator; moving it resets the record, and a slashing event can cost more than the points.`,
      cost: 'the operator or vault fee, usually 5-15% of rewards',
      time: `${c.hold} of holding`,
    },
    {
      text: `Read the restaking programme's eligibility rules before adding size: several only count deposits made before a snapshot date, and a late deposit earns nothing.`,
      cost: 'no fee',
      time: '20 min',
    },
  ],
  cdp: (c) => [
    {
      text: `Open a CDP through ${c.name} on ${c.chain} and lock $${c.ticket} of the collateral it accepts; mint the stablecoin at 60-70% of the collateral's value. A CDP token follows stablecoin supply and active positions, not a deposit parked in a pool.`,
      cost: `${c.gas} in gas to open and mint`,
      time: '30 min',
    },
    {
      text: `Keep the collateral ratio above 1.6 and set an alert before you mint; a drop through the liquidation line costs the collateral, not just the points.`,
      cost: 'the stability fee, usually 2-8% a year on the minted amount',
      time: `${c.hold} of holding`,
    },
    {
      text: `Read ${c.name}'s docs for a points or token plan before adding collateral; with no announced programme, the mint is a bet on stablecoin supply, not a farm.`,
      cost: 'no fee',
      time: '20 min',
    },
  ],
  liquidity: (c) => [
    {
      text: `Bridge or withdraw $${c.ticket} of the pair ${c.name} trades into a wallet you control on ${c.chain}, then approve the pool contract; keep the deposit under 5% of the pool so your own entry does not move the price.`,
      cost: `${c.gas} in gas and approvals`,
      time: '20-40 min',
    },
    {
      text: `Provide liquidity to ${c.name} on ${c.chain} in the stable or blue-chip pair rather than the long tail: an impermanent-loss cap matters more than the extra APR before a token exists.`,
      cost: '0.05-0.30% of the deposit in slippage and swap fees',
      time: '15 min',
    },
    {
      text: `Split the position 60/40 across ${c.chain}${c.secondary !== c.chain ? ` and ${c.secondary}` : ''} to keep a second chain's usage history alive; a launch usually snapshots one chain first and the other later.`,
      cost: `about ${c.gas} for the second leg`,
      time: '45 min',
    },
  ],
  lending: (c) => [
    {
      text: `Supply $${c.ticket} of USDC or ETH to ${c.name} on ${c.chain} and borrow 25-40% of it back in the same asset: a self-loop keeps the position healthy while it books both sides of the market.`,
      cost: `${c.gas} of gas for supply, borrow and repay`,
      time: '30 min',
    },
    {
      text: `Repay on a 5-7 day cycle instead of leaving one position open: ${c.name} counts distinct active weeks, and a fresh supply after a repay re-books the market without new capital.`,
      cost: 'interest on the borrowed leg, typically 2-6% a year',
      time: `${c.weeks}, 10 min a cycle`,
    },
    {
      text: `Keep a 1.5x liquidation buffer and set a repay alert before you deposit: a forced exit during a drawdown costs more than any points the position earns.`,
      cost: 'no fee; a missed buffer costs 5-10% of the collateral',
      time: '5 min to set up',
    },
  ],
  derivatives: (c) => [
    {
      text: `Deposit $${c.ticket} of margin to ${c.name} on ${c.chain} and trade one round trip a week at 1-2x: volume is the metric these venues count, and leverage past 3x turns a flat week into a loss.`,
      cost: `${c.gas} in gas, plus 0.02-0.05% per trade in fees`,
      time: '30 min to open, 10 min a week after',
    },
    {
      text: `Hedge the position with a spot short or a stable leg so the farm measures volume, not a directional bet: the point is usage, not a thesis.`,
      cost: 'funding, usually 0.01-0.03% a day',
      time: `${c.weeks}`,
    },
    {
      text: `Record each fill and its venue in a sheet: several of these protocols distribute by trade count and notional, and a claim form asks for the wallet history anyway.`,
      cost: 'no fee',
      time: '10 min a week',
    },
  ],
  prediction: (c) => [
    {
      text: `Take a $${c.ticket} position across three or four of ${c.name}'s most liquid markets on ${c.chain} and hold each to resolution: these venues count settled positions and volume, not a deposit that sits idle.`,
      cost: `${c.gas} in gas, plus a 0.5-2% fee on each fill`,
      time: '15 min to open, one to six weeks to resolve',
    },
    {
      text: `Recycle the payout into the next market instead of withdrawing it: a bankroll that stays on ${c.name} books recurring volume, while a withdrawal resets the wallet to a first-time user.`,
      cost: 'a few dollars of gas a cycle',
      time: `${c.weeks.replace(' to a full position', ' of repeated cycles')}`,
    },
    {
      text: `Log every market you settle with its date and payout: where ${c.name} distributes on trading history, a claim is answered from that log and nothing else.`,
      cost: 'no fee',
      time: '10 min a month',
    },
  ],
  bridge: (c) => [
    {
      text: c.secondary === c.chain
        ? `Route $${c.ticket} through ${c.name} on ${c.chain}, then route a smaller $250 leg back the way it came: a round trip books a real user on both ends.`
        : `Route $${c.ticket} through ${c.name} from ${c.chain} to ${c.secondary}, then route a smaller $250 leg back: a round trip books a real user on both ends.`,
      cost: `${c.gas} in bridge fees and gas`,
      time: '20-40 min per leg',
    },
    {
      text: `Use the canonical route rather than the cheapest aggregator when the difference is under $10: ${c.name} credits its own contract's usage, and a third-party route often bypasses it entirely.`,
      cost: '0-0.1% of the amount moved',
      time: '15 min',
    },
    {
      text: `Keep the bridged asset on ${c.secondary} and use it once there (one swap or one supply) instead of bridging straight back: a held balance is what an eligibility check sees.`,
      cost: `${c.gas}`,
      time: `${c.weeks}`,
    },
  ],
  rwa: (c) => [
    {
      text: `Verify the wallet and complete any identity step ${c.name} asks for on ${c.chain} before depositing; these protocols usually require an allowlisted address, and a deposit from an unverified wallet earns nothing.`,
      cost: 'no fee beyond a signature',
      time: '20-60 min, sometimes a day',
    },
    {
      text: `Deposit $${c.ticket} into ${c.name} on ${c.chain}, or hold the tokenised asset it issues for at least one full monthly cycle if the minimum is larger than that.`,
      cost: `${c.gas}, plus any subscription or redemption spread`,
      time: `${c.weeks}`,
    },
    {
      text: `Keep the position through one distribution date and claim it on chain yourself: an unclaimed balance is often left out of a later snapshot.`,
      cost: `${c.gas} at claim time`,
      time: '1-3 months for a full cycle',
    },
  ],
  staking: (c) => [
    {
      text: `Delegate $${c.ticket} to ${c.name} on ${c.chain} and leave it for at least one epoch; a stake that is unstaked inside the epoch books no usage at all.`,
      cost: `${c.gas} of gas to stake and unstake`,
      time: '10 min to stake, one epoch to count',
    },
    {
      text: `Diversify across two operators or two chains where ${c.name} allows it, so one operator's cap does not zero the whole position.`,
      cost: `${c.gas} for the second delegation`,
      time: '20 min',
    },
    {
      text: `Track the protocol's own announcements before you add size: a points programme announced after you stake usually starts from the announcement, not from the deposit.`,
      cost: 'no fee',
      time: `${c.weeks}`,
    },
  ],
};

function sharedSteps(c: PlanContext): FarmStep[] {
  return [
    {
      text: `Watch ${c.name}'s TVL against the ${c.tvl} it holds now: a 30% drop before a token is announced usually means the team has stopped paying for liquidity, and the plan should stop with it.`,
      cost: 'no fee',
      time: '5 min a week',
    },
    {
      text: `Keep a plain log of every deposit, withdrawal and claim with dates and transaction ids for ${c.name}; a distribution that asks for proof is answered from that log, and nothing else is needed.`,
      cost: 'no fee',
      time: '10 min total',
    },
  ];
}

/** The complete plan for one protocol; the context is built once by the caller. */
export function farmPlan(p: PlanProtocol, c: PlanContext = planContext(p)): FarmStep[] {
  return [...PLAN_STEPS[c.group](c), ...sharedSteps(c)];
}

/** The board's one-line form of a step: text, cost and time together. */
export function stepText(step: FarmStep): string {
  return `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
}
