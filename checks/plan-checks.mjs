// Plan-content regression guard: the dashboard's plan facts must agree with the model's category
// group, the first chain, and each other. It also runs three isolated broken fixtures — a platform
// row with a deposit-scale ticket, a one-chain row with multi-chain gas, and a plan whose group
// disagrees with its category — and fails if the guard does not catch each one.
//
// Usage: node checks/plan-checks.mjs [out/board.json]
import { readFileSync } from 'node:fs';
import { cycleCost, groupOf, platformAction, ticketFor } from '../lib/plans.ts';

const boardPath = process.argv[2] ?? 'out/board.json';
let doc;
let board;
try {
  doc = JSON.parse(readFileSync(boardPath, 'utf8'));
  board = Array.isArray(doc) ? doc : doc.rows;
} catch (err) {
  console.error(`plan checks: cannot read ${boardPath}: ${err.message}`);
  console.error('plan checks: run main.ts first, for example: MAKEFUN_OUTPUT_DIR=out node main.ts --input kit/token-radar-01-kit/input/snapshot.json');
  process.exit(1);
}
if (!Array.isArray(board) || board.length === 0) {
  console.error('plan checks: the board has no rows');
  process.exit(1);
}
let spec = {
  farm_tvl_floor: 2.5e8,
  farm_age_days: 365,
  watch_tvl_floor: 5e7,
};
try {
  const dataText = readFileSync(boardPath.replace(/board\.json$/, 'data.js'), 'utf8');
  const radar = JSON.parse(dataText.replace(/^window\.RADAR=/, '').replace(/;\s*$/, ''));
  if (radar.model && radar.model.spec) spec = radar.model.spec;
} catch {
  // A board-only path keeps the checked-in defaults, which must match the model spec.
}

// An independent seed for the categories this check names by hand. It must agree with the model's
// group map, so a mapping drift fails here as well as in the plan text.
const SEED_GROUP = {
  'Risk Curators': 'vault',
  Payments: 'platform',
  CDP: 'cdp',
  'Collateral Markets': 'restaking',
  'Liquidity Manager': 'vault',
  'Prediction Market': 'prediction',
  Bridge: 'bridge',
  RWA: 'rwa',
  Lending: 'lending',
  Derivatives: 'derivatives',
  Dexs: 'liquidity',
  Restaking: 'restaking',
  'Staking Pool': 'staking',
};

const GROUP_PHRASE = {
  vault: 'vault',
  platform: 'activity budget',
  restaking: 'collateral',
  cdp: 'CDP',
  liquidity: 'pair',
  lending: 'Supply',
  derivatives: 'margin',
  prediction: 'markets',
  bridge: 'Route',
  rwa: 'identity',
  staking: 'Delegate',
};

function validate(rows) {
  const problems = [];
  rows.forEach((row, index) => {
    const where = row.slug ? `row ${row.slug}` : `row ${index + 1}`;
    let group;
    try {
      group = groupOf(row.category);
    } catch (err) {
      problems.push(`${where}: ${err.message}`);
      return;
    }
    const seed = SEED_GROUP[row.category];
    if (seed && seed !== group) problems.push(`${where}: category ${row.category} maps to ${group}, expected ${seed}`);
    const farm = row.farm;
    if (!farm) {
      problems.push(`${where}: no farm facts`);
      return;
    }
    if (farm.group !== group) problems.push(`${where}: farm group ${farm.group} does not match category group ${group}`);
    const action = group === 'platform' ? platformAction(row.category) : '';
    if (farm.action !== action) problems.push(`${where}: farm action ${JSON.stringify(farm.action)} does not match ${JSON.stringify(action)}`);

    const ticket = group === 'platform' ? 250 : ticketFor(row.tvl_usd);
    if (farm.ticket_usd !== ticket) problems.push(`${where}: ticket ${farm.ticket_usd} does not match ${ticket} for ${group}`);
    if (group === 'platform' && farm.ticket_usd > 500) problems.push(`${where}: platform plan carries a deposit-scale ticket ${farm.ticket_usd}`);

    const chain = Array.isArray(row.chains) && row.chains.length > 0 ? row.chains[0] : '';
    const firstStep = String((row.farm_steps && row.farm_steps[0]) || '');
    const ticketText = `$${farm.ticket_usd.toLocaleString('en-US')}`;
    const stepTexts = Array.isArray(row.farm_steps) ? row.farm_steps.map(String) : [];
    if (!stepTexts.some((step) => step.includes(ticketText))) problems.push(`${where}: no plan step carries the ${ticketText} ticket`);
    if (!chain) {
      problems.push(`${where}: no first chain to price gas or name in the plan`);
    } else {
      const gas = cycleCost(row.tvl_usd, chain);
      if (farm.gas_usd !== gas) problems.push(`${where}: gas ${farm.gas_usd} does not match ${gas} on ${chain}`);
      if (!firstStep.includes(chain)) problems.push(`${where}: first plan step does not name ${chain}`);
    }

    if (group === 'platform' && !firstStep.includes(action)) problems.push(`${where}: first plan step does not name the platform action`);
    const phrase = GROUP_PHRASE[group];
    if (phrase && !firstStep.includes(phrase)) problems.push(`${where}: first plan step does not read like a ${group} plan`);

    const verdict = row.tvl_usd >= spec.farm_tvl_floor && (row.age_days ?? 0) >= spec.farm_age_days
      ? 'farm'
      : row.tvl_usd >= spec.watch_tvl_floor
        ? 'watch'
        : 'thin';
    if (farm.verdict !== verdict) problems.push(`${where}: verdict ${farm.verdict} does not match ${verdict}`);

    const gasText = `$${farm.gas_usd.toLocaleString('en-US')}`;
    if (!String(farm.summary).includes(ticketText)) problems.push(`${where}: summary does not carry the ticket ${ticketText}`);
    if (!String(farm.summary).includes(gasText)) problems.push(`${where}: summary does not carry the gas ${gasText}`);
    if (!String(farm.summary).includes(farm.hold)) problems.push(`${where}: summary does not carry the holding period`);
    if (!String(farm.short).includes(farm.hold)) problems.push(`${where}: plan shorthand does not carry the holding period`);
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length !== 5) problems.push(`${where}: expected 5 plan steps, got ${row.farm_steps ? row.farm_steps.length : 0}`);
  });
  return problems;
}

const real = validate(board);
if (real.length > 0) {
  console.error(`plan checks: FAIL (${real.length} problems)`);
  for (const problem of real) console.error(`- ${problem}`);
  process.exit(1);
}

const platformBase = board.find((row) => row.name === 'Hive Protocol' && row.farm.group === 'platform')
  ?? board.find((row) => row.farm.group === 'platform')
  ?? board[0];
const oneChain = board.find((row) => row.name === 'USDD' && (row.chains || []).length === 1)
  ?? board.find((row) => (row.chains || []).length === 1)
  ?? board[0];
const oneChainName = oneChain.chains && oneChain.chains[0] ? oneChain.chains[0] : '';
const oneChainGas = oneChainName ? cycleCost(oneChain.tvl_usd, oneChainName) : 0;

const cases = [
  {
    label: 'platform row with a deposit-scale ticket',
    row: { ...platformBase, farm: { ...platformBase.farm, ticket_usd: 25000 } },
    expect: /ticket 25000 does not match 250/,
  },
  {
    label: 'single-chain row with multi-chain gas',
    row: { ...oneChain, farm: { ...oneChain.farm, gas_usd: 490 } },
    expect: new RegExp(`gas 490 does not match ${oneChainGas} on `),
  },
  {
    label: 'plan group/action that disagrees with the category',
    row: { ...platformBase, farm: { ...platformBase.farm, group: 'vault', action: '' } },
    expect: /farm group vault does not match category group platform/,
  },
];

const caught = [];
for (const fixture of cases) {
  const problems = validate([fixture.row]);
  const hit = problems.find((problem) => fixture.expect.test(problem));
  if (!hit) {
    console.error(`plan checks: FAIL: the guard did not catch the broken fixture: ${fixture.label}`);
    for (const problem of problems) console.error(`- ${problem}`);
    process.exit(1);
  }
  caught.push({ label: fixture.label, problem: hit });
}

console.log(`plan checks: pass (${board.length} board rows; ${caught.length}/${cases.length} broken fixtures caught)`);
for (const fixture of caught) console.log(`  caught ${fixture.label}: ${fixture.problem}`);
