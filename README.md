# Token Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/iannbuckles-rgb/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/iannbuckles-rgb/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A radar for protocols whose token does not exist yet. It reads one sealed DefiLlama snapshot of 758
protocols, prices the 197 it ranks, and hands back a ranked board plus the dashboard that shows it:
which protocol is worth farming next, what a token would be worth today if the protocol's record stayed
as it is, and the concrete steps — with cost and time — to farm each one.

## The model

Every rank comes from the snapshot's own figures; no protocol name is special-cased and the multiple
that converts TVL into a token's value is measured, not typed in.

```
implied = tvl_usd × comparable multiple × growth × tenure
```

| Factor | What it is |
| --- | --- |
| comparable multiple | a log-log size curve fitted on the 128 live-token protocols: `mcap ≈ 1,058 × TVL^0.522`, so the multiple falls from 0.28× at $30M to 0.03× at $2.75B; leave-one-out median miss ×3.40, 42% within 3× |
| growth | `clamp(1 + clamp(change_7d, −60, +150)/100 × 0.35, 0.55, 1.6)` |
| tenure | `0.78 + min(days tracked tokenless, 1460)/1460 × 0.44`, the snapshot's only proxy for time without a token |

The multiple is a size curve, not a category median: a flat 0.21× would price a $2.75B protocol like a
$30M one, and a category median for Risk Curators would rest on a single live comparable. The curve is
fitted from the snapshot on every run; the range in each detail view is the central half of its misses
(×0.31 to ×4.11), not a confidence interval.

The board carries 197 rows: all 40 watchlist protocols, plus 157 other pre-token protocols outside the
watchlist that a radar exists to find. The snapshot's 758 protocols split into 197 ranked, 145 pre-token records set
aside — bridges, staked and wrapped products, versioned cuts, exchange products — and 416 that already
carry a live token. The page shows every ranked row, every set-aside record with its reason, and all 128 live-token
comparables, so the line is auditable rather than implied. The other 288 of the 416 live-token
protocols lack a TVL or a market cap; they are counted in the accounting but not priced. The Plan
column marks **FARM** ($250M+ TVL, tracked at least a year), **WATCH** ($50M+) and **THIN** (below
$50M); the label is a size-and-age filter for the plan, not a launch forecast.

## The dashboard

Static, no framework and no network: `dashboard/index.html`, `app.css` and `app.js` read the data
`main.ts` writes beside them. It holds all 197 ranked rows with sortable columns, search and filters
(category, chain, TVL floor, watchlist only), a detail view for each protocol with its arithmetic
waterfall, a plan-at-a-glance strip and the farm steps, all 128 live-token comparables, all 145
set-aside records, and a model sandbox: three sliders re-price and re-rank the whole board live, so the
number the board states and the arithmetic on the page are visibly one function. The header carries the
full accounting — 758 = 197 ranked + 145 set aside + 416 live-token — and the size curve's
leave-one-out miss, so the coverage and the validation are on the first screen.

## The campaign

`campaign/` is the visual campaign for the entry: `index.html`, `campaign.css` and `campaign.js`, static
and network-free like the dashboard. It states the model and runs it behind three sliders, sums the
board's accounting, measures its own five qualities in the reader's browser — animated, deep,
interactive, modern, intelligent — and compares make.fun with the other make.fun competition
(makefunai.fun) with a link on every claim. Open `campaign/index.html` beside the repository; it needs
no build step and no data file.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input kit/token-radar-01-kit/input/snapshot.json
```

Node 22.18 or later, standard library only. The program writes `out/board.json`, `out/data.js`,
`out/dashboard/`, `out/screenshots/` and `out/dossier.json`; it uses no clock, no randomness and no
network, so two runs write the same bytes. In the grader it reads `/input/snapshot.json` and writes
`/output`.

Open `out/dashboard/index.html` in a browser to use the radar; the page loads `../data.js` from beside
the folder.

## Checks

```sh
node checks/plan-checks.mjs
```

The plan check reads `out/board.json`. It fails if a platform row carries a deposit-scale ticket, if
the gas figure does not match the first chain the plan names, or if a plan's group or action disagrees
with the protocol's category. It also runs three deliberately broken fixtures and fails if it does not
catch each one.

## Layout

```
main.ts                 the program: reads the snapshot, writes the board, the page's data and the dossier
lib/model.ts            the model: snapshot parsing, implied value, board assembly
lib/curve.ts            the measured size curve, bands and leave-one-out test
lib/plans.ts            the category/group map, plan context and plan content
checks/plan-checks.mjs  the plan-content regression guard
vendor/makefun-board.ts the dossier library, byte for byte the scorer's own copy
dashboard/              the page: index.html, app.css, app.js
campaign/               the visual campaign: index.html, campaign.css, campaign.js
screenshots/            the board, a protocol's detail view and a filtered view
.makefun/owner.json     the wallet that proves the repository's owner
```

**What it does not do:** it never says a token will be issued, when, or at what price, and it is not an
airdrop flag. A protocol "records no token" on DefiLlama — that is a record, not proof, and an implied
value is this radar's claim, not make.fun's and not a price.

## The transcripts, and the one gap this build could not close

Every make.fun entry must carry the agent sessions that built it. This build ran in a Freebuff **cloud**
workspace, whose VM keeps no agent session store: the kit's own `bundle` searched all 39 harness stores
it knows (Claude Code, Codex, Freebuff's own chat store, Superbot and the rest) and found **0 session
files** — the chat lives on the client side, outside the machine the build ran on, and no cloud flag in
the kit fetches a Freebuff session.

What this entry does about it, rather than dropping the requirement: the agent hands the session over in
the form the kit documents for exactly this case — one message log with `"handed_over"` saying why,
carrying the messages it sent and the tool calls it made, including the writes of every file above
(`handover.json`, assembled from the files on disk and uploaded with the entry). `makefun bundle` accepts
it with `--session handover.json`; the site records it as **Handed over**.

The consequence, stated plainly: this bounty's `handed_over_places` is `none`, so a handed-over entry is
graded and ranked on the leaderboard but takes no paid place. To compete for the $1,325, the same build
has to run in a client that records sessions the kit can read — Freebuff Desktop on your own machine, or
Superbot — and be submitted from there. Nothing in the code changes for that: the repository is the
entry either way.

```sh
# what was run in the kit, for the record
node cli/makefun.mjs bundle --repo . --session handover.json --no-discover \
  --harness Freebuff --harness-version 0.2.38 --provider freebuff \
  --model base3-free-muse-spark-1-3 --effort default \
  --prompt-file prompt.txt --prompt-origin typed \
  --system-prompt system-prompt.txt --instructions none --mcp none --out transcripts.tar.gz
node cli/makefun.mjs check --kit . --repo . --worktree --transcripts transcripts.tar.gz
```

The cloud client does not show the model id to the agent; `base3-free-muse-spark-1-3` is the
Freebuff service id the run record declares.

The check passes `transcripts_present`, `thinking_wellformed`, `thinking_reproduces` (well above the
30% floor), `thinking_turns` (11), `thinking_priced`, `thinking_revised`, `transcripts_run_record` and
`thinking_own_work`; `transcripts_recorded` is a note, not a rejection, and names the hand-over the
way the gate does.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
