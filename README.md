# Slot Research — RTP & Volatility Lookup

A zero-dependency browser tool to **research** online slots: search and filter
6,000+ games by RTP, volatility, max win, and provider, using the free
[slot.report](https://slot.report) API.

> ⚠️ **This is a research/comparison tool, not a predictor.** RTP and volatility
> are fixed mathematical properties of a game (long-run averages over millions of
> spins). **No tool can predict which slot will pay out next.** Slots use certified
> RNGs; every spin is independent. Anyone selling a "real-time winning slot predictor"
> is running a scam. Play responsibly.

## What it does
- Live search by game name
- Filter by provider, max volatility, minimum RTP, minimum max-win
- Sort by RTP / volatility / max win / name
- Shows the provider-published RTP **tiers** (the same game can run at different
  RTPs at different casinos — always check the version your casino actually uses)

## Files
- `index.html` — markup
- `styles.css` — styling
- `app.js` — fetches `https://slot.report/api/v1/slots.json` and renders results

No build step, no npm install, no API key.

## Run on your laptop (no install beyond Python)

```bash
# From this folder:
python3 -m http.server 8000
# then open http://localhost:8000 in your browser
```

> Why a server and not double-clicking the file? Opening `index.html` via
> `file://` can block the cross-origin fetch in some browsers. A tiny local
> server avoids that. (Any static server works — `npx serve`, etc.)

## Deploy to Vercel (connected in this workspace)

Just push this folder to a Git repo and import it in Vercel as a **static site**
with no build command and `index.html` as the entry. Or, from the CLI:

```bash
npm i -g vercel
vercel   # follow prompts; it will detect a static site automatically
```

## Data source & attribution
Slot data is fetched live from the free
[slot.report API](https://slot.report/api/), which aggregates official provider
specifications. The footer link to slot.report satisfies their free-access
attribution requirement. Data coverage: RTP ~99%, volatility ~97%, max win ~94%.
