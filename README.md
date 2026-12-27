# Slot Research — RTP & Volatility Lookup

A zero-dependency browser tool to **research** online slots: search and filter
~2,900 games by RTP, volatility, and provider, with RTP **color tiers**
(green = lowest house edge → red = worst value). It runs entirely from a local
static server — no build step, no API key, and (thanks to a bundled data
snapshot that refreshes itself weekly) it works offline too.

> ⚠️ **This is a research/comparison tool, not a predictor.** RTP and volatility
> are fixed mathematical properties of a game (long-run averages over millions of
> spins). **No tool can predict which slot will pay out next.** Slots use certified
> RNGs; every spin is independent. Anyone selling a "real-time winning slot predictor"
> is running a scam. Play responsibly.

## What it does
- Live search by game name; filter by provider, max volatility, minimum RTP
- Sort by RTP / volatility / name (max-win sort appears only when the loaded
  dataset actually includes max-win values — see below)
- **Color tiers by RTP**: ≥98% excellent (green) → 97% good → 96% average →
  94% poor → <94% bad (red). Color = long-run house edge only; it never
  predicts wins, and volatility (swing risk) is shown separately per card.
- **Trust line per card**: when the RTP was source-checked and by whom
  (official provider vs independent database). Clicking a game's name opens
  its source record.
- **Conflict flags**: where two data sources disagree on a game's RTP, the
  card shows a ⚠ warning with the alternate figure — verify in-game.
- Volatility is shown only where a source publishes it (498 of 2,881 slots in
  the RTP Ledger/Casino-360 snapshot; more when slot.report enrichment is
  merged). "—" means *unknown*, not low. Unknown-volatility slots are not
  excluded by the max-volatility filter.

> Always check the RTP version your casino actually runs — the same game can
> be configured at different RTPs (e.g. 96.5% / 94.5% / 92.0%) per casino.
> The in-game ⓘ panel at your casino shows the RTP configured for *your*
> session; that number overrides everything here.

## Why bundled data instead of the live slot.report API?
Originally this app fetched `https://slot.report/api/v1/slots.json` live. In
September 2026 slot.report moved to **domain-verified access**: your site's
domain is checked for a qualifying in-body dofollow link, and requests from
unverified domains — including `localhost`, which can never be verified —
get **HTTP 403**. (A footer link no longer qualifies under their policy.)

So the app now loads a **bundled CC BY 4.0 snapshot** (`data/slots.json`)
first — it works on `localhost` and offline — and keeps the live slot.report
API only as a fallback for deployed domains that pass verification.

## Files
- `index.html` — markup
- `styles.css` — styling (incl. RTP color tiers)
- `app.js` — loads bundled data (fallback: live API), renders results
- `data/slots.json` — bundled snapshot in `{meta, slots}` format; `meta`
  carries the "data as of" date and source list shown in the status pill
- `scripts/build-data.py` — merges the open datasets into the snapshot
- `.github/workflows/refresh-data.yml` — weekly automated refresh (see below)
- `start.sh` — one-command local server launcher

## Run on your laptop (no install beyond Python)

```bash
./start.sh
# then open http://localhost:8000 in your browser
```

Or equivalently: `python3 -m http.server 8000`

> Why a server and not double-clicking the file? Opening `index.html` via
> `file://` can block same-origin fetches in some browsers. A tiny local
> server avoids that. (Any static server works — `npx serve`, etc.)

## Refreshing the bundled data (automated)

A **GitHub Actions workflow** (`.github/workflows/refresh-data.yml`) rebuilds
the snapshot **weekly** (Mondays 03:00 UTC) from all three open sources —
including slot.report's open data, which Actions runners can reach even though
some networks/ISPs cannot — and commits `data/slots.json` only when the data
actually changed. Scheduled runs execute from the default branch (`main`), so
after this branch is merged the refresh runs automatically; until then it can
be run manually any time via *Actions → Refresh bundled slot data → Run
workflow*. On your laptop, just `git pull` to receive refreshed snapshots.

Manual refresh (same result, on your own machine):

```bash
git clone https://github.com/rtpledger/rtp-ledger-dataset /tmp/rtpledger
git clone https://github.com/bagdaer1/slot-rtp-dataset /tmp/bagdaer
curl -sL -o /tmp/slot-report-werte.json https://slot.report/daten/slot-report-werte.json
python3 scripts/build-data.py \
  --rtpledger /tmp/rtpledger/rtpledger-slot-rtp.json \
  --casino360 /tmp/bagdaer/data/casino-360-games.json \
  --slotreport /tmp/slot-report-werte.json \
  --out data/slots.json
```

## Quick lookup from your casino tab (deep link + bookmarklet)

No casino offers a real-time API for this (and scraping/automating a gambling
account breaks its terms), but the closest safe workflow is a one-click lookup:

1. On any page, press **Ctrl+D** to bookmark it, name it `Slot lookup`, then
   edit the bookmark's URL to this bookmarklet:
   ```
   javascript:(()=>{const s=(window.getSelection()?.toString()||'').trim();const q=encodeURIComponent(s||prompt('Game name to look up:',''));if(q)location.href='http://localhost:8000/?q='+q;})()
   ```
2. At your casino, select the game's name text (or just click the bookmark and
   type the name when prompted).
3. This tool opens with the search prefilled — compare its RTP with the RTP
   shown **inside the game at the casino** (usually the ⓘ/info panel). If they
   differ, the casino's currently configured RTP is the real one.

Direct deep links also work, e.g. `http://localhost:8000/?q=Gates%20of%20Olympus&provider=Pragmatic%20Play`.

## Deploy to Vercel (optional)

Import this folder in Vercel as a **static site** with no build command and
`index.html` as the entry. Or, from the CLI:

```bash
npm i -g vercel
vercel   # follow prompts; it will detect a static site automatically
```

## Data sources & attribution

Bundled snapshot (`data/slots.json`), merged by `scripts/build-data.py`:

- **RTP Ledger** ([rtpledger.com](https://rtpledger.com/data)) — 2,625 slots
  with provider-published RTP values, source links and check dates
  (export evidence as of 2026-09-27). CC BY 4.0.
  Attribution: *RTP Ledger (rtpledger.com)*.
- **Casino-360** ([casino-360.com/data](https://www.casino-360.com/data)) —
  four-level volatility classification, enriched onto matching slots and
  added for 256 further slots (dataset updated 2026-10-01). CC BY 4.0.
  Attribution: *Casino-360, https://www.casino-360.com/data*.
- **slot.report open data** ([slot.report/daten](https://slot.report/daten/)) —
  volatility, max-win and hit-frequency enrichment for ~600 slots, each value
  with its own source and check date. CC BY 4.0.
  Attribution: *Source: slot.report, CC BY 4.0*. (Merged by the weekly
  Actions refresh; depending when the snapshot was built, max-win/hit-freq
  coverage may still be partial — the app shows those stats only where data
  exists.)

Live fallback (optional): the free [slot.report API](https://slot.report/api/)
— 6,000+ slots — requires domain verification with an in-body dofollow link
to slot.report (this site's disclaimer paragraph contains one). RTP is a
long-run statistical average and does not predict individual session results.
