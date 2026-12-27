#!/usr/bin/env python3
"""Build data/slots.json (bundled snapshot) from two CC BY 4.0 open datasets.

Sources:
  * RTP Ledger  — https://github.com/rtpledger/rtp-ledger-dataset
    2,625 slots, provider-published RTP values with source links & check dates.
    Attribution: "RTP Ledger (rtpledger.com)", CC BY 4.0.
  * Casino-360  — https://github.com/bagdaer1/slot-rtp-dataset (mirror)
    566 games incl. a four-level volatility classification.
    Attribution: "Casino-360, https://www.casino-360.com/data", CC BY 4.0.

RTP Ledger is the base (name/provider/RTP). Casino-360 rows in the "slots"
category enrich volatility via slug match, else unique normalized-name match;
unmatched Casino-360 slots are added as extra rows. Neither open dataset
carries max-win, so max_win is null in the snapshot (the app's live
slot.report API fallback retains max-win on verified domains).

Usage:
  python3 scripts/build-data.py \
      --rtpledger /path/to/rtpledger-slot-rtp.json \
      --casino360 /path/to/casino-360-games.json \
      --out data/slots.json
"""
import argparse
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

VOL_MAP = {
    "low": ("low", 1),
    "medium": ("medium", 2),
    "high": ("high", 3),
    "very_high": ("very-high", 4),
    "very-high": ("very-high", 4),
    "very high": ("very-high", 4),
    "extreme": ("extreme", 5),
}

# Display-name aliases for provider slugs/spellings that differ between sources.
PROVIDER_ALIASES = {
    "pragmatic": "Pragmatic Play",
    "wms": "WMS",
    "elk": "ELK Studios",
    "btg": "Big Time Gaming",
    "pragmaticplay": "Pragmatic Play",
    "playngo": "Play'n GO",
    "hacksawgaming": "Hacksaw Gaming",
    "nolimitcity": "Nolimit City",
    "relaxgaming": "Relax Gaming",
    "pushgaming": "Push Gaming",
}


def norm(s):
    return re.sub(r"[^a-z0-9]", "", (s or "").lower())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rtpledger", required=True)
    ap.add_argument("--casino360", required=True)
    ap.add_argument("--out", default="data/slots.json")
    args = ap.parse_args()

    ledger = json.load(open(args.rtpledger, encoding="utf-8"))
    records = ledger["records"] if isinstance(ledger, dict) else ledger

    c360raw = json.load(open(args.casino360, encoding="utf-8"))
    games = c360raw["games"] if isinstance(c360raw, dict) else c360raw
    c360_slots = [g for g in games if g.get("category") == "slots" and g.get("rtp") is not None]

    rows = {}
    for r in records:
        rtp = (r.get("primaryRtp") or {}).get("value")
        if rtp is None or not r.get("slug"):
            continue
        rows[r["slug"]] = {
            "name": r.get("name") or "",
            "slug": r["slug"],
            "provider": r.get("provider") or "",
            "rtp": rtp,
            "volatility": None,
            "volatility_score": None,
            "max_win": None,
            "url": r.get("recordUrl") or "",
        }

    # Indexes for matching Casino-360 rows.
    by_slug = dict(rows)
    name_counts = Counter(norm(r["name"]) for r in rows.values())
    by_name = {}
    for r in rows.values():
        n = norm(r["name"])
        if name_counts[n] == 1:
            by_name[n] = r
    c360_name_counts = Counter(norm(g.get("name")) for g in c360_slots)

    # Canonical provider names as used by RTP Ledger (for added rows).
    canon_provider = {}
    for r in rows.values():
        canon_provider.setdefault(norm(r["provider"]), r["provider"])

    def display_provider(raw):
        key = norm(raw)
        if key in PROVIDER_ALIASES:
            return PROVIDER_ALIASES[key]
        if key in canon_provider:
            return canon_provider[key]
        return " ".join(w.capitalize() for w in re.split(r"[-_\s]+", raw or "") if w)

    enriched_slug = enriched_name = added = 0
    match_log = []
    for g in c360_slots:
        vol = VOL_MAP.get(str(g.get("volatility") or "").strip().lower())
        if not vol:
            continue
        slug = g.get("slug") or ""
        target = by_slug.get(slug)
        how = "slug"
        if target is None:
            nkey = norm(g.get("name"))
            if nkey in by_name and c360_name_counts[nkey] == 1:
                target = by_name[nkey]
                how = "name"
        if target is not None:
            if target["volatility"] is None:
                target["volatility"], target["volatility_score"] = vol
            if how == "slug":
                enriched_slug += 1
            else:
                enriched_name += 1
            if len(match_log) < 12:
                match_log.append(
                    f"  [{how}] C360 '{g.get('name')}' ({g.get('provider')}) -> "
                    f"'{target['name']}' ({target['provider']})"
                )
        else:
            new_slug = slug or norm(g.get("name"))
            if not new_slug or new_slug in rows:
                continue
            rows[new_slug] = {
                "name": g.get("name") or "",
                "slug": new_slug,
                "provider": display_provider(g.get("provider")),
                "rtp": g["rtp"],
                "volatility": vol[0],
                "volatility_score": vol[1],
                "max_win": None,
                "url": g.get("url") or "",
            }
            added += 1

    out_rows = sorted(rows.values(), key=lambda r: (-(r["rtp"] or 0), r["name"].lower()))
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(out_rows, f, ensure_ascii=False, separators=(",", ":"))

    with_vol = sum(1 for r in out_rows if r["volatility_score"] is not None)
    providers = len({r["provider"] for r in out_rows if r["provider"]})
    print(f"Wrote {len(out_rows)} slots to {out_path} ({out_path.stat().st_size/1024:.0f} KB)")
    print(f"  base RTP Ledger rows: {len(records)}")
    print(f"  Casino-360 slot rows considered: {len(c360_slots)}")
    print(f"  volatility enriched by slug: {enriched_slug}, by name: {enriched_name}, added rows: {added}")
    print(f"  volatility coverage: {with_vol}/{len(out_rows)} ({100*with_vol/max(len(out_rows),1):.1f}%)")
    print(f"  providers: {providers}")
    if out_rows:
        rtps = [r["rtp"] for r in out_rows if r["rtp"] is not None]
        print(f"  RTP range: {min(rtps)}..{max(rtps)}")
    print("  sample name-matches:")
    print("\n".join(match_log))


if __name__ == "__main__":
    sys.exit(main())
