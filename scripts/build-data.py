#!/usr/bin/env python3
"""Build data/slots.json (bundled snapshot) from CC BY 4.0 open datasets.

Sources:
  * RTP Ledger  — https://github.com/rtpledger/rtp-ledger-dataset
    Provider-published RTP values with source links & check dates.
    Attribution: "RTP Ledger (rtpledger.com)", CC BY 4.0.
  * Casino-360  — https://github.com/bagdaer1/slot-rtp-dataset (mirror)
    Four-level volatility classification + RTP for a subset of games.
    Attribution: "Casino-360, https://www.casino-360.com/data", CC BY 4.0.
  * slot.report open data (optional) —
    https://slot.report/daten/slot-report-werte.json
    Volatility, max win and hit frequency with per-value sources/check dates
    for ~600 slots. Attribution: "Source: slot.report, CC BY 4.0".

RTP Ledger is the base (name/provider/RTP/trust fields). Casino-360 enriches
volatility (slug match, else unique normalized-name match) and adds unmatched
slots. slot.report enriches volatility/max-win/hit-frequency by slug and adds
unmatched slots that have an RTP. Where sources disagree on RTP by >0.05 the
alternate value is recorded (rtp_alt) instead of being silently dropped.

Output: {"meta": {...}, "slots": [...]} — meta.data_as_of is the latest
source evidence date (deterministic: identical inputs -> identical file, so
the weekly GitHub Actions refresh only commits when data actually changes).

Usage:
  python3 scripts/build-data.py \
      --rtpledger /path/to/rtpledger-slot-rtp.json \
      --casino360 /path/to/casino-360-games.json \
      [--slotreport /path/to/slot-report-werte.json] \
      --out data/slots.json
"""
import argparse
import json
import re
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

# Keys are whitespace-normalized (lowercase, '_'/'-' -> single space).
VOL_MAP = {
    "low": ("low", 1),
    "niedrig": ("low", 1),
    "medium": ("medium", 2),
    "mittel": ("medium", 2),
    "high": ("high", 3),
    "hoch": ("high", 3),
    "very high": ("very-high", 4),
    "sehr hoch": ("very-high", 4),
    "extreme": ("extreme", 5),
    "extrem": ("extreme", 5),
    # German ranges from slot.report: use the higher (more cautious) end.
    "niedrig bis mittel": ("medium", 2),
    "mittel bis hoch": ("high", 3),
    "hoch bis sehr hoch": ("very-high", 4),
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

OUT_FIELDS = [
    "name", "slug", "provider", "rtp", "volatility", "volatility_score",
    "max_win", "hit_frequency", "rtp_checked_at", "rtp_source_status",
    "rtp_alt", "rtp_alt_source", "url",
]


def norm(s):
    return re.sub(r"[^a-z0-9]", "", (s or "").lower())


def vol_from(raw):
    if raw is None:
        return None
    key = re.sub(r"\s+", " ", str(raw).strip().lower().replace("_", " ").replace("-", " ")).strip()
    return VOL_MAP.get(key)


def ledger_status(raw_status):
    if raw_status == "official_verified":
        return "official"
    if raw_status == "secondary_verified":
        return "secondary"
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rtpledger", required=True)
    ap.add_argument("--casino360", required=True)
    ap.add_argument("--slotreport", default=None,
                    help="Optional slot.report open-data JSON (slot-report-werte.json)")
    ap.add_argument("--out", default="data/slots.json")
    args = ap.parse_args()

    ledger = json.load(open(args.rtpledger, encoding="utf-8"))
    records = ledger["records"] if isinstance(ledger, dict) else ledger

    c360raw = json.load(open(args.casino360, encoding="utf-8"))
    games = c360raw["games"] if isinstance(c360raw, dict) else c360raw
    c360_slots = [g for g in games if g.get("category") == "slots" and g.get("rtp") is not None]

    sr = None
    sr_rows = []
    if args.slotreport:
        sr = json.load(open(args.slotreport, encoding="utf-8"))
        if isinstance(sr, dict):
            sr_rows = sr.get("zeilen") or sr.get("records") or sr.get("results") or []
        elif isinstance(sr, list):
            sr_rows = sr

    rows = {}
    candidates = {}  # slug -> {source_name: rtp}

    def add_candidate(slug, source, rtp):
        if rtp is not None:
            candidates.setdefault(slug, {})[source] = rtp

    for r in records:
        pr = r.get("primaryRtp") or {}
        rtp = pr.get("value")
        if rtp is None or not r.get("slug"):
            continue
        slug = r["slug"]
        rows[slug] = {
            "name": r.get("name") or "",
            "slug": slug,
            "provider": PROVIDER_ALIASES.get(norm(r.get("provider")), r.get("provider") or ""),
            "rtp": rtp,
            "volatility": None,
            "volatility_score": None,
            "max_win": None,
            "hit_frequency": None,
            "rtp_checked_at": pr.get("checkedAt"),
            "rtp_source_status": ledger_status(pr.get("sourceStatus")),
            "rtp_alt": None,
            "rtp_alt_source": None,
            "url": r.get("recordUrl") or "",
        }
        add_candidate(slug, "RTP Ledger", rtp)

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
    for g in c360_slots:
        vol = vol_from(g.get("volatility"))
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
            add_candidate(target["slug"], "Casino-360", g.get("rtp"))
            if how == "slug":
                enriched_slug += 1
            else:
                enriched_name += 1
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
                "hit_frequency": None,
                "rtp_checked_at": (g.get("updated_at") or "")[:10] or None,
                "rtp_source_status": "secondary",
                "rtp_alt": None,
                "rtp_alt_source": None,
                "url": g.get("url") or "",
            }
            add_candidate(new_slug, "Casino-360", g["rtp"])
            added += 1

    # slot.report open-data enrichment (by slug).
    sr_matched = sr_added = 0
    for g in sr_rows:
        slug = g.get("slug") or ""
        if not slug:
            continue
        target = rows.get(slug)
        vol = vol_from(g.get("volatilitaet"))
        if target is not None:
            sr_matched += 1
            if target["volatility"] is None and vol:
                target["volatility"], target["volatility_score"] = vol
            if target["max_win"] is None and g.get("maximalgewinn_x") is not None:
                target["max_win"] = g["maximalgewinn_x"]
            if target["hit_frequency"] is None and g.get("trefferquote_pct") is not None:
                target["hit_frequency"] = g["trefferquote_pct"]
            add_candidate(slug, "slot.report", g.get("rtp_pct"))
        else:
            if g.get("rtp_pct") is None:
                continue
            rows[slug] = {
                "name": g.get("name") or "",
                "slug": slug,
                "provider": display_provider(g.get("hersteller")),
                "rtp": g["rtp_pct"],
                "volatility": vol[0] if vol else None,
                "volatility_score": vol[1] if vol else None,
                "max_win": g.get("maximalgewinn_x"),
                "hit_frequency": g.get("trefferquote_pct"),
                "rtp_checked_at": g.get("rtp_pct_geprueft"),
                "rtp_source_status": "official" if g.get("rtp_pct_quellenart") == "hersteller" else "secondary",
                "rtp_alt": None,
                "rtp_alt_source": None,
                "url": g.get("seite") or "",
            }
            add_candidate(slug, "slot.report", g["rtp_pct"])
            sr_added += 1

    # Record the first disagreeing alternate RTP per row (transparency).
    conflicts = 0
    for slug, row in rows.items():
        cand = candidates.get(slug, {})
        for src, val in cand.items():
            if src == "RTP Ledger":
                continue
            if val is not None and row["rtp"] is not None and abs(val - row["rtp"]) > 0.05:
                row["rtp_alt"] = val
                row["rtp_alt_source"] = src
                conflicts += 1
                break

    out_rows = sorted(rows.values(), key=lambda r: (-(r["rtp"] or 0), r["name"].lower()))
    out_rows = [{k: r.get(k) for k in OUT_FIELDS} for r in out_rows]

    # Deterministic "data as of": latest evidence date among sources used.
    dates = [d for d in [
        ledger.get("evidenceAsOf") if isinstance(ledger, dict) else None,
        c360raw.get("updated") if isinstance(c360raw, dict) else None,
        sr.get("stand") if isinstance(sr, dict) else None,
    ] if d]
    data_as_of = max(dates) if dates else datetime.now(timezone.utc).date().isoformat()

    sources_meta = [
        {"name": "RTP Ledger", "attribution": "RTP Ledger (rtpledger.com)",
         "license": "CC BY 4.0",
         "evidence_as_of": ledger.get("evidenceAsOf") if isinstance(ledger, dict) else None},
        {"name": "Casino-360", "attribution": "Casino-360, https://www.casino-360.com/data",
         "license": "CC BY 4.0",
         "evidence_as_of": c360raw.get("updated") if isinstance(c360raw, dict) else None},
    ]
    if sr is not None:
        sources_meta.append(
            {"name": "slot.report open data", "attribution": "Source: slot.report, CC BY 4.0",
             "license": "CC BY 4.0",
             "evidence_as_of": sr.get("stand") if isinstance(sr, dict) else None})

    with_vol = sum(1 for r in out_rows if r["volatility_score"] is not None)
    with_win = sum(1 for r in out_rows if r["max_win"] is not None)
    with_trust = sum(1 for r in out_rows if r["rtp_checked_at"])
    providers = len({r["provider"] for r in out_rows if r["provider"]})
    meta = {
        "data_as_of": data_as_of,
        "record_count": len(out_rows),
        "providers": providers,
        "with_volatility": with_vol,
        "with_max_win": with_win,
        "with_rtp_checked_at": with_trust,
        "with_rtp_conflict": conflicts,
        "sources": sources_meta,
    }

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "slots": out_rows}, f, ensure_ascii=False, separators=(",", ":"))

    print(f"Wrote {len(out_rows)} slots to {out_path} ({out_path.stat().st_size/1024:.0f} KB)")
    print(f"  data_as_of: {data_as_of}")
    print(f"  base RTP Ledger rows: {len(records)}")
    print(f"  Casino-360 slots considered: {len(c360_slots)} "
          f"(volatility by slug: {enriched_slug}, by name: {enriched_name}, added: {added})")
    if sr is not None:
        print(f"  slot.report rows considered: {len(sr_rows)} (matched: {sr_matched}, added: {sr_added})")
    print(f"  volatility coverage: {with_vol}/{len(out_rows)} ({100*with_vol/max(len(out_rows),1):.1f}%)")
    print(f"  max_win coverage: {with_win}/{len(out_rows)} | rtp_checked_at: {with_trust}/{len(out_rows)}")
    print(f"  RTP conflicts flagged: {conflicts} | providers: {providers}")


if __name__ == "__main__":
    sys.exit(main())
