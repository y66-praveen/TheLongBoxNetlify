// The Long Box — app logic ("The Printed Edition")
//
// All issue data comes from LongBoxData.getIssues(yearFrom, yearTo) (data.js).
// The manifest (data/index.json) gives series names, counts and era ranges, so
// the home page and the series index never load issue rows. meta.js adds a
// small derived summary (issue counts per year and decade).
"use strict";

const THEME_KEY = "archive616_theme";
const READ_KEY = "archive616_read_v2";
const LEGACY_READ_KEY = "archive616_read";
const LISTS_KEY = "archive616_lists_v1";
const APP_ORIGIN = window.location.origin;
// Official read and buy links. Set ASSOCIATES_TAG to the Amazon Associates tag
// (for example "yourtag-21") to turn on affiliate tracking in one place.
const ASSOCIATES_TAG = "";
const PUBLISHER_NAME = "Marvel";

const PAGE_SIZE = 50;
const SERIES_PER_PAGE = 60;
const CREATOR_PER_PAGE = 60;
const CREATOR_GROUPS_PER_PAGE = 8;
const CREATOR_GROUP_ISSUE_CAP = 24;
const EVENT_TIE_BATCH = 60;

const IMPORTANCE_ORDER = ["Essential", "Major", "Recommended", "Semi Optional", "Optional", "Reference Only"];
const STOPWORDS = new Set(["a", "an", "the", "of", "and", "in", "on", "for", "issue", "issues", "no", "number", "#"]);
// Common fan shorthand -> expands to the real series-name words before matching.
const ABBREVIATIONS = {
  "asm": ["amazing", "spider", "man"],
  "ff": ["fantastic", "four"],
  "cap": ["captain", "america"],
  "dd": ["daredevil"],
  "gr": ["ghost", "rider"],
};

const ENRICH = (typeof ENRICHMENT !== "undefined") ? ENRICHMENT : {};
const LB_META = window.LONGBOX_META || null;

let MANIFEST = null;
let COVERS = null;
let ISSUE_COVERS = null;
let seriesNames = [];
const SERIES_META = {};
const seriesToSlug = {};
const slugToSeries = {};

// ---------- DOM references (scripts are deferred, so the shell exists) ----------
const pageArea = document.getElementById("pageArea");
const siteHeader = document.getElementById("siteHeader");
const siteFooter = document.querySelector(".site-footer");
const siteDrawer = document.getElementById("siteNav");
const drawerScrim = document.getElementById("drawerScrim");
const drawerClose = document.getElementById("drawerClose");
const drawerSearch = document.getElementById("drawerSearch");
const menuToggle = document.getElementById("menuToggle");
const searchBtn = document.getElementById("searchBtn");
const randomBtn = document.getElementById("randomBtn");
const themeToggle = document.getElementById("themeToggle");
const scrollTopBtn = document.getElementById("scrollTopBtn");

const modalOverlay = document.getElementById("modalOverlay");
const issueDialog = document.getElementById("issueDialog");
const modalClose = document.getElementById("modalClose");
const modalSeries = document.getElementById("modalSeries");
const modalTitle = document.getElementById("modalTitle");
const modalSummary = document.getElementById("modalSummary");
const modalMetaGrid = document.getElementById("modalMetaGrid");
const modalTags = document.getElementById("modalTags");
const modalRead = document.getElementById("modalRead");
const modalAddList = document.getElementById("modalAddList");
const modalSeriesLink = document.getElementById("modalSeriesLink");
const modalPrev = document.getElementById("modalPrev");
const modalNext = document.getElementById("modalNext");
const modalRandom = document.getElementById("modalRandom");

// ---------- Small helpers ----------
function esc(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function num(n) { return Number(n || 0).toLocaleString("en-US"); }
function dateKey(it) { return it.y * 100 + it.m; }
function byCoverDate(a, b) { return dateKey(a) - dateKey(b); }
function prefersReducedMotion() {
  return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}
function eraNames() { return MANIFEST ? MANIFEST.eras.map(e => e.name) : []; }
function eraRange(era) {
  const e = MANIFEST && MANIFEST.eras.find(x => x.name === era);
  return e ? { from: e.from, to: e.to } : { from: "", to: "" };
}
function eraCount(era) {
  const e = MANIFEST && MANIFEST.eras.find(x => x.name === era);
  return e ? e.count : 0;
}
function eraYear(dateStr) {
  const m = String(dateStr || "").match(/\d{4}/);
  return m ? m[0] : "";
}
const ERA_NOTES = {
  "Vol. 1 — Silver Age": "The founding decade: Fantastic Four, Spider-Man, X-Men, Avengers, Thor, Iron Man, Doctor Strange, and the birth of the modern superhero.",
  "Vol. 2 — Bronze Age": "The maturing years: the all-new X-Men, the Dark Phoenix Saga, Days of Future Past, Frank Miller's Daredevil, and Secret Wars.",
  "Vol. 3 — Copper Age": "The crossover era: Mutant Massacre, Kraven's Last Hunt, the expanding X-books, and street-level grit at the end of the eighties.",
  "Vol. 4 — Modern Age": "The modern line: the 1991 relaunches, Heroes Reborn, the Ultimate imprint's shadow, Civil War, and Marvel NOW!.",
  "Vol. 4 — New Era": "The post-Secret Wars line: All-New, All-Different Marvel, still being built out issue by issue."
};
// Display labels for eras whose raw data names repeat a volume number.
// The raw names stay as data keys and URL values.
const ERA_LABELS = {
  "Vol. 4 — Modern Age": "Vol. 4, Part 1 — Modern Age",
  "Vol. 4 — New Era": "Vol. 4, Part 2 — New Era"
};
function eraLabel(name) { return ERA_LABELS[name] || name; }

function replaceURLParams(updates) {
  const url = new URL(window.location.href);
  Object.keys(updates).forEach(k => {
    const v = updates[k];
    if (v === null || v === undefined || v === "" || v === "all") url.searchParams.delete(k);
    else url.searchParams.set(k, String(v));
  });
  history.replaceState(null, "", url.pathname + url.search + url.hash);
}

// ---------- Enrichment lookup ----------
// The workbook carries its own writer and one-line summary. The older
// enrichment files stay as a fallback for rows the sheets leave blank.
function getEnrichment(series, issue) {
  const exact = ENRICH[series + "||" + issue];
  if (exact) return exact;
  const runWriter = (typeof lookupWriterRun === "function") ? lookupWriterRun(series, issue) : null;
  return runWriter ? { w: runWriter, s: null } : null;
}
function enrichmentFor(item) {
  const sheetWriter = item.w || "";
  const sheetSummary = item.s || "";
  const old = getEnrichment(item.series, item.i);
  const w = sheetWriter || (old && old.w) || "";
  const s = sheetSummary || (old && old.s) || "";
  return (w || s) ? { w, s } : null;
}

// ---------- Slugs ----------
const SERIES_BY_SLUG = {};
function buildSlugMaps() {
  seriesNames.forEach(name => {
    const meta = SERIES_META[name];
    const slug = (meta && meta.slug) || name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    seriesToSlug[name] = slug;
    slugToSeries[slug] = name;
    SERIES_BY_SLUG[slug] = meta || null;
  });
}
function slugify(name) { return seriesToSlug[name] || encodeURIComponent(name); }
function unslug(slug) { return slugToSeries[slug] || null; }

function splitWriters(value) {
  return String(value || "").split(/\s*,\s*/).map(name => name.trim()).filter(Boolean);
}
function slugHash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h.toString(36);
}
// Long multi-name writer credits are cut to 64 characters with a stable hash
// so every creator URL fits. tools/build-routes.mjs uses the same rule.
function nameSlug(name) {
  const full = String(name || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "item";
  if (full.length <= 64) return full;
  return full.slice(0, 56).replace(/-+$/g, "") + "-" + slugHash(full);
}
const creatorSlug = nameSlug;
const eventSlug = nameSlug;

// ---------- Search index ----------
function normalize(str) {
  return (str || "")
    .toLowerCase()
    .replace(/[-_/]+/g, " ")
    .replace(/[^a-z0-9 ]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
function noSpace(str) { return str.replace(/\s+/g, ""); }
function adjacentCompounds(words) {
  const set = new Set();
  for (let i = 0; i < words.length - 1; i++) set.add(words[i] + words[i + 1]);
  if (words.length) set.add(words.join(""));
  return set;
}

const indexCache = new WeakMap();
function indexFor(items) {
  if (indexCache.has(items)) return indexCache.get(items);
  const index = items.map(it => {
    const enr = enrichmentFor(it);
    const writer = enr ? enr.w : "";
    const summary = (enr && enr.s) ? enr.s : "";
    const hayWords = normalize([it.d, it.y, it.sy, it.v, it.imp, it.tags, summary].join(" ")).split(" ").filter(Boolean);
    const haySeriesWords = normalize(it.series).split(" ").filter(Boolean);
    const hayWriterWords = normalize(writer).split(" ").filter(Boolean);
    return {
      series: it.series, i: it.i, y: it.y,
      hayWords, hayCompounds: adjacentCompounds(hayWords),
      haySeries: normalize(it.series), haySeriesWords,
      haySeriesCompounds: adjacentCompounds(haySeriesWords),
      hayWriterWords, hayWriterCompounds: adjacentCompounds(hayWriterWords),
    };
  });
  indexCache.set(items, index);
  return index;
}

function wordMatch(words, tok) {
  return words.some(w => w === tok || w.startsWith(tok));
}
function compoundMatch(compoundSet, tok) {
  if (compoundSet.has(tok)) return true;
  for (const c of compoundSet) if (c.startsWith(tok) && tok.length >= 4) return true;
  return false;
}

function searchItems(query, items) {
  const index = indexFor(items);
  const q = normalize(query);
  if (!q) return index.map(r => ({ r, score: 0 }));
  let tokens = q.split(" ").filter(t => t && !STOPWORDS.has(t));
  if (tokens.length === 0) tokens = q.split(" ").filter(Boolean);
  tokens = tokens.reduce((acc, t) => acc.concat(ABBREVIATIONS[t] || [t]), []);

  const results = [];
  index.forEach(r => {
    let score = 0;
    let allMatch = true;
    for (const tok of tokens) {
      const isNumeric = /^\d+$/.test(tok);
      let matched = false;
      if (isNumeric) {
        if (String(r.i) === tok) { matched = true; score += 4; }
        else if (String(r.y) === tok) { matched = true; score += 3; }
      } else {
        if (wordMatch(r.haySeriesWords, tok) || compoundMatch(r.haySeriesCompounds, tok)) { matched = true; score += 3; }
        else if (wordMatch(r.hayWriterWords, tok) || compoundMatch(r.hayWriterCompounds, tok)) { matched = true; score += 3; }
        else if (wordMatch(r.hayWords, tok) || compoundMatch(r.hayCompounds, tok)) { matched = true; score += 1; }
      }
      if (!matched) { allMatch = false; break; }
    }
    if (allMatch) {
      const qCompact = noSpace(q);
      if (r.haySeries === q || noSpace(r.haySeries) === qCompact) score += 5;
      results.push({ r, score });
    }
  });
  return results;
}

// Series-only matches from the manifest (cheap, no issue data needed).
function seriesMatches(query, limit) {
  const q = normalize(query);
  if (!q) return [];
  const tokens = q.split(" ").filter(Boolean);
  const scored = [];
  for (const s of MANIFEST.series) {
    const norm = normalize(s.name);
    if (!norm) continue;
    const compact = noSpace(norm);
    let score = 0;
    if (norm === q || compact === noSpace(q)) score = 100;
    else if (norm.startsWith(q)) score = 80;
    else if (tokens.every(t => norm.split(" ").some(w => w.startsWith(t)))) score = 70;
    else if (norm.includes(q)) score = 50;
    else if (compact.includes(noSpace(q))) score = 40;
    if (score) scored.push({ s, score });
  }
  scored.sort((a, b) => b.score - a.score || b.s.count - a.s.count || a.s.name.localeCompare(b.s.name));
  return scored.slice(0, limit || 6).map(x => x.s);
}

// ---------- Theme ----------
function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme === "light" ? "light" : "dark");
  if (themeToggle) {
    const isLight = theme === "light";
    const label = isLight ? "Switch to dark theme" : "Switch to light theme";
    themeToggle.setAttribute("aria-label", label);
    themeToggle.setAttribute("title", label);
  }
  repositionPills();
}

// ---------- Read/progress tracking ----------
// Versioned store: { v: 2, issues: { "Series#1": true }, last: { series, i, at } }.
// The old flat key is read once and copied in, so no existing mark is lost.
let READ_STORE = null;
function loadReadStore() {
  if (READ_STORE) return READ_STORE;
  try {
    const raw = localStorage.getItem(READ_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && parsed.issues) {
        READ_STORE = { v: 2, issues: parsed.issues, last: parsed.last || null };
        return READ_STORE;
      }
    }
  } catch (e) {}
  let issues = {};
  try { issues = JSON.parse(localStorage.getItem(LEGACY_READ_KEY) || "{}") || {}; } catch (e) { issues = {}; }
  READ_STORE = { v: 2, issues, last: null };
  saveReadStore(READ_STORE);
  return READ_STORE;
}
function saveReadStore(store) {
  READ_STORE = store;
  try { localStorage.setItem(READ_KEY, JSON.stringify(store)); } catch (e) {}
}
function getRead() { return loadReadStore().issues; }
function issueKey(series, issue) { return series + "#" + issue; }
function isIssueRead(series, issue) { return !!loadReadStore().issues[issueKey(series, issue)]; }
function setIssueRead(series, issue, val) {
  const store = loadReadStore();
  const key = issueKey(series, issue);
  if (val) {
    store.issues[key] = true;
    store.last = { series, i: issue, at: Date.now() };
  } else {
    delete store.issues[key];
    if (store.last && store.last.series === series && String(store.last.i) === String(issue)) store.last = null;
  }
  saveReadStore(store);
  refreshProgressUI();
  if (typeof showToast === "function") {
    showToast(val ? "Marked as read. Added to \u201cAlready Read\u201d." : "Marked as unread. Removed from \u201cAlready Read\u201d.");
  }
}
function lastReadIssue() {
  const store = loadReadStore();
  if (!store.last) return null;
  if (!store.issues[issueKey(store.last.series, store.last.i)]) return null;
  return store.last;
}
function readCountFor(items) {
  const read = getRead();
  let done = 0;
  for (const it of items) if (read[issueKey(it.series, it.i)]) done++;
  return done;
}
function seriesReadMap() {
  const read = getRead();
  const map = new Map();
  for (const key in read) {
    if (!read[key]) continue;
    const at = key.lastIndexOf("#");
    if (at <= 0) continue;
    const name = key.slice(0, at);
    map.set(name, (map.get(name) || 0) + 1);
  }
  return map;
}

// ---------- Formatting ----------
function tagList(tags) {
  return (tags || "").split(";").map(t => t.trim()).filter(Boolean);
}
function tagKey(tag) { return String(tag || "").trim().toLowerCase(); }
function tagSlug(tag) {
  const key = tagKey(tag);
  return (key.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "tag")
    .slice(0, 56).replace(/-+$/g, "") + "-" + slugHash(key);
}
function tagPillHTML(tag) {
  return `<a class="tag-pill" href="/tag/${tagSlug(tag)}" data-link>${esc(tag)}</a>`;
}
function impClass(imp) { return "imp-" + String(imp || "").replace(/\s+/g, ""); }
function monthShort(d) {
  const m = (d || "").split(" ")[0];
  return m || "";
}

// ---------- Official read and buy links ----------
// ---------- Real series covers and Marvel series links (data/covers.json) ----------
function coverEntryFor(seriesName) {
  if (!COVERS || !COVERS.series) return null;
  const slug = seriesToSlug[seriesName] || slugify(seriesName);
  const entry = COVERS.series[slug];
  return entry && typeof entry === "object" ? entry : null;
}
function realSeriesCover(seriesName) {
  const entry = coverEntryFor(seriesName);
  const url = entry && typeof entry.c === "string" ? entry.c.trim() : "";
  return /^https:\/\/cdn\.marvel\.com\//.test(url) ? url : "";
}
// Square (450x450) covers marked "sq": show the whole image inside the frame.
function squareSeriesCover(seriesName) {
  const entry = coverEntryFor(seriesName);
  return !!(entry && entry.sq);
}
// Per-issue cover from /data/issue-covers.json, keyed by series slug then issue number.
function issueCoverFor(seriesName, issue) {
  if (!ISSUE_COVERS || !ISSUE_COVERS.series) return null;
  const slug = seriesToSlug[seriesName] || slugify(seriesName);
  const map = ISSUE_COVERS.series[slug];
  const entry = map && typeof map === "object" ? map[String(issue)] : null;
  if (!entry) return null;
  const url = typeof entry === "string" ? entry.trim() : (entry && typeof entry.c === "string" ? entry.c.trim() : "");
  if (!/^https:\/\/cdn\.marvel\.com\//.test(url)) return null;
  return { url: url, sq: !!(entry && entry.sq) };
}
// Local 240/360 px thumbnails built from the saved 550 px detail.webp files.
// Card slots are about 181 px (home row) and 220 px (series hub / related covers).
function coverThumbInfo(url, sizes) {
  const m = /^https:\/\/cdn\.marvel\.com\/u\/prod\/marvel\/i\/(.+\/(?:detail|standard_incredible))\.webp$/.exec(String(url || "").trim());
  if (!m) return null;
  const base = "/assets/covers/i/" + m[1];
  return {
    src: base + "-360.webp",
    srcset: base + "-240.webp 240w, " + base + "-360.webp 360w",
    sizes: sizes || "(max-width: 560px) 173px, 220px",
  };
}
// If a local thumbnail is missing, use the saved remote cover instead.
window.addEventListener("error", (e) => {
  const img = e.target;
  if (!img || img.tagName !== "IMG" || !img.classList) return;
  if (!img.classList.contains("type-cover-img")) return;
  const fb = img.getAttribute("data-fallback-src");
  if (fb && !img.dataset.fallbackTried) {
    img.dataset.fallbackTried = "1";
    img.dataset.fallbackPending = "1";
    img.removeAttribute("srcset");
    img.removeAttribute("sizes");
    img.src = fb;
  }
}, true);
function marvelSeriesUrl(seriesName) {
  const entry = coverEntryFor(seriesName);
  const url = entry && typeof entry.m === "string" ? entry.m.trim() : "";
  return /^https:\/\/www\.marvel\.com\/comics\/series\//.test(url) ? url : "";
}
let COVERS_PROMISE = null;
function loadCovers() {
  if (!COVERS_PROMISE) {
    const seriesCovers = LongBoxData.getCovers()
      .catch(() => { COVERS_PROMISE = null; return null; });
    const issueCovers = (typeof LongBoxData.getIssueCovers === "function" ? LongBoxData.getIssueCovers() : Promise.resolve(null))
      .catch(() => null);
    COVERS_PROMISE = Promise.all([seriesCovers, issueCovers])
      .then(([payload, issuePayload]) => {
        COVERS = payload && payload.series ? payload : { series: {} };
        ISSUE_COVERS = issuePayload && issuePayload.series ? issuePayload : { series: {} };
        return COVERS;
      })
      .catch(() => { COVERS = { series: {} }; ISSUE_COVERS = { series: {} }; return COVERS; });
  }
  return COVERS_PROMISE;
}
function marvelSearchUrl(query) {
  return "https://www.marvel.com/search?content_type=comics&query=" + encodeURIComponent(query);
}
function amazonSearchUrl(query) {
  let url = "https://www.amazon.in/s?k=" + encodeURIComponent(query);
  if (ASSOCIATES_TAG) url += "&tag=" + encodeURIComponent(ASSOCIATES_TAG);
  return url;
}
function readBuyHTML(seriesName, issue) {
  const marvelQuery = issue != null ? seriesName + " " + issue : seriesName;
  const amazonQuery = issue != null ? seriesName + " #" + issue + " comic" : seriesName + " comic";
  const marvelHref = marvelSeriesUrl(seriesName) || marvelSearchUrl(marvelQuery);
  return `<div class="read-buy">
    <a class="btn btn-primary read-buy-marvel" href="${esc(marvelHref)}" target="_blank" rel="noopener">Read on Marvel</a>
    <a class="btn btn-ghost read-buy-amazon" href="${esc(amazonSearchUrl(amazonQuery))}" target="_blank" rel="noopener">Buy on Amazon</a>
  </div>`;
}

// ---------- Comic detail helpers ----------
function issuePageHref(item) {
  return "/series/" + slugify(item.series) + "/" + encodeURIComponent(item.i);
}
function writerLinksHTML(writerValue) {
  const names = splitWriters(writerValue);
  if (!names.length) return "";
  return names.map(n => `<a class="text-link" href="/creator/${encodeURIComponent(creatorSlug(n))}" data-link>${esc(n)}</a>`).join(", ");
}
// Stable palette class for a cover. Flagship series get a curated tone so
// the home shelf and cards read as a varied set; everything else is hashed.
const COVER_TONES = {
  "Fantastic Four": 3, "Amazing Spider-Man": 5, "Avengers": 0, "Thor": 2,
  "Iron Man": 4, "X-Men": 1, "Captain America": 2, "Incredible Hulk": 3, "Daredevil": 0
};
function coverPalette(name) {
  if (Object.prototype.hasOwnProperty.call(COVER_TONES, name)) return "cv-" + COVER_TONES[name];
  const s = String(name || "");
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return "cv-" + (h % 6);
}
function coverInitial(name) {
  const m = String(name || "").replace(/^the\s+/i, "").match(/[A-Za-z0-9]/);
  return m ? m[0].toUpperCase() : "L";
}
// Shared type cover design: used for the big cover on detail pages and for
// every fallback cover card on every page. Cover art is built once here.
function typeCoverParts(seriesName, opts) {
  const meta = SERIES_META[seriesName] || {};
  const firstYear = (meta.first && meta.first.y != null) ? meta.first.y : (opts.year != null ? opts.year : "");
  const eraRaw = opts.era || meta.era || "";
  const eraText = opts.eraLabel ? eraLabel(eraRaw) : eraRaw;
  const tone = opts.tone != null ? "cv-" + (((Number(opts.tone) % 6) + 6) % 6) : coverPalette(seriesName);
  return { firstYear, eraText, tone, initial: coverInitial(seriesName) };
}
function typeCoverInnerHTML(seriesName, parts) {
  return `<span class="type-cover-head"><span class="type-cover-pub">${esc(PUBLISHER_NAME)}</span><span class="type-cover-tag">616 archive</span></span>
    <span class="type-cover-art"><span class="type-cover-title">${esc(seriesName)}</span><span class="type-cover-year-big">${esc(parts.firstYear)}</span></span>
    <span class="type-cover-foot"><span class="type-cover-year">${esc(parts.firstYear)}</span><span class="type-cover-era">${esc(parts.eraText)}</span></span>`;
}
// Compact type cover used on cards. Pure art, so it is hidden from assistive tech.
function miniCoverHTML(name, opts) {
  opts = opts || {};
  const parts = typeCoverParts(name, opts);
  let realUrl = "", sq = false;
  if (opts.seriesCard) {
    realUrl = realSeriesCover(name);
    sq = !!(realUrl && squareSeriesCover(name));
  } else if (opts.issue != null) {
    const ic = issueCoverFor(name, opts.issue);
    if (ic) { realUrl = ic.url; sq = ic.sq; }
  }
  let realImg = "";
  if (realUrl) {
    const thumb = coverThumbInfo(realUrl, opts.coverSizes);
    realImg = thumb
      ? `<img class="type-cover-img${sq ? " cover-sq" : ""}" src="${esc(thumb.src)}" srcset="${esc(thumb.srcset)}" sizes="${esc(thumb.sizes)}" data-fallback-src="${esc(realUrl)}" alt="" loading="lazy" decoding="async">`
      : `<img class="type-cover-img${sq ? " cover-sq" : ""}" src="${esc(realUrl)}" alt="" loading="lazy" decoding="async">`;
  }
  return `<span class="type-cover type-cover--card${realUrl ? " has-real-cover" : ""} ${parts.tone}" aria-hidden="true">${realImg}<span class="type-cover-glyph">${esc(parts.initial)}</span>${typeCoverInnerHTML(name, parts)}</span>`;
}
// The large designed type cover on issue and series detail pages.
function typeCoverHTML(seriesName, opts) {
  opts = opts || {};
  const meta = SERIES_META[seriesName] || {};
  let coverUrl = opts.cover || meta.cover || "";
  let sq = false;
  if (!coverUrl && opts.issue != null) {
    const ic = issueCoverFor(seriesName, opts.issue);
    if (ic) { coverUrl = ic.url; sq = ic.sq; }
  }
  const label = opts.issue != null ? seriesName + " #" + opts.issue : seriesName;
  const parts = typeCoverParts(seriesName, { ...opts, eraLabel: true });
  if (coverUrl) {
    return `<div class="comic-cover comic-cover--real${sq ? " comic-cover--sq" : ""}">
    <img class="comic-cover-img${sq ? " cover-sq" : ""}" src="${esc(coverUrl)}" alt="Cover of ${esc(label)}" loading="eager" decoding="async">
    <div class="type-cover comic-cover-fallback ${parts.tone}" data-initial="${esc(parts.initial)}" role="img" aria-label="Type cover for ${esc(label)}. Publisher ${esc(PUBLISHER_NAME)}. First year ${esc(parts.firstYear)}. ${esc(parts.eraText)}." hidden>${typeCoverInnerHTML(seriesName, parts)}</div>
  </div>`;
  }
  return `<div class="comic-cover type-cover ${parts.tone}" data-initial="${esc(parts.initial)}" role="img" aria-label="Type cover for ${esc(label)}. Publisher ${esc(PUBLISHER_NAME)}. First year ${esc(parts.firstYear)}. ${esc(parts.eraText)}.">${typeCoverInnerHTML(seriesName, parts)}</div>`;
}

// Series page cover slot: real cover in the same frame when covers.json has one.
// The Fraunces type cover stays in place as the fallback.
function seriesCoverHTML(seriesName, opts) {
  opts = opts || {};
  const realUrl = realSeriesCover(seriesName);
  if (!realUrl) return typeCoverHTML(seriesName, opts);
  const sq = squareSeriesCover(seriesName);
  const parts = typeCoverParts(seriesName, { ...opts, eraLabel: true });
  return `<div class="comic-cover comic-cover--real${sq ? " comic-cover--sq" : ""}">
    <img class="comic-cover-img${sq ? " cover-sq" : ""}" src="${esc(realUrl)}" alt="Cover of ${esc(seriesName)}" loading="lazy" decoding="async">
    <div class="type-cover comic-cover-fallback ${parts.tone}" data-initial="${esc(parts.initial)}" role="img" aria-label="Type cover for ${esc(seriesName)}. Publisher ${esc(PUBLISHER_NAME)}. First year ${esc(parts.firstYear)}. ${esc(parts.eraText)}." hidden>${typeCoverInnerHTML(seriesName, parts)}</div>
  </div>`;
}
// Related series by shared writers, written by tools/build-routes.mjs to
// /related.json. Only series and comic pages fetch it, after the page is up.
let RELATED_PROMISE = null;
function loadRelated() {
  if (!RELATED_PROMISE) {
    RELATED_PROMISE = fetch("/related.json", { credentials: "same-origin" })
      .then(res => res.ok ? res.json() : {})
      .catch(() => ({}));
  }
  return RELATED_PROMISE;
}
function renderRelatedBlock(host, seriesName, items, currentItem) {
  if (!host) return;
  const meta = SERIES_META[seriesName];
  const slug = meta ? meta.slug : slugify(seriesName);
  let more = [];
  if (currentItem) {
    const idx = items.findIndex(it => it.series === currentItem.series && String(it.i) === String(currentItem.i));
    if (idx >= 0) {
      more = items.slice(Math.max(0, idx - 2), idx).concat(items.slice(idx + 1, idx + 5));
    }
  } else {
    more = items.slice(0, 6);
  }
  const moreHTML = more.length ? `<div class="related-block">
      <h3 class="related-sub">More in ${esc(seriesName)}</h3>
      <div class="related-issues">
        ${more.map(it => `<a class="related-issue" href="${issuePageHref(it)}" data-link><span class="ri-num">#${esc(it.i)}</span><span class="ri-date">${esc(it.d)}</span></a>`).join("")}
      </div>
    </div>` : "";
  host.hidden = false;
  host.innerHTML = `<h2 class="section-title" id="relatedH"><span class="section-num">Related</span> Similar reads</h2>
    ${moreHTML}
    <div class="related-block" id="relatedSeriesBlock" hidden>
      <h3 class="related-sub">Series with shared writers</h3>
      <div class="related-grid" id="relatedSeriesGrid"></div>
    </div>`;
  loadRelated().then(map => {
    const list = (map && map[slug]) || [];
    const grid = host.querySelector("#relatedSeriesGrid");
    const block = host.querySelector("#relatedSeriesBlock");
    if (!grid || !block) return;
    const cards = list.map(entry => {
      const relMeta = SERIES_BY_SLUG[entry[0]];
      if (!relMeta) return "";
      const writers = entry[2] || [];
      return `<a class="related-card" href="/series/${relMeta.slug}" data-link>
        <span class="related-cover">${miniCoverHTML(relMeta.name, { year: relMeta.first && relMeta.first.y, tag: "Series", seriesCard: true })}</span>
        <span class="related-card-body">
          <span class="related-card-name">${esc(relMeta.name)}</span>
          <span class="related-card-meta">${num(relMeta.count)} issue${relMeta.count === 1 ? "" : "s"} &middot; ${esc(relMeta.first.y)}&ndash;${esc(relMeta.last.y)}</span>
          <span class="related-card-why">Shared writer${writers.length === 1 ? "" : "s"}: ${esc(writers.join(", "))}</span>
        </span>
      </a>`;
    }).join("");
    if (!cards) return;
    grid.innerHTML = cards;
    block.hidden = false;
  });
}
function renderComicNeighbours(item) {
  const host = document.getElementById("comicNextPrev");
  if (!host) return;
  neighbourListFor(item).then(list => {
    if (!document.contains(host)) return;
    const idx = list.findIndex(it => it.series === item.series && String(it.i) === String(item.i));
    const prev = idx > 0 ? list[idx - 1] : null;
    const next = idx >= 0 && idx < list.length - 1 ? list[idx + 1] : null;
    const card = (it, dir, label, emptyText) => it
      ? `<a class="nextprev-card nextprev-${dir}" href="${issuePageHref(it)}" data-link>
          <span class="nextprev-cover">${miniCoverHTML(it.series, { issue: it.i, year: it.y, tag: "Issue" })}</span>
          <span class="nextprev-body">
            <span class="nextprev-label">${label}</span>
            <span class="nextprev-title">${esc(it.series)} <b>#${esc(it.i)}</b></span>
            <span class="nextprev-meta">${esc(it.d)} &middot; ${esc(eraLabel(it.v))}</span>
          </span>
        </a>`
      : `<span class="nextprev-card nextprev-${dir} is-disabled">
          <span class="nextprev-body">
            <span class="nextprev-label">${label}</span>
            <span class="nextprev-title">${emptyText}</span>
          </span>
        </span>`;
    host.innerHTML = card(prev, "prev", "Previous", "Start of the reading order") + card(next, "next", "Read next", "End of the reading order");
  }).catch(() => {
    host.innerHTML = `<p class="related-empty">Neighbours are not available right now.</p>`;
  });
}

// ---------- Data loading ----------
const ALL_CACHE = { issues: null, promise: null };
const SERIES_CACHE = new Map();
const ISSUE_LOOKUP = new Map();
function rememberIssues(issues) {
  issues.forEach(it => ISSUE_LOOKUP.set(it.series + "#" + it.i, it));
}
function loadAllIssues() {
  if (ALL_CACHE.issues) return Promise.resolve(ALL_CACHE.issues);
  if (!ALL_CACHE.promise) {
    ALL_CACHE.promise = LongBoxData.getIssues(MANIFEST.minYear, MANIFEST.maxYear)
      .then(issues => {
        issues.sort(byCoverDate);
        ALL_CACHE.issues = issues;
        rememberIssues(issues);
        return issues;
      })
      .catch(err => { ALL_CACHE.promise = null; throw err; });
  }
  return ALL_CACHE.promise;
}
function loadSeriesIssues(name) {
  if (SERIES_CACHE.has(name)) return SERIES_CACHE.get(name);
  const meta = SERIES_META[name];
  if (!meta || meta.first.y == null) return Promise.resolve([]);
  const p = LongBoxData.getIssues(meta.first.y, meta.last.y)
    .then(issues => {
      const own = issues.filter(it => it.series === name).sort(byCoverDate);
      rememberIssues(own);
      return own;
    })
    .catch(err => { SERIES_CACHE.delete(name); throw err; });
  SERIES_CACHE.set(name, p);
  return p;
}

// ---------- SEO wrapper ----------
let currentBaseMeta = { title: "The Long Box", description: "", path: "/" };
function applyBaseSEO(meta) {
  currentBaseMeta = meta;
  if (typeof LongBoxSEO !== "undefined") LongBoxSEO.apply(meta);
}
const descHome = () => `The Long Box is a free comic reading guide and comic database. Follow the Marvel reading order from Fantastic Four #1 in 1961, browse ${num(MANIFEST.issueCount)} comic book issues by year, creator or character, and find where to start with comics. DC comics and more Marvel universes are coming.`;

// ---------- Skeleton loading ----------
function skeletonRows(count) {
  let rows = "";
  for (let n = 0; n < count; n++) {
    rows += `<div class="sk-row"><span class="sk-block sk-date"></span><span class="sk-block sk-line"></span><span class="sk-block sk-chip"></span></div>`;
  }
  return `<div class="skeleton-list" aria-hidden="true">${rows}</div>`;
}
function skeletonIssueTiles(count, showSeries) {
  return `<div class="issue-list issue-list--grid" aria-hidden="true"><div class="year-divider sk-year-divider"><span class="sk-block"></span></div>
    <div class="issue-grid sk-issue-grid">${Array.from({ length: Math.min(PAGE_SIZE, Math.max(1, count || 8)) }, () => `
      <div class="issue-tile sk-issue-tile${showSeries ? " sk-issue-tile--series" : ""}"><span class="issue-tile-cover sk-block sk-issue-cover"></span><span class="issue-tile-caption">${showSeries ? `<span class="sk-block sk-issue-series"></span>` : ""}<span class="sk-block sk-issue-number"></span><span class="sk-block sk-issue-meta"></span></span></div>`).join("")}</div></div>`;
}
function skeletonIssueRows(count) {
  return `<div class="skeleton-list" aria-hidden="true">${Array.from({ length: Math.min(PAGE_SIZE, Math.max(1, count || PAGE_SIZE)) }, () => `
    <div class="issue-row sk-issue-row"><span class="sk-block sk-row-date"></span><span class="sk-block sk-row-main"></span><span class="sk-block sk-row-action"></span></div>`).join("")}</div>`;
}
function skeletonListPage(kicker, title, lede, options) {
  options = options || {};
  pageArea._skeleton = true;
  pageArea.classList.remove("view-enter");
  pageArea.setAttribute("aria-busy", "true");
  pageArea.innerHTML = `
    ${options.seriesHero ? `<header class="page-head page-head--rich sk-series-head"><div class="comic-hero series-hero" aria-hidden="true">
      <div class="comic-cover sk-issue-detail-cover sk-block"></div>
      <div class="comic-info"><p class="page-kicker">${esc(kicker)}</p><h1 class="page-title">${esc(title)}</h1>
      ${lede ? `<p class="page-lede">${esc(lede)}</p>` : ""}
      <div class="sk-series-facts"><span class="sk-block"></span><span class="sk-block"></span><span class="sk-block"></span></div>
      <div class="sk-series-facts"><span class="sk-block"></span><span class="sk-block"></span><span class="sk-block"></span></div>
      <span class="sk-block sk-series-progress"></span></div>
    </div></header>` : `<header class="page-head">
      <p class="page-kicker">${esc(kicker)}</p>
      <h1 class="page-title">${esc(title)}</h1>
      ${lede ? `<p class="page-lede">${esc(lede)}</p>` : ""}
    </header>`}
    ${options.seriesHero ? `<section class="section comic-section sk-series-tags" aria-hidden="true"><h2 class="section-title"><span class="sk-block"></span></h2><div class="comic-tags"><span class="sk-block"></span><span class="sk-block"></span><span class="sk-block"></span></div></section>` : ""}
    <div class="sk-toolbar" aria-hidden="true">
      <span class="sk-block sk-btn"></span><span class="sk-block sk-btn"></span><span class="sk-block sk-input"></span>
    </div>
    <p class="result-count sk-result-count" aria-hidden="true"><span class="sk-block"></span></p>
    ${options.grid ? skeletonIssueTiles(options.count, options.showSeries) : skeletonIssueRows(options.count)}
  `;
}
function skeletonSimplePage(kicker, title, lede, count, variant) {
  pageArea._skeleton = true;
  pageArea.classList.remove("view-enter");
  pageArea.setAttribute("aria-busy", "true");
  let body;
  if (variant === "stats") {
    body = `<div class="stat-grid sk-stat-grid" aria-hidden="true">${Array.from({ length: 4 }, () => `<div class="sk-stat"><span class="sk-block"></span><span class="sk-block"></span></div>`).join("")}</div>
      <div class="sk-bars" aria-hidden="true">${Array.from({ length: count || 8 }, () => `<div class="sk-bar-row"><span class="sk-block"></span><span class="sk-block"></span><span class="sk-block"></span></div>`).join("")}</div>`;
  } else if (variant === "issue") {
    body = `<div class="comic-hero issue-hero sk-issue-hero" aria-hidden="true">
      <div class="comic-cover sk-issue-detail-cover sk-block"></div>
      <div class="issue-heading"><span class="sk-block sk-detail-title"></span><span class="sk-block sk-detail-line"></span></div>
      <div class="issue-info"><span class="sk-block sk-detail-line"></span><span class="sk-block sk-detail-line"></span><span class="sk-block sk-detail-line"></span></div>
    </div>`;
  } else if (variant === "timeline") {
    body = `<div class="sk-year-grid" aria-hidden="true">${Array.from({ length: 12 }, () => `<div class="sk-year"><span class="sk-block"></span><span class="sk-block"></span></div>`).join("")}</div>`;
  } else if (variant === "cards") {
    body = `<div class="sk-card-grid" aria-hidden="true">${Array.from({ length: count || 6 }, () => `<div class="sk-card"><span class="sk-block"></span><span class="sk-block"></span></div>`).join("")}</div>`;
  } else {
    body = skeletonRows(count || 8);
  }
  pageArea.innerHTML = `
    <header class="page-head">
      <p class="page-kicker">${esc(kicker)}</p>
      <h1 class="page-title">${esc(title)}</h1>
      ${lede ? `<p class="page-lede">${esc(lede)}</p>` : ""}
    </header>
    ${body}
  `;
}

// Hand off from a skeleton to real content with one short fade, once.
(function observeSkeletonHandoff() {
  if (!pageArea || typeof MutationObserver === "undefined") return;
  new MutationObserver(() => {
    if (!pageArea._skeleton || pageArea.hasAttribute("aria-busy")) return;
    pageArea._skeleton = false;
    pageArea.classList.remove("view-enter");
    void pageArea.offsetWidth;
    pageArea.classList.add("view-enter");
    clearTimeout(pageArea._viewTimer);
    pageArea._viewTimer = setTimeout(() => pageArea.classList.remove("view-enter"), 320);
  }).observe(pageArea, { childList: true });
})();

// ---------- Motion helpers: popup origin, close animation, expanding search ----------
function originFrom(panel, trigger, fallback) {
  if (!panel) return;
  if (!trigger || !trigger.getBoundingClientRect || !document.contains(trigger)) {
    panel.style.transformOrigin = fallback || "";
    return;
  }
  const pr = panel.getBoundingClientRect();
  const tr = trigger.getBoundingClientRect();
  if (!pr.width || !pr.height) { panel.style.transformOrigin = fallback || ""; return; }
  const ox = Math.max(0, Math.min(pr.width, tr.left + tr.width / 2 - pr.left));
  const oy = Math.max(0, Math.min(pr.height, tr.top + tr.height / 2 - pr.top));
  panel.style.transformOrigin = `${Math.round(ox)}px ${Math.round(oy)}px`;
}
function cancelClose(el) {
  if (!el) return;
  if (el._closeTimer) { clearTimeout(el._closeTimer); el._closeTimer = null; }
  el.classList.remove("is-closing");
}
function animateClose(el, finish) {
  if (!el) { finish(); return; }
  if (prefersReducedMotion()) { el.classList.remove("is-closing"); finish(); return; }
  el.classList.add("is-closing");
  if (el._closeTimer) clearTimeout(el._closeTimer);
  el._closeTimer = setTimeout(() => {
    el._closeTimer = null;
    if (!el.classList.contains("is-closing")) return;
    el.classList.remove("is-closing");
    finish();
  }, 130);
}
function initExpandSearch(input, box) {
  if (!input || !box) return;
  const hasValue = () => !!input.value.trim();
  const expand = () => box.classList.add("is-expanded");
  const collapseIfIdle = () => {
    if (document.activeElement !== input && !hasValue() && !box.querySelector(".hero-search-results:not([hidden])")) box.classList.remove("is-expanded");
  };
  input.addEventListener("focus", expand);
  input.addEventListener("pointerdown", expand);
  input.addEventListener("input", () => {
    box.classList.toggle("has-value", hasValue());
    if (hasValue()) { box.classList.add("has-value"); expand(); } else collapseIfIdle();
  });
  input.addEventListener("blur", () => { setTimeout(collapseIfIdle, 0); });
  box.classList.toggle("has-value", hasValue());
  if (hasValue()) expand();
}

// ---------- Sliding pill indicators ----------
function updateNavPill(animate) {
  const nav = document.querySelector(".header-nav");
  if (!nav) return;
  let pill = nav.querySelector(".nav-pill");
  if (!pill) {
    pill = document.createElement("span");
    pill.className = "nav-pill";
    pill.setAttribute("aria-hidden", "true");
    nav.appendChild(pill);
  }
  const active = nav.querySelector('.header-link[aria-current="page"]');
  const target = nav._hoverLink || active;
  if (!target) { pill.classList.remove("is-on"); return; }
  const nr = nav.getBoundingClientRect();
  const tr = target.getBoundingClientRect();
  if (!tr.width) { pill.classList.remove("is-on"); return; }
  if (animate === false) pill.style.transition = "none";
  pill.style.width = tr.width + "px";
  pill.style.height = tr.height + "px";
  pill.style.transform = `translate3d(${tr.left - nr.left}px, ${tr.top - nr.top}px, 0)`;
  pill.classList.add("is-on");
  if (animate === false) { void pill.offsetWidth; pill.style.transition = ""; }
}
function updateLetterPill(animate) {
  const row = document.querySelector(".letter-row");
  if (!row) return;
  let pill = row.querySelector(".letter-pill");
  if (!pill) {
    pill = document.createElement("span");
    pill.className = "letter-pill";
    pill.setAttribute("aria-hidden", "true");
    row.insertBefore(pill, row.firstChild);
    row.classList.add("has-pill");
    animate = false;
  }
  const active = row.querySelector('.letter-chip[aria-pressed="true"]');
  if (!active) { pill.classList.remove("is-on"); return; }
  const rr = row.getBoundingClientRect();
  const cr = active.getBoundingClientRect();
  if (!cr.width) { pill.classList.remove("is-on"); return; }
  if (animate === false) pill.style.transition = "none";
  pill.style.width = cr.width + "px";
  pill.style.height = cr.height + "px";
  pill.style.transform = `translate3d(${cr.left - rr.left}px, ${cr.top - rr.top}px, 0)`;
  pill.classList.add("is-on");
  if (animate === false) { void pill.offsetWidth; pill.style.transition = ""; }
}
function repositionPills() {
  updateNavPill(false);
  updateLetterPill(false);
  document.querySelectorAll(".imp-chips").forEach(row => updateFilterPill(row, false));
}

function updateFilterPill(row, animate) {
  if (!row) return;
  let pill = row.querySelector(".filter-pill");
  if (!pill) {
    pill = document.createElement("span");
    pill.className = "filter-pill";
    pill.setAttribute("aria-hidden", "true");
    row.prepend(pill);
    animate = false;
  }
  const selected = [...row.querySelectorAll('.imp-chip[aria-pressed="true"]')];
  const target = row._lastSelected && selected.includes(row._lastSelected) ? row._lastSelected : selected.at(-1);
  row.querySelectorAll(".imp-chip").forEach(btn => btn.classList.toggle("is-pill-target", btn === target));
  if (!target) { pill.classList.remove("is-on"); return; }
  row._lastSelected = target;
  const rr = row.getBoundingClientRect();
  const tr = target.getBoundingClientRect();
  if (animate === false || prefersReducedMotion()) pill.style.transition = "none";
  pill.style.width = tr.width + "px";
  pill.style.height = tr.height + "px";
  pill.style.transform = `translate3d(${tr.left - rr.left}px, ${tr.top - rr.top}px, 0)`;
  pill.classList.add("is-on");
  if (animate === false || prefersReducedMotion()) { void pill.offsetWidth; pill.style.transition = ""; }
}

// ---------- Magnetic content on primary action buttons ----------
function initMagnetic() {
  const fine = window.matchMedia ? window.matchMedia("(hover: hover) and (pointer: fine)") : null;
  const SELECTOR = "#comicRead, #comicAddList, #addSeriesList, #modalRead, #modalAddList, #listDialogAdd, #fDone, .read-toggle, .list-add, .pager button[aria-label='Prev page'], .pager button[aria-label='Next page']";
  let raf = 0;
  let active = null, px = 0, py = 0;
  function reset() {
    if (active) {
      const content = active.querySelector(":scope > .magnetic-content");
      if (content) content.style.transform = "";
    }
    active = null;
  }
  function frame() {
    raf = 0;
    if (!active || !document.contains(active) || active.disabled || prefersReducedMotion() || !fine || !fine.matches) { reset(); return; }
    let content = active.querySelector(":scope > .magnetic-content");
    if (!content) {
      content = document.createElement("span");
      content.className = "magnetic-content";
      while (active.firstChild) content.appendChild(active.firstChild);
      active.appendChild(content);
    }
    const r = active.getBoundingClientRect();
    const tx = Math.max(-4, Math.min(4, (px - r.left - r.width / 2) * 0.1));
    const ty = Math.max(-4, Math.min(4, (py - r.top - r.height / 2) * 0.1));
    content.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0)`;
  }
  document.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch" || prefersReducedMotion() || !fine || !fine.matches) return;
    const next = e.target.closest && e.target.closest(SELECTOR);
    if (next !== active) { reset(); active = next; }
    if (!active) return;
    px = e.clientX; py = e.clientY;
    if (!raf) raf = requestAnimationFrame(frame);
  }, { passive: true });
  document.addEventListener("pointerout", (e) => {
    if (active && !active.contains(e.relatedTarget)) reset();
  });
  document.documentElement.addEventListener("pointerleave", reset);
  window.addEventListener("blur", reset);
  if (fine && fine.addEventListener) fine.addEventListener("change", reset);
  if (window.matchMedia) {
    const rm = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (rm.addEventListener) rm.addEventListener("change", reset);
  }
}

// ---------- Overlay stack, inert and focus trap ----------
let listDialogEl = null;
let filterDialogEl = null;
let cmdkEl = null;
const OVERLAY_STACK = [];
function topOverlay() { return OVERLAY_STACK.length ? OVERLAY_STACK[OVERLAY_STACK.length - 1].el : null; }
function syncInert() {
  const top = topOverlay();
  const blocks = [siteHeader, pageArea, siteFooter, scrollTopBtn, siteDrawer, modalOverlay, listDialogEl, filterDialogEl, cmdkEl];
  blocks.forEach(el => {
    if (!el) return;
    if (el === top) el.removeAttribute("inert");
    else if (top) el.setAttribute("inert", "");
    else el.removeAttribute("inert");
  });
  const drawerOpen = siteDrawer.classList.contains("open");
  siteDrawer.setAttribute("aria-hidden", drawerOpen ? "false" : "true");
  if (!drawerOpen) siteDrawer.setAttribute("inert", "");
  drawerScrim.hidden = !drawerOpen;
}
function pushOverlay(el) {
  const i = OVERLAY_STACK.findIndex(o => o.el === el);
  if (i >= 0) OVERLAY_STACK.splice(i, 1);
  OVERLAY_STACK.push({ el });
  syncInert();
}
function popOverlay(el) {
  const i = OVERLAY_STACK.findIndex(o => o.el === el);
  if (i >= 0) OVERLAY_STACK.splice(i, 1);
  syncInert();
}
function focusables(container) {
  if (!container) return [];
  return Array.from(container.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
    .filter(el => !el.hidden && el.getClientRects().length > 0);
}
function trapTab(e, container) {
  if (e.key !== "Tab") return;
  const list = focusables(container);
  if (!list.length) { e.preventDefault(); if (container && container.focus) container.focus(); return; }
  const first = list[0], last = list[list.length - 1];
  if (e.shiftKey && (document.activeElement === first || document.activeElement === container)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

// ---------- Drawer menu ----------
let drawerTrigger = null;
function openDrawer(trigger) {
  if (siteDrawer.classList.contains("open")) return;
  drawerTrigger = trigger || document.activeElement;
  siteDrawer.classList.add("open");
  menuToggle.setAttribute("aria-expanded", "true");
  menuToggle.setAttribute("aria-label", "Close menu");
  pushOverlay(siteDrawer);
  setTimeout(() => { if (drawerClose) drawerClose.focus(); }, 40);
}
function closeDrawer(returnFocus) {
  if (!siteDrawer.classList.contains("open")) return;
  siteDrawer.classList.remove("open");
  menuToggle.setAttribute("aria-expanded", "false");
  menuToggle.setAttribute("aria-label", "Open menu");
  popOverlay(siteDrawer);
  if (returnFocus !== false && drawerTrigger && document.contains(drawerTrigger) && drawerTrigger.focus) {
    drawerTrigger.focus();
  }
}

// ---------- Reading lists (local, shareable by link) ----------
let LISTS_STORE = null;
function listsStore() {
  if (LISTS_STORE) return LISTS_STORE;
  try {
    const parsed = JSON.parse(localStorage.getItem(LISTS_KEY) || "null");
    if (parsed && Array.isArray(parsed.lists)) {
      LISTS_STORE = { v: 1, lists: parsed.lists.filter(l => l && l.id && Array.isArray(l.items)) };
      return LISTS_STORE;
    }
  } catch (e) {}
  LISTS_STORE = { v: 1, lists: [] };
  return LISTS_STORE;
}
function saveListsStore(store) {
  LISTS_STORE = store;
  try { localStorage.setItem(LISTS_KEY, JSON.stringify(store)); } catch (e) {}
}
function getLists() { return listsStore().lists; }
function listById(id) { return getLists().find(l => l.id === id) || null; }
function newListId() { return "l" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function createList(name) {
  const store = listsStore();
  const clean = (name || "").trim().slice(0, 80);
  const existing = clean && store.lists.find(l => l.name.toLowerCase() === clean.toLowerCase());
  if (existing) return existing;
  const list = { id: newListId(), name: clean || "My reading list", createdAt: Date.now(), items: [] };
  store.lists.unshift(list);
  saveListsStore(store);
  return list;
}
function addItemsToList(id, items) {
  const store = listsStore();
  const list = store.lists.find(l => l.id === id);
  if (!list) return 0;
  let added = 0;
  items.forEach(it => {
    if (!it || !it.series || it.i == null) return;
    if (list.items.some(x => x.series === it.series && String(x.i) === String(it.i))) return;
    list.items.push({ series: it.series, i: it.i });
    added++;
  });
  saveListsStore(store);
  return added;
}
function removeListItem(id, series, issue) {
  const store = listsStore();
  const list = store.lists.find(l => l.id === id);
  if (!list) return;
  list.items = list.items.filter(x => !(x.series === series && String(x.i) === String(issue)));
  saveListsStore(store);
}
function encodeListPayload(list) {
  const json = JSON.stringify({ v: 1, n: list.name, i: list.items.map(it => [it.series, String(it.i)]) });
  const bytes = new TextEncoder().encode(json);
  let bin = "";
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function decodeListPayload(str) {
  try {
    const b64 = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let n = 0; n < bin.length; n++) bytes[n] = bin.charCodeAt(n);
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || !Array.isArray(parsed.i)) return null;
    const items = parsed.i
      .filter(pair => Array.isArray(pair) && pair[0] && pair[1] != null)
      .map(pair => ({ series: String(pair[0]), i: String(pair[1]) }));
    if (!items.length) return null;
    return { name: String(parsed.n || "Shared list").slice(0, 80), items };
  } catch (e) { return null; }
}
function shareUrlForList(list) {
  return window.location.origin + "/list/" + encodeURIComponent(list.id) + "#l=" + encodeListPayload(list);
}
// Automatic read-history list. It is built from the read tracker itself, so
// old marks in archive616_read_v2 show up at once and saved lists stay apart.
const AUTO_READ_LIST_ID = "already-read";
const AUTO_READ_LIST_NAME = "Already Read";
function autoReadItems() {
  const read = getRead();
  const items = [];
  Object.keys(read).forEach(key => {
    if (!read[key]) return;
    const at = key.lastIndexOf("#");
    if (at <= 0) return;
    items.push({ series: key.slice(0, at), i: key.slice(at + 1) });
  });
  return items.reverse();
}
function autoReadList() {
  const items = autoReadItems();
  return items.length ? { id: AUTO_READ_LIST_ID, name: AUTO_READ_LIST_NAME, auto: true, items } : null;
}

// ---------- Toast ----------
let toastTimer = null;
function showToast(message) {
  let el = document.getElementById("longboxToast");
  if (!el) {
    el = document.createElement("div");
    el.id = "longboxToast";
    el.className = "longbox-toast";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
}

// ---------- Add-to-list dialog ----------
let pendingListItems = [];
let listDialogTrigger = null;
function initListDialog() {
  if (listDialogEl) return;
  listDialogEl = document.createElement("div");
  listDialogEl.className = "list-dialog";
  listDialogEl.hidden = true;
  listDialogEl.innerHTML = `
    <div class="list-dialog-box" role="dialog" aria-modal="true" aria-labelledby="listDialogTitle">
      <h2 id="listDialogTitle">Add to a list</h2>
      <p class="list-dialog-count" id="listDialogCount"></p>
      <div class="list-dialog-label" id="listDialogSelectLabel">
        <span>Choose a list</span>
        <select id="listDialogSelect" class="field-select" aria-label="Choose a list"></select>
      </div>
      <label class="list-dialog-label">Or name a new list
        <input id="listDialogName" class="field-input" type="text" maxlength="80" autocomplete="off" placeholder="My reading list">
      </label>
      <div class="list-dialog-actions">
        <button class="btn btn-primary" id="listDialogAdd" type="button">Add</button>
        <button class="btn btn-ghost" id="listDialogCancel" type="button">Cancel</button>
      </div>
    </div>`;
  document.body.appendChild(listDialogEl);
  const select = document.getElementById("listDialogSelect");
  LBSelect.enhance(select);
  const nameInput = document.getElementById("listDialogName");
  listDialogEl.querySelector("#listDialogCancel").addEventListener("click", closeListDialog);
  listDialogEl.addEventListener("click", (e) => { if (e.target === listDialogEl) closeListDialog(); });
  listDialogEl.querySelector("#listDialogAdd").addEventListener("click", () => {
    const name = nameInput.value.trim();
    const list = name ? createList(name) : (select.value ? listById(select.value) : createList("My reading list"));
    if (!list) return;
    const added = addItemsToList(list.id, pendingListItems);
    closeListDialog();
    showToast(added
      ? `Added ${added} issue${added === 1 ? "" : "s"} to \u201c${list.name}\u201d.`
      : `Those issues are already in \u201c${list.name}\u201d.`);
  });
  nameInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); listDialogEl.querySelector("#listDialogAdd").click(); } });
}
function addToListDialog(items) {
  initListDialog();
  pendingListItems = items || [];
  const lists = getLists();
  const select = document.getElementById("listDialogSelect");
  select.innerHTML = lists.map(l => `<option value="${esc(l.id)}">${esc(l.name)} (${l.items.length})</option>`).join("");
  LBSelect.refresh(select);
  document.getElementById("listDialogSelectLabel").hidden = lists.length === 0;
  const nameInput = document.getElementById("listDialogName");
  nameInput.value = "";
  document.getElementById("listDialogCount").textContent =
    `${pendingListItems.length} issue${pendingListItems.length === 1 ? "" : "s"} selected.`;
  listDialogTrigger = document.activeElement;
  cancelClose(listDialogEl);
  listDialogEl.hidden = false;
  originFrom(listDialogEl.querySelector(".list-dialog-box"), listDialogTrigger, "50% 50%");
  pushOverlay(listDialogEl);
  setTimeout(() => { (lists.length ? select : nameInput).focus(); }, 30);
}
function closeListDialog() {
  if (!listDialogEl || listDialogEl.hidden || listDialogEl.classList.contains("is-closing")) return;
  pendingListItems = [];
  popOverlay(listDialogEl);
  if (listDialogTrigger && document.contains(listDialogTrigger) && listDialogTrigger.focus) listDialogTrigger.focus();
  animateClose(listDialogEl, () => { listDialogEl.hidden = true; });
}

// ---------- Read toggle on a row ----------
function handleReadToggle(btn) {
  const series = btn.getAttribute("data-series");
  const issue = btn.getAttribute("data-issue");
  if (!series || issue == null) return;
  const nowRead = !isIssueRead(series, issue);
  setIssueRead(series, issue, nowRead);
  const row = btn.closest(".issue-row");
  if (row) {
    row.classList.toggle("is-read", nowRead);
    const flag = row.querySelector(".read-flag");
    if (flag) flag.hidden = !nowRead;
  }
  const tile = btn.closest(".issue-tile");
  if (tile) tile.classList.toggle("is-read", nowRead);
  btn.classList.toggle("checked", nowRead);
  btn.setAttribute("aria-pressed", String(nowRead));
  btn.setAttribute("aria-label", `Mark ${series} #${issue} as ${nowRead ? "unread" : "read"}`);
  btn.title = nowRead ? "Mark as unread" : "Mark as read";
}

// Keep any visible list row in step when read state changes in the dialog.
function syncVisibleRowRead(series, issue, nowRead) {
  document.querySelectorAll(".read-toggle").forEach(btn => {
    if (btn.getAttribute("data-series") !== series || String(btn.getAttribute("data-issue")) !== String(issue)) return;
    const row = btn.closest(".issue-row");
    if (row) {
      row.classList.toggle("is-read", nowRead);
      const flag = row.querySelector(".read-flag");
      if (flag) flag.hidden = !nowRead;
    }
    const tile = btn.closest(".issue-tile");
    if (tile) tile.classList.toggle("is-read", nowRead);
    btn.classList.toggle("checked", nowRead);
    btn.setAttribute("aria-pressed", String(nowRead));
    btn.setAttribute("aria-label", `Mark ${series} #${issue} as ${nowRead ? "unread" : "read"}`);
    btn.title = nowRead ? "Mark as unread" : "Mark as read";
  });
}

// ---------- Progress UI hooks ----------
let currentProgressEls = null;
let currentSeriesProgress = null;
function refreshProgressUI() {
  if (currentProgressEls) {
    const { items, fillEl, labelEl } = currentProgressEls;
    const total = items.length;
    const done = readCountFor(items);
    const pct = total ? Math.round((done / total) * 100) : 0;
    if (fillEl) fillEl.style.width = pct + "%";
    if (labelEl) labelEl.textContent = `${done}/${num(total)} read`;
  }
  if (currentSeriesProgress) {
    const { items, fillEl, labelEl } = currentSeriesProgress;
    const total = items.length;
    const done = readCountFor(items);
    const pct = total ? Math.round((done / total) * 100) : 0;
    if (fillEl) fillEl.style.width = pct + "%";
    if (labelEl) labelEl.textContent = `${num(done)} of ${num(total)} read`;
  }
}

// ---------- Issue modal ----------
let modalList = [];
let modalIndex = -1;
let modalReturnPath = "/";
let modalBaseSeries = null;
let modalRandomMode = false;
let modalTrigger = null;

// The URL must always name the issue on screen. Inside a series page a
// same-series issue keeps the /series/<slug>/<issue> deep link; any other
// issue (global Prev/Next, random pick) uses the /all/<slug>/<issue> link.
function modalPathFor(item) {
  if (modalBaseSeries && item.series === modalBaseSeries) {
    return buildPath("series", { seriesName: item.series, issue: item.i });
  }
  return "/all/" + slugify(item.series) + "/" + encodeURIComponent(item.i);
}
function openModalAt(list, idx, baseSeries, opts) {
  if (!list || !list[idx]) return;
  modalList = list;
  modalIndex = idx;
  modalBaseSeries = (baseSeries && list[idx] && list[idx].series === baseSeries) ? baseSeries : null;
  modalRandomMode = false;
  cancelClose(modalOverlay);
  if (modalOverlay.hidden) {
    modalTrigger = document.activeElement;
    modalOverlay.hidden = false;
    originFrom(issueDialog, modalTrigger, "50% 0");
    pushOverlay(modalOverlay);
  }
  renderModal();
  if (!opts || !opts.skipPush) {
    history.pushState(null, "", modalPathFor(modalList[modalIndex]) + window.location.search);
  }
  setTimeout(() => { if (modalClose) modalClose.focus(); }, 30);
}
function renderModal() {
  const item = modalList[modalIndex];
  if (!item) return;
  const enr = enrichmentFor(item);
  modalSeries.textContent = item.series;
  modalTitle.textContent = "#" + item.i;

  if (enr && enr.s) {
    modalSummary.hidden = false;
    modalSummary.innerHTML = `<p>${esc(enr.s)}</p>`;
  } else {
    modalSummary.hidden = true;
    modalSummary.innerHTML = "";
  }

  const metaRows = [];
  if (enr && enr.w) metaRows.push(`<div><dt>Writer</dt><dd>${esc(enr.w)}</dd></div>`);
  metaRows.push(`<div><dt>Cover date</dt><dd>${esc(item.d)}</dd></div>`);
  if (item.sy) metaRows.push(`<div><dt>Story year</dt><dd>${esc(item.sy)}</dd></div>`);
  metaRows.push(`<div><dt>Era</dt><dd>${esc(eraLabel(item.v))}</dd></div>`);
  metaRows.push(`<div><dt>Importance</dt><dd>${esc(item.imp)}</dd></div>`);
  metaRows.push(`<div><dt>Series</dt><dd><a class="text-link" href="${buildPath("series", { seriesName: item.series })}" data-link>${esc(item.series)}</a></dd></div>`);
  modalMetaGrid.innerHTML = metaRows.join("");
  const tags = tagList(item.tags);
  modalTags.hidden = !tags.length;
  modalTags.innerHTML = tags.length ? tags.map(tagPillHTML).join("") : "";

  const readNow = isIssueRead(item.series, item.i);
  modalRead.textContent = readNow ? "Read \u2713" : "Mark as read";
  modalRead.setAttribute("aria-pressed", String(readNow));
  modalRead.classList.toggle("is-read", readNow);
  modalRead.setAttribute("aria-label", readNow ? `Read: ${item.series} #${item.i}, click to mark unread` : `Mark as read: ${item.series} #${item.i}`);
  modalAddList.setAttribute("aria-label", `Add to list: ${item.series} #${item.i}`);
  modalSeriesLink.href = buildPath("series", { seriesName: item.series });
  modalRandom.hidden = !modalRandomMode;
  modalPrev.disabled = false;
  modalNext.disabled = false;
  refreshNeighbourButtons(item);

  const path = modalPathFor(item);
  const description = (enr && enr.s)
    ? enr.s
    : `${item.series} #${item.i}, cover date ${item.d}. Part of The Long Box comic reading guide and Marvel reading order.`;
  if (typeof LongBoxSEO !== "undefined") {
    const seriesMeta = SERIES_META[item.series];
    LongBoxSEO.apply({
      title: LongBoxSEO.issueTitle(item),
      description,
      path,
      type: "article",
      schema: LongBoxSEO.issueSchema(item, seriesMeta ? seriesMeta.slug : ""),
    });
  }
}
function closeModalToBase() {
  if (modalOverlay.hidden || modalOverlay.classList.contains("is-closing")) return;
  modalRandomMode = false;
  popOverlay(modalOverlay);
  history.replaceState(null, "", modalReturnPath + window.location.search);
  if (typeof LongBoxSEO !== "undefined") LongBoxSEO.apply(currentBaseMeta);
  if (modalTrigger && document.contains(modalTrigger) && typeof modalTrigger.focus === "function") modalTrigger.focus();
  else if (pageArea && pageArea.focus) pageArea.focus({ preventScroll: true });
  animateClose(modalOverlay, () => { modalOverlay.hidden = true; });
}

// ---------- Previous / Next along the full reading order ----------
// Neighbours come from the same data door as every page. One window of
// years is enough for a neighbour, and the file cache means no fetch repeats.
const NEIGHBOUR_CACHE = new Map();
function neighbourListFor(item) {
  const key = item.y;
  if (!NEIGHBOUR_CACHE.has(key)) {
    NEIGHBOUR_CACHE.set(key, LongBoxData.getIssues(item.y - 1, item.y + 1)
      .then(list => list.sort(byCoverDate)));
  }
  return NEIGHBOUR_CACHE.get(key);
}
let neighbourCheck = 0;
function refreshNeighbourButtons(item) {
  const token = ++neighbourCheck;
  neighbourListFor(item).then(list => {
    if (token !== neighbourCheck) return;
    const current = modalList[modalIndex];
    if (!current || current.series !== item.series || String(current.i) !== String(item.i)) return;
    const idx = list.findIndex(it => it.series === item.series && String(it.i) === String(item.i));
    modalPrev.disabled = idx <= 0;
    modalNext.disabled = idx < 0 || idx >= list.length - 1;
  }).catch(() => { modalPrev.disabled = false; modalNext.disabled = false; });
}
function stepModal(delta) {
  const current = modalList[modalIndex];
  if (!current) return;
  modalPrev.disabled = true;
  modalNext.disabled = true;
  neighbourListFor(current).then(list => {
    const idx = list.findIndex(it => it.series === current.series && String(it.i) === String(current.i));
    const target = idx >= 0 ? list[idx + delta] : null;
    if (!target) { refreshNeighbourButtons(current); return; }
    modalList = [target];
    modalIndex = 0;
    if (modalBaseSeries && target.series !== modalBaseSeries) modalBaseSeries = null;
    renderModal();
    history.replaceState(null, "", modalPathFor(target) + window.location.search);
    if (modalRandomMode) modalRandom.hidden = false;
  }).catch(() => refreshNeighbourButtons(current));
}

// ---------- Random pick ----------
function randomCandidateList() {
  const params = new URLSearchParams(window.location.search);
  const state = readStateFromParams(params);
  const filtered = state.q || state.imp.length || state.era.length ||
    state.year !== "all" || state.from || state.to || state.series || state.event ||
    (state.writer && state.writer !== "all");
  if (filtered) {
    return loadAllIssues().then(items => {
      const list = applyFiltersAndSort(items, state);
      return list.length ? list : items;
    });
  }
  if (ALL_CACHE.issues) return Promise.resolve(ALL_CACHE.issues);
  // No filter and no full list loaded: pick a weighted era file, then one
  // issue from it. That keeps the header button cheap on a series page.
  const buckets = MANIFEST.buckets.filter(b => b.count > 0);
  let roll = Math.random() * MANIFEST.issueCount;
  let chosen = buckets[buckets.length - 1];
  for (const bucket of buckets) {
    if (roll < bucket.count) { chosen = bucket; break; }
    roll -= bucket.count;
  }
  return LongBoxData.getIssues(chosen.from, chosen.to);
}
function openRandomIssue() {
  if (randomBtn) randomBtn.disabled = true;
  randomCandidateList().then(list => {
    if (!list.length) return;
    const pick = list[Math.floor(Math.random() * list.length)];
    navigate(issuePageHref(pick));
  }).catch(err => console.error(err)).then(() => {
    if (randomBtn) randomBtn.disabled = false;
  });
}

// ---------- Pager ----------
function renderPager(host, page, totalPages, onGo, label) {
  if (!host) return;
  if (totalPages <= 1) { host.innerHTML = ""; return; }
  const pages = [];
  const add = (n) => { if (n >= 1 && n <= totalPages && !pages.includes(n)) pages.push(n); };
  add(1); add(page - 1); add(page); add(page + 1); add(totalPages);
  pages.sort((a, b) => a - b);
  let nums = "";
  let prev = 0;
  pages.forEach(n => {
    if (n - prev > 1) nums += `<span class="page-gap" aria-hidden="true">&hellip;</span>`;
    nums += `<button class="page-btn" type="button" data-page="${n}"${n === page ? ` aria-current="page" aria-label="Page ${n}, current page"` : ` aria-label="Page ${n}"`}>${n}</button>`;
    prev = n;
  });
  host.innerHTML = `<nav class="pager" aria-label="${esc(label || "Pagination")}">
    <button class="page-btn" type="button" data-page="${page - 1}"${page <= 1 ? " disabled" : ""} aria-label="Prev page">&larr; Prev</button>
    ${nums}
    <button class="page-btn" type="button" data-page="${page + 1}"${page >= totalPages ? " disabled" : ""} aria-label="Next page">Next &rarr;</button>
    <span class="page-jump"><label for="pageJumpInput">Page</label><input id="pageJumpInput" type="number" min="1" max="${totalPages}" value="${page}" inputmode="numeric"><button class="page-btn" type="button" id="pageJumpBtn">Go</button></span>
  </nav>`;
  host.querySelectorAll("button[data-page]").forEach(btn => btn.addEventListener("click", () => {
    if (btn.disabled) return;
    const n = Number(btn.getAttribute("data-page"));
    if (n >= 1 && n <= totalPages && n !== page) onGo(n);
  }));
  const jumpInput = host.querySelector("#pageJumpInput");
  const jump = () => {
    const n = parseInt(jumpInput.value, 10);
    if (!isNaN(n)) onGo(Math.min(totalPages, Math.max(1, n)));
  };
  host.querySelector("#pageJumpBtn").addEventListener("click", jump);
  jumpInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); jump(); } });
}

// ---------- Custom select dropdown ----------
// Every <select class="field-select"> keeps its native element as the real
// control (value, change event, form semantics). A styled button and listbox
// sit on top so the visible menu matches the theme in both editions.
const LBSelect = (function () {
  let seq = 0;
  function labelFor(select) {
    if (select.getAttribute("aria-label")) return select.getAttribute("aria-label");
    if (select.id) {
      const lab = document.querySelector(`label[for="${select.id}"]`);
      if (lab) return lab.textContent.trim();
    }
    const wrapLabel = select.closest("label");
    if (wrapLabel) {
      const fl = wrapLabel.querySelector(".field-label");
      return (fl ? fl.textContent : wrapLabel.textContent).trim();
    }
    return "";
  }
  function enhance(select) {
    if (!select || select.dataset.lbSelect === "1") return;
    select.dataset.lbSelect = "1";
    const id = "lbs-" + (++seq);
    const wrap = document.createElement("div");
    wrap.className = "lb-select";
    select.parentNode.insertBefore(wrap, select);
    wrap.appendChild(select);
    select.classList.add("lb-select-native");
    select.setAttribute("tabindex", "-1");
    select.setAttribute("aria-hidden", "true");

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lb-select-btn";
    btn.id = id + "-btn";
    btn.setAttribute("aria-haspopup", "listbox");
    btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("aria-controls", id + "-list");
    const name = labelFor(select);
    if (name) btn.setAttribute("aria-label", name);
    btn.innerHTML = `<span class="lb-select-value"></span><svg class="lb-select-chev" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    const menu = document.createElement("ul");
    menu.className = "lb-menu";
    menu.id = id + "-list";
    menu.setAttribute("role", "listbox");
    menu.setAttribute("aria-label", name || "Options");
    menu.hidden = true;
    wrap.appendChild(btn);
    wrap.appendChild(menu);

    let menuOpen = false;
    let active = -1;
    let typeBuf = "";
    let typeTimer = null;

    function opts() {
      return Array.from(select.options).map(o => ({ value: o.value, label: o.textContent, disabled: o.disabled }));
    }
    function renderMenu() {
      const list = opts();
      menu.innerHTML = list.map((o, i) => `<li class="lb-option${i === select.selectedIndex ? " is-selected" : ""}${i === active ? " is-active" : ""}" role="option" id="${id}-opt-${i}" aria-selected="${i === select.selectedIndex}" data-i="${i}">${esc(o.label)}</li>`).join("");
      if (active >= 0) btn.setAttribute("aria-activedescendant", id + "-opt-" + active);
      else btn.removeAttribute("aria-activedescendant");
      const activeEl = menu.querySelector(".lb-option.is-active");
      if (activeEl && activeEl.scrollIntoView) activeEl.scrollIntoView({ block: "nearest" });
    }
    function positionMenu() {
      menu.classList.remove("is-up");
      const rect = btn.getBoundingClientRect();
      const needed = Math.min(menu.scrollHeight || 0, 300);
      if (window.innerHeight - rect.bottom < needed + 8 && rect.top > needed + 8) menu.classList.add("is-up");
    }
    function sync() {
      const o = select.options[select.selectedIndex];
      btn.querySelector(".lb-select-value").textContent = o ? o.textContent : "";
      if (name) btn.setAttribute("aria-label", o ? `${name}: ${o.textContent}` : name);
      btn.disabled = !!select.disabled;
      wrap.classList.toggle("is-disabled", !!select.disabled);
      if (menuOpen) renderMenu();
    }
    function openMenu() {
      if (menuOpen || select.disabled) return;
      if (!select.options.length) return;
      document.querySelectorAll(".lb-select.is-open").forEach(el => { if (el !== wrap && el._lbClose) el._lbClose(); });
      clearTimeout(wrap._lbTimer);
      wrap.classList.remove("is-closing");
      menuOpen = true;
      active = Math.max(0, select.selectedIndex);
      menu.hidden = false;
      renderMenu();
      positionMenu();
      originFrom(menu, btn, menu.classList.contains("is-up") ? "50% 100%" : "50% 0");
      wrap.classList.add("is-open");
      btn.setAttribute("aria-expanded", "true");
    }
    function closeMenu(refocus) {
      if (!menuOpen) return;
      menuOpen = false;
      wrap.classList.remove("is-open");
      btn.setAttribute("aria-expanded", "false");
      btn.removeAttribute("aria-activedescendant");
      if (refocus) btn.focus();
      if (prefersReducedMotion()) {
        wrap.classList.remove("is-closing");
        menu.hidden = true;
        return;
      }
      wrap.classList.add("is-closing");
      clearTimeout(wrap._lbTimer);
      wrap._lbTimer = setTimeout(() => {
        if (!menuOpen) { menu.hidden = true; wrap.classList.remove("is-closing"); }
      }, 125);
    }
    wrap._lbClose = () => closeMenu(false);
    wrap._lbRefresh = sync;
    function choose(i) {
      const list = opts();
      if (i < 0 || i >= list.length) return;
      const changed = select.selectedIndex !== i;
      select.selectedIndex = i;
      closeMenu(true);
      if (changed) select.dispatchEvent(new Event("change", { bubbles: true }));
      sync();
    }
    function move(delta) {
      const list = opts();
      if (!list.length) return;
      active = (active + delta + list.length) % list.length;
      renderMenu();
    }
    function typeAhead(ch) {
      typeBuf += ch.toLowerCase();
      clearTimeout(typeTimer);
      typeTimer = setTimeout(() => { typeBuf = ""; }, 700);
      const list = opts();
      const start = menuOpen ? Math.max(0, active) : Math.max(0, select.selectedIndex);
      for (let n = 0; n < list.length; n++) {
        const idx = (start + n) % list.length;
        if (list[idx].label.toLowerCase().startsWith(typeBuf)) {
          if (menuOpen) { active = idx; renderMenu(); }
          else choose(idx);
          return;
        }
      }
    }
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      if (menuOpen) closeMenu(true); else openMenu();
    });
    btn.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!menuOpen) { openMenu(); return; }
        move(e.key === "ArrowDown" ? 1 : -1);
      } else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (menuOpen) choose(active); else openMenu();
      } else if (e.key === "Escape") {
        if (menuOpen) { e.preventDefault(); e.stopPropagation(); closeMenu(true); }
      } else if (e.key === "Tab") {
        if (menuOpen) closeMenu(false);
      } else if (e.key === "Home" && menuOpen) {
        e.preventDefault(); active = 0; renderMenu();
      } else if (e.key === "End" && menuOpen) {
        e.preventDefault(); active = opts().length - 1; renderMenu();
      } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        typeAhead(e.key);
      }
    });
    menu.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const opt = e.target.closest(".lb-option");
      if (opt) choose(Number(opt.getAttribute("data-i")));
    });
    menu.addEventListener("mousemove", (e) => {
      const opt = e.target.closest(".lb-option");
      if (!opt) return;
      const i = Number(opt.getAttribute("data-i"));
      if (i !== active) { active = i; renderMenu(); }
    });
    select.addEventListener("change", sync);
    document.addEventListener("pointerdown", (e) => {
      if (menuOpen && !wrap.contains(e.target)) closeMenu(false);
    });
    wrap.addEventListener("focusout", (e) => {
      if (menuOpen && !wrap.contains(e.relatedTarget)) closeMenu(false);
    });
    window.addEventListener("resize", () => { if (menuOpen) closeMenu(false); });
    sync();
  }
  function refresh(select) {
    if (!select) return;
    const wrap = select.closest(".lb-select");
    if (wrap && wrap._lbRefresh) wrap._lbRefresh();
  }
  return { enhance, refresh };
})();

// ---------- Filter state ----------
function parseMulti(param) {
  return param ? param.split(",").filter(Boolean) : [];
}
function readStateFromParams(params) {
  return {
    sort: params.get("sort") === "desc" ? "desc" : "asc",
    imp: parseMulti(params.get("imp")),
    era: parseMulti(params.get("era")),
    year: params.get("year") || "all",
    from: params.get("from") || "",
    to: params.get("to") || "",
    writer: params.get("writer") || "all",
    series: params.get("series") || "",
    event: params.get("event") || "",
    q: params.get("q") || "",
  };
}
function writeFiltersToURL(state) {
  const url = new URL(window.location.href);
  const setOrDel = (k, v) => {
    const empty = v === null || v === undefined || v === "" || v === "all" || v === "asc" || (Array.isArray(v) && v.length === 0);
    if (empty) url.searchParams.delete(k);
    else url.searchParams.set(k, Array.isArray(v) ? v.join(",") : v);
  };
  setOrDel("sort", state.sort);
  setOrDel("imp", state.imp);
  setOrDel("era", state.era);
  setOrDel("year", state.year);
  setOrDel("from", state.from);
  setOrDel("to", state.to);
  setOrDel("writer", state.writer);
  setOrDel("series", state.series);
  setOrDel("event", state.event);
  setOrDel("q", state.q);
  url.searchParams.delete("page");
  url.searchParams.delete("focus");
  history.replaceState(null, "", url.pathname + url.search + url.hash);
}

// Event names exist only as tag values ("Tie In: Civil War"). Build the
// filter list from those tags, so the choices are exactly what the data has.
const EVENT_NAME_CACHE = new WeakMap();
function normaliseEventName(raw) {
  return String(raw || "")
    .replace(/\[\[|\]\]/g, "")
    .replace(/\s*\((?:Event|EVENT)\)\s*$/i, "")
    .replace(/[\[\]]+/g, "")
    .trim();
}
function eventNamesFor(item) {
  if (EVENT_NAME_CACHE.has(item)) return EVENT_NAME_CACHE.get(item);
  const names = [];
  tagList(item.tags).forEach(tag => {
    const m = tag.match(/^(?:Tie In|Crossover)\s*:\s*(.+)$/i);
    if (!m) return;
    const name = normaliseEventName(m[1]);
    if (name && !names.includes(name)) names.push(name);
  });
  EVENT_NAME_CACHE.set(item, names);
  return names;
}
function eventCountsFor(items) {
  const counts = new Map();
  items.forEach(it => eventNamesFor(it).forEach(name => counts.set(name, (counts.get(name) || 0) + 1)));
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
function matchesFilters(i, state) {
  if (state.imp.length && !state.imp.includes(i.imp)) return false;
  if (state.era.length && !state.era.includes(i.v)) return false;
  if (state.year !== "all" && String(i.y) !== String(state.year)) return false;
  if (state.from && i.y < Number(state.from)) return false;
  if (state.to && i.y > Number(state.to)) return false;
  if (state.series && !i.series.toLowerCase().includes(state.series.trim().toLowerCase())) return false;
  if (state.event) {
    const wanted = state.event.trim().toLowerCase();
    if (wanted && !eventNamesFor(i).some(name => name.toLowerCase().includes(wanted))) return false;
  }
  if (state.writer !== "all" && state.writer) {
    const wanted = state.writer.trim().toLowerCase();
    const enr = enrichmentFor(i);
    if (wanted && (!enr || !splitWriters(enr.w).some(name => name.toLowerCase().includes(wanted)))) return false;
  }
  return true;
}
function applyFiltersAndSort(items, state) {
  if (state.q && state.q.trim()) {
    const results = searchItems(state.q, items);
    const scoreMap = new Map();
    results.forEach(({ r, score }) => scoreMap.set(r.series + "#" + r.i, score));
    const out = items.filter(i => scoreMap.has(i.series + "#" + i.i) && matchesFilters(i, state));
    out.sort((a, b) => {
      const sa = scoreMap.get(a.series + "#" + a.i), sb = scoreMap.get(b.series + "#" + b.i);
      if (sb !== sa) return sb - sa;
      return state.sort === "asc" ? dateKey(a) - dateKey(b) : dateKey(b) - dateKey(a);
    });
    return out;
  }
  const out = items.filter(i => matchesFilters(i, state));
  out.sort((a, b) => state.sort === "asc" ? dateKey(a) - dateKey(b) : dateKey(b) - dateKey(a));
  return out;
}

// ---------- Toolbar, compact filter bar and More filters modal ----------
function normaliseFilterState(raw) {
  const s = { ...raw };
  if (s.year !== "all") { s.from = ""; s.to = ""; }
  else if (s.from && s.to && Number(s.from) > Number(s.to)) { const t = s.from; s.from = s.to; s.to = t; }
  return s;
}
function buildFilterTools(host, items, params, onChange) {
  if (filterDialogEl) {
    const old = filterDialogEl;
    popOverlay(old);
    if (old.parentNode) old.parentNode.removeChild(old);
    filterDialogEl = null;
  }
  let state = normaliseFilterState(readStateFromParams(params));
  const years = Array.from(new Set(items.map(i => i.y))).sort((a, b) => a - b);
  const erasInData = new Set(items.map(i => i.v));
  const eras = eraNames().filter(n => erasInData.has(n));
  const presentImps = new Set(items.map(i => i.imp));
  const imps = IMPORTANCE_ORDER.filter(v => presentImps.has(v));
  const wrap = document.createElement("div");
  wrap.className = "list-tools";
  wrap.innerHTML = `
    <div class="toolbar filter-bar" role="search" aria-label="Filter issues">
      <label class="field filter-sort"><span class="field-label">Sort</span>
        <select id="fSort" class="field-select">
          <option value="asc"${state.sort === "asc" ? " selected" : ""}>Oldest first</option>
          <option value="desc"${state.sort === "desc" ? " selected" : ""}>Newest first</option>
        </select>
      </label>
      <label class="field toolbar-search"><span class="field-label">Search these issues</span>
        <input id="fQ" class="field-input" type="search" autocomplete="off" placeholder="Series, issue, year, writer, keyword" value="${esc(state.q)}">
      </label>
      <div class="imp-filter" role="group" aria-label="Importance">
        <span class="filter-inline-label">Importance</span>
        <div class="imp-chips">
          ${imps.map(v => `<button class="imp-chip" type="button" data-imp="${esc(v)}" aria-pressed="${state.imp.includes(v)}">${esc(v)}</button>`).join("")}
        </div>
      </div>
      <button class="btn btn-ghost more-filters-btn" id="moreFiltersBtn" type="button" aria-haspopup="dialog" aria-controls="filterDialog">More filters<span class="more-filters-count" id="moreFiltersCount" hidden></span></button>
      <div class="tb-progress"><span class="progress-track" aria-hidden="true"><i id="tbProgressFill"></i></span><span id="tbProgressLabel"></span></div>
    </div>
    <div class="active-filters-bar"><div class="active-filters" id="activeFilters" aria-live="polite"></div></div>`;
  host.appendChild(wrap);
  const importanceRow = wrap.querySelector(".imp-chips");

  filterDialogEl = document.createElement("div");
  filterDialogEl.className = "filter-dialog";
  filterDialogEl.id = "filterDialog";
  filterDialogEl.hidden = true;
  filterDialogEl.innerHTML = `
    <div class="filter-dialog-box" role="dialog" aria-modal="true" aria-labelledby="filterDialogTitle" tabindex="-1">
      <button class="icon-btn dialog-close" id="filterDialogClose" type="button" aria-label="Close filters">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
      </button>
      <p class="dialog-kicker">Narrow the reading order</p>
      <h2 id="filterDialogTitle">More filters</h2>
      <p class="filter-dialog-lede">Pick an era, a year range, a writer, a series or an event. Results update as you choose.</p>
      <div class="filter-grid filter-grid--modal">
        <fieldset class="filter-group filter-group--era"><legend>Era</legend><div class="check-list">
          ${eras.map(v => `<label class="check-row"><input type="checkbox" value="${esc(v)}" data-era${state.era.includes(v) ? " checked" : ""}><span>${esc(eraLabel(v))}</span></label>`).join("")}
        </div></fieldset>
        <div class="filter-col">
          <label class="field"><span class="field-label">Year</span><select id="fYear" class="field-select"><option value="all">All years</option>${years.map(y => `<option value="${y}"${String(state.year) === String(y) ? " selected" : ""}>${y}</option>`).join("")}</select></label>
          <div class="filter-range">
            <label class="field"><span class="field-label">From</span><select id="fFrom" class="field-select"><option value="">Any</option>${years.map(y => `<option value="${y}"${String(state.from) === String(y) ? " selected" : ""}>${y}</option>`).join("")}</select></label>
            <span class="range-sep" aria-hidden="true">to</span>
            <label class="field"><span class="field-label">To</span><select id="fTo" class="field-select"><option value="">Any</option>${years.map(y => `<option value="${y}"${String(state.to) === String(y) ? " selected" : ""}>${y}</option>`).join("")}</select></label>
          </div>
        </div>
        <div class="filter-col filter-col--inputs">
          <label class="field"><span class="field-label">Writer</span><input id="fWriter" class="field-input" type="search" autocomplete="off" placeholder="Part of a writer name" value="${esc(state.writer !== "all" ? state.writer : "")}"></label>
          <label class="field"><span class="field-label">Series</span><input id="fSeries" class="field-input" type="search" autocomplete="off" placeholder="Part of a series name" value="${esc(state.series)}"></label>
          <label class="field"><span class="field-label">Event</span><input id="fEvent" class="field-input" type="search" autocomplete="off" placeholder="Event name" value="${esc(state.event)}"></label>
        </div>
      </div>
      <div class="filter-dialog-actions">
        <button class="btn btn-ghost" id="fClear" type="button">Clear filters</button>
        <button class="btn btn-primary" id="fDone" type="button">Done</button>
      </div>
    </div>`;
  document.body.appendChild(filterDialogEl);
  wrap.querySelectorAll("select.field-select").forEach(LBSelect.enhance);
  filterDialogEl.querySelectorAll("select.field-select").forEach(LBSelect.enhance);
  initExpandSearch(wrap.querySelector("#fQ"), wrap.querySelector(".toolbar-search"));

  let chipDefs = [];
  const activeBox = wrap.querySelector("#activeFilters");
  activeBox.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-chip]");
    if (!btn) return;
    const chip = chipDefs[Number(btn.getAttribute("data-chip"))];
    if (!chip) return;
    clearTextTimers();
    commit(chip.patch);
    syncControls();
  });

  function commit(patch) {
    state = { ...state, ...patch };
    writeFiltersToURL(state);
    updateChips();
    onChange(state);
  }
  function updateMoreCount() {
    const count = state.era.length
      + (state.year !== "all" ? 1 : 0)
      + ((state.from || state.to) ? 1 : 0)
      + ((state.writer !== "all" && state.writer) ? 1 : 0)
      + (state.series ? 1 : 0)
      + (state.event ? 1 : 0);
    const badge = wrap.querySelector("#moreFiltersCount");
    const btn = wrap.querySelector("#moreFiltersBtn");
    if (badge) { badge.hidden = !count; badge.textContent = count ? String(count) : ""; }
    if (btn) btn.classList.toggle("has-active", count > 0);
  }
  function syncControls() {
    wrap.querySelector("#fSort").value = state.sort;
    wrap.querySelectorAll("[data-imp]").forEach(cb => { const on = state.imp.includes(cb.getAttribute("data-imp")); cb.setAttribute("aria-pressed", String(on)); });
    updateFilterPill(importanceRow, true);
    filterDialogEl.querySelectorAll("[data-era]").forEach(cb => { cb.checked = state.era.includes(cb.value); });
    filterDialogEl.querySelector("#fYear").value = state.year;
    filterDialogEl.querySelector("#fFrom").value = state.from;
    filterDialogEl.querySelector("#fTo").value = state.to;
    filterDialogEl.querySelector("#fWriter").value = state.writer !== "all" ? state.writer : "";
    filterDialogEl.querySelector("#fSeries").value = state.series;
    filterDialogEl.querySelector("#fEvent").value = state.event;
    wrap.querySelector("#fQ").value = state.q;
    wrap.querySelectorAll("select.field-select").forEach(LBSelect.refresh);
    filterDialogEl.querySelectorAll("select.field-select").forEach(LBSelect.refresh);
    updateMoreCount();
  }
  function updateChips() {
    const chips = [];
    state.imp.forEach(v => chips.push({ label: "Importance: " + v, patch: { imp: state.imp.filter(x => x !== v) } }));
    state.era.forEach(v => chips.push({ label: "Era: " + eraLabel(v), patch: { era: state.era.filter(x => x !== v) } }));
    if (state.year !== "all") chips.push({ label: "Year: " + state.year, patch: { year: "all" } });
    if (state.from) chips.push({ label: "From: " + state.from, patch: { from: "" } });
    if (state.to) chips.push({ label: "To: " + state.to, patch: { to: "" } });
    if (state.writer !== "all" && state.writer) chips.push({ label: "Writer: " + state.writer, patch: { writer: "all" } });
    if (state.series) chips.push({ label: "Series: " + state.series, patch: { series: "" } });
    if (state.event) chips.push({ label: "Event: " + state.event, patch: { event: "" } });
    if (state.q) chips.push({ label: `Search: "${state.q}"`, patch: { q: "" } });
    if (state.sort === "desc") chips.push({ label: "Sort: newest first", patch: { sort: "asc" } });
    chipDefs = chips;
    activeBox.innerHTML = chips.map((c, i) => `<button class="filter-chip" type="button" data-chip="${i}">${esc(c.label)} <span aria-hidden="true">&times;</span><span class="visually-hidden">Remove filter</span></button>`).join("");
    updateMoreCount();
  }

  // Text inputs debounce while typing, then flush at once on change or close.
  const textTimers = {};
  const pendingText = {};
  function clearTextTimers() {
    Object.keys(textTimers).forEach(k => { clearTimeout(textTimers[k]); textTimers[k] = null; delete pendingText[k]; });
  }
  function normText(key, value) {
    if (key === "q") return value;
    if (key === "writer") return value.trim() || "all";
    return value.trim();
  }
  function flushField(key, value) {
    if (textTimers[key]) { clearTimeout(textTimers[key]); textTimers[key] = null; }
    delete pendingText[key];
    const norm = normText(key, value);
    if (state[key] === norm) return;
    commit({ [key]: norm });
  }
  function scheduleField(key, value, delay) {
    pendingText[key] = value;
    if (textTimers[key]) clearTimeout(textTimers[key]);
    textTimers[key] = setTimeout(() => { textTimers[key] = null; delete pendingText[key]; commit({ [key]: normText(key, value) }); }, delay);
  }
  function flushPendingText() {
    const patch = {};
    Object.keys(pendingText).forEach(key => { patch[key] = normText(key, pendingText[key]); });
    clearTextTimers();
    if (Object.keys(patch).length) commit(patch);
  }

  wrap.querySelector("#fSort").addEventListener("change", (e) => commit({ sort: e.target.value === "desc" ? "desc" : "asc" }));
  wrap.querySelectorAll("[data-imp]").forEach(btn => btn.addEventListener("click", () => {
    const v = btn.getAttribute("data-imp");
    const wasSelected = state.imp.includes(v);
    const next = wasSelected ? state.imp.filter(x => x !== v) : state.imp.concat([v]);
    if (!wasSelected) importanceRow._lastSelected = btn;
    commit({ imp: next });
    syncControls();
  }));
  filterDialogEl.querySelectorAll("[data-era]").forEach(cb => cb.addEventListener("change", () => {
    commit({ era: Array.from(filterDialogEl.querySelectorAll("[data-era]:checked")).map(x => x.value) });
    syncControls();
  }));
  filterDialogEl.querySelector("#fYear").addEventListener("change", (e) => {
    const y = e.target.value || "all";
    commit({ year: y, from: y !== "all" ? "" : state.from, to: y !== "all" ? "" : state.to });
    syncControls();
  });
  filterDialogEl.querySelector("#fFrom").addEventListener("change", (e) => {
    const from = e.target.value || "";
    let to = state.to;
    if (from && to && Number(from) > Number(to)) to = from;
    commit({ from, to, year: "all" });
    syncControls();
  });
  filterDialogEl.querySelector("#fTo").addEventListener("change", (e) => {
    const to = e.target.value || "";
    let from = state.from;
    if (to && from && Number(to) < Number(from)) from = to;
    commit({ from, to, year: "all" });
    syncControls();
  });
  wrap.querySelector("#fQ").addEventListener("input", (e) => scheduleField("q", e.target.value, 220));
  wrap.querySelector("#fQ").addEventListener("change", (e) => flushField("q", e.target.value));
  filterDialogEl.querySelector("#fWriter").addEventListener("input", (e) => scheduleField("writer", e.target.value, 260));
  filterDialogEl.querySelector("#fWriter").addEventListener("change", (e) => flushField("writer", e.target.value));
  filterDialogEl.querySelector("#fSeries").addEventListener("input", (e) => scheduleField("series", e.target.value, 260));
  filterDialogEl.querySelector("#fSeries").addEventListener("change", (e) => flushField("series", e.target.value));
  filterDialogEl.querySelector("#fEvent").addEventListener("input", (e) => scheduleField("event", e.target.value, 300));
  filterDialogEl.querySelector("#fEvent").addEventListener("change", (e) => flushField("event", e.target.value));
  filterDialogEl.querySelector("#fClear").addEventListener("click", () => {
    clearTextTimers();
    state = { sort: state.sort, imp: [], era: [], year: "all", from: "", to: "", writer: "all", series: "", event: "", q: "" };
    writeFiltersToURL(state);
    syncControls();
    updateChips();
    onChange(state);
  });

  let filterTrigger = null;
  function openFilterDialog() {
    if (!filterDialogEl) return;
    filterTrigger = wrap.querySelector("#moreFiltersBtn") || document.activeElement;
    cancelClose(filterDialogEl);
    filterDialogEl.hidden = false;
    originFrom(filterDialogEl.querySelector(".filter-dialog-box"), filterTrigger, "50% 0");
    pushOverlay(filterDialogEl);
    syncControls();
    setTimeout(() => {
      const first = filterDialogEl.querySelector(".lb-select-btn") || filterDialogEl.querySelector("input, button");
      if (first && filterDialogEl && !filterDialogEl.hidden) first.focus();
    }, 40);
  }
  function closeFilterDialog() {
    if (!filterDialogEl || filterDialogEl.hidden || filterDialogEl.classList.contains("is-closing")) return;
    filterDialogEl.querySelectorAll(".lb-select.is-open").forEach(el => { if (el._lbClose) el._lbClose(); });
    flushPendingText();
    popOverlay(filterDialogEl);
    if (filterTrigger && document.contains(filterTrigger) && filterTrigger.focus) filterTrigger.focus();
    animateClose(filterDialogEl, () => { if (filterDialogEl) filterDialogEl.hidden = true; });
  }
  wrap.querySelector("#moreFiltersBtn").addEventListener("click", openFilterDialog);
  filterDialogEl.querySelector("#filterDialogClose").addEventListener("click", closeFilterDialog);
  filterDialogEl.querySelector("#fDone").addEventListener("click", closeFilterDialog);
  filterDialogEl.addEventListener("click", (e) => { if (e.target === filterDialogEl) closeFilterDialog(); });
  filterDialogEl._lbClose = closeFilterDialog;

  function setProgress(filtered) {
    currentProgressEls = {
      items: filtered,
      fillEl: wrap.querySelector("#tbProgressFill"),
      labelEl: wrap.querySelector("#tbProgressLabel"),
    };
    refreshProgressUI();
  }

  updateChips();
  syncControls();
  return { wrap, setProgress, closeDialog: closeFilterDialog };
}

// ---------- Issue rows + paged issue browser ----------
const CHECK_SVG = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 12.5L9.5 18L20 6" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function issueRowHTML(item, idx, showSeries, href) {
  const key = issueKey(item.series, item.i);
  const isRead = !!getRead()[key];
  const enr = enrichmentFor(item);
  const writer = enr && enr.w ? enr.w : "";
  const summary = enr && enr.s ? enr.s : "";
  const tags = tagList(item.tags);
  const ariaTitle = `${item.series} #${item.i}`;
  return `<article class="issue-row${isRead ? " is-read" : ""}" data-idx="${idx}">
    <div class="issue-rail"><span class="issue-year">${esc(item.y)}</span><span class="issue-month">${esc(monthShort(item.d))}</span></div>
    <div class="issue-main">
      <h3 class="issue-title"><a class="issue-link" href="${href}" data-link aria-label="${esc(ariaTitle)}">${showSeries ? `<span class="issue-series">${esc(item.series)}</span> ` : ""}<span class="issue-num">#${esc(item.i)}</span></a></h3>
      ${summary ? `<p class="issue-summary">${esc(summary)}</p>` : ""}
      <div class="issue-meta">
        ${showSeries ? `<span>${esc(item.d)}</span><span>${esc(eraLabel(item.v))}</span>` : `<span>${esc(item.d)}</span>`}
        ${item.sy ? `<span>Story yr ${esc(item.sy)}</span>` : ""}
        ${writer ? `<span class="issue-writer">${esc(writer)}</span>` : ""}
        ${tags.map(t => `<span class="issue-tag">${esc(t)}</span>`).join("")}
        <span class="read-flag"${isRead ? "" : " hidden"}>Read</span>
      </div>
    </div>
    <div class="issue-side">
      <span class="imp-tag ${impClass(item.imp)}">${esc(item.imp)}</span>
      <button class="icon-action list-add" type="button" aria-label="Add ${esc(item.series)} #${esc(item.i)} to a list" title="Add to a list">+</button>
      <button class="icon-action read-toggle${isRead ? " checked" : ""}" type="button" aria-pressed="${isRead}" aria-label="Mark ${esc(item.series)} #${esc(item.i)} as ${isRead ? "unread" : "read"}" title="${isRead ? "Mark as unread" : "Mark as read"}" data-series="${esc(item.series)}" data-issue="${esc(item.i)}">${CHECK_SVG}</button>
    </div>
  </article>`;
}

// Grid tile used on the series page: cover, Fraunces issue numeral, one meta
// line and a two-line story line. The whole tile is one link to the issue.
const GRID_COVER_SIZES = "(max-width: 640px) 46vw, (max-width: 1024px) 30vw, 132px";
function issueTileHTML(item, idx, href, showSeries) {
  const key = issueKey(item.series, item.i);
  const isRead = !!getRead()[key];
  const enr = enrichmentFor(item);
  const story = ((enr && enr.s) || item.s || "").trim();
  const metaBits = [item.d];
  if (item.sy) metaBits.push("Story " + item.sy);
  const ariaTitle = `${item.series} #${item.i}`;
  return `<article class="issue-tile${isRead ? " is-read" : ""}" data-idx="${idx}">
    <a class="issue-tile-link" href="${href}" data-link aria-label="${esc(ariaTitle)}${item.d ? ", " + esc(item.d) : ""}">
      <span class="issue-tile-cover" aria-hidden="true">${miniCoverHTML(item.series, { issue: item.i, year: item.y, coverSizes: GRID_COVER_SIZES })}</span>
      <span class="issue-tile-caption">
        ${showSeries ? `<span class="issue-tile-series">${esc(item.series)}</span>` : ""}
        <span class="issue-tile-num">#${esc(item.i)}</span>
        <span class="issue-tile-meta">${esc(metaBits.join(" \u00b7 "))}</span>
        ${story ? `<span class="issue-tile-title">${esc(story)}</span>` : ""}
      </span>
    </a>
    <div class="issue-tile-actions">
      <button class="icon-action list-add" type="button" aria-label="Add ${esc(item.series)} #${esc(item.i)} to a list" title="Add to a list">+</button>
      <button class="icon-action read-toggle${isRead ? " checked" : ""}" type="button" aria-pressed="${isRead}" aria-label="Mark ${esc(item.series)} #${esc(item.i)} as ${isRead ? "unread" : "read"}" title="${isRead ? "Mark as unread" : "Mark as read"}" data-series="${esc(item.series)}" data-issue="${esc(item.i)}">${CHECK_SVG}</button>
    </div>
  </article>`;
}

// Mounts the toolbar, filter panel, paged list and pager into host.
// opts: { items, params, showSeries, baseSeries, returnPath, deepFind, focusSearch, modalIssue }
function mountIssueBrowser(host, opts) {
  const view = {
    items: opts.items,
    state: readStateFromParams(opts.params),
    page: Math.max(1, parseInt(opts.params.get("page"), 10) || 1),
    filtered: [],
    yearCounts: new Map(),
    showSeries: !!opts.showSeries,
    issueGrid: !!opts.issueGrid,
    baseSeries: opts.baseSeries || null,
    returnPath: opts.returnPath || "/all",
  };
  modalReturnPath = view.returnPath;
  const tools = buildFilterTools(host, opts.items, opts.params, (newState) => {
    view.state = newState;
    view.page = 1;
    applyView();
    drawBrowser();
  });
  const listHost = document.createElement("div");
  listHost.className = "issue-browser";
  host.appendChild(listHost);

  function applyView() {
    view.filtered = applyFiltersAndSort(view.items, view.state);
    const pages = Math.max(1, Math.ceil(view.filtered.length / PAGE_SIZE));
    if (view.page > pages) view.page = pages;
    if (view.page < 1) view.page = 1;
    view.yearCounts = new Map();
    view.filtered.forEach(it => view.yearCounts.set(it.y, (view.yearCounts.get(it.y) || 0) + 1));
    tools.setProgress(view.filtered);
  }
  function linkFor(item) {
    if (view.baseSeries && item.series === view.baseSeries) {
      return "/series/" + slugify(item.series) + "/" + encodeURIComponent(item.i);
    }
    return "/all/" + slugify(item.series) + "/" + encodeURIComponent(item.i);
  }
  function goPage(n) {
    const pages = Math.max(1, Math.ceil(view.filtered.length / PAGE_SIZE));
    view.page = Math.min(pages, Math.max(1, n));
    const url = new URL(window.location.href);
    if (view.page > 1) url.searchParams.set("page", String(view.page));
    else url.searchParams.delete("page");
    history.replaceState(null, "", url.pathname + url.search + url.hash);
    drawBrowser();
    focusResultsTop();
  }
  function focusResultsTop() {
    const top = listHost.getBoundingClientRect().top + window.scrollY - 84;
    window.scrollTo({ top: Math.max(0, top), behavior: prefersReducedMotion() ? "auto" : "smooth" });
    const countEl = listHost.querySelector("#resultsCount");
    if (countEl) countEl.focus({ preventScroll: true });
  }
  function drawBrowser() {
    const total = view.filtered.length;
    if (!total) {
      listHost.innerHTML = `<p class="result-count" role="status" id="resultsCount" tabindex="-1">0 issues match these filters.</p><p class="empty-msg">No issues match these filters. Clear one filter and try again.</p>`;
      return;
    }
    const pages = Math.ceil(total / PAGE_SIZE);
    const start = (view.page - 1) * PAGE_SIZE;
    const visible = view.filtered.slice(start, start + PAGE_SIZE);
    let html = `<h2 class="visually-hidden">Issues</h2>`;
    html += `<p class="result-count" role="status" id="resultsCount" tabindex="-1">Showing ${num(start + 1)}\u2013${num(Math.min(start + PAGE_SIZE, total))} of ${num(total)} issue${total === 1 ? "" : "s"}${pages > 1 ? ` \u00b7 page ${view.page} of ${pages}` : ""}.</p>`;
    if (view.issueGrid) {
      // Series page: one continuous cover grid per year.
      html += `<div class="issue-list issue-list--grid">`;
      let lastYearG = null;
      let groupOpen = false;
      visible.forEach((item, offset) => {
        const idx = start + offset;
        if (item.y !== lastYearG) {
          if (groupOpen) html += `</div>`;
          const yc = view.yearCounts.get(item.y) || 0;
          html += `<div class="year-divider" id="year-${item.y}"><span class="year-divider-label">${item.y}</span><span class="year-divider-count">${num(yc)} issue${yc === 1 ? "" : "s"}</span></div>`;
          html += `<div class="issue-grid">`;
          lastYearG = item.y;
          groupOpen = true;
        }
        html += issueTileHTML(item, idx, linkFor(item), view.showSeries);
      });
      if (groupOpen) html += `</div>`;
      html += `</div><div class="pager-host" id="issuePager"></div>`;
    } else {
    html += `<div class="issue-list">`;
    let lastYear = null;
    visible.forEach((item, offset) => {
      const idx = start + offset;
      if (item.y !== lastYear) {
        const yc = view.yearCounts.get(item.y) || 0;
        html += `<div class="year-divider" id="year-${item.y}"><span class="year-divider-label">${item.y}</span><span class="year-divider-count">${num(yc)} issue${yc === 1 ? "" : "s"}</span></div>`;
        lastYear = item.y;
      }
      html += issueRowHTML(item, idx, view.showSeries, linkFor(item));
    });
    html += `</div><div class="pager-host" id="issuePager"></div>`;
    }
    listHost.innerHTML = html;
    if (pages > 1) renderPager(listHost.querySelector("#issuePager"), view.page, pages, goPage, "Issue pages");
  }

  // Arrow keys move between tiles of a series grid; Enter opens the issue link.
  if (view.issueGrid) {
    listHost.addEventListener("keydown", (e) => {
      const tileLink = e.target.closest && e.target.closest(".issue-tile-link");
      if (!tileLink) return;
      const tile = tileLink.closest(".issue-tile");
      if (!tile) return;
      const grid = tile.closest(".issue-grid");
      if (!grid) return;
      const scope = tile.closest(".issue-list") || listHost;
      const tiles = Array.from(scope.querySelectorAll(".issue-tile"));
      const pos = tiles.indexOf(tile);
      if (pos < 0) return;
      const cur = tile.getBoundingClientRect();
      const cx = cur.left + cur.width / 2;
      const cy = cur.top + cur.height / 2;
      let best = null;
      let bestScore = Infinity;
      if (e.key === "Home" || e.key === "End") {
        e.preventDefault();
        tiles[e.key === "Home" ? 0 : tiles.length - 1].querySelector(".issue-tile-link").focus();
        return;
      }
      if (!/^(ArrowLeft|ArrowRight|ArrowUp|ArrowDown)$/.test(e.key)) return;
      e.preventDefault();
      tiles.forEach(other => {
        if (other === tile) return;
        const r = other.getBoundingClientRect();
        const ox = r.left + r.width / 2;
        const oy = r.top + r.height / 2;
        let primary = 0, secondary = 0;
        if (e.key === "ArrowRight" && r.left > cur.right - 2 && Math.abs(oy - cy) < cur.height * 0.6) { primary = r.left - cur.right; secondary = Math.abs(oy - cy); }
        else if (e.key === "ArrowLeft" && r.right < cur.left + 2 && Math.abs(oy - cy) < cur.height * 0.6) { primary = cur.left - r.right; secondary = Math.abs(oy - cy); }
        else if (e.key === "ArrowDown" && r.top > cur.bottom - 4) { primary = r.top - cur.bottom; secondary = Math.abs(ox - cx); }
        else if (e.key === "ArrowUp" && r.bottom < cur.top + 4) { primary = cur.top - r.bottom; secondary = Math.abs(ox - cx); }
        else return;
        const score = primary + secondary * 3;
        if (score < bestScore) { bestScore = score; best = other; }
      });
      if (best) best.querySelector(".issue-tile-link").focus();
    });
  }

  listHost.addEventListener("click", (e) => {
    const toggle = e.target.closest(".read-toggle");
    if (toggle) { e.preventDefault(); handleReadToggle(toggle); return; }
    const add = e.target.closest(".list-add");
      if (add) {
        e.preventDefault();
        const row = add.closest(".issue-row, .issue-tile");
        const item = row ? view.filtered[Number(row.getAttribute("data-idx"))] : null;
        if (item) addToListDialog([{ series: item.series, i: item.i }]);
      return;
    }
    const row = e.target.closest(".issue-row");
    if (row && !e.target.closest("a, button")) {
      const link = row.querySelector(".issue-link");
      if (link && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        navigate(link.getAttribute("href"));
      }
    }
  });

  applyView();
  if (opts.deepFind) {
    const idx = view.filtered.findIndex(opts.deepFind);
    if (idx >= 0) {
      view.page = Math.floor(idx / PAGE_SIZE) + 1;
      const url = new URL(window.location.href);
      if (view.page > 1) url.searchParams.set("page", String(view.page));
      else url.searchParams.delete("page");
      history.replaceState(null, "", url.pathname + url.search + url.hash);
      drawBrowser();
      openModalAt(view.filtered, idx, view.baseSeries, { skipPush: true });
    } else {
      drawBrowser();
      if (opts.deepFindMissing) showToast(opts.deepFindMissing);
    }
  } else {
    drawBrowser();
  }
  if (opts.focusSearch) {
    const input = host.querySelector("#fQ");
    if (input) setTimeout(() => input.focus(), 60);
  }
}

// ---------- Command palette (Ctrl/Cmd+K) ----------
let cmdkInput = null;
let cmdkResults = null;
let cmdkEntries = [];
let cmdkActive = 0;
let cmdkTrigger = null;
let cmdkDrawTimer = null;

function initCommandPalette() {
  if (cmdkEl) return;
  const el = document.createElement("div");
  el.className = "cmdk";
  el.id = "cmdk";
  el.innerHTML = `
    <div class="cmdk-box" role="dialog" aria-modal="true" aria-label="Jump to a series or issue">
      <label class="visually-hidden" for="cmdkInput">Jump to a series or issue</label>
      <input class="cmdk-input" id="cmdkInput" type="text" autocomplete="off" spellcheck="false" placeholder="Search series or loaded issues" role="combobox" aria-expanded="true" aria-controls="cmdkResults" aria-autocomplete="list">
      <div class="cmdk-results" id="cmdkResults" role="listbox" aria-label="Matches"></div>
      <p class="cmdk-hint">&uarr; &darr; move &middot; Enter open &middot; Esc close &middot; no issue data is fetched for this search</p>
    </div>`;
  document.body.appendChild(el);
  cmdkEl = el;
  cmdkInput = el.querySelector("#cmdkInput");
  cmdkResults = el.querySelector("#cmdkResults");
  cmdkInput.addEventListener("input", () => {
    clearTimeout(cmdkDrawTimer);
    cmdkDrawTimer = setTimeout(() => drawCommandResults(cmdkInput.value), 60);
  });
  cmdkInput.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); moveCommandActive(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); moveCommandActive(-1); }
    else if (e.key === "Enter") { e.preventDefault(); const entry = cmdkEntries[cmdkActive]; if (entry) chooseCommandEntry(entry); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeCommandBox(); }
  });
  cmdkResults.addEventListener("click", (e) => {
    const row = e.target.closest("[data-index]");
    if (!row) return;
    e.preventDefault();
    e.stopPropagation();
    const entry = cmdkEntries[Number(row.getAttribute("data-index"))];
    if (entry) chooseCommandEntry(entry);
  });
  el.addEventListener("click", (e) => { if (e.target === el) closeCommandBox(); });
}
function toggleCommandBox() {
  if (!cmdkEl) return;
  if (cmdkEl.classList.contains("open")) closeCommandBox();
  else openCommandBox(document.activeElement);
}
function openCommandBox(trigger) {
  if (!cmdkEl) return;
  if (cmdkEl.classList.contains("open")) { cmdkInput.focus(); return; }
  cmdkTrigger = trigger || document.activeElement;
  cancelClose(cmdkEl);
  cmdkEl.classList.add("open");
  pushOverlay(cmdkEl);
  cmdkInput.value = "";
  cmdkActive = 0;
  drawCommandResults("");
  originFrom(cmdkEl.querySelector(".cmdk-box"), cmdkTrigger, "50% 0");
  cmdkInput.focus();
}
function closeCommandBox() {
  if (!cmdkEl || !cmdkEl.classList.contains("open")) return;
  cmdkEl.classList.remove("open");
  popOverlay(cmdkEl);
  if (cmdkTrigger && document.contains(cmdkTrigger) && cmdkTrigger.focus) cmdkTrigger.focus();
  animateClose(cmdkEl, () => {});
}
function drawCommandResults(rawQuery) {
  if (!cmdkResults) return;
  const q = rawQuery.trim();
  const entries = [];
  if (!q) {
    entries.push({ type: "link", label: "All series", meta: `${num(MANIFEST.seriesCount)} titles`, href: "/browse" });
    entries.push({ type: "link", label: "Full reading order", meta: `${num(MANIFEST.issueCount)} issues`, href: "/all" });
    entries.push({ type: "link", label: "Where to start", meta: "Guided entry points", href: "/start" });
    entries.push({ type: "link", label: "Reading paths", meta: "Five routes", href: "/paths" });
    entries.push({ type: "link", label: "Event guides", meta: `${num(LB_META && LB_META.eventCount)} events`, href: "/events" });
    entries.push({ type: "link", label: "Creators", meta: "Credited writers", href: "/creators" });
  } else {
    seriesMatches(q, 6).forEach(s => entries.push({ type: "series", s }));
    if (ALL_CACHE.issues && q.length >= 2) {
      searchItems(q, ALL_CACHE.issues).sort((a, b) => b.score - a.score).slice(0, 6).forEach(({ r }) => {
        const item = ISSUE_LOOKUP.get(r.series + "#" + r.i);
        if (item) entries.push({ type: "issue", item });
      });
    }
    entries.push({ type: "all", q });
  }
  cmdkEntries = entries;
  cmdkActive = entries.length ? Math.min(cmdkActive, entries.length - 1) : 0;
  if (!entries.length) {
    cmdkResults.innerHTML = `<p class="cmdk-empty">No match for &ldquo;${esc(q)}&rdquo;.</p>`;
    cmdkInput.removeAttribute("aria-activedescendant");
    return;
  }
  cmdkResults.innerHTML = entries.map((entry, i) => {
    const active = i === cmdkActive;
    const common = `id="cmdk-opt-${i}" class="cmdk-result${active ? " is-active" : ""}" role="option" aria-selected="${active}" data-index="${i}" tabindex="-1"`;
    if (entry.type === "series") {
      return `<a ${common} href="/series/${entry.s.slug}" data-link><span class="cmdk-type">Series</span><span class="cmdk-name">${esc(entry.s.name)}</span><span class="cmdk-meta">${num(entry.s.count)} issues</span></a>`;
    }
    if (entry.type === "issue") {
      const it = entry.item;
      return `<a ${common} href="${issuePageHref(it)}" data-link><span class="cmdk-type">Issue</span><span class="cmdk-name">${esc(it.series)} <b>#${esc(it.i)}</b></span><span class="cmdk-meta">${esc(it.d)}</span></a>`;
    }
    if (entry.type === "all") {
      return `<a ${common} href="/all?q=${encodeURIComponent(entry.q)}" data-link><span class="cmdk-type">Search</span><span class="cmdk-name">See all matches for &ldquo;${esc(entry.q)}&rdquo;</span><span class="cmdk-meta">Full reading order</span></a>`;
    }
    return `<a ${common} href="${entry.href}" data-link><span class="cmdk-type">Page</span><span class="cmdk-name">${esc(entry.label)}</span><span class="cmdk-meta">${esc(entry.meta)}</span></a>`;
  }).join("");
  const activeEl = cmdkResults.querySelector(".is-active");
  cmdkInput.setAttribute("aria-activedescendant", activeEl ? activeEl.id : "");
}
function moveCommandActive(delta) {
  if (!cmdkEntries.length) return;
  cmdkActive = (cmdkActive + delta + cmdkEntries.length) % cmdkEntries.length;
  cmdkResults.querySelectorAll("[data-index]").forEach((row, i) => {
    const on = i === cmdkActive;
    row.classList.toggle("is-active", on);
    row.setAttribute("aria-selected", String(on));
    if (on) { cmdkInput.setAttribute("aria-activedescendant", row.id); row.scrollIntoView({ block: "nearest" }); }
  });
}
function chooseCommandEntry(entry) {
  closeCommandBox();
  if (!entry) return;
  if (entry.type === "series") navigate(buildPath("series", { seriesName: entry.s.name }));
  else if (entry.type === "issue") navigate(issuePageHref(entry.item));
  else if (entry.type === "all") navigate("/all?q=" + encodeURIComponent(entry.q));
  else if (entry.type === "link") navigate(entry.href);
}

// ---------- Views: home ----------
function renderExplore() {
  modalReturnPath = "/";
  applyBaseSEO({
    title: "The Long Box — Comic Reading Guide & Comic Database",
    description: descHome(),
    path: "/",
  });
  pageArea.removeAttribute("aria-busy");
  const yearCounts = (LB_META && LB_META.yearCounts) || {};
  const years = Object.keys(yearCounts).map(Number).sort((a, b) => a - b);
  const maxEra = Math.max.apply(null, MANIFEST.eras.map(e => e.count).concat([1]));
  const FLAGSHIP = ["Fantastic Four", "Amazing Spider-Man", "Avengers", "Thor", "Iron Man", "X-Men", "Captain America", "Incredible Hulk", "Daredevil"]
    .filter(n => SERIES_META[n]);
  const writers = LB_META ? num(LB_META.writerCount) : "—";
  const eventsCount = LB_META ? num(LB_META.eventCount) : "—";
  const decadeMap = new Map();
  years.forEach(y => {
    const d = Math.floor(y / 10) * 10;
    if (!decadeMap.has(d)) decadeMap.set(d, []);
    decadeMap.get(d).push(y);
  });
  const decadeHTML = [...decadeMap.entries()].map(([d, ys]) => `
    <div class="decade-group" data-decade="${d}">
      <button class="decade-chip" type="button" aria-expanded="false" aria-controls="decade-panel-${d}">
        <span class="decade-label">${d}s</span>
        <span class="decade-count">${ys.length} year${ys.length === 1 ? "" : "s"}</span>
        <span class="decade-chev" aria-hidden="true">+</span>
      </button>
      <div class="decade-panel" id="decade-panel-${d}" aria-hidden="true" inert><div class="decade-panel-inner">
        <div class="decade-year-grid">
          ${ys.map(y => `<a class="year-chip" href="/all?year=${y}" data-link><span>${y}</span></a>`).join("")}
        </div>
      </div></div>
    </div>`).join("");

  const heroShelf = FLAGSHIP.slice(0, 4).map((name, i) => {
    const m = SERIES_META[name];
    return `<a class="hero-cover" href="/series/${m.slug}" data-link style="--i:${i}">
      <span class="hero-cover-art">${miniCoverHTML(name, { year: m.first.y, tag: "Series", seriesCard: true })}</span>
      <span class="hero-cover-info"><span class="hero-cover-name">${esc(name)}</span><span class="hero-cover-meta">${num(m.count)} issues &middot; ${m.first.y}&ndash;${m.last.y}</span></span>
    </a>`;
  }).join("");
  const guideCards = [
    { href: "/start", name: "Where to start", meta: "Six entry points, 1961 to now", art: "where-to-start" },
    { href: "/paths", name: "Reading paths", meta: "Five short guided routes", art: "reading-paths" },
    { href: "/events", name: "Event guides", meta: `${eventsCount} crossovers and tie-ins`, art: "event-guides" },
    { href: "/timeline", name: "Timeline by year", meta: "Every cover year, counted", art: "timeline-by-year" },
  ];
  const topSeries = MANIFEST.series.slice().sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 6);
  const startPicks = [
    { series: "Fantastic Four", issue: "1", note: "The first issue in the archive opens the shared universe.", meta: "Nov 1961" },
    { series: "Amazing Fantasy", issue: "15", note: "Spider-Man's first appearance.", meta: "Aug 1962" },
    { series: "Avengers", issue: "1", note: "Earth's mightiest heroes form in one issue.", meta: "Sep 1963" },
    { series: "X-Men", issue: "1", note: "The first class enters the field.", meta: "Sep 1963" },
    { series: "Daredevil", issue: "1", note: "The man without fear starts his own title.", meta: "Apr 1964" },
    { series: "Giant-Size X-Men", issue: "1", note: "The 1975 special that launches the new X-Men team.", meta: "1975" },
  ].filter(p => SERIES_META[p.series]);
  const modernPicks = MANIFEST.series
    .filter(s => s.first && s.first.y >= 1991 && s.first.y < 2016)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 5);
  const decadeRows = [1960, 1970, 1980, 1990, 2000, 2010, 2020].map(d => ({
    d,
    picks: MANIFEST.series
      .filter(s => s.first && s.first.y >= d && s.first.y < d + 10)
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 5),
  }));
  const shelfCardHTML = (opts) => `<a class="shelf-card" href="${opts.href}" data-link style="--i:${opts.i || 0}">
    <span class="shelf-card-art" aria-hidden="true">${opts.cover}</span>
    <span class="shelf-card-body">
      <span class="shelf-card-name">${esc(opts.name)}</span>
      <span class="shelf-card-meta">${opts.meta}</span>
      ${opts.note ? `<span class="shelf-card-note">${esc(opts.note)}</span>` : ""}
    </span>
  </a>`;

  pageArea.innerHTML = `
    <section class="hero">
      <div class="hero-copy">
        <p class="page-kicker">Comic reading guide &middot; Marvel Earth-616 &middot; ${esc(MANIFEST.firstDate)}&ndash;${esc(MANIFEST.lastDate)}</p>
        <h1 class="hero-title">Every issue.<br><em>In the order it hit the stands.</em></h1>
        <p class="hero-lede">A free comic reading guide and comic database, built on publication order. Start with the Marvel reading order &mdash; every Earth-616 issue from Fantastic Four #1 in 1961 to the newest issue in the archive &mdash; then browse by year, series, creator or character. New to comics? Start here. DC comics and more Marvel universes are coming.</p>
        <div class="hero-search" id="exploreHeroSearch">
          <svg class="hero-search-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" stroke="currentColor" stroke-width="1.8"/><path d="M15.5 15.5L21 21" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
          <label class="visually-hidden" for="exploreSearchInput">Find a series</label>
          <input class="hero-search-input" id="exploreSearchInput" type="text" placeholder="Find a series, like X-Men or Daredevil" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="false" aria-controls="exploreSearchResults" aria-autocomplete="list">
          <div class="hero-search-results" id="exploreSearchResults" role="listbox" aria-label="Search results" hidden></div>
        </div>
        <dl class="head-figures hero-figures">
          <div><dt>Issues</dt><dd>${num(MANIFEST.issueCount)}</dd></div>
          <div><dt>Series</dt><dd>${num(MANIFEST.seriesCount)}</dd></div>
          <div><dt>Writers</dt><dd>${writers}</dd></div>
          <div><dt>Event guides</dt><dd>${eventsCount}</dd></div>
        </dl>
      </div>
      <div class="hero-shelf" aria-label="Featured series">
        <p class="hero-shelf-label">From the shelf</p>
        ${heroShelf}
      </div>
    </section>

    <section class="section" aria-labelledby="beginH">
      <h2 class="section-title" id="beginH">Where to begin</h2>
      <div class="card-grid card-grid--guides">
        ${guideCards.map((g, i) => `<a class="start-card start-card--guide" href="${g.href}" data-link>
          <span class="start-card-cover" aria-hidden="true"><span class="guide-cover cv-${(i + 2) % 6} guide-cover--art guide-cover--${g.art}">
            <span class="guide-cover-top"><span class="guide-cover-pub">Guide</span></span>
            <span class="guide-cover-name">${esc(g.name)}</span>
            <span class="guide-cover-foot"><span>The Long Box</span><span>&rarr;</span></span>
          </span></span>
          <span class="start-card-body"><span class="start-card-name">${esc(g.name)}</span><span class="start-card-meta">${esc(g.meta)}</span></span>
        </a>`).join("")}
      </div>
    </section>

    <section class="section" aria-labelledby="startShelfH">
      <h2 class="section-title" id="startShelfH">Start here</h2>
      <p class="section-note">Six first issues that open a door into the universe. Pick one cover, open the issue, and read forward at your own pace.</p>
      <div class="shelf-grid shelf-grid--six">
        ${startPicks.map((p, i) => {
          const m = SERIES_META[p.series];
          return shelfCardHTML({
            href: buildPath("series", { seriesName: p.series, issue: p.issue }),
            name: `${p.series} #${p.issue}`,
            meta: `${esc(p.meta)} &middot; ${num(m.count)} issue${m.count === 1 ? "" : "s"}`,
            note: p.note,
            cover: miniCoverHTML(p.series, { issue: p.issue, year: m.first.y, tag: "Issue", tone: [3, 4, 0, 1, 2, 5][i % 6] }),
            i,
          });
        }).join("")}
      </div>
    </section>

    <section class="section" aria-labelledby="popularH">
      <h2 class="section-title" id="popularH">Popular series</h2>
      <p class="section-note">The six biggest series in the archive by issue count. Open a cover to see the full run, from its first issue to its last.</p>
      <div class="popular-grid">
        ${topSeries.map((s, i) => shelfCardHTML({
          href: "/series/" + s.slug,
          name: s.name,
          meta: `${num(s.count)} issues &middot; ${esc(s.first.y)}&ndash;${esc(s.last.y)}`,
          cover: miniCoverHTML(s.name, { year: s.first.y, tag: "Series", tone: [1, 5, 3, 0, 2, 4][i % 6], seriesCard: true }),
          i,
        })).join("")}
      </div>
      <p class="section-foot"><a class="text-link" href="/browse" data-link>Browse all ${num(MANIFEST.seriesCount)} series &rarr;</a></p>
    </section>

    <section class="section" aria-labelledby="seriesH">
      <h2 class="section-title" id="seriesH">Start a series</h2>
      <div class="card-grid">
        ${FLAGSHIP.map(name => {
          const m = SERIES_META[name];
          return `<a class="start-card start-card--series" href="/series/${m.slug}" data-link>
            <span class="start-card-cover" aria-hidden="true">${miniCoverHTML(name, { year: m.first.y, tag: "Series", seriesCard: true })}</span>
            <span class="start-card-body"><span class="start-card-name">${esc(name)}</span><span class="start-card-meta">${num(m.count)} issues &middot; ${m.first.y}&ndash;${m.last.y}</span></span>
          </a>`;
        }).join("")}
      </div>
      <p class="section-foot"><a class="text-link" href="/browse" data-link>All ${num(MANIFEST.seriesCount)} series &rarr;</a></p>
    </section>

    <section class="section" aria-labelledby="modernH">
      <h2 class="section-title" id="modernH">Modern Age picks</h2>
      <p class="section-note">Long runs that began between 1991 and 2016, when the Modern Age line took shape. Each cover opens a full series to follow.</p>
      <div class="shelf-grid shelf-grid--five">
        ${modernPicks.map((s, i) => shelfCardHTML({
          href: "/series/" + s.slug,
          name: s.name,
          meta: `${num(s.count)} issues &middot; started ${esc(s.first.y)}`,
          cover: miniCoverHTML(s.name, { year: s.first.y, tag: "Series", tone: (i + 2) % 6, seriesCard: true }),
          i,
        })).join("")}
      </div>
    </section>

    <section class="section" aria-labelledby="latestH">
      <h2 class="section-title" id="latestH">Latest additions</h2>
      <p class="section-note">The newest cover dates in the archive, loaded from the issue files.</p>
      <div class="popular-grid latest-grid" id="latestShelf" aria-busy="true">
        ${Array.from({ length: 6 }, () => `<div class="sk-card" aria-hidden="true"><span class="sk-block"></span><span class="sk-block"></span></div>`).join("")}
      </div>
    </section>

    <section class="section" aria-labelledby="decadeSeriesH">
      <h2 class="section-title" id="decadeSeriesH">Biggest series by decade</h2>
      <p class="section-note">The five biggest series that began in each decade, from the 1960s to the 2020s.</p>
      <div class="decade-shelves">
        ${decadeRows.map(({ d, picks }, ri) => `
          <div class="decade-shelf-row">
            <div class="decade-shelf-head">
              <h3 class="decade-shelf-title">${d}s</h3>
              <span class="decade-shelf-meta">${picks.length} series${d === 2020 ? " so far" : ""}</span>
            </div>
            <div class="decade-shelf-covers">
              ${picks.map((s, i) => shelfCardHTML({
                href: "/series/" + s.slug,
                name: s.name,
                meta: `${num(s.count)} issues &middot; ${esc(s.first.y)}&ndash;${esc(s.last.y)}`,
                cover: miniCoverHTML(s.name, { year: s.first.y, tag: "Series", tone: (i + ri + 1) % 6, seriesCard: true }),
                i,
              })).join("")}
            </div>
          </div>`).join("")}
      </div>
    </section>

    <section class="section" aria-labelledby="erasH">
      <h2 class="section-title" id="erasH">The eras</h2>
      <p class="section-note">Five eras, from the Silver Age to the New Era. Each band opens that era in the full comic reading order.</p>
      <div class="era-list">
        ${MANIFEST.eras.map(e => {
          const pct = Math.max(2, Math.round((e.count / maxEra) * 100));
          return `<a class="era-row" href="/all?era=${encodeURIComponent(e.name)}" data-link>
            <span class="era-years">${esc(eraYear(e.from))}&ndash;${esc(eraYear(e.to))}</span>
            <span class="era-name">${esc(eraLabel(e.name))}</span>
            <span class="bar-track" aria-hidden="true"><i style="width:${pct}%"></i></span>
            <span class="era-count">${num(e.count)} issues</span>
          </a>`;
        }).join("")}
      </div>
    </section>

    <section class="section" aria-labelledby="yearH">
      <h2 class="section-title" id="yearH">Browse by year</h2>
      <div class="year-grid year-grid--desktop">
        ${years.map(y => `<a class="year-chip" href="/all?year=${y}" data-link><span>${y}</span></a>`).join("")}
      </div>
      <div class="decade-filter" id="decadeFilter">${decadeHTML}</div>
    </section>

    <section class="section" aria-labelledby="guidesH">
      <h2 class="section-title" id="guidesH">Big guides</h2>
      <nav class="guide-strip" aria-label="Big guides">
        <a href="/start" data-link>Start here <span aria-hidden="true">&rarr;</span></a>
        <a href="/creators" data-link>Creators <span aria-hidden="true">&rarr;</span></a>
        <a href="/events" data-link>Events <span aria-hidden="true">&rarr;</span></a>
        <a href="/all" data-link>Reading order <span aria-hidden="true">&rarr;</span></a>
        <span class="guide-strip-item is-soon">Top 100 <em>Soon</em></span>
      </nav>
    </section>

    <section class="section" aria-labelledby="quickH">
      <h2 class="section-title" id="quickH">More from the archive</h2>
      <div class="quick-links">
        <a class="quick-link" href="/all" data-link>Full reading order</a>
        <a class="quick-link" href="/all?imp=Essential" data-link>Essentials only</a>
        <a class="quick-link" href="/all?focus=search" data-link>Search every issue</a>
        <a class="quick-link" href="/creators" data-link>Creators</a>
        <a class="quick-link" href="/stats" data-link>Archive stats</a>
        <a class="quick-link" href="/lists" data-link>My lists</a>
        <a class="quick-link" href="/about" data-link>About the project</a>
        <button class="quick-link" type="button" id="homeRandomBtn">Open a random issue</button>
      </div>
    </section>
  `;

  const homeRandom = document.getElementById("homeRandomBtn");
  if (homeRandom) homeRandom.addEventListener("click", openRandomIssue);

  // Latest additions: one extra issue file, loaded after the page is idle.
  const latestHost = document.getElementById("latestShelf");
  if (latestHost) {
    const loadLatest = () => {
      if (!document.getElementById("latestShelf")) return;
      LongBoxData.getIssues(2025, 2030).then(list => {
        const host = document.getElementById("latestShelf");
        if (!host) return;
        const seen = new Set();
        const picks = list.slice().sort((a, b) => dateKey(b) - dateKey(a)).filter(it => {
          if (!SERIES_META[it.series] || seen.has(it.series)) return false;
          seen.add(it.series);
          return true;
        }).slice(0, 6);
        if (!picks.length) { const sec = host.closest(".section"); if (sec) sec.remove(); return; }
        host.innerHTML = picks.map((it, i) => shelfCardHTML({
          href: buildPath("series", { seriesName: it.series, issue: it.i }),
          name: `${it.series} #${it.i}`,
          meta: esc(it.d),
          cover: miniCoverHTML(it.series, { issue: it.i, year: it.y, tag: "Issue", tone: i % 6 }),
          i,
        })).join("");
        host.removeAttribute("aria-busy");
      }).catch(() => {
        const sec = latestHost.closest(".section");
        if (sec) sec.remove();
      });
    };
    if (window.requestIdleCallback) requestIdleCallback(loadLatest, { timeout: 900 });
    else setTimeout(loadLatest, 80);
  }

  // Phone-only decade chips: one decade opens at a time.
  const decadeFilter = document.getElementById("decadeFilter");
  if (decadeFilter) {
    decadeFilter.addEventListener("click", (e) => {
      const btn = e.target.closest(".decade-chip");
      if (!btn) return;
      const group = btn.closest(".decade-group");
      const open = btn.getAttribute("aria-expanded") !== "true";
      decadeFilter.querySelectorAll(".decade-group").forEach(g => {
        const b = g.querySelector(".decade-chip");
        const p = g.querySelector(".decade-panel");
        const shouldOpen = g === group && open;
        g.classList.toggle("is-open", shouldOpen);
        b.setAttribute("aria-expanded", String(shouldOpen));
        p.setAttribute("aria-hidden", String(!shouldOpen));
        p.inert = !shouldOpen;
      });
    });
  }

  // ---- Hero search (combobox): series from the manifest, issues only if already loaded ----
  const heroInput = document.getElementById("exploreSearchInput");
  const heroResults = document.getElementById("exploreSearchResults");
  let heroEntries = [];
  let heroActive = 0;
  let heroTimer = null;

  function closeHero() {
    if (!heroResults.hidden && !heroResults.classList.contains("is-closing")) {
      animateClose(heroResults, () => { heroResults.hidden = true; heroResults.innerHTML = ""; });
    }
    heroEntries = [];
    heroActive = 0;
    heroInput.setAttribute("aria-expanded", "false");
    heroInput.removeAttribute("aria-activedescendant");
  }
  function markHeroActive() {
    heroResults.querySelectorAll('[role="option"]').forEach((row, i) => {
      const on = i === heroActive;
      row.classList.toggle("is-active", on);
      row.setAttribute("aria-selected", String(on));
      if (on) {
        heroInput.setAttribute("aria-activedescendant", row.id);
        if (row.scrollIntoView) row.scrollIntoView({ block: "nearest" });
      }
    });
  }
  function drawHeroResults(query) {
    const q = query.trim();
    if (q.length < 2) { closeHero(); return; }
    const matches = [];
    seriesMatches(q, 5).forEach(s => matches.push({ type: "series", s }));
    if (ALL_CACHE.issues) {
      searchItems(q, ALL_CACHE.issues).sort((a, b) => b.score - a.score).slice(0, 5).forEach(({ r }) => {
        const item = ISSUE_LOOKUP.get(r.series + "#" + r.i);
        if (item) matches.push({ type: "issue", item });
      });
    }
    matches.push({ type: "all", q });
    heroEntries = matches;
    heroActive = 0;
    let html = "";
    if (matches.length === 1) {
      html += `<p class="hero-result-empty">No series name matches &ldquo;${esc(q)}&rdquo;. Search every issue in the full reading order below.</p>`;
    }
    matches.forEach((m, i) => {
      const id = "hero-opt-" + i;
      if (m.type === "series") {
        html += `<a id="${id}" class="hero-result" role="option" aria-selected="false" href="/series/${m.s.slug}" data-link>
          <span class="hero-result-kind">Series</span>
          <span class="hero-result-main"><span class="hero-result-series">${esc(m.s.name)}</span><span class="hero-result-meta">${num(m.s.count)} issues &middot; ${m.s.first.y}&ndash;${m.s.last.y}</span></span>
        </a>`;
      } else if (m.type === "issue") {
        const it = m.item;
        html += `<a id="${id}" class="hero-result" role="option" aria-selected="false" href="${issuePageHref(it)}" data-link>
          <span class="hero-result-kind">Issue</span>
          <span class="hero-result-main"><span class="hero-result-series">${esc(it.series)} <b>#${esc(it.i)}</b></span><span class="hero-result-meta">${esc(it.d)} &middot; ${esc(eraLabel(it.v))}</span></span>
        </a>`;
      } else {
        html += `<a id="${id}" class="hero-result-all" role="option" aria-selected="false" href="/all?q=${encodeURIComponent(m.q)}" data-link>
          See all matches for &ldquo;${esc(m.q)}&rdquo; in the full reading order &rarr;
        </a>`;
      }
    });
    heroResults.innerHTML = html;
    cancelClose(heroResults);
    heroResults.hidden = false;
    originFrom(heroResults, heroInput, "50% 0");
    heroInput.setAttribute("aria-expanded", "true");
    markHeroActive();
  }
  heroInput.addEventListener("input", () => {
    clearTimeout(heroTimer);
    const val = heroInput.value;
    if (heroResults.hidden && val.trim().length >= 2) {
      heroResults.innerHTML = `<div class="skeleton-list" aria-hidden="true">${Array.from({ length: 3 }, () => `<div class="sk-row"><span class="sk-block sk-date"></span><span class="sk-block sk-line"></span><span class="sk-block sk-chip"></span></div>`).join("")}</div>`;
      cancelClose(heroResults);
      heroResults.hidden = false;
      originFrom(heroResults, heroInput, "50% 0");
      heroInput.setAttribute("aria-expanded", "true");
    }
    heroTimer = setTimeout(() => drawHeroResults(val), 120);
  });
  heroInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { heroInput.value = ""; closeHero(); return; }
    if (heroResults.hidden || !heroEntries.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); heroActive = (heroActive + 1) % heroEntries.length; markHeroActive(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); heroActive = (heroActive - 1 + heroEntries.length) % heroEntries.length; markHeroActive(); }
    else if (e.key === "Enter") {
      e.preventDefault();
      const row = heroResults.querySelectorAll('[role="option"]')[heroActive];
      if (row) navigate(row.getAttribute("href"));
    } else if (e.key === "Tab") { closeHero(); }
  });
  initExpandSearch(heroInput, document.getElementById("exploreHeroSearch"));
}

// ---------- Views: series index (/browse) ----------
function renderBrowse() {
  modalReturnPath = "/browse";
  applyBaseSEO({
    title: "All Series — Comic Database & Reading Guide | The Long Box",
    description: `Browse every series in The Long Box comic database: ${num(MANIFEST.seriesCount)} titles and ${num(MANIFEST.issueCount)} comic book issues, ${MANIFEST.firstDate} to ${MANIFEST.lastDate}. A comic reading guide with the Marvel reading order at its core.`,
    path: "/browse",
    crumbs: [{ name: "All series", path: "/browse" }],
    schema: { "@type": "CollectionPage", name: "All Series", numberOfItems: MANIFEST.seriesCount },
  });
  pageArea.removeAttribute("aria-busy");
  const params = new URLSearchParams(window.location.search);
  const state = {
    q: params.get("q") || "",
    letter: params.get("letter") || "all",
    sort: params.get("sort") || "az",
    page: Math.max(1, parseInt(params.get("page"), 10) || 1),
  };
  const readMap = seriesReadMap();
  const allSeries = MANIFEST.series;
  const letters = ["all", "#"].concat("ABCDEFGHIJKLMNOPQRSTUVWXYZ".split(""));
  const sortOptions = [["az", "A to Z"], ["za", "Z to A"], ["issues", "Most issues"], ["newest", "Newest first"], ["oldest", "Oldest first"]];
  const sorters = {
    az: (a, b) => a.name.localeCompare(b.name),
    za: (a, b) => b.name.localeCompare(a.name),
    issues: (a, b) => b.count - a.count || a.name.localeCompare(b.name),
    newest: (a, b) => b.last.y - a.last.y || a.name.localeCompare(b.name),
    oldest: (a, b) => a.first.y - b.first.y || a.name.localeCompare(b.name),
  };

  pageArea.innerHTML = `
    <header class="page-head">
      <p class="page-kicker">Series index &middot; Comic database</p>
      <h1 class="page-title">All series</h1>
      <p class="page-lede">Looking for a series to read? Every title in the archive is here, from Fantastic Four to the newest launches. Search by name, filter by letter, or sort the list.</p>
    </header>
    <div class="browse-controls">
      <label class="field browse-search"><span class="field-label">Filter series</span><input id="browseQ" class="field-input" type="search" autocomplete="off" placeholder="Part of a series name" value="${esc(state.q)}"></label>
      <label class="field field-sort"><span class="field-label">Sort</span><select id="browseSort" class="field-select">${sortOptions.map(([v, l]) => `<option value="${v}"${state.sort === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>
    </div>
    <div class="letter-row" role="group" aria-label="Filter by first letter">
      ${letters.map(l => `<button class="letter-chip" type="button" data-letter="${l}" aria-pressed="${state.letter === l}" aria-label="${l === "all" ? "All letters" : l === "#" ? "Numbers and symbols" : "Letter " + l}">${l === "all" ? "All" : l}</button>`).join("")}
    </div>
    <p class="result-count" role="status" id="browseCount" tabindex="-1"></p>
    <h2 class="visually-hidden">Series</h2>
    <div class="series-list" id="seriesList"></div>
    <div class="pager-host" id="browsePager"></div>`;

  LBSelect.enhance(document.getElementById("browseSort"));
  initExpandSearch(document.getElementById("browseQ"), pageArea.querySelector(".browse-search"));
  const listEl = document.getElementById("seriesList");
  const countEl = document.getElementById("browseCount");
  const pagerEl = document.getElementById("browsePager");
  const searchInput = document.getElementById("browseQ");
  const sortSelect = document.getElementById("browseSort");
  const letterRow = pageArea.querySelector(".letter-row");
  let filtered = [];

  function computeFiltered() {
    const q = normalize(state.q);
    const list = allSeries.filter(s => {
      if (q && !normalize(s.name).includes(q)) return false;
      if (state.letter !== "all") {
        const first = (s.name || "").trim().charAt(0).toUpperCase();
        if (state.letter === "#") { if (/[A-Z]/.test(first)) return false; }
        else if (first !== state.letter) return false;
      }
      return true;
    });
    list.sort(sorters[state.sort] || sorters.az);
    return list;
  }
  function syncURL() {
    replaceURLParams({
      q: state.q, letter: state.letter,
      sort: state.sort === "az" ? "" : state.sort,
      page: state.page > 1 ? state.page : "",
    });
  }
  function syncChips() {
    letterRow.querySelectorAll(".letter-chip").forEach(btn => {
      btn.setAttribute("aria-pressed", String(btn.getAttribute("data-letter") === state.letter));
    });
    updateLetterPill(true);
  }
  function focusBrowseTop() {
    const top = listEl.getBoundingClientRect().top + window.scrollY - 84;
    window.scrollTo({ top: Math.max(0, top), behavior: prefersReducedMotion() ? "auto" : "smooth" });
    countEl.focus({ preventScroll: true });
  }
  function draw() {
    const total = filtered.length;
    const pages = Math.max(1, Math.ceil(total / SERIES_PER_PAGE));
    if (state.page > pages) state.page = pages;
    if (state.page < 1) state.page = 1;
    syncURL();
    syncChips();
    const start = (state.page - 1) * SERIES_PER_PAGE;
    const slice = filtered.slice(start, start + SERIES_PER_PAGE);
    countEl.textContent = total
      ? `Showing ${num(start + 1)}\u2013${num(start + slice.length)} of ${num(total)} series${pages > 1 ? ` \u00b7 page ${state.page} of ${pages}` : ""}.`
      : "No series match these filters.";
    if (!total) {
      listEl.innerHTML = `<p class="empty-msg">No series match these filters. Clear the search or pick another letter.</p>`;
    } else {
      listEl.innerHTML = slice.map(s => {
        const done = readMap.get(s.name) || 0;
        const pct = s.count ? Math.min(100, Math.round((done / s.count) * 100)) : 0;
        return `<a class="series-row" href="/series/${s.slug}" data-link>
          <span class="series-row-name">${esc(s.name)}</span>
          <span class="series-row-meta">${num(s.count)} issue${s.count === 1 ? "" : "s"}</span>
          <span class="series-row-years">${s.first.y}&ndash;${s.last.y}</span>
          ${pct ? `<span class="bar-track" aria-hidden="true"><i style="width:${pct}%"></i></span><span class="series-row-pct">${pct}%</span>` : `<span class="series-row-bar" aria-hidden="true"></span><span class="series-row-pct"></span>`}
        </a>`;
      }).join("");
    }
    renderPager(pagerEl, state.page, pages, (n) => { state.page = n; draw(); focusBrowseTop(); }, "Series pages");
  }

  let browseTimer;
  searchInput.addEventListener("input", () => {
    clearTimeout(browseTimer);
    const val = searchInput.value;
    browseTimer = setTimeout(() => {
      state.q = val;
      state.page = 1;
      filtered = computeFiltered();
      draw();
    }, 160);
  });
  sortSelect.addEventListener("change", () => {
    state.sort = sortSelect.value;
    state.page = 1;
    filtered = computeFiltered();
    draw();
  });
  letterRow.addEventListener("click", (e) => {
    const btn = e.target.closest(".letter-chip");
    if (!btn) return;
    state.letter = btn.getAttribute("data-letter") || "all";
    state.page = 1;
    filtered = computeFiltered();
    draw();
  });

  filtered = computeFiltered();
  draw();
}

// ---------- Views: full reading order (/all) ----------
function timelineStrip(issues, activeYear) {
  const counts = new Map();
  issues.forEach(it => counts.set(it.y, (counts.get(it.y) || 0) + 1));
  const years = Array.from(counts.keys()).sort((a, b) => a - b);
  if (!years.length) return "";
  const links = years.map(y => `<a class="tl-year${String(activeYear) === String(y) ? " is-active" : ""}" href="/all?year=${y}" data-link><span>${y}</span><em>${counts.get(y)}</em></a>`).join("");
  return `<nav class="timeline-strip" aria-label="Jump to a cover year">${links}</nav>`;
}

function renderAll(params, deep, token) {
  modalReturnPath = "/all";
  applyBaseSEO({
    title: "Full Reading Order — Comic Reading Guide | The Long Box",
    description: `All ${num(MANIFEST.issueCount)} Marvel Earth-616 issues in comic reading order, month by month from Fantastic Four #1 (1961) to ${MANIFEST.lastDate}. Filter comic book issues by era, year, creator or importance.`,
    path: "/all",
    crumbs: [{ name: "Full reading order", path: "/all" }],
    schema: { "@type": "CollectionPage", name: "Full Reading Order", numberOfItems: MANIFEST.issueCount },
  });
  if (!ALL_CACHE.issues) {
    skeletonListPage("Cover-date order", "The full reading order",
      `${num(MANIFEST.issueCount)} issues across ${num(MANIFEST.seriesCount)} series. Loading by era...`, { count: PAGE_SIZE });
  }
  return loadAllIssues().then(items => {
    if (token !== routeToken) return;
    pageArea.removeAttribute("aria-busy");
    const state = readStateFromParams(params);
    pageArea.innerHTML = `
      <header class="page-head">
        <p class="page-kicker">Comic reading order &middot; every series interleaved</p>
        <h1 class="page-title">The full reading order</h1>
        <p class="page-lede">Read Marvel the way its first fans did. Every issue from every series sits side by side, in the month it came out. Start at the top, or filter by year, era or writer.</p>
      </header>
      ${timelineStrip(items, state.year)}
      <p class="timeline-jump"><a class="text-link" href="/timeline" data-link>Open the year-by-year timeline &rarr;</a></p>
      <div id="allBrowserHost"></div>`;
    mountIssueBrowser(document.getElementById("allBrowserHost"), {
      items: items,
      params: params,
      showSeries: true,
      baseSeries: null,
      returnPath: "/all",
      deepFind: deep ? (it) => it.series === deep.series && String(it.i) === String(deep.issue) : null,
      deepFindMissing: deep ? "That issue is not in the current filtered list." : null,
      focusSearch: params.get("focus") === "search" && !deep,
    });
  });
}

// ---------- Views: series page ----------
function renderSeries(name, modalIssue, params, token) {
  if (!SERIES_META[name]) { renderNotFound(); return Promise.resolve(); }
  const meta = SERIES_META[name];
  modalReturnPath = buildPath("series", { seriesName: name });
  const seriesFact = LongBoxSEO.seriesFactLine(meta.name, meta.count, meta.first.y, meta.last.y);
  applyBaseSEO({
    path: "/series/" + meta.slug,
    title: LongBoxSEO.seriesTitle(meta.name, meta.first.y, meta.last.y),
    description: `${seriesFact} Every issue of ${meta.name} in comic reading order. Part of The Long Box comic reading guide and Marvel reading order.`,
    crumbs: [{ name: "Series index", path: "/browse" }, { name: meta.name, path: "/series/" + meta.slug }],
    schema: { "@type": "CollectionPage", name: `${meta.name} comics list`, numberOfItems: meta.count },
  });
  if (!SERIES_CACHE.has(name)) skeletonListPage(meta.era, name, `Every issue of ${name} in comic reading order, ${meta.first.d} to ${meta.last.d}.`, { grid: true, count: meta.count, seriesHero: true });
  return loadSeriesIssues(name).then(items => {
    if (token !== routeToken) return;
    if (!items.length) { renderNotFound(); return; }
    pageArea.removeAttribute("aria-busy");
    const eraList = [];
    items.forEach(it => { if (!eraList.includes(it.v)) eraList.push(it.v); });
    const seriesTags = new Map();
    items.forEach(it => tagList(it.tags).forEach(tag => {
      const key = tagKey(tag);
      if (!seriesTags.has(key)) seriesTags.set(key, tag);
    }));
    const seriesRead = readCountFor(items);
    const seriesPct = items.length ? Math.round((seriesRead / items.length) * 100) : 0;
    const writerCounts = new Map();
    items.forEach(it => {
      const enr = enrichmentFor(it);
      splitWriters(enr && enr.w).forEach(n => writerCounts.set(n, (writerCounts.get(n) || 0) + 1));
    });
    const topWriters = [...writerCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 8)
      .map(entry => entry[0]);
    const writersHTML = topWriters.length
      ? topWriters.map(n => `<a class="text-link" href="/creator/${encodeURIComponent(creatorSlug(n))}" data-link>${esc(n)}</a>`).join(", ")
      : "";
    pageArea.innerHTML = `
      <header class="page-head page-head--rich">
        <div class="comic-hero series-hero">
          ${seriesCoverHTML(name, { era: eraList.length ? eraLabel(eraList[0]) : (meta.era ? eraLabel(meta.era) : ""), year: meta.first.y })}
          <div class="comic-info">
            <p class="page-kicker">${esc(eraList.map(eraLabel).join(" \u00b7 "))}</p>
            <h1 class="page-title">${esc(name)}</h1>
            <p class="page-lede">${esc(seriesFact)} Every issue of ${esc(name)} in comic reading order, from ${esc(meta.first.d)} to ${esc(meta.last.d)}. Read from the start, mark issues as read, or filter by era, year, writer or importance.</p>
            <dl class="head-figures">
              <div><dt>Issues</dt><dd>${num(items.length)}</dd></div>
              <div><dt>First</dt><dd>#${esc(items[0].i)} &middot; ${esc(items[0].d)}</dd></div>
              <div><dt>Latest</dt><dd>#${esc(items[items.length - 1].i)} &middot; ${esc(items[items.length - 1].d)}</dd></div>
            </dl>
            <dl class="comic-facts">
              <div><dt>Publisher</dt><dd>${esc(PUBLISHER_NAME)}</dd></div>
              <div><dt>Years</dt><dd>${esc(meta.first.y)}&ndash;${esc(meta.last.y)}</dd></div>
              <div><dt>Era</dt><dd>${esc(eraList.map(eraLabel).join(", "))}</dd></div>
            </dl>
            ${writersHTML ? `<dl class="comic-people"><div><dt>Writers</dt><dd>${writersHTML}</dd></div></dl>` : ""}
            ${readBuyHTML(name)}
            <div class="series-progress" aria-label="Series reading progress">
              <div class="sp-head"><span>Series progress</span><span id="spLabel">${num(seriesRead)} of ${num(items.length)} read</span></div>
              <div class="progress-track"><i id="spFill" style="width:${seriesPct}%"></i></div>
            </div>
            <div class="creator-actions">
              <button class="btn btn-ghost" id="addSeriesList" type="button">Add all ${num(items.length)} issues to a list</button>
            </div>
          </div>
        </div>
      </header>
      ${seriesTags.size ? `<section class="section comic-section" aria-labelledby="seriesTagsH">
        <h2 class="section-title" id="seriesTagsH"><span class="section-num">Tags</span> Tags</h2>
        <div class="comic-tags">${[...seriesTags.values()].map(tagPillHTML).join("")}</div>
      </section>` : ""}
      <div id="seriesBrowserHost"></div>
      <section class="section comic-section" id="seriesRelated" aria-labelledby="relatedH" hidden></section>`;
    currentSeriesProgress = { items: items, fillEl: document.getElementById("spFill"), labelEl: document.getElementById("spLabel") };
    const addSeriesBtn = document.getElementById("addSeriesList");
    if (addSeriesBtn) addSeriesBtn.addEventListener("click", () => addToListDialog(items.map(it => ({ series: it.series, i: it.i }))));
    mountIssueBrowser(document.getElementById("seriesBrowserHost"), {
      items: items,
      params: params,
      showSeries: false,
      baseSeries: name,
      issueGrid: true,
      returnPath: buildPath("series", { seriesName: name }),
      focusSearch: false,
    });
    renderRelatedBlock(document.getElementById("seriesRelated"), name, items, null);
  });
}

// Tag index stores era-file row references, keeping the first request small.
let tagIndexPromise = null;
const tagBucketCache = new Map();
function loadTagIndex() {
  if (!tagIndexPromise) {
    tagIndexPromise = fetch("/data/tags-index.json")
      .then(response => {
        if (!response.ok) throw new Error(`Could not load tag index (${response.status})`);
        return response.json();
      }).catch(err => { tagIndexPromise = null; throw err; });
  }
  return tagIndexPromise;
}
function loadTagBucket(file) {
  if (!tagBucketCache.has(file)) {
    const promise = fetch("/data/" + file)
      .then(response => {
        if (!response.ok) throw new Error(`Could not load ${file} (${response.status})`);
        return response.json();
      }).then(payload => (payload.issues || []).map(it => ({ ...it, s: it.sum || "" })))
      .catch(err => { tagBucketCache.delete(file); throw err; });
    tagBucketCache.set(file, promise);
  }
  return tagBucketCache.get(file);
}
function renderTag(slug, params, token) {
  skeletonListPage("Tags", "Tag", "Finding matching issues.", { grid: true, count: 8, showSeries: true });
  return loadTagIndex().then(index => {
    if (token !== routeToken) return;
    const tag = index.tags.find(entry => entry.slug === slug);
    if (!tag) { renderNotFound("That tag is not in the archive."); return; }
    skeletonListPage("Tags", `Tag: ${tag.label}`, `${num(tag.issues.length)} issues with this tag.`, { grid: true, count: tag.issues.length, showSeries: true });
    const needed = [...new Set(tag.issues.map(ref => ref[0]))];
    return Promise.all(needed.map(bucket => loadTagBucket(index.buckets[bucket])))
      .then(chunks => {
        if (token !== routeToken) return;
        const rows = new Map(needed.map((bucket, i) => [bucket, chunks[i]]));
        const items = tag.issues.map(([bucket, row]) => rows.get(bucket)[row]);
        if (items.some(item => !item || !tagList(item.tags).some(value => tagKey(value) === tag.key))) {
          throw new Error(`Stale tag index for ${tag.label}; rerun node tools/build-tags.mjs`);
        }
        items.sort(byCoverDate);
        rememberIssues(items);
        const path = "/tag/" + tag.slug;
        applyBaseSEO({
          path,
          title: `Tag: ${tag.label} | The Long Box`,
          description: `${num(items.length)} comic issues tagged ${tag.label} in The Long Box archive.`,
          crumbs: [{ name: "Tag: " + tag.label, path }],
          schema: { "@type": "CollectionPage", name: "Tag: " + tag.label, numberOfItems: items.length },
        });
        pageArea.removeAttribute("aria-busy");
        pageArea.innerHTML = `<header class="page-head">
          <p class="page-kicker">Tags</p>
          <h1 class="page-title">Tag: ${esc(tag.label)}</h1>
          <p class="page-lede">${num(items.length)} issue${items.length === 1 ? "" : "s"} with this tag.</p>
        </header><div id="tagBrowserHost"></div>`;
        mountIssueBrowser(document.getElementById("tagBrowserHost"), {
          items, params, showSeries: true, issueGrid: true, returnPath: path, focusSearch: false,
        });
      });
  });
}

// ---------- Views: one comic issue (/series/<slug>/<issue>, /all/<slug>/<issue>) ----------
function renderComic(seriesName, issue, token) {
  if (!SERIES_META[seriesName]) { renderNotFound(); return Promise.resolve(); }
  const meta = SERIES_META[seriesName];
  const canonicalPath = "/series/" + meta.slug + "/" + encodeURIComponent(issue);
  modalReturnPath = buildPath("series", { seriesName });
  if (!SERIES_CACHE.has(seriesName)) skeletonSimplePage(meta.era, `${seriesName} #${issue}`, "Loading this issue.", 1, "issue");
  return loadSeriesIssues(seriesName).then(items => {
    if (token !== routeToken) return;
    const idx = items.findIndex(it => String(it.i) === String(issue));
    if (idx < 0) {
      renderNotFound(`Issue #${issue} is not in the ${seriesName} archive. Browse the series or go back to the full reading order.`);
      return;
    }
    const item = items[idx];
    pageArea.removeAttribute("aria-busy");
    const enr = enrichmentFor(item);
    const writerValue = enr && enr.w ? enr.w : "";
    const summary = enr && enr.s ? enr.s : "";
    const tags = tagList(item.tags);
    const eraText = eraLabel(item.v);
    const readNow = isIssueRead(item.series, item.i);
    const writerRow = writerValue ? `<div><dt>Writers</dt><dd>${writerLinksHTML(writerValue)}</dd></div>` : "";
    const publishedLine = (typeof LongBoxSEO !== "undefined") ? LongBoxSEO.issueDateLine(item) : "";
    applyBaseSEO({
      title: (typeof LongBoxSEO !== "undefined") ? LongBoxSEO.issueTitle(item) : `${item.series} #${item.i} | The Long Box`,
      description: summary || `${item.series} #${item.i}, cover date ${item.d}. Part of The Long Box comic reading guide and Marvel reading order.`,
      path: canonicalPath,
      type: "article",
      crumbs: [{ name: "Series index", path: "/browse" }, { name: item.series, path: "/series/" + meta.slug }, { name: `#${item.i}`, path: canonicalPath }],
      schema: (typeof LongBoxSEO !== "undefined") ? LongBoxSEO.issueSchema(item, meta.slug) : null,
    });
    pageArea.innerHTML = `
      <nav class="crumbs" aria-label="Breadcrumb">
        <a href="/browse" data-link>Series</a><span aria-hidden="true">/</span>
        <a href="/series/${meta.slug}" data-link>${esc(item.series)}</a><span aria-hidden="true">/</span>
        <span aria-current="page">#${esc(item.i)}</span>
      </nav>
      <article class="comic-detail">
        <header class="page-head page-head--rich issue-head">
          <div class="issue-hero">
            ${typeCoverHTML(item.series, { cover: item.cover, issue: item.i, era: eraText, year: item.y })}
            <div class="issue-heading">
              <p class="issue-eyebrow"><a href="/series/${meta.slug}" data-link>${esc(item.series)}</a></p>
              <h1 class="page-title">${esc(item.series)} <span class="comic-issue-num">#${esc(item.i)}</span></h1>
              ${publishedLine ? `<p class="comic-sub">${esc(publishedLine)}</p>` : ""}
              <p class="comic-sub"><span class="comic-sub-meta">${esc(meta.first.y)}&ndash;${esc(meta.last.y)} &middot; ${num(meta.count)} issue${meta.count === 1 ? "" : "s"}</span></p>
            </div>
            <div class="issue-info">
              <dl class="comic-facts">
                <div><dt>Publisher</dt><dd>${esc(PUBLISHER_NAME)}</dd></div>
                <div><dt>Cover date</dt><dd>${esc(item.d)}</dd></div>
                ${item.sy ? `<div><dt>Story year</dt><dd>${esc(item.sy)}</dd></div>` : ""}
                <div><dt>Era</dt><dd>${esc(eraText)}</dd></div>
                <div><dt>Importance</dt><dd><span class="imp-tag ${impClass(item.imp)}">${esc(item.imp)}</span></dd></div>
              </dl>
              ${writerRow ? `<dl class="comic-people">${writerRow}</dl>` : ""}
              <div class="issue-actions">
                ${readBuyHTML(item.series, item.i)}
                <div class="comic-actions">
                  <button class="btn btn-ghost${readNow ? " is-read" : ""}" id="comicRead" type="button" aria-pressed="${readNow}">${readNow ? "Read \u2713" : "Mark as read"}</button>
                  <button class="btn btn-ghost" id="comicAddList" type="button">Add to list</button>
                </div>
              </div>
            </div>
          </div>
        </header>
        <nav class="issue-nav" aria-label="Previous and read next">
          <div class="nextprev nextprev--bar" id="comicNextPrev" aria-live="polite"><p class="related-empty">Finding the next issue in reading order&hellip;</p></div>
        </nav>
        ${summary ? `<section class="section comic-section" aria-labelledby="whatHappensH">
          <h2 class="section-title" id="whatHappensH"><span class="section-num">Story</span> What happens</h2>
          <p class="comic-summary">${esc(summary)}</p>
        </section>` : ""}
        ${tags.length ? `<section class="section comic-section" aria-labelledby="tagsH">
          <h2 class="section-title" id="tagsH"><span class="section-num">Tags</span> Tags</h2>
          <div class="comic-tags">${tags.map(tagPillHTML).join("")}</div>
        </section>` : ""}
        <section class="section comic-section" id="comicRelated" aria-labelledby="relatedH" hidden></section>
      </article>`;
    const readBtn = document.getElementById("comicRead");
    if (readBtn) {
      readBtn.setAttribute("aria-label", readNow ? `Read: ${item.series} #${item.i}, click to mark unread` : `Mark as read: ${item.series} #${item.i}`);
      readBtn.addEventListener("click", () => {
        const nowRead = !isIssueRead(item.series, item.i);
        setIssueRead(item.series, item.i, nowRead);
        readBtn.textContent = nowRead ? "Read \u2713" : "Mark as read";
        readBtn.setAttribute("aria-pressed", String(nowRead));
        readBtn.classList.toggle("is-read", nowRead);
        readBtn.setAttribute("aria-label", nowRead ? `Read: ${item.series} #${item.i}, click to mark unread` : `Mark as read: ${item.series} #${item.i}`);
      });
    }
    const addBtn = document.getElementById("comicAddList");
    if (addBtn) addBtn.addEventListener("click", () => addToListDialog([{ series: item.series, i: item.i }]));
    renderComicNeighbours(item);
    renderRelatedBlock(document.getElementById("comicRelated"), seriesName, items, item);
  });
}

// ---------- Views: not found ----------
function renderNotFound(lede) {
  modalReturnPath = "/";
  applyBaseSEO({
    title: "Page Not Found — The Long Box",
    description: "That page is not in the archive. Browse the comic database, follow the Marvel reading order, or find where to start with comics.",
    path: "/",
    noindex: true,
  });
  pageArea.removeAttribute("aria-busy");
  pageArea.innerHTML = `
    <header class="page-head">
      <p class="page-kicker">404</p>
      <h1 class="page-title">Not in the archive</h1>
      <p class="page-lede">${lede ? esc(lede) : `That series or page does not exist. <a class="text-link" href="/" data-link>Go to the front page</a> or <a class="text-link" href="/browse" data-link>browse all series</a>.`}</p>
    </header>`;
}

// ---------- Views: about ----------
function renderAbout() {
  modalReturnPath = "/about";
  applyBaseSEO({
    title: "About The Long Box — Comic Reading Guide & Database",
    description: "What The Long Box is: a fan-made comic reading guide and comic database. How the importance tiers, event tags and eras work, and what is coming next: DC comics and more Marvel universes.",
    path: "/about",
    crumbs: [{ name: "About", path: "/about" }],
    schema: { "@type": "AboutPage", name: "About The Long Box" },
  });
  pageArea.removeAttribute("aria-busy");
  const impRows = [
    ["Essential", "Core to Marvel Universe continuity &mdash; origin stories, major first appearances, foundational events."],
    ["Major", "Significant continuity impact &mdash; key villain debuts, major status-quo shifts, crossover chapters."],
    ["Recommended", "Enjoyable and continuity-relevant, not strictly required."],
    ["Semi Optional", "Minor continuity relevance; safe to skip without losing the throughline."],
    ["Optional", "Standalone or minor stories with little lasting impact."],
    ["Reference Only", "Included for completeness; largely irrelevant to ongoing continuity."],
  ];
  const tagRows = [
    ["Origin", "The character's origin story is told or retold."],
    ["First Appearance", "A character, team, or concept appears for the first time."],
    ["Major Villain Debut", "A recurring antagonist's first appearance."],
    ["Team Formation", "A team is formed, reformed, or its roster changes significantly."],
    ["Crossover", "Story spans multiple series or issues."],
    ["Major Event", "Part of a line-wide crossover event."],
    ["Character Death", "A named character dies."],
    ["Character Return", "A previously absent character reappears."],
    ["Costume Change", "A significant costume or identity change."],
    ["Status Quo Change", "A lasting change to a character's or team's situation."],
    ["Final Issue", "The last issue of a volume/series before cancellation, retitling, or renumbering."],
    ["Series Rename", "A title is renamed or relaunched."],
    ["Annual", "An Annual-format issue."],
    ["Tie In", "A tie-in issue necessary to follow a crossover event."],
    ["Number One Issue", "A #1 issue (new series, relaunch, or renumbering)."],
  ];
  pageArea.innerHTML = `
    <header class="page-head">
      <p class="page-kicker">About this project</p>
      <h1 class="page-title">About The Long Box</h1>
      <p class="page-lede">A hand-curated comic reading guide and comic database, growing one era at a time. The Marvel reading order is the first collection; DC comics and more Marvel universes are coming.</p>
    </header>

    <section class="section prose">
      <h2 class="section-title"><span class="section-num">01</span> What is The Long Box?</h2>
      <p>The Long Box is a free <strong>comic reading guide</strong> and <strong>comic database</strong>. The goal is a single, clear <strong>comic reading order</strong> for every kind of comic, across many eras and types of comics. The first collection is the <strong>Marvel reading order</strong>: <strong>Earth-616</strong>, the primary continuity where nearly every classic Marvel story unfolds. From <em>Fantastic Four</em> #1 in November 1961 through 2026, every issue of every series is catalogued here, alongside its era, key issues, writers, and tags. Marvel's Earth-616 is one part of the guide, not the whole of it.</p>
    </section>

    <section class="section prose">
      <h2 class="section-title"><span class="section-num">02</span> Why this guide exists</h2>
      <p>Marvel's shared universe is one of the great achievements of modern storytelling &mdash; and also one of the most intimidating to approach. Between crossovers, tie-ins, character debuts, and status-quo shifts, the natural question for anyone <strong>new to comics</strong> &mdash; "<strong>where to start with comics?</strong>" &mdash; often has no obvious answer. The Long Box exists to make that answer plain: read every issue in the order it was originally published, and let <strong>publication order</strong> reveal the shared world as its readers first experienced it. The same idea will carry into DC comics and other comic universes as they join the database.</p>
      <p>This site is a fan-made project. It exists to celebrate the writers, artists, and editors who built these universes, and to help readers navigate a <strong>comic book timeline</strong> without needing spreadsheets, forum threads, or half-broken wiki pages. Search the comic database by year, creator or character, or follow the reading order from the beginning.</p>
    </section>

    <section class="section prose">
      <h2 class="section-title"><span class="section-num">03</span> How to use The Long Box</h2>
      <ul>
        <li><strong>Browse by series.</strong> Every series in the comic database has its own page with a full <strong>comic chronology</strong>, writer credits, and key-issue markers.</li>
        <li><strong>Read in publication order.</strong> The <em>Full reading order</em> view interleaves every series month by month &mdash; the closest thing to reading Marvel the way its earliest fans did. You can also browse comic book issues by year, by creator or by character name through search.</li>
        <li><strong>Search universally.</strong> The search understands series names, issue numbers, years, eras, writers, keywords, and even partial phrases or shorthand. Try "Stan Lee", "x men 1963", "asm", or "doom".</li>
        <li><strong>Filter by importance and writer.</strong> Every issue is tagged Essential, Major, Recommended, Semi Optional, Optional, or Reference Only, and you can select several tiers or eras at once &mdash; so you can plan the reading path that fits your time.</li>
        <li><strong>Track your progress.</strong> Tap the marker on any issue to record it as read. Your progress lives in this browser and never leaves it.</li>
      </ul>
    </section>

    <section class="section prose">
      <h2 class="section-title"><span class="section-num">04</span> What do the importance tiers mean?</h2>
      <p>Every issue is rated on how important it is to the overall storyline, so you can choose how deep to go:</p>
      <table class="rule-table"><tbody>
        ${impRows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("")}
      </tbody></table>
    </section>

    <section class="section prose">
      <h2 class="section-title"><span class="section-num">05</span> What do the event tags mean?</h2>
      <p>Issues can carry one or more tags marking what kind of moment they are:</p>
      <table class="rule-table"><tbody>
        ${tagRows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("")}
      </tbody></table>
    </section>

    <section class="section prose">
      <h2 class="section-title"><span class="section-num">06</span> Eras covered so far</h2>
      <p>The archive currently covers ${MANIFEST.eras.length} publication eras of Earth-616, ${num(MANIFEST.issueCount)} issues in all:</p>
      <ul>
        ${MANIFEST.eras.map(era => {
          const r = eraRange(era.name);
          return `<li><strong>${esc(eraLabel(era.name))} (${esc(r.from)} &ndash; ${esc(r.to)}).</strong> ${ERA_NOTES[era.name] || ""} ${num(eraCount(era.name))} issues.</li>`;
        }).join("")}
      </ul>
    </section>

    <section class="section prose">
      <h2 class="section-title"><span class="section-num">07</span> What a good reading path looks like</h2>
      <p>There is no single correct <strong>Marvel reading path</strong>, but a common approach is to start with <em>Fantastic Four</em> and <em>Amazing Spider-Man</em>, then let the crossovers pull you outward. Follow the "Essential" badge to hit every landmark first appearance, origin, and <strong>Marvel event</strong>; return later for the Recommended and Semi Optional issues that fill in the texture. For a purist experience, use <em>Full reading order</em> and read one month at a time.</p>
    </section>

    <section class="section prose">
      <h2 class="section-title"><span class="section-num">08</span> A note on scope</h2>
      <p>The Long Box is being built with depth and accuracy first, breadth after. The Marvel reading order covers five eras from the Silver Age to the New Era, and the newest volume is still being filled in issue by issue. The plan from here runs outward: more Marvel universes such as the <strong>Ultimate Universe</strong> and <strong>What If</strong>, and &mdash; further down the road &mdash; <strong>DC comics</strong> and other publishers and comic universes. There are many eras and types of comics to cover, and the Marvel Earth-616 reading order is where this comic reading guide starts, not where the idea of it ends.</p>
      <p>This site is not affiliated with Marvel Entertainment or any publisher. All character names, series titles, and trademarks belong to their respective owners. The Long Box is a fan-made educational and archival resource created out of love for comics.</p>
    </section>
  `;
}

// ---------- Views: where to start ----------
function renderStart(token) {
  modalReturnPath = "/start";
  applyBaseSEO({
    title: "Where to start with comics — Marvel reading order | The Long Box",
    description: "Where to start with the Marvel reading order: six guided entry points into the archive, from the 1961 beginning and 1975 to the big events, a modern number one, a short run and the newest issues. A comic reading guide for new readers.",
    path: "/start",
    crumbs: [{ name: "Where to start", path: "/start" }],
    schema: { "@type": "WebPage", name: "Where to start — Marvel reading order" },
  });
  skeletonSimplePage("Where to start", "Pick an entry point", "Loading the archive to find real issues to start from.", 6, "cards");
  return loadAllIssues().then(items => {
    if (token !== routeToken) return;
    pageArea.removeAttribute("aria-busy");
    const byKey = new Map(items.map(it => [it.series + "#" + it.i, it]));
    const find = (series, issue) => byKey.get(series + "#" + issue);
    const firstOfSeries = (name) => items.find(it => it.series === name);
    const tagHas = (item, tag) => !!item && tagList(item.tags).includes(tag);
    const link = (item) => `<a class="stop-link" href="/all/${slugify(item.series)}/${encodeURIComponent(item.i)}" data-link>
      <span class="stop-link-name">${esc(item.series)} <b>#${esc(item.i)}</b></span>
      <span class="stop-link-meta">${esc(item.d)} &middot; ${esc(eraLabel(item.v))}</span>
    </a>`;
    const stops = [];

    const firstIssues = [find("Fantastic Four", "1"), find("Amazing Fantasy", "15"), find("Avengers", "1")].filter(Boolean);
    stops.push({
      title: "The beginning",
      reason: `The archive opens in ${items[0].d}. These first issues introduce the shared universe from the ground floor.`,
      links: (firstIssues.length ? firstIssues : items.slice(0, 3)).map(link).join(""),
    });

    const bronze = [find("Giant-Size X-Men", "1"), find("X-Men", "94"), find("Iron Fist", "1")].filter(Boolean);
    const bronzeFallback = items.filter(it => it.y === 1975).slice(0, 3);
    const bronzeCount = items.filter(it => it.y === 1975).length;
    stops.push({
      title: "Jump to 1975",
      reason: `${num(bronzeCount)} issues carry a 1975 cover date, the start of a new wave of titles. A reader can enter here without the fourteen years before it.`,
      links: (bronze.length ? bronze : bronzeFallback).map(link).join(""),
    });

    // Event series, not tie-ins: the series' own first issue must carry the
    // Major Event tag, and a long event family counts once.
    const eventCounts = new Map();
    let eventIssueCount = 0;
    items.forEach(it => {
      if (!tagHas(it, "Major Event")) return;
      eventIssueCount++;
      eventCounts.set(it.series, (eventCounts.get(it.series) || 0) + 1);
    });
    const eventFamilies = new Set();
    const eventLinks = [];
    [...eventCounts.entries()]
      // Tie-in lines usually carry a colon ("Event: The Fearless"); the main
      // event series does not. This keeps the entry points to real events.
      .filter(([name, count]) => count >= 7 && !name.includes(":") && tagHas(firstOfSeries(name), "Major Event"))
      .sort((a, b) => b[1] - a[1])
      .forEach(([name]) => {
        const family = name.replace(/\s*\(\d{4}\)$/, "").replace(/^Marvel Super Heroes /, "");
        if (eventFamilies.has(family) || eventLinks.length >= 3) return;
        eventFamilies.add(family);
        eventLinks.push(firstOfSeries(name));
      });
    if (eventLinks.length) {
      stops.push({
        title: "The big events",
        reason: `${num(eventIssueCount)} issues in the archive are tagged Major Event. Each link below is the first issue of an event series; follow one forward.`,
        links: eventLinks.filter(Boolean).map(link).join(""),
      });
    }

    const modernAll = items.filter(it => it.y >= 2016 && tagHas(it, "Number One Issue"));
    const modernStrong = modernAll.filter(it => it.imp === "Essential" || it.imp === "Major");
    const modern = (modernStrong.length >= 3 ? modernStrong : modernAll).slice(0, 3);
    if (modern.length) {
      stops.push({
        title: "A modern number one",
        reason: `${num(modernAll.length)} issues from 2016 onward are tagged as a number one. A fresh first issue is the cleanest modern entry.`,
        links: modern.map(link).join(""),
      });
    }

    const shortRun = MANIFEST.series
      .filter(s => /Limited Series/i.test(s.name) && s.count >= 4 && s.count <= 12)
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))[0];
    if (shortRun) {
      const runIssues = items.filter(it => it.series === shortRun.name).slice(0, 3);
      stops.push({
        title: "One short run",
        reason: `${shortRun.name} runs ${shortRun.count} issues, ${shortRun.first.d} to ${shortRun.last.d}. A complete story without a long crossover chain.`,
        links: runIssues.map(link).join("") + `<a class="stop-link" href="/series/${shortRun.slug}" data-link>
          <span class="stop-link-name">All ${esc(shortRun.name)} issues</span>
          <span class="stop-link-meta">${shortRun.count} issues &middot; series page</span>
        </a>`,
      });
    }

    const latest = items.slice(-3).reverse();
    stops.push({
      title: "The newest issues",
      reason: `The archive ends at ${items[items.length - 1].d}. Start here to follow the current line rather than its history.`,
      links: latest.map(link).join(""),
    });

    pageArea.innerHTML = `
      <header class="page-head">
        <p class="page-kicker">Where to start</p>
        <h1 class="page-title">Six ways in</h1>
        <p class="page-lede">Where to start with the Marvel reading order: you do not need to start in 1961. Pick one of these six entry points, then read forward at your own pace.</p>
      </header>
      <div class="stops">
        ${stops.map((stop, i) => `
          <section class="stop">
            <span class="stop-num" aria-hidden="true">${String(i + 1).padStart(2, "0")}</span>
            <div class="stop-body">
              <h2 class="stop-title">${esc(stop.title)}</h2>
              <p class="stop-reason">${esc(stop.reason)}</p>
              <div class="stop-links">${stop.links}</div>
            </div>
          </section>`).join("")}
      </div>
      <p class="section-foot">Want the numbers behind the archive? <a class="text-link" href="/stats" data-link>See the statistics</a>.</p>
    `;
  });
}

// ---------- Views: reading paths ----------
function renderPaths(token) {
  modalReturnPath = "/paths";
  applyBaseSEO({
    title: "Reading paths — Marvel comic reading order | The Long Box",
    description: "Reading paths through the Marvel reading order: five short guided routes through the archive, from the 1961 starter path to the biggest events. Add a whole path to a shareable list.",
    path: "/paths",
    crumbs: [{ name: "Reading paths", path: "/paths" }],
    schema: { "@type": "CollectionPage", name: "Reading paths — Marvel comic reading order", numberOfItems: 5 },
  });
  skeletonSimplePage("Reading paths", "Guided paths", "Finding the issues for each path.", 6, "cards");
  return loadAllIssues().then(items => {
    if (token !== routeToken) return;
    pageArea.removeAttribute("aria-busy");
    const byKey = new Map(items.map(it => [it.series + "#" + it.i, it]));
    const find = (series, issue) => byKey.get(series + "#" + issue);
    const step = (series, issue, why) => { const item = find(series, issue); return item ? { item, why } : null; };
    const definitions = [
      {
        title: "Starter path",
        blurb: "Six first issues from 1961 to 1964. Begin with the founding titles.",
        steps: [
          step("Fantastic Four", "1", "The first issue in the archive, Nov 1961."),
          step("Amazing Fantasy", "15", "First appearance issue from Aug 1962."),
          step("Avengers", "1", "The team's first issue, Sep 1963."),
          step("X-Men", "1", "The X-Men's first issue, Sep 1963."),
          step("Daredevil", "1", "Daredevil's first issue, Apr 1964."),
          step("Journey Into Mystery", "83", "Thor's first appearance issue, Aug 1962."),
        ],
      },
      {
        title: "X-Men path",
        blurb: "From the 1975 relaunch to the 1991 relaunch.",
        steps: [
          step("Giant-Size X-Men", "1", "The 1975 special that starts the new team."),
          step("X-Men", "94", "The first regular issue of the 1975 run."),
          step("X-Men", "129", "A 1980 issue in the Dark Phoenix run."),
          step("X-Men", "137", "The final issue of the Dark Phoenix Saga, Sep 1980."),
          step("X-Men", "141", "The first issue of Days of Future Past, Jan 1981."),
          step("X-Men (1991)", "1", "The first issue of the 1991 X-Men series."),
        ],
      },
      {
        title: "Avengers path",
        blurb: "Founding issues, the 1998 relaunch and the 2012 relaunch.",
        steps: [
          step("Avengers", "1", "The team's first issue, Sep 1963."),
          step("Avengers", "4", "Captain America joins in Mar 1964."),
          step("Avengers", "57", "The Vision's first appearance, Oct 1968."),
          step("Avengers (1998)", "1", "The 1998 relaunch issue."),
          step("New Avengers (2005)", "1", "The 2005 New Avengers first issue."),
          step("Avengers (2012)", "1", "The 2012 Avengers relaunch issue."),
        ],
      },
      {
        title: "Spider-Man path",
        blurb: "The first appearance and landmark issues of the main series.",
        steps: [
          step("Amazing Fantasy", "15", "Spider-Man's first appearance, Aug 1962."),
          step("Amazing Spider-Man", "1", "The first issue of the solo series, Mar 1963."),
          step("Amazing Spider-Man", "33", "A 1966 issue of the main series."),
          step("Amazing Spider-Man", "121", "A 1973 issue of the main series."),
          step("Amazing Spider-Man", "300", "The 300th issue, May 1988."),
        ],
      },
      {
        title: "Big events path",
        blurb: "The first issue of five event series, from 1984 to 2016.",
        steps: [
          step("Marvel Super Heroes Secret Wars", "1", "The first issue of the 1984 Secret Wars series."),
          step("Civil War", "1", "The first issue of the 2006 Civil War series."),
          step("Secret Invasion", "1", "The first issue of the 2008 Secret Invasion series."),
          step("Secret Wars (2015)", "1", "The first issue of the 2015 Secret Wars series."),
          step("Civil War II", "1", "The first issue of the 2016 Civil War II series."),
        ],
      },
    ].filter(path => path.steps.filter(Boolean).length >= 3);
    pageArea.innerHTML = `
      <header class="page-head">
        <p class="page-kicker">Reading paths</p>
        <h1 class="page-title">Guided paths</h1>
        <p class="page-lede">Reading paths through the Marvel reading order: short guided routes built from real issues. Follow one from start to finish, add the whole path to a list, or share it with a friend.</p>
      </header>
      ${definitions.map(path => {
        const steps = path.steps.filter(Boolean);
        return `<section class="path-block">
          <div class="path-head">
            <h2>${esc(path.title)}</h2>
            <p>${esc(path.blurb)}</p>
            <button class="btn btn-ghost path-add" type="button" data-path="${esc(path.title)}">Add path to a list</button>
          </div>
          <ol class="path-steps">
            ${steps.map(s => `<li><a href="/all/${slugify(s.item.series)}/${encodeURIComponent(s.item.i)}" data-link>
              <span class="path-step-name">${esc(s.item.series)} <b>#${esc(s.item.i)}</b></span>
              <span class="path-step-why">${esc(s.why)}</span>
              <span class="path-step-date">${esc(s.item.d)}</span>
            </a></li>`).join("")}
          </ol>
        </section>`;
      }).join("")}
    `;
    pageArea.querySelectorAll(".path-add").forEach(btn => {
      btn.addEventListener("click", () => {
        const path = definitions.find(p => p.title === btn.getAttribute("data-path"));
        if (path) addToListDialog(path.steps.filter(Boolean).map(s => ({ series: s.item.series, i: s.item.i })));
      });
    });
  });
}

// ---------- Views: stats ----------
// Count numeric stat values up from zero when they scroll into view.
function initCountUps(root) {
  if (!root) return;
  const els = Array.from(root.querySelectorAll("[data-count]"));
  if (!els.length) return;
  const animate = (el) => {
    if (el._counted) return;
    el._counted = true;
    const target = Number(el.getAttribute("data-count"));
    if (!isFinite(target)) return;
    el.setAttribute("aria-label", num(target));
    if (prefersReducedMotion()) { el.textContent = num(target); return; }
    const dur = 900;
    const start = performance.now();
    const tick = (now) => {
      const p = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = num(Math.round(target * eased));
      if (p < 1) requestAnimationFrame(tick);
      else el.textContent = num(target);
    };
    el.textContent = "0";
    requestAnimationFrame(tick);
  };
  if (typeof IntersectionObserver === "undefined") { els.forEach(animate); return; }
  const io = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) { animate(entry.target); io.unobserve(entry.target); }
    });
  }, { threshold: 0.25 });
  els.forEach(el => io.observe(el));
}
function renderStats(token) {
  modalReturnPath = "/stats";
  applyBaseSEO({
    title: "Archive Statistics — The Long Box Comic Database",
    description: `Issue counts, cover-date span, issues per decade and year, top writers and top series in The Long Box comic database of ${num(MANIFEST.issueCount)} Marvel issues.`,
    path: "/stats",
    crumbs: [{ name: "Archive statistics", path: "/stats" }],
    schema: { "@type": "WebPage", name: "Archive Statistics — The Long Box" },
  });
  skeletonSimplePage("Statistics", "Where you are", "Counting every issue and filing the numbers.", 8, "stats");
  return loadAllIssues().then(items => {
    if (token !== routeToken) return;
    pageArea.removeAttribute("aria-busy");
    const readCount = readCountFor(items);
    const lastRead = lastReadIssue();

    const decades = [];
    for (let d = 1960; d <= 2020; d += 10) {
      const count = items.filter(it => it.y >= d && it.y <= d + 9).length;
      if (count) decades.push({ label: d + "s", count });
    }
    const yearCounts = new Map();
    items.forEach(it => yearCounts.set(it.y, (yearCounts.get(it.y) || 0) + 1));
    const years = [...yearCounts.entries()].sort((a, b) => a[0] - b[0]);

    const writerCounts = new Map();
    items.forEach(it => {
      const enr = enrichmentFor(it);
      if (!enr || !enr.w) return;
      splitWriters(enr.w).forEach(name => {
        if (name) writerCounts.set(name, (writerCounts.get(name) || 0) + 1);
      });
    });
    const topWriters = [...writerCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
    const topSeries = MANIFEST.series.slice().sort((a, b) => b.count - a.count).slice(0, 20);

    const maxDecade = Math.max.apply(null, decades.map(d => d.count).concat([1]));
    const maxYear = years.reduce((m, y) => Math.max(m, y[1]), 0);
    const readPct = items.length ? (readCount / items.length) * 100 : 0;

    const barRow = (label, count, max) => `
      <div class="bar-row">
        <span>${esc(label)}</span>
        <span class="bar-track" aria-hidden="true"><i style="width:${Math.max(1, Math.round((count / max) * 100))}%"></i></span>
        <span class="bar-value">${num(count)}</span>
      </div>`;

    pageArea.innerHTML = `
      <header class="page-head">
        <p class="page-kicker">Statistics</p>
        <h1 class="page-title">Where you are</h1>
        <p class="page-lede">A quick look at the size and shape of the archive: how many issues and series there are, who wrote the most, and how the collection grew year by year.</p>
      </header>
      <dl class="stat-grid">
        <div class="stat-cell"><dt>Issues</dt><dd data-count="${items.length}">${num(items.length)}</dd><dd class="stat-sub">in reading order</dd></div>
        <div class="stat-cell"><dt>Series</dt><dd data-count="${MANIFEST.series.length}">${num(MANIFEST.series.length)}</dd><dd class="stat-sub">titles in the archive</dd></div>
        <div class="stat-cell"><dt>Cover dates</dt><dd class="stat-range">${esc(MANIFEST.firstDate || "1961")} &ndash; ${esc(MANIFEST.lastDate || "2026")}</dd><dd class="stat-sub">first to last issue</dd></div>
        <div class="stat-cell"><dt>Writers</dt><dd data-count="${writerCounts.size}">${num(writerCounts.size)}</dd><dd class="stat-sub">distinct credited names</dd></div>
      </dl>

      <section class="bar-section">
        <h2 class="section-title">Issues per decade</h2>
        <div class="bar-list">${decades.map(d => barRow(d.label, d.count, maxDecade)).join("")}</div>
      </section>

      <section class="bar-section">
        <h2 class="section-title">Issues per year</h2>
        <div class="bar-grid">${years.map(([y, c]) => barRow(String(y), c, maxYear)).join("")}</div>
      </section>

      <div class="split">
        <section>
          <h2 class="section-title">Top 20 writers</h2>
          <div class="rank-list">${topWriters.map(([name, count], i) => `
            <div class="rank-row"><span class="rank-num">${String(i + 1).padStart(2, "0")}</span><span class="rank-name">${esc(name)}</span><span class="rank-value">${num(count)}</span></div>`).join("")}</div>
        </section>
        <section>
          <h2 class="section-title">Top 20 series</h2>
          <div class="rank-list">${topSeries.map((s, i) => `
            <div class="rank-row"><span class="rank-num">${String(i + 1).padStart(2, "0")}</span><span class="rank-name"><a href="/series/${s.slug}" data-link>${esc(s.name)}</a></span><span class="rank-value">${num(s.count)}</span></div>`).join("")}</div>
        </section>
      </div>

      <section class="bar-section">
        <h2 class="section-title">Your reading</h2>
        <div class="read-summary">
          <p>Read marks are stored in this browser only. They are not sent anywhere.</p>
          <div class="read-figure"><span data-count="${readCount}">${num(readCount)}</span> / ${num(items.length)}</div>
          <div class="read-track" aria-hidden="true"><i style="width:${readPct.toFixed(1)}%"></i></div>
          <p>${readCount ? readPct.toFixed(1) + "% of the archive marked read." : "No issues marked read yet. Use the check box on any issue row."}</p>
          <p class="last-read">${lastRead
            ? `Last read: <a class="text-link" href="/all/${slugify(lastRead.series)}/${encodeURIComponent(lastRead.i)}" data-link>${esc(lastRead.series)} #${esc(lastRead.i)}</a>`
            : "Last read: none yet."}</p>
        </div>
      </section>
    `;
    initCountUps(pageArea);
  });
}

// ---------- Views: timeline ----------
function renderTimeline(token) {
  modalReturnPath = "/timeline";
  const tlYearKeys = LB_META && LB_META.yearCounts ? Object.keys(LB_META.yearCounts).map(Number).sort((a, b) => a - b) : [];
  const tlFirst = tlYearKeys.length ? tlYearKeys[0] : MANIFEST.minYear;
  const tlLast = tlYearKeys.length ? tlYearKeys[tlYearKeys.length - 1] : MANIFEST.maxYear;
  const tlCount = tlYearKeys.length || (MANIFEST.maxYear - MANIFEST.minYear + 1);
  applyBaseSEO({
    title: "Marvel comics timeline | The Long Box",
    description: `The Marvel comics timeline covers ${tlCount} years of comics, ${tlFirst} to ${tlLast}. Every cover year with its issue count and biggest series; pick a year to open it in the Marvel reading order.`,
    path: "/timeline",
    crumbs: [{ name: "Timeline by year", path: "/timeline" }],
    schema: { "@type": "CollectionPage", name: "Marvel comics timeline" },
  });
  skeletonSimplePage("Timeline", "Year by year", "Loading the archive to count each year.", 8, "timeline");
  return loadAllIssues().then(items => {
    if (token !== routeToken) return;
    pageArea.removeAttribute("aria-busy");
    const yearMap = new Map();
    items.forEach(it => {
      if (!yearMap.has(it.y)) yearMap.set(it.y, { count: 0, series: new Map() });
      const entry = yearMap.get(it.y);
      entry.count++;
      entry.series.set(it.series, (entry.series.get(it.series) || 0) + 1);
    });
    const years = [...yearMap.entries()].sort((a, b) => a[0] - b[0]);
    const max = years.reduce((m, [, entry]) => Math.max(m, entry.count), 0);
    pageArea.innerHTML = `
      <header class="page-head">
        <p class="page-kicker">Cover-date timeline</p>
        <h1 class="page-title">Year by year</h1>
        <p class="page-lede">The timeline covers ${years.length} years of Marvel comics, from ${years[0][0]} to ${years[years.length - 1][0]}. Each card shows how many issues came out that year and the series with the most. Open a year to read its issues in order.</p>
      </header>
      <div class="timeline-years">
        ${years.map(([year, entry]) => {
          const top = [...entry.series.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
          const pct = Math.max(3, Math.round((entry.count / max) * 100));
          return `<a class="year-block" href="/all?year=${year}" data-link>
            <span class="yb-year">${year}</span>
            <span class="yb-count">${num(entry.count)} issues</span>
            <span class="yb-bar" aria-hidden="true"><i style="width:${pct}%"></i></span>
            <span class="yb-top">${esc(top[0])}</span>
          </a>`;
        }).join("")}
      </div>
    `;
  });
}

// ---------- Creator index ----------
let CREATOR_INDEX = null;
let CREATOR_INDEX_FOR = null;
function creatorIndex(items) {
  if (CREATOR_INDEX && CREATOR_INDEX_FOR === items) return CREATOR_INDEX;
  const byName = new Map();
  items.forEach(it => {
    const enr = enrichmentFor(it);
    splitWriters(enr && enr.w).forEach(name => {
      if (!byName.has(name)) byName.set(name, []);
      const list = byName.get(name);
      const last = list[list.length - 1];
      if (!last || last.series !== it.series || String(last.i) !== String(it.i)) list.push(it);
    });
  });
  const names = [...byName.keys()].sort();
  const used = new Set();
  const list = names.map(name => {
    let slug = creatorSlug(name);
    if (used.has(slug)) {
      let n = 2;
      while (used.has(slug + "-" + n)) n++;
      slug = slug + "-" + n;
    }
    used.add(slug);
    return { name, slug, items: byName.get(name) };
  });
  CREATOR_INDEX = { list, bySlug: new Map(list.map(entry => [entry.slug, entry])) };
  CREATOR_INDEX_FOR = items;
  return CREATOR_INDEX;
}

// ---------- Views: creators directory ----------
function renderCreators(token) {
  modalReturnPath = "/creators";
  applyBaseSEO({
    title: "Comic Writers — Browse by Creator | The Long Box",
    description: `All ${num(LB_META ? LB_META.writerCount : 0)} writers credited in The Long Box comic database, with issue counts and a page for each creator. Browse comic book issues by creator and follow their Marvel reading order.`,
    path: "/creators",
    crumbs: [{ name: "Writers", path: "/creators" }],
    schema: { "@type": "CollectionPage", name: "Comic Writers — Every Credited Writer" },
  });
  skeletonSimplePage("Creators", "Every credited writer", "Reading the writer field from every issue.", 8);
  return loadAllIssues().then(items => {
    if (token !== routeToken) return;
    pageArea.removeAttribute("aria-busy");
    const { list } = creatorIndex(items);
    // Keep descriptions identical to tools/build-routes.mjs.
    applyBaseSEO({
      title: "Comic Writers — Browse by Creator | The Long Box",
      description: `All ${num(list.length)} writers credited in The Long Box comic database, with issue counts and a page for each creator. Browse comic book issues by creator and follow their Marvel reading order.`,
      path: "/creators",
      crumbs: [{ name: "Writers", path: "/creators" }],
      schema: { "@type": "CollectionPage", name: "Comic Writers — Browse by Creator", numberOfItems: list.length },
    });
    const sorted = list.slice().sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name));
    const params = new URLSearchParams(window.location.search);
    const state = { q: params.get("q") || "", page: Math.max(1, parseInt(params.get("page"), 10) || 1) };

    pageArea.innerHTML = `
      <header class="page-head">
        <p class="page-kicker">Creators &middot; comic database</p>
        <h1 class="page-title">Every credited writer</h1>
        <p class="page-lede">Meet the writers behind the comics. Pick a name to see every issue they worked on, grouped by series and ready to open in the Marvel reading order.</p>
      </header>
      <div class="directory-bar">
        <label class="field" for="creatorFilter"><span class="field-label">Filter writers</span>
          <input id="creatorFilter" class="field-input" type="search" placeholder="Find a writer" autocomplete="off" aria-controls="creatorResults" value="${esc(state.q)}">
        </label>
        <span class="directory-count" id="creatorFilterCount" role="status" aria-live="polite"></span>
      </div>
      <h2 class="visually-hidden">Writers</h2>
      <div class="creator-list" id="creatorResults"></div>
      <div class="pager-host" id="creatorPager"></div>`;

    const filter = document.getElementById("creatorFilter");
    const resultsEl = document.getElementById("creatorResults");
    const countEl = document.getElementById("creatorFilterCount");
    const pagerEl = document.getElementById("creatorPager");
    let filtered = [];

    function syncURL() {
      replaceURLParams({ q: state.q, page: state.page > 1 ? state.page : "" });
    }
    function draw() {
      const total = filtered.length;
      const pages = Math.max(1, Math.ceil(total / CREATOR_PER_PAGE));
      if (state.page > pages) state.page = pages;
      if (state.page < 1) state.page = 1;
      syncURL();
      countEl.textContent = `${num(total)} writer${total === 1 ? "" : "s"}`;
      const start = (state.page - 1) * CREATOR_PER_PAGE;
      const slice = filtered.slice(start, start + CREATOR_PER_PAGE);
      if (!total) {
        resultsEl.innerHTML = `<p class="empty-msg">No writer name matches &ldquo;${esc(state.q)}&rdquo;.</p>`;
      } else {
        resultsEl.innerHTML = slice.map(entry => {
          const rank = sorted.indexOf(entry) + 1;
          return `<a class="creator-row" href="/creator/${entry.slug}" data-link>
            <span class="creator-rank">${String(rank).padStart(3, "0")}</span>
            <span class="creator-name">${esc(entry.name)}</span>
            <span class="creator-meta">${num(entry.items.length)} issue${entry.items.length === 1 ? "" : "s"}</span>
          </a>`;
        }).join("");
      }
      renderPager(pagerEl, state.page, pages, (n) => {
        state.page = n;
        draw();
        const top = resultsEl.getBoundingClientRect().top + window.scrollY - 84;
        window.scrollTo({ top: Math.max(0, top), behavior: prefersReducedMotion() ? "auto" : "smooth" });
        countEl.focus({ preventScroll: true });
      }, "Writer pages");
    }
    function computeFiltered() {
      const q = state.q.trim().toLowerCase();
      return q ? sorted.filter(entry => entry.name.toLowerCase().includes(q)) : sorted;
    }
    let timer;
    filter.addEventListener("input", () => {
      clearTimeout(timer);
      const val = filter.value;
      timer = setTimeout(() => {
        state.q = val;
        state.page = 1;
        filtered = computeFiltered();
        draw();
      }, 140);
    });
    filtered = computeFiltered();
    draw();
  });
}

// ---------- Views: one creator ----------
function renderCreator(slug, token) {
  modalReturnPath = "/creators";
  skeletonSimplePage("Creator", "Loading writer", "Collecting this writer's issues.", 7);
  return loadAllIssues().then(items => {
    if (token !== routeToken) return;
    pageArea.removeAttribute("aria-busy");
    const entry = creatorIndex(items).bySlug.get(slug);
    if (!entry) { renderNotFound(); return; }
    const issues = entry.items;
    const groups = new Map();
    issues.forEach(it => {
      if (!groups.has(it.series)) groups.set(it.series, []);
      groups.get(it.series).push(it);
    });
    const groupList = [...groups.entries()];
    const count = issues.length;
    let firstYear = null;
    let lastYear = null;
    issues.forEach(it => {
      if (!it.y) return;
      if (firstYear === null || it.y < firstYear) firstYear = it.y;
      if (lastYear === null || it.y > lastYear) lastYear = it.y;
    });
    const factLine = LongBoxSEO.creatorFactLine(entry.name, count, firstYear, lastYear);
    const filterHref = "/all?writer=" + encodeURIComponent(entry.name);
    applyBaseSEO({
      title: LongBoxSEO.creatorTitle(entry.name),
      description: `${factLine} See every issue credited to ${entry.name}, grouped by series, in The Long Box comic database and Marvel reading order.`,
      path: "/creator/" + entry.slug,
      crumbs: [{ name: "Writers", path: "/creators" }, { name: entry.name, path: "/creator/" + entry.slug }],
      schema: { "@type": "Person", name: entry.name },
    });

    pageArea.innerHTML = `
      <header class="page-head">
        <p class="page-kicker">Creator &middot; writer</p>
        <h1 class="page-title">${esc(entry.name)}</h1>
        <p class="page-lede">${esc(factLine)} Every issue credited to ${esc(entry.name)} across ${groupList.length} series. Browse them by series, or open the full reading order to see where they fit.</p>
        <div class="creator-actions">
          <a class="btn btn-ghost" href="${filterHref}" data-link>Open in full reading order</a>
          <button class="btn btn-ghost" id="addCreatorList" type="button">Add all to a list</button>
        </div>
      </header>
      <h2 class="visually-hidden">Issues by series</h2>
      <div class="creator-groups" id="creatorGroups"></div>
      <div class="pager-host" id="creatorPager"></div>`;

    const groupsEl = document.getElementById("creatorGroups");
    const pagerEl = document.getElementById("creatorPager");
    const totalPages = Math.max(1, Math.ceil(groupList.length / CREATOR_GROUPS_PER_PAGE));
    let page = Math.min(totalPages, Math.max(1, parseInt(new URLSearchParams(window.location.search).get("page"), 10) || 1));

    function drawGroups() {
      replaceURLParams({ page: page > 1 ? page : "" });
      const start = (page - 1) * CREATOR_GROUPS_PER_PAGE;
      const slice = groupList.slice(start, start + CREATOR_GROUPS_PER_PAGE);
      groupsEl.innerHTML = slice.map(([series, seriesIssues]) => {
        const shown = seriesIssues.slice(0, CREATOR_GROUP_ISSUE_CAP);
        const more = seriesIssues.length > shown.length
          ? `<a class="creator-more" href="/all?writer=${encodeURIComponent(entry.name)}&amp;series=${encodeURIComponent(series)}" data-link>See all ${num(seriesIssues.length)} issues in the reading order &rarr;</a>`
          : "";
        return `<section class="creator-group">
          <h3 class="creator-group-head">
            <a href="/series/${slugify(series)}" data-link>${esc(series)}</a>
            <span>${num(seriesIssues.length)} issue${seriesIssues.length === 1 ? "" : "s"} &middot; ${seriesIssues[0].y}&ndash;${seriesIssues[seriesIssues.length - 1].y}</span>
          </h3>
          <div class="creator-issues">
            ${shown.map(it => `<a class="creator-issue" href="${issuePageHref(it)}" data-link>
              <span class="ci-num">#${esc(it.i)}</span>
              <span class="ci-date">${esc(it.d)}</span>
            </a>`).join("")}
          </div>
          ${more}
        </section>`;
      }).join("");
      renderPager(pagerEl, page, totalPages, (n) => {
        page = n;
        drawGroups();
        const top = groupsEl.getBoundingClientRect().top + window.scrollY - 84;
        window.scrollTo({ top: Math.max(0, top), behavior: prefersReducedMotion() ? "auto" : "smooth" });
        const pageAreaEl = document.getElementById("pageArea");
        if (pageAreaEl) pageAreaEl.focus({ preventScroll: true });
      }, "Series groups");
    }
    drawGroups();
    const addBtn = document.getElementById("addCreatorList");
    if (addBtn) addBtn.addEventListener("click", () => addToListDialog(issues.map(it => ({ series: it.series, i: it.i }))));
  });
}

// ---------- Event index ----------
let EVENT_INDEX = null;
let EVENT_INDEX_FOR = null;
function eventIndex(items) {
  if (EVENT_INDEX && EVENT_INDEX_FOR === items) return EVENT_INDEX;
  const map = new Map();
  items.forEach(it => {
    tagList(it.tags).forEach(tag => {
      const m = tag.match(/^(Tie In|Crossover)\s*:\s*(.+)$/i);
      if (!m) return;
      const name = normaliseEventName(m[2]);
      if (!name) return;
      if (!map.has(name)) map.set(name, { name, items: [], main: [], tie: [] });
      const entry = map.get(name);
      if (!entry.items.some(x => x.series === it.series && String(x.i) === String(it.i))) entry.items.push(it);
      const bucket = /^Crossover/i.test(m[1]) ? entry.main : entry.tie;
      if (!bucket.some(x => x.series === it.series && String(x.i) === String(it.i))) bucket.push(it);
    });
  });
  const list = [...map.values()];
  list.forEach(entry => {
    entry.items.sort(byCoverDate);
    entry.main.sort(byCoverDate);
    entry.tie.sort(byCoverDate);
    const mainKeys = new Set(entry.main.map(it => it.series + "#" + it.i));
    entry.tie = entry.tie.filter(it => !mainKeys.has(it.series + "#" + it.i));
  });
  const names = list.map(e => e.name).sort();
  const used = new Set();
  const bySlug = new Map();
  names.forEach(name => {
    let slug = eventSlug(name);
    if (used.has(slug)) {
      let n = 2;
      while (used.has(slug + "-" + n)) n++;
      slug = slug + "-" + n;
    }
    used.add(slug);
    const entry = list.find(e => e.name === name);
    entry.slug = slug;
    bySlug.set(slug, entry);
  });
  list.sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name));
  EVENT_INDEX = { list, bySlug };
  EVENT_INDEX_FOR = items;
  return EVENT_INDEX;
}

// ---------- Views: events directory ----------
function renderEvents(token) {
  modalReturnPath = "/events";
  applyBaseSEO({
    title: "Event Guides — Marvel Crossover Reading Orders | The Long Box",
    description: `Reading guides for ${LB_META ? LB_META.eventCount : 0} Marvel crossover events, built from the issue tags: main event series and tie-ins in cover-date order. Part of The Long Box comic reading guide.`,
    path: "/events",
    crumbs: [{ name: "Event guides", path: "/events" }],
    schema: { "@type": "CollectionPage", name: "Event Guides — Marvel Crossover Reading Orders" },
  });
  skeletonSimplePage("Events", "Event guides", "Building the event list from real issue tags.", 8);
  return loadAllIssues().then(items => {
    if (token !== routeToken) return;
    pageArea.removeAttribute("aria-busy");
    const { list } = eventIndex(items);
    applyBaseSEO({
      title: "Event Guides — Marvel Crossover Reading Orders | The Long Box",
      description: `Reading guides for ${list.length} Marvel crossover events, built from the issue tags: main event series and tie-ins in cover-date order. Part of The Long Box comic reading guide.`,
      path: "/events",
      crumbs: [{ name: "Event guides", path: "/events" }],
      schema: { "@type": "CollectionPage", name: "Event Guides — Marvel Crossover Reading Orders", numberOfItems: list.length },
    });
    pageArea.innerHTML = `
      <header class="page-head">
        <p class="page-kicker">Events &middot; Marvel reading order</p>
        <h1 class="page-title">Event guides</h1>
        <p class="page-lede">Big crossover events bring several series together into one story. Pick an event to see its main series and tie-ins in reading order, so you know what to read and when.</p>
      </header>
      <h2 class="visually-hidden">Events</h2>
      <div class="event-list">
        ${list.map(entry => `<a class="event-row" href="/event/${entry.slug}" data-link>
          <span class="event-name">${esc(entry.name)}</span>
          <span class="event-meta">${num(entry.items.length)} issues &middot; ${entry.items[0].y}&ndash;${entry.items[entry.items.length - 1].y}</span>
        </a>`).join("")}
      </div>
    `;
  });
}

// ---------- Views: one event ----------
function eventIssueRow(it) {
  return `<a class="event-issue" href="/all/${slugify(it.series)}/${encodeURIComponent(it.i)}" data-link>
    <span class="ei-series">${esc(it.series)} <b>#${esc(it.i)}</b></span>
    <span class="ei-date">${esc(it.d)}</span>
  </a>`;
}
function renderEvent(slug, token) {
  modalReturnPath = "/events";
  skeletonSimplePage("Event", "Loading event", "Collecting the event's issues.", 7);
  return loadAllIssues().then(items => {
    if (token !== routeToken) return;
    pageArea.removeAttribute("aria-busy");
    const entry = eventIndex(items).bySlug.get(slug);
    if (!entry) { renderNotFound(); return; }
    const count = entry.items.length;
    const first = entry.items[0], last = entry.items[count - 1];
    const seriesCount = new Set(entry.items.map(it => it.series)).size;
    applyBaseSEO({
      title: `${entry.name} Reading Order — Event Guide | The Long Box`,
      description: `${entry.name} reading order: ${count} issue${count === 1 ? "" : "s"} across ${seriesCount} series, ${first.y}\u2013${last.y}. Main event series and tie-ins in cover-date order, part of The Long Box comic reading guide.`,
      path: "/event/" + entry.slug,
      crumbs: [{ name: "Event guides", path: "/events" }, { name: entry.name, path: "/event/" + entry.slug }],
      schema: { "@type": "CollectionPage", name: `${entry.name} — Event Guide`, numberOfItems: count },
    });
    pageArea.innerHTML = `
      <header class="page-head">
        <p class="page-kicker">Event guide</p>
        <h1 class="page-title">${esc(entry.name)}</h1>
        <p class="page-lede">The full reading order for ${esc(entry.name)}: the main event series and its tie-ins, listed in cover-date order. Follow along, or add the whole event to a reading list.</p>
        <div class="creator-actions">
          <a class="btn btn-ghost" href="/all?event=${encodeURIComponent(entry.name)}" data-link>Open in full reading order</a>
          <button class="btn btn-ghost" id="addEventList" type="button">Add all to a list</button>
        </div>
      </header>
      ${entry.main.length ? `<section class="event-section"><h2 class="section-title">Main event series &middot; ${num(entry.main.length)}</h2><div class="event-issues" id="eventMain"></div></section>` : ""}
      ${entry.tie.length ? `<section class="event-section"><h2 class="section-title" id="eventTieHead">${entry.main.length ? "Tie-ins" : "Tagged issues"} &middot; ${num(entry.tie.length)}</h2><div class="event-issues" id="eventTies"></div></section>` : ""}
    `;
    const mainEl = document.getElementById("eventMain");
    if (mainEl) mainEl.innerHTML = entry.main.map(eventIssueRow).join("");
    const tiesEl = document.getElementById("eventTies");
    if (tiesEl) {
      let shown = Math.min(EVENT_TIE_BATCH, entry.tie.length);
      const drawTies = () => {
        const rows = entry.tie.slice(0, shown).map(eventIssueRow).join("");
        const remaining = entry.tie.length - shown;
        tiesEl.innerHTML = rows + (remaining > 0
          ? `<p class="event-more"><button class="btn btn-ghost" id="eventTieMore" type="button">Load ${Math.min(EVENT_TIE_BATCH, remaining)} more &mdash; ${num(remaining)} remaining</button></p>`
          : "");
      };
      tiesEl.addEventListener("click", (e) => {
        const btn = e.target.closest("#eventTieMore");
        if (!btn) return;
        shown = Math.min(entry.tie.length, shown + EVENT_TIE_BATCH);
        drawTies();
        const next = document.getElementById("eventTieMore");
        if (next) next.focus();
        else { const head = document.getElementById("eventTieHead"); if (head) { head.setAttribute("tabindex", "-1"); head.focus({ preventScroll: true }); } }
      });
      drawTies();
    }
    const addBtn = document.getElementById("addEventList");
    if (addBtn) addBtn.addEventListener("click", () => addToListDialog(entry.items.map(it => ({ series: it.series, i: it.i }))));
  });
}

// ---------- Views: my lists ----------
function renderLists() {
  modalReturnPath = "/lists";
  applyBaseSEO({
    title: "My List — Comic Reading Lists | The Long Box",
    description: "Build a named comic reading list from any issues in The Long Box comic database, share it as a link, and open it on another device.",
    path: "/lists",
    noindex: true,
  });
  pageArea.removeAttribute("aria-busy");
  const lists = getLists();
  const autoList = autoReadList();
  pageArea.innerHTML = `
    <header class="page-head">
      <p class="page-kicker">Reading lists</p>
      <h1 class="page-title">My List</h1>
      <p class="page-lede">Plan your comic reading in one place. Make a list, add issues as you go, and share it with a link that opens on any device. Issues you mark as read collect in Already Read. No account needed.</p>
    </header>
    <form class="list-create" id="listCreateForm">
      <label class="visually-hidden" for="listCreateName">New list name</label>
      <input id="listCreateName" class="field-input" type="text" maxlength="80" autocomplete="off" placeholder="New list name" required>
      <button class="btn btn-primary" type="submit">Create list</button>
    </form>
    <div class="lists-index">
      ${autoList ? `<div class="list-row list-row--auto">
        <a class="list-row-name" href="/list/${AUTO_READ_LIST_ID}" data-link>${AUTO_READ_LIST_NAME} <span class="list-auto-badge">Auto</span></a>
        <span class="list-row-meta">${autoList.items.length} issue${autoList.items.length === 1 ? "" : "s"} &middot; read history</span>
      </div>` : ""}
      ${lists.length ? lists.map(list => `
        <div class="list-row">
          <a class="list-row-name" href="/list/${encodeURIComponent(list.id)}" data-link>${esc(list.name)}</a>
          <span class="list-row-meta">${list.items.length} issue${list.items.length === 1 ? "" : "s"}</span>
        </div>`).join("") : autoList ? "" : `<p class="empty-msg">No lists yet. Create one, then add issues from any row, the issue dialog, or a series page. Issues you mark as read will show up here in Already Read.</p>`}
    </div>
  `;
  document.getElementById("listCreateForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("listCreateName");
    const name = input.value.trim();
    if (!name) return;
    createList(name);
    renderLists();
    showToast(`Created \u201c${name}\u201d.`);
  });
}

// ---------- Views: one list (local or rebuilt from a share link) ----------
function renderList(id) {
  modalReturnPath = "/lists";
  const isAuto = id === AUTO_READ_LIST_ID;
  pageArea.removeAttribute("aria-busy");
  let list = isAuto ? { id: AUTO_READ_LIST_ID, name: AUTO_READ_LIST_NAME, auto: true, items: autoReadItems() } : listById(id);
  let rebuilt = false;
  const hash = window.location.hash || "";
  if (!isAuto && hash.indexOf("#l=") === 0) {
    const payload = decodeListPayload(hash.slice(3));
    if (!list && payload) {
      const store = listsStore();
      list = { id, name: payload.name, createdAt: Date.now(), items: payload.items };
      store.lists.unshift(list);
      saveListsStore(store);
      rebuilt = true;
    }
  }
  if (!list) {
    applyBaseSEO({
      title: isAuto ? "Already Read — The Long Box" : "Reading list — The Long Box",
      description: isAuto ? "Issues marked as read in this browser, kept as an automatic read history on The Long Box." : "A shared comic reading list from The Long Box, rebuilt from the link itself.",
      path: "/list/" + encodeURIComponent(id),
      noindex: true,
    });
    pageArea.innerHTML = `
      <header class="page-head">
        <p class="page-kicker">Reading list</p>
        <h1 class="page-title">List not found</h1>
        <p class="page-lede">We could not find this list in this browser. Open the full share link you were sent, or go to <a class="text-link" href="/lists" data-link>My lists</a> to start a new one.</p>
      </header>`;
    return;
  }
  const listCountText = `${list.items.length} issue${list.items.length === 1 ? "" : "s"}`;
  applyBaseSEO({
    title: isAuto ? "Already Read — The Long Box" : `${list.name} reading order | The Long Box`,
    description: isAuto ? "Issues marked as read in this browser, kept as an automatic read history on The Long Box." : `${list.name} reading order: ${listCountText} in this shared comic reading list from The Long Box.`,
    path: "/list/" + encodeURIComponent(id),
    noindex: true,
  });
  const shareHref = list.auto ? "" : shareUrlForList(list);
  const listLede = list.auto
    ? (list.items.length
      ? `${list.items.length} issue${list.items.length === 1 ? "" : "s"} in your read history. Mark an issue as unread to take it out of this list.`
      : "No issues marked as read yet. Open any issue and choose Mark as read to add it here.")
    : `${esc(list.name)} reading order: ${listCountText} in this list, saved in this browser. Copy the share link below to open the same list on another device.`;
  pageArea.innerHTML = `
    <header class="page-head">
      <p class="page-kicker">${list.auto ? "Read history" : "Reading list"}</p>
      <h1 class="page-title">${esc(list.name)}</h1>
      <p class="page-lede">${listLede}</p>
      ${rebuilt ? `<p class="list-rebuilt">Rebuilt from the shared link and saved to this browser.</p>` : ""}
      ${list.auto ? `<p class="list-auto-note">This list fills itself when you mark an issue as read. It disappears from My List when it is empty.</p>` : ""}
    </header>
    ${list.auto ? "" : `<div class="share-box">
      <label class="visually-hidden" for="shareInput">Share link</label>
      <input id="shareInput" class="field-input" type="text" readonly value="${esc(shareHref)}">
      <button class="btn btn-primary" id="copyShareBtn" type="button">Copy link</button>
      <span class="share-status" id="shareStatus" role="status"></span>
    </div>`}
    <h2 class="visually-hidden">Issues in this list</h2>
    <div class="list-items">
      ${list.items.length ? list.items.map((it, idx) => `
        <div class="list-item">
          <a class="list-item-link" href="${issuePageHref(it)}" data-link>
            <span class="list-item-name">${esc(it.series)} <b>#${esc(it.i)}</b></span>
            <span class="list-item-meta">Open issue</span>
          </a>
          <button class="list-remove" type="button" data-idx="${idx}" aria-label="${list.auto ? `Mark ${esc(it.series)} #${esc(it.i)} as unread` : `Remove ${esc(it.series)} #${esc(it.i)} from the list`}">${list.auto ? "Mark unread" : "Remove"}</button>
        </div>`).join("") : `<p class="empty-msg">${list.auto ? "No issues marked as read yet. Mark an issue as read and it will appear here." : "This list is empty. Add issues from any issue row, the issue dialog, or a series page."}</p>`}
    </div>
  `;
  const copyShareBtn = document.getElementById("copyShareBtn");
  if (copyShareBtn) copyShareBtn.addEventListener("click", async () => {
    const status = document.getElementById("shareStatus");
    const input = document.getElementById("shareInput");
    try {
      await navigator.clipboard.writeText(shareHref);
      status.textContent = "Link copied.";
    } catch (e) {
      input.select();
      let copied = false;
      try { copied = document.execCommand("copy"); } catch (err) { copied = false; }
      status.textContent = copied ? "Link copied." : "Select the link and copy it.";
    }
  });
  pageArea.querySelectorAll(".list-remove").forEach(btn => {
    btn.addEventListener("click", () => {
      const item = list.items[Number(btn.getAttribute("data-idx"))];
      if (!item) return;
      if (list.auto) {
        setIssueRead(item.series, item.i, false);
        renderList(id);
        return;
      }
      removeListItem(list.id, item.series, item.i);
      if (hash.indexOf("#l=") === 0) {
        const updated = listById(id);
        if (updated) history.replaceState(null, "", "/list/" + encodeURIComponent(id) + "#l=" + encodeListPayload(updated));
      }
      renderList(id);
      showToast("Issue removed.");
    });
  });
}

// ---------- URL-driven router ----------
// / , /browse , /all , /all/<slug>/<issue> , /about , /start , /stats ,
// /timeline , /lists , /list/<id> , /creators , /creator/<slug> , /events ,
// /event/<slug> , /paths , /series/<slug> , /series/<slug>/<issue>
function parseRoute() {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  const params = new URLSearchParams(window.location.search);
  let segs = path.split("/").filter(Boolean);
  if (segs.length && /^index\.html?$/i.test(segs[segs.length - 1])) segs = segs.slice(0, -1);
  if (segs.length === 0) return { name: "explore", params };
  const head = segs[0];
  if (head === "explore") return { name: "explore", params };
  if (head === "browse") return { name: "browse", params };
  if (head === "all") {
    if (segs.length >= 3) {
      const seriesName = unslug(segs[1]);
      if (seriesName) return { name: "comic", seriesName, issue: decodeURIComponent(segs[2]), params };
    }
    return { name: "all", params };
  }
  if (head === "about") return { name: "about", params };
  if (head === "start") return { name: "start", params };
  if (head === "stats") return { name: "stats", params };
  if (head === "timeline") return { name: "timeline", params };
  if (head === "lists") return { name: "lists", params };
  if (head === "list" && segs[1]) return { name: "list", listId: decodeURIComponent(segs[1]), params };
  if (head === "creators") return { name: "creators", params };
  if (head === "creator" && segs[1]) return { name: "creator", creatorSlug: decodeURIComponent(segs[1]), params };
  if (head === "events") return { name: "events", params };
  if (head === "event" && segs[1]) return { name: "event", eventSlug: decodeURIComponent(segs[1]), params };
  if (head === "paths") return { name: "paths", params };
  if (head === "tag" && segs[1] && segs.length === 2) return { name: "tag", tagSlug: decodeURIComponent(segs[1]), params };
  if (head === "series" && segs[1]) {
    const seriesName = unslug(segs[1]);
    if (!seriesName) return { name: "notfound", params };
    if (segs[2]) return { name: "comic", seriesName, issue: decodeURIComponent(segs[2]), params };
    return { name: "series", seriesName, params };
  }
  return { name: "notfound", params };
}

function buildPath(name, opts) {
  opts = opts || {};
  if (name === "explore") return "/";
  if (name === "browse") return "/browse";
  if (name === "tag") return "/tag/" + tagSlug(opts.tag || "");
  if (name === "all") return "/all";
  if (name === "about") return "/about";
  if (name === "start") return "/start";
  if (name === "stats") return "/stats";
  if (name === "timeline") return "/timeline";
  if (name === "lists") return "/lists";
  if (name === "list") return "/list/" + encodeURIComponent(opts.listId || "");
  if (name === "creators") return "/creators";
  if (name === "creator") return "/creator/" + encodeURIComponent(opts.creatorSlug || "");
  if (name === "events") return "/events";
  if (name === "event") return "/event/" + encodeURIComponent(opts.eventSlug || "");
  if (name === "paths") return "/paths";
  if (name === "series") {
    let p = "/series/" + slugify(opts.seriesName);
    if (opts.issue != null) p += "/" + encodeURIComponent(opts.issue);
    return p;
  }
  return "/";
}
function navigate(path) {
  history.pushState(null, "", path);
  route();
}

function updateNavActive(r) {
  let key = r.name;
  if (key === "browse") key = "home";
  else if (key === "creator") key = "creators";
  else if (key === "event") key = "events";
  else if (key === "list") key = "lists";
  else if (key === "series" || key === "comic" || key === "notfound") key = "";
  document.querySelectorAll("[data-nav]").forEach(el => {
    if (el.getAttribute("data-nav") === key) el.setAttribute("aria-current", "page");
    else el.removeAttribute("aria-current");
  });
  const nav = document.querySelector(".header-nav");
  if (nav) nav._hoverLink = null;
  updateNavPill(!!document.querySelector(".header-nav .nav-pill.is-on"));
}

let routeToken = 0;
function hideModalForRoute() {
  if (!modalOverlay.hidden) {
    cancelClose(modalOverlay);
    modalOverlay.hidden = true;
    modalRandomMode = false;
    popOverlay(modalOverlay);
  }
  if (filterDialogEl && !filterDialogEl.hidden) {
    cancelClose(filterDialogEl);
    filterDialogEl.hidden = true;
    popOverlay(filterDialogEl);
  }
}
function route() {
  const token = ++routeToken;
  closeDrawer(false);
  hideModalForRoute();
  const r = parseRoute();
  updateNavActive(r);
  window.scrollTo({ top: 0 });
  const fail = (err) => {
    if (token !== routeToken) return;
    console.error(err);
    pageArea.removeAttribute("aria-busy");
    pageArea.innerHTML = `
      <header class="page-head">
        <p class="page-kicker">Error</p>
        <h1 class="page-title">Could not load the archive</h1>
        <p class="page-lede">Check your connection and reload the page. <a class="text-link" href="/" data-link>Go to the front page</a>.</p>
      </header>`;
  };
  currentSeriesProgress = null;
  currentProgressEls = null;
  const dispatch = () => {
    if (token !== routeToken) return;
    if (r.name === "explore") renderExplore();
  else if (r.name === "browse") renderBrowse();
  else if (r.name === "all") renderAll(r.params, r.deep || null, token).catch(fail);
  else if (r.name === "about") renderAbout();
  else if (r.name === "stats") renderStats(token).catch(fail);
  else if (r.name === "start") renderStart(token).catch(fail);
  else if (r.name === "timeline") renderTimeline(token).catch(fail);
  else if (r.name === "lists") renderLists();
  else if (r.name === "list") renderList(r.listId);
  else if (r.name === "creators") renderCreators(token).catch(fail);
  else if (r.name === "creator") renderCreator(r.creatorSlug, token).catch(fail);
  else if (r.name === "events") renderEvents(token).catch(fail);
  else if (r.name === "event") renderEvent(r.eventSlug, token).catch(fail);
  else if (r.name === "paths") renderPaths(token).catch(fail);
  else if (r.name === "series") renderSeries(r.seriesName, null, r.params, token).catch(fail);
  else if (r.name === "tag") renderTag(r.tagSlug, r.params, token).catch(fail);
  else if (r.name === "comic") renderComic(r.seriesName, r.issue, token).catch(fail);
  else renderNotFound();
  };
  // Pages with series cards or Read on Marvel links wait for covers.json (one fetch).
  if (r.name === "explore" || r.name === "browse" || r.name === "all" || r.name === "series" || r.name === "comic" || r.name === "tag") {
    loadCovers().then(dispatch);
  } else {
    dispatch();
  }

}

// ---------- Event wiring ----------
function initEvents() {
  // Real cover image fallback: if a Marvel image fails, show the Fraunces card.
  window.addEventListener("error", (e) => {
    const img = e.target;
    if (!img || img.tagName !== "IMG") return;
    if (img.classList.contains("type-cover-img")) {
      if (img.dataset.fallbackPending) {
        delete img.dataset.fallbackPending;
        return;
      }
      const host = img.closest(".has-real-cover");
      img.remove();
      if (host) host.classList.remove("has-real-cover");
    } else if (img.classList.contains("comic-cover-img")) {
      const host = img.closest(".comic-cover--real");
      if (host) {
        img.remove();
        const fallback = host.querySelector(".comic-cover-fallback");
        if (fallback) fallback.hidden = false;
        host.classList.remove("comic-cover--real");
      }
    }
  }, true);
  initCommandPalette();
  initListDialog();
  initMagnetic();
  const headerNav = document.querySelector(".header-nav");
  if (headerNav) {
    const hoverPill = (e) => {
      const a = e.target.closest(".header-link");
      if (!a) return;
      headerNav._hoverLink = a;
      headerNav.classList.add("is-hovering");
      updateNavPill(true);
    };
    const unhoverPill = () => {
      if (!headerNav._hoverLink) return;
      headerNav._hoverLink = null;
      headerNav.classList.remove("is-hovering");
      updateNavPill(true);
    };
    headerNav.addEventListener("pointerover", hoverPill);
    headerNav.addEventListener("pointerleave", unhoverPill);
    headerNav.addEventListener("focusin", hoverPill);
    headerNav.addEventListener("focusout", unhoverPill);
    headerNav.addEventListener("click", () => {
      headerNav._hoverLink = null;
      headerNav.classList.remove("is-hovering");
    });
  }
  window.addEventListener("resize", repositionPills);
  window.addEventListener("load", repositionPills);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(repositionPills).catch(() => {});
  applyTheme(document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark");

  themeToggle.addEventListener("click", () => {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const next = isDark ? "light" : "dark";
    applyTheme(next);
    try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
  });

  menuToggle.addEventListener("click", () => {
    if (siteDrawer.classList.contains("open")) closeDrawer();
    else openDrawer(menuToggle);
  });
  drawerClose.addEventListener("click", () => closeDrawer());
  drawerScrim.addEventListener("click", () => closeDrawer());
  drawerSearch.addEventListener("click", () => {
    closeDrawer(false);
    openCommandBox(drawerSearch);
  });

  searchBtn.addEventListener("click", () => openCommandBox(searchBtn));
  randomBtn.addEventListener("click", openRandomIssue);
  modalRandom.addEventListener("click", openRandomIssue);
  modalClose.addEventListener("click", closeModalToBase);
  modalOverlay.addEventListener("click", (e) => { if (e.target === modalOverlay) closeModalToBase(); });
  modalRead.addEventListener("click", () => {
    const item = modalList[modalIndex];
    if (!item) return;
    const nowRead = !isIssueRead(item.series, item.i);
    setIssueRead(item.series, item.i, nowRead);
    syncVisibleRowRead(item.series, item.i, nowRead);
    renderModal();
  });
  modalAddList.addEventListener("click", () => {
    const item = modalList[modalIndex];
    if (item) addToListDialog([{ series: item.series, i: item.i }]);
  });
  modalPrev.addEventListener("click", () => stepModal(-1));
  modalNext.addEventListener("click", () => stepModal(1));

  scrollTopBtn.addEventListener("click", () => window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" }));
  window.addEventListener("scroll", () => {
    scrollTopBtn.classList.toggle("visible", window.scrollY > 500);
    if (siteHeader) siteHeader.classList.toggle("is-scrolled", window.scrollY > 12);
  }, { passive: true });
  if (siteHeader) siteHeader.classList.toggle("is-scrolled", window.scrollY > 12);

  document.addEventListener("click", (e) => {
    const a = e.target.closest("a[data-link]");
    if (!a) return;
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const url = new URL(a.href, window.location.href);
    if (url.origin !== APP_ORIGIN) return;
    if (a.target && a.target !== "_self") return;
    e.preventDefault();
    closeDrawer(false);
    const next = url.pathname + url.search + url.hash;
    const cur = window.location.pathname + window.location.search + window.location.hash;
    if (next === cur) route();
    else navigate(next);
  });

  // Close the home hero results when clicking outside the search box.
  document.addEventListener("click", (e) => {
    const box = document.getElementById("exploreHeroSearch");
    if (!box || box.contains(e.target)) return;
    const res = document.getElementById("exploreSearchResults");
    const input = document.getElementById("exploreSearchInput");
    if (res) { res.hidden = true; res.innerHTML = ""; }
    if (input) { input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); }
  });

  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "K")) {
      e.preventDefault();
      toggleCommandBox();
      return;
    }
    const top = topOverlay();
    if (!top) return;
    if (e.key === "Escape") {
      if (top === listDialogEl) { e.preventDefault(); closeListDialog(); }
      else if (top === filterDialogEl) { e.preventDefault(); if (filterDialogEl._lbClose) filterDialogEl._lbClose(); }
      else if (top === cmdkEl) { e.preventDefault(); closeCommandBox(); }
      else if (top === modalOverlay) { e.preventDefault(); closeModalToBase(); }
      else if (top === siteDrawer) { e.preventDefault(); closeDrawer(); }
      return;
    }
    if (top === modalOverlay && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      e.preventDefault();
      stepModal(e.key === "ArrowLeft" ? -1 : 1);
      return;
    }
    if (e.key === "Tab") {
      const container = top === modalOverlay ? issueDialog
        : top === siteDrawer ? siteDrawer
        : (top.querySelector(".cmdk-box") || top.querySelector(".list-dialog-box") || top.querySelector(".filter-dialog-box") || top);
      trapTab(e, container);
    }
  });

  window.addEventListener("popstate", () => route());
  window.addEventListener("hashchange", () => route());
}

// ---------- Boot ----------
function boot() {
  pageArea._skeleton = true;
  pageArea.setAttribute("aria-busy", "true");
  pageArea.innerHTML = `
    <header class="page-head">
      <p class="page-kicker">The Long Box</p>
      <h1 class="page-title">Opening the archive</h1>
    </header>
    ${skeletonRows(8)}
  `;
  return LongBoxData.getManifest().then(manifest => {
    pageArea.removeAttribute("aria-busy");
    MANIFEST = manifest;
    seriesNames = MANIFEST.series.map(s => s.name);
    MANIFEST.series.forEach(s => { SERIES_META[s.name] = s; });
    buildSlugMaps();
    initEvents();
    route();
  }).catch(err => {
    console.error(err);
    pageArea.removeAttribute("aria-busy");
    pageArea.innerHTML = `
      <header class="page-head">
        <p class="page-kicker">The Long Box</p>
        <h1 class="page-title">Could not open the archive</h1>
        <p class="page-lede">Check /data/index.json and reload the page.</p>
      </header>`;
  });
}

boot();

