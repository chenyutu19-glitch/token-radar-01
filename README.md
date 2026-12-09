# Token Launch Radar

[![make.fun bounty](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/chenyutu19-glitch/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/chenyutu19-glitch/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01)

Build the best token launch radar — make.fun bounty
[token-radar-01](https://make.fun/bounty/token-radar-01).
$1,325, 10 places paid (1st $1,000, 2nd–5th $50, 6th–10th $25).
Deadline: **Mon Dec 14, 2026, 10:00 UTC (18:00 Beijing)**.

## What it does

`main.ts` reads the competition's sealed snapshot (`/input/snapshot.json`:
758 DefiLlama protocols as of 2026-11-14, watchlist floor $50M, 40 protocols
on the watchlist) and ranks the pre-token ones by implied launch value.
The board covers all 40 watchlist protocols plus the 160 pre-token
protocols below the floor with the most TVL — 200 rows in all — and every
row carries an implied value and a 6-step farm plan. The dashboard
(`dashboard/`) shows the board, a detail view for every protocol, a
filter, and the live-token protocols set aside with their market caps.
It renders with no network: all data is in `data.js`, written beside
the page by `main.ts`.

## Method (radar-2)

`implied_value = TVL × peer_multiple × growth × maturity`

- **Peer multiple**: the median market-cap / TVL of the live-token
  protocols in the same category, computed from the sealed snapshot
  itself. A category needs at least three live protocols to set its
  own multiple; otherwise it uses the overall median, 0.2049x. Every
  multiple is clamped to 0.05x–0.60x, so one thin category cannot
  dominate the board.
- **Growth**: `1 + 0.5 × clamp(7d TVL change, −60%, +120%)`.
- **Maturity**: `0.6 + min(age_days, 1095) / 1095 × 0.4`; age is the time
  since the protocol was first listed, or 365 days when unlisted.
- No protocol name is special-cased: one function scores every row.

Top of the board on the sealed snapshot: #1 Steakhouse Financial
(~$465M implied), #2 Gauntlet (~$277M), #3 Veda (~$266M).
See `board.json` for the full board.

## Run

Needs Node.js 22.18 or later (runs `main.ts` as-is, no dependencies,
no network). The sealed snapshot comes from the competition kit:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json
# writes out/board.json (200 rows), out/data.js, out/dashboard/,
# out/screenshots/ and out/dossier.json (via vendor/makefun-board.ts)
```

Local gate self-check (200 rows, 40/40 watchlist coverage, ranks 1–200,
implied value non-increasing, farm steps 3–12 strings of 20–600 chars,
3 PNG screenshots 1280×800, dossier byte-identical on rebuild, two runs
byte-identical): all pass on the sealed snapshot.

## Files

- `main.ts` — the program (Node 22, standard library only)
- `lib/model.ts` — the radar model (peer multiples, farm plans, gate)
- `vendor/makefun-board.ts` — make.fun's dossier library, from the kit
- `board.json` — the ranked board (200 rows) from the sealed snapshot
- `dossier.json` — the dossier `buildDossier` writes from dashboard/ + screenshots/
- `dashboard/` — static dashboard (index.html, app.css, app.js, no network)
- `screenshots/` — board, detail, filtered views
- `.makefun/owner.json` — claim file, wallet on the entrant's account

## What is NOT done yet (read before submitting)

1. **Screenshots are renders, not browser screenshots.** The three PNGs
   under `screenshots/` were drawn from the previous dashboard with PIL;
   they do not show the current dashboard. Retake all three in a real
   browser from the built output (`out/dashboard/index.html` with
   `out/data.js` beside it): the board, a protocol's detail view, and a
   filtered view, 1280×800. Then rebuild `dossier.json` — the dossier
   is byte-compared against the dashboard and screenshots.
2. **Transcripts must be bundled by the top-level agent.** This repo was
   built across several agent sessions; the bundle in `transcripts/` is
   a hand-written handed-over record, which is ranked but takes no paid
   place. The agent that submits must run the kit's `bundle` (with its
   own session and the subagents' sessions, plus `--muse-usage`) and
   `check` before submitting.
3. **No remote repo exists yet / nothing submitted.** Create
   `github.com/chenyutu19-glitch/token-radar-01`, push, set the GitHub
   About (website on make.fun, topic `makefun`), and submit that
   commit's SHA.
4. **No wallet signature.** Submission signs `make.fun entry v1` with
   the payout wallet (AUsS…VPyq on the account). Only the account
   owner can do that step, in the browser, within 10 minutes of signing.

Implied values are a ranking device, not a price prediction: a
top-ranked protocol may never launch a token. Farming costs real gas
and capital.

## License

MIT — see `LICENSE`.
