// Slot Research — client-side lookup over open slot data.
// Primary source: bundled CC BY 4.0 snapshot (data/slots.json, see README).
// Fallback: live slot.report API (requires a verified domain since 2026-09-04;
// returns HTTP 403 on localhost, which is why the snapshot is primary).
// No build step, no API key.

const BUNDLED = "data/slots.json";
const API = "https://slot.report/api/v1/slots.json";
const CACHE_KEY = "slotresearch.cache.v3";
const CACHE_TTL = 60 * 60 * 1000; // 1 hour

const VOL_SCORE = { low: 1, medium: 2, high: 3, "very-high": 4, extreme: 5 };
const VOL_LABEL = { 1: "Low", 2: "Medium", 3: "High", 4: "Very high", 5: "Extreme" };
const VOL_CLASS = { 1: "v-low", 2: "v-medium", 3: "v-high", 4: "v-high", 5: "v-extreme" };

const els = {
  status: document.getElementById("status"),
  q: document.getElementById("q"),
  provider: document.getElementById("provider"),
  vol: document.getElementById("vol"),
  minRtp: document.getElementById("minRtp"),
  minRtpVal: document.getElementById("minRtpVal"),
  minWin: document.getElementById("minWin"),
  minWinVal: document.getElementById("minWinVal"),
  fieldMinWin: document.getElementById("fieldMinWin"),
  sort: document.getElementById("sort"),
  sortWinOpt: document.getElementById("sortWinOpt"),
  reset: document.getElementById("reset"),
  count: document.getElementById("count"),
  results: document.getElementById("results"),
  sessGame: document.getElementById("sessGame"),
  sessGameList: document.getElementById("sessGameList"),
  sessSpins: document.getElementById("sessSpins"),
  sessTurnover: document.getElementById("sessTurnover"),
  sessReturned: document.getElementById("sessReturned"),
  sessOfficial: document.getElementById("sessOfficial"),
  sessVol: document.getElementById("sessVol"),
  sessAdd: document.getElementById("sessAdd"),
  sessSummary: document.getElementById("sessSummary"),
  sessList: document.getElementById("sessList"),
  sessClear: document.getElementById("sessClear"),
  sessPreview: document.getElementById("sessPreview"),
};

let SLOTS = [];
let HAS_MAXWIN = true; // set in init() based on loaded dataset coverage

function setStatus(text, kind) {
  els.status.textContent = text;
  els.status.className = "status" + (kind ? " " + kind : "");
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}

function extract(json) {
  if (Array.isArray(json)) return json;
  return json.results || json.slots || json.records || json.games || [];
}

function extractMeta(json) {
  return (!Array.isArray(json) && json && json.meta) || null;
}

let META = null;

function loadedText(label) {
  const stamp = META && META.data_as_of ? ` · data as of ${META.data_as_of}` : "";
  return `Loaded ${SLOTS.length} slots (${label}${stamp})`;
}

async function loadData() {
  // Try cache first
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Date.now() - parsed.t < CACHE_TTL && Array.isArray(parsed.data) && parsed.data.length) {
        SLOTS = parsed.data;
        META = parsed.meta || null;
        setStatus(loadedText("cached"), "ok");
        init();
        return;
      }
    }
  } catch (_) { /* ignore */ }

  const sources = [
    [BUNDLED, "bundled snapshot"],
    [API, "live slot.report API"],
  ];
  const errors = [];
  for (const [url, label] of sources) {
    try {
      setStatus(`Loading data (${label})…`);
      const json = await fetchJson(url);
      const data = extract(json);
      if (!Array.isArray(data) || !data.length) throw new Error("Empty response");
      SLOTS = data;
      META = extractMeta(json);
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify({ t: Date.now(), data, meta: META }));
      } catch (_) { /* storage may be full/blocked */ }
      setStatus(loadedText(label), "ok");
      init();
      return;
    } catch (err) {
      errors.push(`${label}: ${err.message}`);
    }
  }

  setStatus("Failed to load data", "error");
  els.results.innerHTML =
    '<div class="empty">Could not load slot data (' + escapeHtml(errors.join("; ")) + "). " +
    "Make sure you are viewing this page through the local server (./start.sh) rather than opening the file directly, " +
    "check your connection, and reload.</div>";
}

// --- Session Tracker: measure YOUR actual RTP from your own logged play ---
// Actual RTP = total returned / total wagered (turnover), UK Gambling Commission
// methodology. Uncertainty: 95% CI half-width = 1.96 * sigma / sqrt(spins) * 100
// (percentage points), sigma = per-spin return std. dev. in stake units. Our
// dataset has volatility *categories*, not sigma, so SIGMA_BY_SCORE is a rough
// estimate per category (disclosed in the UI); unknown uses sigma=5.6, the
// Gambling Commission's worked-example value.
const SIGMA_BY_SCORE = { 1: 3, 2: 5, 3: 7, 4: 9, 5: 12 };
const SESSION_KEY = "slotresearch.sessions.v1";

function computeActualRtp(turnover, returned) {
  if (!(turnover > 0) || returned == null || isNaN(returned)) return null;
  return (returned / turnover) * 100;
}

function ciHalfwidthPp(sigma, spins) {
  if (!(spins > 0)) return null;
  return ((1.96 * sigma) / Math.sqrt(spins)) * 100;
}

function sampleSizeLabel(spins) {
  if (!(spins > 0)) return "spin count unknown";
  if (spins < 500) return "very small sample";
  if (spins < 5000) return "small sample";
  if (spins < 50000) return "moderate sample";
  return "large sample";
}

function evaluateSession(s) {
  const actual = computeActualRtp(s.turnover, s.returned);
  const halfwidth = ciHalfwidthPp(s.sigma, s.spins);
  let verdict;
  if (actual == null) verdict = "Cannot compute — check turnover/returned values";
  else if (s.official == null) verdict = "Actual RTP only — no official RTP to compare";
  else if (halfwidth == null) verdict = "Add spin count to estimate uncertainty";
  else if (Math.abs(actual - s.official) <= halfwidth) verdict = "Within normal variation for this sample size";
  else if (actual > s.official) verdict = "Above official beyond typical variation — check inputs; past spins do not predict future spins";
  else verdict = "Below official beyond typical variation — check inputs and the in-game RTP";
  return { actualRtp: actual, halfwidthPp: halfwidth, verdict };
}

function fmtMoney(n) {
  return "₱" + Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function loadSessions() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY)) || []; } catch (_) { return []; }
}

function saveSessions(list) {
  try { localStorage.setItem(SESSION_KEY, JSON.stringify(list)); } catch (_) { /* ignore */ }
}

function renderSessions() {
  const list = loadSessions();
  if (!list.length) {
    els.sessSummary.textContent = "No sessions logged yet. Add your first finished session above.";
    els.sessList.innerHTML = "";
    return;
  }
  const totTurn = list.reduce((a, s) => a + (s.turnover || 0), 0);
  const totRet = list.reduce((a, s) => a + (s.returned || 0), 0);
  const totSpins = list.reduce((a, s) => a + (s.spins || 0), 0);
  const overall = computeActualRtp(totTurn, totRet);
  els.sessSummary.textContent =
    `Sessions: ${list.length} · Spins: ${totSpins.toLocaleString()} · Total bet: ${fmtMoney(totTurn)} · ` +
    `Total returned: ${fmtMoney(totRet)} · Overall actual RTP: ${overall != null ? overall.toFixed(2) + "%" : "—"}`;
  els.sessList.innerHTML = list.map((s) => {
    const ev = evaluateSession(s);
    const band = ev.halfwidthPp != null
      ? ` · ±${ev.halfwidthPp.toFixed(1)} pp (95%, σ≈${s.sigma}${s.sigmaAssumed ? " assumed" : ""}, ${sampleSizeLabel(s.spins)})`
      : "";
    return `
    <div class="sess-item">
      <div><strong>${escapeHtml(s.game)}</strong> · ${escapeHtml(s.date || "")} · ${s.spins ? s.spins.toLocaleString() + " spins" : "spins ?"} · bet ${fmtMoney(s.turnover)} → returned ${fmtMoney(s.returned)}</div>
      <div>Your actual RTP: <b>${ev.actualRtp != null ? ev.actualRtp.toFixed(2) + "%" : "—"}</b> · Official: ${s.official != null ? s.official + "%" : "—"}${band}</div>
      <div class="verdict">${escapeHtml(ev.verdict)}</div>
      <div><button type="button" class="reset" data-del="${escapeHtml(s.id)}">Delete</button></div>
    </div>`;
  }).join("");
  if (els.sessList.querySelectorAll) {
    els.sessList.querySelectorAll("[data-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        saveSessions(loadSessions().filter((x) => x.id !== btn.getAttribute("data-del")));
        renderSessions();
      });
    });
  }
}

function addSession() {
  const game = els.sessGame.value.trim() || "Unknown game";
  const spins = els.sessSpins.value ? parseInt(els.sessSpins.value, 10) : null;
  const turnover = parseFloat(els.sessTurnover.value);
  const returned = parseFloat(els.sessReturned.value);
  if (!(turnover > 0) || !(returned >= 0)) {
    els.sessSummary.textContent = "Enter total bet (> 0) and total returned (≥ 0) to add a session.";
    return;
  }
  let official = els.sessOfficial.value ? parseFloat(els.sessOfficial.value) : null;
  const volRaw = els.sessVol.value;
  let score = volRaw && volRaw !== "unknown" ? parseInt(volRaw, 10) : null;
  if (official == null || (score == null && volRaw !== "unknown")) {
    const hit = SLOTS.find((x) => (x.name || "").toLowerCase() === game.toLowerCase());
    if (hit) {
      if (official == null) official = hit.rtp;
      if (score == null && volRaw !== "unknown") {
        const sc = volScore(hit);
        score = sc || null;
      }
    }
  }
  const session = {
    id: Date.now() + "-" + Math.floor(Math.random() * 1e9),
    date: new Date().toISOString().slice(0, 10),
    game,
    spins: spins > 0 ? spins : null,
    turnover,
    returned,
    official: official != null && !isNaN(official) ? official : null,
    score: score || null,
  };
  session.sigma = session.score ? SIGMA_BY_SCORE[session.score] : 5.6;
  session.sigmaAssumed = !session.score;
  const list = loadSessions();
  list.unshift(session);
  saveSessions(list);
  renderSessions();
  els.sessSpins.value = "";
  els.sessTurnover.value = "";
  els.sessReturned.value = "";
}

// Live preview while typing (local only; nothing is saved until Add session).
function updateSessPreview() {
  const game = els.sessGame.value.trim();
  const spins = els.sessSpins.value ? parseInt(els.sessSpins.value, 10) : null;
  const turnover = parseFloat(els.sessTurnover.value);
  const returned = parseFloat(els.sessReturned.value);
  if (!(turnover > 0) || !(returned >= 0)) { els.sessPreview.textContent = ""; return; }
  let official = els.sessOfficial.value ? parseFloat(els.sessOfficial.value) : null;
  const volRaw = els.sessVol.value;
  let score = volRaw && volRaw !== "unknown" ? parseInt(volRaw, 10) : null;
  if (game && (official == null || (score == null && volRaw !== "unknown"))) {
    const hit = SLOTS.find((x) => (x.name || "").toLowerCase() === game.toLowerCase());
    if (hit) {
      if (official == null) official = hit.rtp;
      if (score == null && volRaw !== "unknown") {
        const sc = volScore(hit);
        score = sc || null;
      }
    }
  }
  const sigma = score ? SIGMA_BY_SCORE[score] : 5.6;
  const ev = evaluateSession({
    spins: spins > 0 ? spins : null,
    turnover,
    returned,
    official: official != null && !isNaN(official) ? official : null,
    sigma,
  });
  let text = `Preview: your actual RTP ${ev.actualRtp.toFixed(2)}%`;
  if (official != null && !isNaN(official)) text += ` vs official ${official}%`;
  if (ev.halfwidthPp != null) text += ` · ±${ev.halfwidthPp.toFixed(1)} pp (95%, ${sampleSizeLabel(spins)})`;
  text += " — click Add session to save";
  els.sessPreview.textContent = text;
}

function init() {
  // Populate provider dropdown
  const providers = Array.from(new Set(SLOTS.map((s) => s.provider).filter(Boolean))).sort();
  for (const p of providers) {
    const opt = document.createElement("option");
    opt.value = p;
    opt.textContent = p;
    els.provider.appendChild(opt);
  }

  // The bundled CC BY snapshot has no max-win values; hide those controls
  // unless the loaded dataset actually carries them (live API fallback).
  const withWin = SLOTS.filter((s) => s.max_win != null).length;
  HAS_MAXWIN = withWin >= Math.max(10, SLOTS.length * 0.05);
  if (!HAS_MAXWIN) {
    if (els.fieldMinWin) els.fieldMinWin.style.display = "none";
    if (els.sortWinOpt) els.sortWinOpt.remove();
  }

  // Wire up events
  els.q.addEventListener("input", debounce(render, 150));
  els.provider.addEventListener("change", render);
  els.vol.addEventListener("change", render);
  els.sort.addEventListener("change", render);
  els.minRtp.addEventListener("input", () => { els.minRtpVal.textContent = (+els.minRtp.value).toFixed(1); render(); });
  els.minWin.addEventListener("input", () => { els.minWinVal.textContent = (+els.minWin.value).toLocaleString(); render(); });
  els.reset.addEventListener("click", () => {
    els.q.value = "";
    els.provider.value = "";
    els.vol.value = "";
    els.minRtp.value = 0; els.minRtpVal.textContent = "0";
    els.minWin.value = 0; els.minWinVal.textContent = "0";
    els.sort.value = "rtp-desc";
    render();
  });

  // Session Tracker: datalist from dataset + button wiring
  for (const s of SLOTS) {
    const opt = document.createElement("option");
    opt.value = s.name || "";
    opt.label = `${s.name || ""} · ${s.provider || ""}${s.rtp != null ? " · " + s.rtp + "%" : ""}`;
    els.sessGameList.appendChild(opt);
  }
  els.sessAdd.addEventListener("click", () => { addSession(); updateSessPreview(); });
  [els.sessGame, els.sessSpins, els.sessTurnover, els.sessReturned, els.sessOfficial, els.sessVol].forEach((el) => {
    el.addEventListener("input", updateSessPreview);
    el.addEventListener("change", updateSessPreview);
  });
  els.sessClear.addEventListener("click", () => { saveSessions([]); renderSessions(); });
  renderSessions();

  render();
}

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

function render() {
  const q = els.q.value.trim().toLowerCase();
  const prov = els.provider.value;
  const maxVol = els.vol.value ? +els.vol.value : null;
  const minRtp = +els.minRtp.value;
  const minWin = +els.minWin.value;
  const sort = els.sort.value;

  let rows = SLOTS.filter((s) => {
    if (q && !(s.name || "").toLowerCase().includes(q)) return false;
    if (prov && s.provider !== prov) return false;
    if (maxVol !== null) {
      const sc = s.volatility_score != null ? s.volatility_score : (VOL_SCORE[s.volatility] || 0);
      if (sc > maxVol) return false;
    }
    if (s.rtp != null && s.rtp < minRtp) return false;
    if (minWin > 0 && (s.max_win == null || s.max_win < minWin)) return false;
    return true;
  });

  rows.sort((a, b) => {
    switch (sort) {
      case "rtp-asc": return (a.rtp || 0) - (b.rtp || 0);
      case "vol-desc": return volScore(b) - volScore(a);
      case "win-desc": return (b.max_win || 0) - (a.max_win || 0);
      case "name-asc": return (a.name || "").localeCompare(b.name || "");
      case "rtp-desc":
      default: return (b.rtp || 0) - (a.rtp || 0);
    }
  });

  // Cap rendered rows for performance
  const SHOWN = 300;
  const total = rows.length;
  rows = rows.slice(0, SHOWN);

  els.count.textContent = total
    ? `Showing ${rows.length} of ${total.toLocaleString()} matching slots`
    : "No slots match your filters";

  if (!rows.length) {
    els.results.innerHTML = '<div class="empty">No slots match. Try widening your filters.</div>';
    return;
  }

  els.results.innerHTML = rows.map(card).join("");
}

function volScore(s) {
  if (s.volatility_score != null) return s.volatility_score;
  return VOL_SCORE[s.volatility] || 0;
}

// Color tier by RTP (house edge). Value/long-run cost only — never a win prediction.
function rtpTier(rtp) {
  if (rtp == null) return { cls: "none", label: "No RTP data" };
  if (rtp >= 98) return { cls: "great", label: "Excellent value" };
  if (rtp >= 97) return { cls: "good", label: "Good value" };
  if (rtp >= 96) return { cls: "average", label: "Average" };
  if (rtp >= 94) return { cls: "poor", label: "Poor value" };
  return { cls: "bad", label: "Bad value" };
}

function card(s) {
  const sc = volScore(s);
  const volBadge = sc
    ? `<span class="badge ${VOL_CLASS[sc]}">${VOL_LABEL[sc]}</span>`
    : '<span class="badge">—</span>';
  const tiers = Array.isArray(s.rtp_tiers) && s.rtp_tiers.length
    ? `<div class="tiers">RTP tiers: ${s.rtp_tiers.map((t) => t + "%").join(" / ")}</div>`
    : "";
  const winStat = HAS_MAXWIN
    ? `<div class="stat"><span class="k">Max win</span><b>${s.max_win != null ? s.max_win.toLocaleString() + "×" : "—"}</b></div>`
    : "";
  const hitStat = s.hit_frequency != null
    ? `<div class="stat"><span class="k">Hit freq.</span><b>${s.hit_frequency}%</b></div>`
    : "";
  const nameHtml = s.url
    ? `<a class="game-link" href="${escapeHtml(s.url)}" target="_blank" rel="noopener" title="Source record">${escapeHtml(s.name || "Unknown")}</a>`
    : escapeHtml(s.name || "Unknown");
  const trust = (s.rtp_checked_at || s.rtp_source_status)
    ? `<div class="trust">✓ RTP checked ${escapeHtml(s.rtp_checked_at || "")}${s.rtp_source_status ? " · " + (s.rtp_source_status === "official" ? "official provider" : "independent database") : ""}</div>`
    : "";
  const conflict = s.rtp_alt != null
    ? `<div class="conflict">⚠ Sources differ: ${escapeHtml(s.rtp_alt)}%${s.rtp_alt_source ? " (" + escapeHtml(s.rtp_alt_source) + ")" : ""} — verify in-game</div>`
    : "";
  const t = rtpTier(s.rtp);
  return `
    <article class="card tier-${t.cls}">
      <h3>${nameHtml}</h3>
      <div class="provider">${escapeHtml(s.provider || "")}</div>
      <div class="stats">
        <div class="stat"><span class="k">RTP</span><b class="rtp-val tier-${t.cls}">${s.rtp != null ? s.rtp + "%" : "—"}</b><span class="tier-label tier-${t.cls}">${t.label}</span></div>
        <div class="stat"><span class="k">Volatility</span><b>${volBadge}</b></div>
        ${winStat}
        ${hitStat}
      </div>
      ${tiers}
      ${trust}
      ${conflict}
    </article>`;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>\"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}

// Deep-link support: ?q=<name>&provider=<name> pre-fills the lookup, so a game
// open at your casino can be checked here in one click (see README bookmarklet).
const _params = new URLSearchParams(location.search);
const _initialQuery = _params.get("q");
if (_initialQuery) els.q.value = _initialQuery;
const _initialProvider = _params.get("provider");

loadData();
