// The Long Box — app logic
//
// All issue data comes from LongBoxData.getIssues(yearFrom, yearTo) (data.js).
// The manifest (data/index.json) gives series names, counts and era ranges, so
// browse/about pages never load issue rows.
const THEME_KEY = "archive616_theme";
const READ_KEY = "archive616_read_v2";
const LEGACY_READ_KEY = "archive616_read";
const SITE_ORIGIN = window.location.origin;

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

let MANIFEST = null;
let seriesNames = [];
const SERIES_META = {};

// ---------- Small helpers ----------
function esc(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function dateKey(it) { return it.y * 100 + it.m; }
function byCoverDate(a, b) { return dateKey(a) - dateKey(b); }
function eraNames() { return MANIFEST ? MANIFEST.eras.map(e => e.name) : []; }
function eraRange(era) {
  const e = MANIFEST && MANIFEST.eras.find(x => x.name === era);
  return e ? { from: e.from, to: e.to } : { from: "", to: "" };
}
function eraCount(era) {
  const e = MANIFEST && MANIFEST.eras.find(x => x.name === era);
  return e ? e.count : 0;
}
const ERA_NOTES = {
  "Vol. 1 — Silver Age": "The founding decade: Fantastic Four, Spider-Man, X-Men, Avengers, Thor, Iron Man, Doctor Strange, and the birth of the modern superhero.",
  "Vol. 2 — Bronze Age": "The maturing years: the all-new X-Men, the Dark Phoenix Saga, Days of Future Past, Frank Miller's Daredevil, and Secret Wars.",
  "Vol. 3 — Copper Age": "The crossover era: Mutant Massacre, Kraven's Last Hunt, the expanding X-books, and street-level grit at the end of the eighties.",
  "Vol. 4 — Modern Age": "The modern line: the 1991 relaunches, Heroes Reborn, the Ultimate imprint's shadow, Civil War, and Marvel NOW!.",
  "Vol. 4 — New Era": "The post-Secret Wars line: All-New, All-Different Marvel, still being built out issue by issue."
};

// ---------- Enrichment lookup ----------
// The workbook now carries its own writer and one-line summary. The older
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
const seriesToSlug = {};
const slugToSeries = {};
function buildSlugMaps() {
  seriesNames.forEach(name => {
    const meta = SERIES_META[name];
    const slug = (meta && meta.slug) || name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    seriesToSlug[name] = slug;
    slugToSeries[slug] = name;
  });
}
function slugify(name) { return seriesToSlug[name] || encodeURIComponent(name); }
function unslug(slug) { return slugToSeries[slug] || null; }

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
        if (r.i === tok) { matched = true; score += 4; }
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

// ---------- Theme ----------
const themeToggle = document.getElementById("themeToggle");
function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme === "light" ? "light" : "dark");
}
themeToggle.addEventListener("click", () => {
  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  const next = isDark ? "light" : "dark";
  applyTheme(next);
  try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
});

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
  if (typeof refreshProgressUI === "function") refreshProgressUI();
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
  items.forEach(it => { if (read[issueKey(it.series, it.i)]) done++; });
  return done;
}
function issueKey(series, issue) { return series + "#" + issue; }

// ---------- Mobile nav ----------
const seriesNavEl = document.getElementById("seriesNav");
const menuToggle = document.getElementById("menuToggle");
function closeMobileNav() {
  seriesNavEl.classList.remove("mobile-open");
  menuToggle.classList.remove("active");
  menuToggle.setAttribute("aria-expanded", "false");
}
menuToggle.addEventListener("click", () => {
  const open = seriesNavEl.classList.toggle("mobile-open");
  menuToggle.classList.toggle("active", open);
  menuToggle.setAttribute("aria-expanded", String(open));
});

// ---------- Nav series list ----------
const navSeriesListEl = document.getElementById("navSeriesList");
const navSearchEl = document.getElementById("navSearch");

function renderNavList(filterText) {
  navSeriesListEl.innerHTML = "";
  const q = (filterText || "").toLowerCase().trim();
  seriesNames.forEach(name => {
    if (q && !name.toLowerCase().includes(q)) return;
    const meta = SERIES_META[name];
    const a = document.createElement("a");
    a.href = "/series/" + slugify(name);
    a.setAttribute("data-link", "");
    a.className = "nav-series-item";
    a.innerHTML = `<span>${esc(name)}</span><span class="nav-series-count">${meta ? meta.count : 0}</span>`;
    navSeriesListEl.appendChild(a);
  });
}
navSearchEl.addEventListener("input", (e) => renderNavList(e.target.value));

function updateNavActive(routeInfo) {
  document.querySelectorAll(".nav-link, .nav-series-item").forEach(el => el.classList.remove("active"));
  if (routeInfo.name === "home") document.getElementById("navHome").classList.add("active");
  else if (routeInfo.name === "all") document.getElementById("navChrono").classList.add("active");
  else if (routeInfo.name === "explore") document.getElementById("navExplore").classList.add("active");
  else if (routeInfo.name === "stats") document.getElementById("navStats").classList.add("active");
  else if (routeInfo.name === "start") document.getElementById("navStart").classList.add("active");
  else if (routeInfo.name === "timeline") document.getElementById("navTimeline").classList.add("active");
  else if (routeInfo.name === "lists" || routeInfo.name === "list") document.getElementById("navLists").classList.add("active");
  else if (routeInfo.name === "creators" || routeInfo.name === "creator") document.getElementById("navCreators").classList.add("active");
  else if (routeInfo.name === "events" || routeInfo.name === "event") document.getElementById("navEvents").classList.add("active");
  else if (routeInfo.name === "paths") document.getElementById("navPaths").classList.add("active");
  else if (routeInfo.name === "series") {
    document.querySelectorAll(".nav-series-item").forEach(el => {
      if (el.getAttribute("href") === "/series/" + slugify(routeInfo.seriesName)) el.classList.add("active");
    });
  }
}

// ---------- SEO ----------
const canonicalLink = document.getElementById("canonicalLink");
function setSEO({ title, description, path }) {
  if (typeof applySEO === "function") {
    applySEO({ title, description, path });
  } else {
    document.title = title;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute("content", description);
    if (canonicalLink) canonicalLink.setAttribute("href", SITE_ORIGIN + path);
  }
}

// ---------- Formatting ----------
function tagList(tags) {
  return (tags || "").split(";").map(t => t.trim()).filter(Boolean);
}
function impClass(imp) { return "imp-" + (imp || "").replace(/\s+/g, ""); }
function monthShort(d) {
  const m = (d || "").split(" ")[0];
  return m || "";
}

// ---------- Data loading ----------
const ALL_CACHE = { issues: null, promise: null };
const SERIES_CACHE = new Map();
// Every issue row already fetched, so other layers (seo.js) can look one up
// without touching the data loader again.
const ISSUE_LOOKUP = new Map();
function rememberIssues(issues) {
  issues.forEach(it => ISSUE_LOOKUP.set(it.series + "#" + it.i, it));
}
function findLoadedIssue(seriesName, issueNum) {
  return ISSUE_LOOKUP.get(seriesName + "#" + issueNum) || null;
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

// ---------- URL-driven router ----------
// / , /browse , /all , /about , /series/<slug> , /series/<slug>/<issue>
// /all/<slug>/<issue>  ·  query params: sort, imp, era, year, writer, q
function parseRoute() {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  const params = new URLSearchParams(window.location.search);
  let segs = path.split("/").filter(Boolean);
  if (segs.length && /^index\.html?$/i.test(segs[segs.length - 1])) {
    segs = segs.slice(0, -1);
  }

  if (segs.length === 0) return { name: "explore", params };
  if (segs[0] === "browse") return { name: "home", params };
  if (segs[0] === "all") return { name: "all", params };
  if (segs[0] === "about") return { name: "about", params };
  if (segs[0] === "start") return { name: "start", params };
  if (segs[0] === "stats") return { name: "stats", params };
  if (segs[0] === "timeline") return { name: "timeline", params };
  if (segs[0] === "lists") return { name: "lists", params };
  if (segs[0] === "list" && segs[1]) return { name: "list", listId: decodeURIComponent(segs[1]), params };
  if (segs[0] === "creators") return { name: "creators", params };
  if (segs[0] === "creator" && segs[1]) return { name: "creator", creatorSlug: decodeURIComponent(segs[1]), params };
  if (segs[0] === "events") return { name: "events", params };
  if (segs[0] === "event" && segs[1]) return { name: "event", eventSlug: decodeURIComponent(segs[1]), params };
  if (segs[0] === "paths") return { name: "paths", params };
  if (segs[0] === "explore") return { name: "explore", params };
  if (segs[0] === "series" && segs[1]) {
    const seriesName = unslug(segs[1]);
    if (!seriesName) return { name: "notfound", params };
    const modalIssue = segs[2] ? decodeURIComponent(segs[2]) : null;
    return { name: "series", seriesName, modalIssue, params };
  }
  return { name: "explore", params };
}

function buildPath(name, opts) {
  opts = opts || {};
  if (name === "explore") return "/";
  if (name === "home") return "/browse";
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

function navigate(path, opts) {
  opts = opts || {};
  const method = opts.replace ? "replaceState" : "pushState";
  history[method](null, "", path);
  route();
}

document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-link]");
  if (!a) return;
  const url = new URL(a.href, window.location.href);
  if (url.origin !== SITE_ORIGIN) return;
  e.preventDefault();
  navigate(url.pathname + url.search);
});
window.addEventListener("popstate", () => route());
// A share link opens with a #l= payload. If the hash changes on the same page
// (paste or back/forward), rebuild from it instead of showing stale content.
window.addEventListener("hashchange", () => route());

// ---------- Modal ----------
const modalOverlay = document.getElementById("modalOverlay");
const modalClose = document.getElementById("modalClose");
const modalSeries = document.getElementById("modalSeries");
const modalTitle = document.getElementById("modalTitle");
const modalSummary = document.getElementById("modalSummary");
const modalMetaGrid = document.getElementById("modalMetaGrid");
const modalTags = document.getElementById("modalTags");
const modalRead = document.getElementById("modalRead");
const modalAddList = document.getElementById("modalAddList");
const modalPrev = document.getElementById("modalPrev");
const modalNext = document.getElementById("modalNext");

let modalList = [];
let modalIndex = -1;
let modalReturnPath = "/";
let modalBasePath = null;
let modalBaseSeries = null;
let modalRandomMode = false;
let currentSeriesView = null;

// The URL must always name the issue on screen. Inside a series page a
// same-series issue keeps the /series/<slug>/<issue> deep link; any other
// issue (global Prev/Next, random pick) uses the /all/<slug>/<issue> link.
function modalPathFor(item) {
  if (modalBaseSeries && item.series === modalBaseSeries) {
    return buildPath("series", { seriesName: item.series, issue: item.i });
  }
  return "/all/" + slugify(item.series) + "/" + encodeURIComponent(item.i);
}

function openModalAt(list, idx, basePathForModal, baseSeries) {
  modalList = list;
  modalIndex = idx;
  modalBasePath = basePathForModal || null;
  modalBaseSeries = (baseSeries && list[idx] && list[idx].series === baseSeries) ? baseSeries : null;
  modalRandomMode = false;
  renderModal();
  modalOverlay.classList.add("open");
  history.pushState(null, "", modalPathFor(modalList[modalIndex]) + window.location.search);
}
function renderModal() {
  const item = modalList[modalIndex];
  if (!item) return;
  const enr = enrichmentFor(item);
  modalSeries.textContent = item.series;
  modalTitle.textContent = "#" + item.i;

  if (enr && enr.s) {
    modalSummary.style.display = "";
    modalSummary.innerHTML = `<p>${esc(enr.s)}</p>`;
  } else {
    modalSummary.style.display = "none";
    modalSummary.innerHTML = "";
  }

  const writerRow = enr && enr.w
    ? `<div class="modal-meta-item"><span class="modal-meta-label">Writer</span>${esc(enr.w)}</div>`
    : `<div class="modal-meta-item"><span class="modal-meta-label">Writer</span><span class="meta-unknown">Not yet catalogued</span></div>`;

  modalMetaGrid.innerHTML = `
    ${writerRow}
    <div class="modal-meta-item"><span class="modal-meta-label">Cover date</span>${esc(item.d)}</div>
    <div class="modal-meta-item"><span class="modal-meta-label">Story year</span>${item.sy ? esc(item.sy) : '<span class="meta-unknown">Not recorded</span>'}</div>
    <div class="modal-meta-item"><span class="modal-meta-label">Era</span>${esc(item.v)}</div>
    <div class="modal-meta-item"><span class="modal-meta-label">Importance</span>${esc(item.imp)}</div>
  `;
  const tags = tagList(item.tags);
  modalTags.innerHTML = tags.length
    ? tags.map(t => `<span class="tag-pill">${esc(t)}</span>`).join("")
    : `<span class="tag-pill">No special tags</span>`;
  const readNow = isIssueRead(item.series, item.i);
  if (modalRead) {
    modalRead.textContent = readNow ? "Read \u2713" : "Mark as read";
    modalRead.setAttribute("aria-pressed", String(readNow));
    modalRead.classList.toggle("is-read", readNow);
    modalRead.setAttribute("aria-label", `Mark ${item.series} #${item.i} as ${readNow ? "unread" : "read"}`);
  }
  modalPrev.disabled = false;
  modalNext.disabled = false;
  if (modalRandom) modalRandom.hidden = !modalRandomMode;
  refreshNeighbourButtons(item);

  setSEO({
    title: `${item.series} #${item.i} — The Long Box`,
    description: (enr && enr.s) ? enr.s : `${item.series} #${item.i}, released ${item.d}. Part of The Long Box's Marvel Earth-616 reading order.`,
    path: modalPathFor(item),
  });
}
function closeModalToBase() {
  modalOverlay.classList.remove("open");
  modalRandomMode = false;
  history.replaceState(null, "", modalReturnPath + window.location.search);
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
    if (!current || current.series !== item.series || current.i !== item.i) return;
    const idx = list.findIndex(it => it.series === item.series && it.i === item.i);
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
    const idx = list.findIndex(it => it.series === current.series && it.i === current.i);
    const target = idx >= 0 ? list[idx + delta] : null;
    if (!target) { refreshNeighbourButtons(current); return; }
    modalList = [target];
    modalIndex = 0;
    if (modalBaseSeries && target.series !== modalBaseSeries) modalBaseSeries = null;
    renderModal();
    history.replaceState(null, "", modalPathFor(target) + window.location.search);
  }).catch(() => refreshNeighbourButtons(current));
}
modalPrev.addEventListener("click", () => stepModal(-1));
modalNext.addEventListener("click", () => stepModal(1));
if (modalRead) modalRead.addEventListener("click", () => {
  const item = modalList[modalIndex];
  if (!item) return;
  setIssueRead(item.series, item.i, !isIssueRead(item.series, item.i));
  renderModal();
});
if (modalAddList) modalAddList.addEventListener("click", () => {
  const item = modalList[modalIndex];
  if (item) addToListDialog([{ series: item.series, i: item.i }]);
});
modalClose.addEventListener("click", closeModalToBase);
modalOverlay.addEventListener("click", (e) => { if (e.target === modalOverlay) closeModalToBase(); });
document.addEventListener("keydown", (e) => {
  if (cmdkEl && cmdkEl.classList.contains("open")) {
    if (e.key === "Escape") closeCommandBox();
    return;
  }
  if (e.key === "Escape") { if (modalOverlay.classList.contains("open")) closeModalToBase(); closeMobileNav(); }
  if (modalOverlay.classList.contains("open")) {
    if (e.key === "ArrowLeft") stepModal(-1);
    if (e.key === "ArrowRight") stepModal(1);
  }
});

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
  const btn = document.getElementById("randomBtn");
  if (btn) btn.disabled = true;
  randomCandidateList().then(list => {
    if (!list.length) return;
    const pick = list[Math.floor(Math.random() * list.length)];
    modalList = [pick];
    modalIndex = 0;
    modalRandomMode = true;
    modalBaseSeries = null;
    renderModal();
    modalOverlay.classList.add("open");
    history.replaceState(null, "", modalPathFor(pick) + window.location.search);
  }).catch(err => console.error(err)).then(() => {
    if (btn) btn.disabled = false;
  });
}
const randomBtn = document.getElementById("randomBtn");
if (randomBtn) randomBtn.addEventListener("click", openRandomIssue);
const modalRandom = document.getElementById("modalRandom");
if (modalRandom) modalRandom.addEventListener("click", openRandomIssue);

// ---------- Scroll to top ----------
const scrollTopBtn = document.getElementById("scrollTopBtn");
window.addEventListener("scroll", () => scrollTopBtn.classList.toggle("visible", window.scrollY > 500));
scrollTopBtn.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));

// ---------- Page area ----------
const pageArea = document.getElementById("pageArea");
const CHECK_SVG = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 12.5L9.5 18L20 6" stroke="white" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

// ---------- Loading skeleton ----------
// Shown only while an era fetch is running. The bars sit where the real
// rows will sit, so the page does not jump when the data lands.
function skeletonRows(count) {
  let rows = "";
  for (let n = 0; n < count; n++) {
    rows += `<div class="sk-row"><span class="sk-block sk-date"></span><span class="sk-block sk-line"></span><span class="sk-block sk-chip"></span></div>`;
  }
  return `<div class="skeleton-list" aria-hidden="true">${rows}</div>`;
}
function skeletonListPage(kicker, title, lede) {
  pageArea.setAttribute("aria-busy", "true");
  pageArea.innerHTML = `
    <header class="page-head">
      <p class="page-kicker">${esc(kicker)}</p>
      <h1 class="page-title">${esc(title)}</h1>
      ${lede ? `<p class="page-lede">${esc(lede)}</p>` : ""}
    </header>
    <div class="sk-toolbar" aria-hidden="true">
      <span class="sk-block sk-btn"></span><span class="sk-block sk-btn"></span><span class="sk-block sk-input"></span>
    </div>
    ${skeletonRows(9)}
  `;
}
function skeletonSimplePage(kicker, title, lede, count) {
  pageArea.setAttribute("aria-busy", "true");
  pageArea.innerHTML = `
    <header class="page-head">
      <p class="page-kicker">${esc(kicker)}</p>
      <h1 class="page-title">${esc(title)}</h1>
      ${lede ? `<p class="page-lede">${esc(lede)}</p>` : ""}
    </header>
    ${skeletonRows(count || 8)}
  `;
}
function skeletonExplorePage() {
  pageArea.setAttribute("aria-busy", "true");
  pageArea.innerHTML = `
    <section class="hero">
      <p class="page-kicker">Earth-616 &middot; ${esc(MANIFEST.firstDate)}&ndash;${esc(MANIFEST.lastDate)}</p>
      <h1 class="hero-title">Every issue.<br><em>In the order it hit the stands.</em></h1>
      <p class="hero-lede">A reading order for Marvel's main continuity. Loading the archive&hellip;</p>
      <dl class="head-figures hero-figures">
        <div><dt>Issues</dt><dd>${MANIFEST.issueCount.toLocaleString("en-US")}</dd></div>
                  <div><dt>Series</dt><dd>${MANIFEST.seriesCount.toLocaleString("en-US")}</dd></div>
          <div><dt>First</dt><dd>${esc(MANIFEST.firstDate)}</dd></div>
          <div><dt>Latest</dt><dd>${esc(MANIFEST.lastDate)}</dd></div>
      </dl>
    </section>
    ${skeletonRows(7)}
  `;
}

function buildIssueCard(item, listRefForModal, idxInList, showSeries, basePathForModal) {
  const key = issueKey(item.series, item.i);
  const isRead = !!getRead()[key];
  const enr = enrichmentFor(item);
  const card = document.createElement("article");
  card.className = "issue-card" + (isRead ? " watched" : "");

  const tags = tagList(item.tags);
  card.innerHTML = `
    <div class="issue-rail">
      <span class="issue-year">${esc(item.y)}</span>
      <span class="issue-month">${esc(monthShort(item.d))}</span>
    </div>
    <div class="issue-main">
      <div class="issue-head">
        ${showSeries
          ? `<span class="issue-series-tag">${esc(item.series)}</span><span class="issue-num">#${esc(item.i)}</span>`
          : `<span class="issue-num issue-num-lead">#${esc(item.i)}</span>`}
        <span class="issue-date">${esc(item.d)}${showSeries ? " &middot; " + esc(item.v) : ""}</span>
      </div>
      ${enr && enr.s ? `<p class="issue-summary">${esc(enr.s)}</p>` : ""}
      <div class="issue-tags">
        ${item.sy ? `<span class="tag-pill tag-story">Story yr ${esc(item.sy)}</span>` : ""}
        ${enr && enr.w ? `<span class="tag-pill tag-writer">${esc(enr.w)}</span>` : ""}
        ${tags.map(t => `<span class="tag-pill">${esc(t)}</span>`).join("")}
      </div>
    </div>
    <div class="issue-side">
      <span class="imp-badge ${impClass(item.imp)}">${esc(item.imp)}</span>
      <span class="read-flag" ${isRead ? "" : "hidden"}>Read</span>
      <button class="list-add" type="button" aria-label="Add ${esc(item.series)} #${esc(item.i)} to a list" title="Add to a list">+</button>
      <button class="read-toggle ${isRead ? "checked" : ""}" type="button" aria-pressed="${isRead}" aria-label="Mark ${esc(item.series)} #${esc(item.i)} as ${isRead ? "unread" : "read"}" title="${isRead ? "Mark as unread" : "Mark as read"}">${CHECK_SVG}</button>
    </div>
  `;

  card.querySelector(".read-toggle").addEventListener("click", (e) => {
    e.stopPropagation();
    const nowRead = !card.classList.contains("watched");
    setIssueRead(item.series, item.i, nowRead);
    card.classList.toggle("watched", nowRead);
    card.querySelector(".read-flag").hidden = !nowRead;
    const btn = e.currentTarget;
    btn.classList.toggle("checked", nowRead);
    btn.setAttribute("aria-pressed", String(nowRead));
    btn.setAttribute("aria-label", `Mark ${item.series} #${item.i} as ${nowRead ? "unread" : "read"}`);
    btn.title = nowRead ? "Mark as unread" : "Mark as read";
  });

  card.querySelector(".list-add").addEventListener("click", (e) => {
    e.stopPropagation();
    addToListDialog([{ series: item.series, i: item.i }]);
  });

  card.addEventListener("click", (e) => {
    if (e.target.closest(".read-toggle, .list-add")) return;
    openModalAt(listRefForModal, idxInList, basePathForModal, currentSeriesView);
  });
  return card;
}

let currentProgressEls = null;
let currentSeriesProgress = null;
function refreshProgressUI() {
  if (currentProgressEls) {
    const { items, fillEl, labelEl } = currentProgressEls;
    const total = items.length;
    const done = readCountFor(items);
    const pct = total ? Math.round((done / total) * 100) : 0;
    fillEl.style.width = pct + "%";
    labelEl.textContent = `${done}/${total} read`;
  }
  if (currentSeriesProgress) {
    const { items, fillEl, labelEl } = currentSeriesProgress;
    const total = items.length;
    const done = readCountFor(items);
    const pct = total ? Math.round((done / total) * 100) : 0;
    fillEl.style.width = pct + "%";
    labelEl.textContent = `${done} of ${total} read`;
  }
}

// ---------- Timeline ----------
function timelineStrip(issues, activeYear) {
  const counts = new Map();
  issues.forEach(it => counts.set(it.y, (counts.get(it.y) || 0) + 1));
  const years = Array.from(counts.keys()).sort((a, b) => a - b);
  if (!years.length) return "";
  const links = years.map(y => {
    const active = String(activeYear) === String(y) ? " is-active" : "";
    return `<a class="tl-year${active}" href="/all?year=${y}" data-link><span>${y}</span><em>${counts.get(y)}</em></a>`;
  }).join("");
  return `<nav class="timeline-strip" aria-label="Cover-date timeline">${links}</nav>`;
}

function eraTimeline() {
  const eras = MANIFEST.eras;
  const max = Math.max.apply(null, eras.map(e => e.count).concat([1]));
  return `<ol class="era-timeline">${eras.map(e => {
    const from = (e.from || "").split(" ").slice(1)[0];
    const to = (e.to || "").split(" ").slice(1)[0];
    const pct = Math.max(2, Math.round((e.count / max) * 100));
    return `<li class="era-band">
      <a href="/all?era=${encodeURIComponent(e.name)}" data-link>
        <span class="era-band-years">${esc(from)}&ndash;${esc(to)}</span>
        <span class="era-band-name">${esc(e.name)}</span>
        <span class="era-band-bar"><i style="width:${pct}%"></i></span>
        <span class="era-band-count">${e.count} issues</span>
      </a>
    </li>`;
  }).join("")}</ol>`;
}

// ---------- Toolbar ----------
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
function hasActiveFilters(state) {
  return !!(state.imp.length || state.era.length || state.year !== "all" ||
    state.from || state.to || state.series || state.event || state.q ||
    (state.writer && state.writer !== "all"));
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
function buildDatalist(id, values) {
  const list = document.createElement("datalist");
  list.id = id;
  const frag = document.createDocumentFragment();
  values.forEach(value => {
    const opt = document.createElement("option");
    opt.value = value;
    frag.appendChild(opt);
  });
  list.appendChild(frag);
  return list;
}


function makeMultiSelect(idBase, placeholderLabel, options, selected, onChange) {
  const wrap = document.createElement("div");
  wrap.className = "multi-select";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "tb-select multi-select-btn";
  wrap.appendChild(btn);
  const panel = document.createElement("div");
  panel.className = "multi-select-panel";
  options.forEach(opt => {
    const row = document.createElement("label");
    row.className = "multi-select-row";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.value = opt;
    cb.checked = selected.includes(opt);
    cb.addEventListener("change", () => {
      const next = Array.from(panel.querySelectorAll("input:checked")).map(i => i.value);
      updateLabel(next);
      onChange(next);
    });
    row.appendChild(cb);
    row.appendChild(document.createTextNode(" " + opt));
    panel.appendChild(row);
  });
  wrap.appendChild(panel);

  function updateLabel(sel) {
    btn.textContent = sel.length === 0 ? placeholderLabel
      : sel.length === 1 ? sel[0]
      : sel.length + " selected";
    btn.classList.toggle("active", sel.length > 0);
  }
  updateLabel(selected);

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    document.querySelectorAll(".multi-select-panel.open").forEach(p => { if (p !== panel) p.classList.remove("open"); });
    panel.classList.toggle("open");
  });
  document.addEventListener("click", (e) => {
    if (!wrap.contains(e.target)) panel.classList.remove("open");
  });

  return wrap;
}

function makeToolbar(items, params, showSeriesYearFilter, onChange) {
  let state = readStateFromParams(params);
  const years = Array.from(new Set(items.map(i => i.y))).sort((a, b) => a - b);

  const bar = document.createElement("div");
  bar.className = "toolbar";
  bar.innerHTML = `
    <div class="tb-group">
      <button class="tb-btn sort-btn" id="tbSort">${state.sort === "asc" ? "Oldest first" : "Newest first"}</button>
    </div>
    <div class="tb-group" id="tbFilterGroup"></div>
    <div class="tb-spacer"></div>
    <div class="tb-group tb-search">
      <input type="search" id="tbSearch" placeholder="Search series, issue, year" value="${esc(state.q)}" aria-label="Search this list">
    </div>
    <div class="tb-progress">
      <div class="tb-progress-track"><div class="tb-progress-fill" id="tbProgressFill"></div></div>
      <span id="tbProgressLabel"></span>
    </div>
  `;

  function commit(patch) {
    state = { ...state, ...patch };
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
    history.replaceState(null, "", url.pathname + url.search);
    onChange(state);
  }

  const filterGroup = bar.querySelector("#tbFilterGroup");
  filterGroup.appendChild(makeMultiSelect("tbImp", "All importance", IMPORTANCE_ORDER, state.imp,
    (sel) => commit({ imp: sel })));

  const eras = [];
  items.forEach(it => { if (!eras.includes(it.v)) eras.push(it.v); });
  const order = eraNames();
  eras.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  filterGroup.appendChild(makeMultiSelect("tbEra", "All eras", eras, state.era,
    (sel) => commit({ era: sel })));

  if (showSeriesYearFilter) {
    const yearSel = document.createElement("select");
    yearSel.className = "tb-select";
    yearSel.id = "tbYear";
    yearSel.setAttribute("aria-label", "Filter by single year");
    yearSel.innerHTML = `<option value="all">All years</option>` +
      years.map(y => `<option value="${y}" ${String(state.year) === String(y) ? "selected" : ""}>${y}</option>`).join("");
    yearSel.addEventListener("change", (e) => commit({ year: e.target.value }));
    filterGroup.appendChild(yearSel);

    // Year range, separate from the single-year chip filter.
    const rangeWrap = document.createElement("div");
    rangeWrap.className = "tb-range";
    rangeWrap.innerHTML = `<select class="tb-select" id="tbFrom" aria-label="Filter from year"></select><span class="tb-range-sep">to</span><select class="tb-select" id="tbTo" aria-label="Filter to year"></select>`;
    const fromSel = rangeWrap.querySelector("#tbFrom");
    const toSel = rangeWrap.querySelector("#tbTo");
    fromSel.innerHTML = `<option value="">From year</option>` +
      years.map(y => `<option value="${y}" ${String(state.from) === String(y) ? "selected" : ""}>${y}</option>`).join("");
    toSel.innerHTML = `<option value="">To year</option>` +
      years.map(y => `<option value="${y}" ${String(state.to) === String(y) ? "selected" : ""}>${y}</option>`).join("");
    fromSel.addEventListener("change", (e) => commit({ from: e.target.value }));
    toSel.addEventListener("change", (e) => commit({ to: e.target.value }));
    filterGroup.appendChild(rangeWrap);

    const writers = Array.from(new Set(items.map(it => {
      const enr = enrichmentFor(it);
      return enr ? enr.w : "";
    }).filter(Boolean))).sort((a, b) => a.localeCompare(b));
    if (writers.length) {
      const writerInput = document.createElement("input");
      writerInput.type = "search";
      writerInput.className = "tb-select";
      writerInput.id = "tbWriter";
      writerInput.placeholder = "Writer";
      writerInput.title = "Type a writer name";
      writerInput.setAttribute("aria-label", "Filter by writer name");
      writerInput.setAttribute("list", "tbWriterList");
      writerInput.autocomplete = "off";
      writerInput.value = state.writer !== "all" ? state.writer : "";
      filterGroup.appendChild(writerInput);
      filterGroup.appendChild(buildDatalist("tbWriterList", writers));
      let writerTimer;
      const commitWriter = (value) => commit({ writer: value.trim() || "all" });
      writerInput.addEventListener("input", (e) => {
        clearTimeout(writerTimer);
        const value = e.target.value;
        writerTimer = setTimeout(() => commitWriter(value), 240);
      });
      writerInput.addEventListener("change", (e) => commitWriter(e.target.value));
    }

    const seriesList = Array.from(new Set(items.map(it => it.series))).sort((a, b) => a.localeCompare(b));
    const seriesInput = document.createElement("input");
    seriesInput.type = "search";
    seriesInput.className = "tb-select";
    seriesInput.id = "tbSeries";
    seriesInput.placeholder = "Series";
    seriesInput.title = "Type a series name";
    seriesInput.setAttribute("aria-label", "Filter by series name");
    seriesInput.setAttribute("list", "tbSeriesList");
    seriesInput.autocomplete = "off";
    seriesInput.value = state.series || "";
    filterGroup.appendChild(seriesInput);
    filterGroup.appendChild(buildDatalist("tbSeriesList", seriesList));
    let seriesTimer;
    seriesInput.addEventListener("input", (e) => {
      clearTimeout(seriesTimer);
      const value = e.target.value;
      seriesTimer = setTimeout(() => commit({ series: value.trim() }), 240);
    });
    seriesInput.addEventListener("change", (e) => commit({ series: e.target.value.trim() }));

    const events = eventCountsFor(items);
    const eventInput = document.createElement("input");
    eventInput.type = "search";
    eventInput.className = "tb-select";
    eventInput.id = "tbEvent";
    eventInput.placeholder = "Event";
    eventInput.title = "Type or pick an event name";
    eventInput.setAttribute("aria-label", "Filter by event");
    eventInput.setAttribute("list", "tbEventList");
    eventInput.autocomplete = "off";
    eventInput.value = state.event || "";
    filterGroup.appendChild(eventInput);
    filterGroup.appendChild(buildDatalist("tbEventList", events.map(([name]) => name)));
    eventInput.addEventListener("change", (e) => commit({ event: e.target.value.trim() }));

    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "tb-btn tb-clear";
    clearBtn.textContent = "Clear filters";
    clearBtn.addEventListener("click", () => {
      const base = currentSeriesView ? buildPath("series", { seriesName: currentSeriesView }) : "/all";
      history.replaceState(null, "", base);
      route();
    });
    filterGroup.appendChild(clearBtn);
  }

  currentProgressEls = { items, fillEl: bar.querySelector("#tbProgressFill"), labelEl: bar.querySelector("#tbProgressLabel") };
  refreshProgressUI();

  bar.querySelector("#tbSort").addEventListener("click", (e) => {
    const next = state.sort === "asc" ? "desc" : "asc";
    e.currentTarget.textContent = next === "asc" ? "Oldest first" : "Newest first";
    commit({ sort: next });
  });
  let debounceTimer;
  bar.querySelector("#tbSearch").addEventListener("input", (e) => {
    clearTimeout(debounceTimer);
    const val = e.target.value;
    debounceTimer = setTimeout(() => commit({ q: val }), 220);
  });

  return { bar, state };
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
    if (!eventNamesFor(i).some(name => name.toLowerCase() === wanted)) return false;
  }
  if (state.writer !== "all" && state.writer) {
    const enr = enrichmentFor(i);
    if (!enr || !splitWriters(enr.w).some(name => name.toLowerCase() === state.writer.trim().toLowerCase())) return false;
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

const PAGE_SIZE = 150;

function renderIssueListWithPaging(container, allFiltered, showSeries, basePathForModal, deepLinkIssue) {
  container.innerHTML = "";
  let renderCount = Math.min(PAGE_SIZE, allFiltered.length);

  if (currentProgressEls) {
    currentProgressEls.items = allFiltered;
    refreshProgressUI();
  }

  if (deepLinkIssue) {
    const idx = allFiltered.findIndex(it => it.i === deepLinkIssue);
    if (idx >= renderCount) renderCount = idx + 20;
  }

  function draw() {
    const noun = allFiltered.length === 1 ? "issue matches" : "issues match";
    container.innerHTML = `<p class="result-count" role="status">${allFiltered.length.toLocaleString("en-US")} ${noun} these filters.</p>`;
    if (allFiltered.length === 0) {
      container.innerHTML += `<p class="empty-msg">No issues match these filters. Clear one filter and try again.</p>`;
      return;
    }
    const listEl = document.createElement("div");
    listEl.className = "issue-list";
    let lastYear = null;
    const visible = allFiltered.slice(0, renderCount);
    visible.forEach((item, idx) => {
      if (item.y !== lastYear) {
        const count = allFiltered.filter(x => x.y === item.y).length;
        const div = document.createElement("div");
        div.className = "year-divider";
        div.id = "year-" + item.y;
        div.innerHTML = `<span class="year-divider-label">${item.y}</span><span class="year-divider-count">${count} issues</span>`;
        listEl.appendChild(div);
        lastYear = item.y;
      }
      const card = buildIssueCard(item, allFiltered, idx, showSeries, basePathForModal);
      if (deepLinkIssue && item.i === deepLinkIssue) card.id = "deepLinkTarget";
      listEl.appendChild(card);
    });
    container.appendChild(listEl);

    if (renderCount < allFiltered.length) {
      const btn = document.createElement("button");
      btn.className = "load-more-btn";
      btn.textContent = `Load ${Math.min(PAGE_SIZE, allFiltered.length - renderCount)} more — ${allFiltered.length - renderCount} remaining`;
      btn.addEventListener("click", () => { renderCount += PAGE_SIZE; draw(); });
      container.appendChild(btn);
    }
  }
  draw();

  if (deepLinkIssue) {
    const target = document.getElementById("deepLinkTarget");
    if (target) {
      const idx = allFiltered.findIndex(it => it.i === deepLinkIssue);
      openModalAt(allFiltered, idx, basePathForModal);
      target.scrollIntoView({ block: "center" });
    }
  }
}

// ---------- Views ----------
function renderHome() {
  modalReturnPath = "/browse";
  setSEO({
    title: "All Series — The Long Box (Marvel Comics Reading Order)",
    description: "Every Marvel Comics series in publication order, from Fantastic Four #1 (1961) through 2026, organised as an index of series.",
    path: "/browse",
  });
  const read = getRead();
  pageArea.innerHTML = `
    <header class="page-head">
      <p class="page-kicker">Series index &middot; Earth-616</p>
      <h1 class="page-title">All series</h1>
      <p class="page-lede">${MANIFEST.seriesCount} series, ${MANIFEST.issueCount.toLocaleString("en-US")} issues, ${MANIFEST.firstDate} to ${MANIFEST.lastDate}. Open a series to read its issues in cover-date order.</p>
    </header>
    <div class="series-index" id="seriesIndex"></div>
  `;
  const grid = document.getElementById("seriesIndex");
  seriesNames.forEach(name => {
    const meta = SERIES_META[name];
    let done = 0;
    for (const k in read) {
      if (k.indexOf(name + "#") === 0) done++;
    }
    const pct = meta.count ? Math.round((done / meta.count) * 100) : 0;
    const a = document.createElement("a");
    a.href = "/series/" + slugify(name);
    a.setAttribute("data-link", "");
    a.className = "series-row";
    a.innerHTML = `
      <span class="series-row-name">${esc(name)}</span>
      <span class="series-row-meta">${meta.count} issue${meta.count === 1 ? "" : "s"}</span>
      <span class="series-row-years">${meta.first.y}&ndash;${meta.last.y}</span>
      <span class="series-row-progress" aria-hidden="true"><i style="width:${pct}%"></i></span>
      <span class="series-row-pct">${pct ? pct + "%" : ""}</span>
    `;
    grid.appendChild(a);
  });
}

function renderSeries(name, modalIssue, params, token) {
  if (!SERIES_META[name]) { renderNotFound(); return Promise.resolve(); }
  currentSeriesView = name;
  modalReturnPath = buildPath("series", { seriesName: name });
  const meta = SERIES_META[name];
  if (!SERIES_CACHE.has(name)) {
    skeletonListPage(meta.era, name, `${meta.count} issues, ${meta.first.d} to ${meta.last.d}.`);
  }
  return loadSeriesIssues(name).then(items => {
    if (token !== routeToken) return;
    pageArea.removeAttribute("aria-busy");
    setSEO({
      title: `${name} Reading Order (#${items[0].i}–#${items[items.length - 1].i}) — The Long Box`,
      description: `Every issue of ${name} in publication order, ${items[0].y}–${items[items.length - 1].y}. Part of The Long Box's complete Marvel Earth-616 reading guide.`,
      path: buildPath("series", { seriesName: name }),
    });
    const eraList = [];
    items.forEach(it => { if (!eraList.includes(it.v)) eraList.push(it.v); });
    const seriesRead = readCountFor(items);
    const seriesPct = items.length ? Math.round((seriesRead / items.length) * 100) : 0;
    pageArea.innerHTML = `
      <header class="page-head">
        <p class="page-kicker">${esc(eraList.join(" · "))}</p>
        <h1 class="page-title">${esc(name)}</h1>
        <p class="page-lede">${items.length} issues, ${meta.first.d} to ${meta.last.d}. Read in cover-date order, or filter the list below.</p>
        <dl class="head-figures">
          <div><dt>Issues</dt><dd>${items.length}</dd></div>
          <div><dt>First</dt><dd>#${esc(items[0].i)} · ${esc(items[0].d)}</dd></div>
          <div><dt>Latest</dt><dd>#${esc(items[items.length - 1].i)} · ${esc(items[items.length - 1].d)}</dd></div>
        </dl>
        <div class="series-progress" aria-label="Series reading progress">
          <div class="sp-head"><span>Series progress</span><span id="spLabel">${seriesRead} of ${items.length} read</span></div>
          <div class="sp-track"><i id="spFill" style="width:${seriesPct}%"></i></div>
        </div>
        <div class="series-actions">
          <button class="ghost-btn" id="addSeriesList" type="button">Add all ${items.length} issues to a list</button>
        </div>
      </header>
    `;
    currentSeriesProgress = { items, fillEl: document.getElementById("spFill"), labelEl: document.getElementById("spLabel") };
    const addSeriesBtn = document.getElementById("addSeriesList");
    if (addSeriesBtn) addSeriesBtn.addEventListener("click", () => {
      addToListDialog(items.map(it => ({ series: it.series, i: it.i })));
    });
    const listContainer = document.createElement("div");
    const basePathForModal = (item) => buildPath("series", { seriesName: name, issue: item.i });
    const { bar, state } = makeToolbar(items, params, true, (newState) => {
      renderIssueListWithPaging(listContainer, applyFiltersAndSort(items, newState), false, basePathForModal, null);
    });
    pageArea.appendChild(bar);
    pageArea.appendChild(listContainer);
    renderIssueListWithPaging(listContainer, applyFiltersAndSort(items, state), false, basePathForModal, modalIssue);
  });
}

function renderAll(params, deepLink, token) {
  modalReturnPath = "/all";
  setSEO({
    title: "Full Chronological Order — The Long Box",
    description: "Every Marvel Comics issue in real publication order, all series interleaved month by month, from Fantastic Four #1 (1961) to the latest catalogued issue.",
    path: "/all",
  });
  if (!ALL_CACHE.issues) {
    skeletonListPage("Cover-date order", "The full reading order",
      `${MANIFEST.issueCount.toLocaleString("en-US")} issues across ${MANIFEST.seriesCount} series. Loading by era...`);
  }
  return loadAllIssues().then(items => {
    if (token !== routeToken) return;
    pageArea.removeAttribute("aria-busy");
    const state = readStateFromParams(params);
    pageArea.innerHTML = `
      <header class="page-head">
        <p class="page-kicker">Cover-date order &middot; every series interleaved</p>
        <h1 class="page-title">The full reading order</h1>
        <p class="page-lede">Every catalogued issue, sorted by the month it hit the stands. ${items.length.toLocaleString("en-US")} issues across ${MANIFEST.seriesCount.toLocaleString("en-US")} series.</p>
      </header>
      ${timelineStrip(items, state.year)}
      <p class="timeline-jump"><a class="text-link" href="/timeline" data-link>Open the year-by-year timeline &rarr;</a></p>
    `;
    const listContainer = document.createElement("div");
    const basePathForModal = (item) => "/all/" + slugify(item.series) + "/" + encodeURIComponent(item.i);
    const { bar, state: barState } = makeToolbar(items, params, true, (newState) => {
      renderIssueListWithPaging(listContainer, applyFiltersAndSort(items, newState), true, basePathForModal, null);
    });
    pageArea.appendChild(bar);
    pageArea.appendChild(listContainer);
    renderIssueListWithPaging(listContainer, applyFiltersAndSort(items, barState), true, basePathForModal, null);

    if (params.get("focus") === "search") {
      const input = bar.querySelector("#tbSearch");
      if (input) setTimeout(() => input.focus(), 50);
    }

    if (deepLink) {
      const filtered = applyFiltersAndSort(items, barState);
      const idx = filtered.findIndex(it => it.series === deepLink.series && it.i === deepLink.issue);
      if (idx >= 0) openModalAt(filtered, idx, basePathForModal);
    }
  });
}

function renderAllOrModal(params, token) {
  const path = window.location.pathname.replace(/\/+$/, "");
  const segs = path.split("/").filter(Boolean);
  let deepLink = null;
  if (segs.length >= 3) {
    const seriesName = unslug(segs[1]);
    if (seriesName) deepLink = { series: seriesName, issue: decodeURIComponent(segs[2]) };
  }
  return renderAll(params, deepLink, token);
}

function renderAbout() {
  modalReturnPath = "/about";
  setSEO({
    title: "About — The Long Box (Marvel Comics Reading Order)",
    description: "The Long Box is a fan-made Marvel Comics reading order guide, covering Earth-616 from 1961 to 2026, with the Ultimate Universe, What If, and beyond planned as it grows.",
    path: "/about",
  });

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
      <p class="page-lede">A hand-curated Marvel Comics reading order guide, growing one era at a time.</p>
    </header>

    <section class="about-box">
      <h2>What is The Long Box?</h2>
      <p>The Long Box is a complete, publication-order <strong>Marvel Comics reading guide</strong>. The goal is a single, unambiguous <strong>comic book reading order</strong> for the whole of Marvel's published history — not just one corner of it. Right now that means <strong>Earth-616</strong>, the primary continuity where nearly every classic Marvel story unfolds: from <em>Fantastic Four</em> #1 in November 1961 through 2026, every issue of every series is catalogued here, alongside its era, key issues, writers, and tags. Earth-616 is the starting point, not the ceiling — see "A Note on Scope" below for where this is headed.</p>
    </section>

    <section class="about-box">
      <h2>Why This Guide Exists</h2>
      <p>Marvel's shared universe is one of the great achievements of modern storytelling — and also one of the most intimidating to approach. Between crossovers, tie-ins, character debuts, and status-quo shifts, the natural question "where do I start?" often has no obvious answer. The Long Box exists to make that answer plain: read every issue in the order it was originally published, and let Marvel's <strong>publication order</strong> reveal the shared world as its readers first experienced it.</p>
      <p>This site is a fan-made project. It exists to celebrate the writers, artists, and editors who built these universes, and to help readers navigate a <strong>comic book timeline</strong> without needing spreadsheets, forum threads, or half-broken wiki pages.</p>
    </section>

    <section class="about-box">
      <h2>How To Use The Long Box</h2>
      <ul>
        <li><strong>Browse by series.</strong> Every series currently catalogued has its own page with a full <strong>comic chronology</strong>, writer runs, and key-issue markers.</li>
        <li><strong>Read in publication order.</strong> The <em>Full Chronological Order</em> view interleaves every series month by month — the closest thing to reading Marvel the way its earliest fans did.</li>
        <li><strong>Search universally.</strong> The search box understands series names, issue numbers, years, eras, writers, keywords, and even partial phrases or shorthand. Try "Stan Lee", "x men 1963", "asm", or "doom".</li>
        <li><strong>Filter by importance and writer.</strong> Every issue is tagged Essential, Major, Recommended, Semi Optional, Optional, or Reference Only, and you can select several tiers or eras at once — so you can plan the <strong>reading path</strong> that fits your time.</li>
        <li><strong>Track your progress.</strong> Tap the marker on any issue to record it as read. Your progress lives in this browser and never leaves it.</li>
      </ul>
    </section>

    <section class="about-box">
      <h2>What Do The Importance Tiers Mean?</h2>
      <p>Every issue is rated on how important it is to the overall storyline, so you can choose how deep to go:</p>
      <table class="about-table">
        ${impRows.map(([k, v]) => `<tr><td class="about-table-key">${k}</td><td>${v}</td></tr>`).join("")}
      </table>
    </section>

    <section class="about-box">
      <h2>What Do The Event Tags Mean?</h2>
      <p>Issues can carry one or more tags marking what kind of moment they are:</p>
      <table class="about-table">
        ${tagRows.map(([k, v]) => `<tr><td class="about-table-key">${k}</td><td>${v}</td></tr>`).join("")}
      </table>
    </section>

    <section class="about-box">
      <h2>Eras Covered So Far</h2>
      <p>The archive currently covers ${MANIFEST.eras.length} publication eras of Earth-616, ${MANIFEST.issueCount.toLocaleString("en-US")} issues in all:</p>
      <ul>
        ${MANIFEST.eras.map(era => {
          const r = eraRange(era.name);
          return `<li><strong>${esc(era.name)} (${esc(r.from)} &ndash; ${esc(r.to)}).</strong> ${ERA_NOTES[era.name] || ""} ${eraCount(era.name)} issues.</li>`;
        }).join("")}
      </ul>
    </section>

    <section class="about-box">
      <h2>What a Good Reading Path Looks Like</h2>
      <p>There is no single correct <strong>Marvel reading path</strong>, but a common approach is to start with <em>Fantastic Four</em> and <em>Amazing Spider-Man</em>, then let the crossovers pull you outward. Follow the "Essential" badge to hit every landmark first appearance, origin, and <strong>Marvel event</strong>; return later for the Recommended and Semi Optional issues that fill in the texture. For a purist experience, use <em>Full Chronological Order</em> and read one month at a time.</p>
    </section>

    <section class="about-box">
      <h2>A Note on Scope</h2>
      <p>The Long Box is being built one era at a time, in order, rather than all at once — depth and accuracy first, breadth after. Earth-616 now runs from the Silver Age through the Modern Age, and the newest volume is still being filled in issue by issue. The plan from here runs outward: the <strong>Ultimate Universe</strong>, <strong>What If</strong> and other alternate realities, and eventually — further down the road — other publishers and comic universes beyond Marvel. Earth-616 is where this guide starts, not where the idea of it ends.</p>
      <p>This site is not affiliated with Marvel Entertainment or any publisher. All character names, series titles, and trademarks belong to their respective owners. The Long Box is a fan-made educational and archival resource created out of love for comics.</p>
    </section>
  `;
}

function makeIndexRow(title, desc, href) {
  const a = document.createElement("a");
  a.href = href;
  a.setAttribute("data-link", "");
  a.className = "index-row";
  a.innerHTML = `<span class="index-row-title">${title}</span><span class="index-row-desc">${desc}</span><span class="index-row-arrow" aria-hidden="true">&rarr;</span>`;
  return a;
}

function renderExplore(token) {
  modalReturnPath = "/";
  setSEO({
    title: "Explore the Marvel Archive — The Long Box",
    description: "Discover comics by era, series, and year. Browse the complete publication order — currently Marvel's Earth-616 — jump into a reading path, or find a random classic issue.",
    path: "/",
  });
  if (!ALL_CACHE.issues) skeletonExplorePage();

  return loadAllIssues().then(allItems => {
    if (token !== routeToken) return;
    pageArea.removeAttribute("aria-busy");
    const years = Array.from(new Set(allItems.map(i => i.y))).sort((a, b) => a - b);
    const totalComics = allItems.length;

    const FLAGSHIP = ["Fantastic Four", "Amazing Spider-Man", "Avengers", "Thor", "Iron Man",
      "X-Men", "Captain America", "Incredible Hulk", "Daredevil"].filter(n => SERIES_META[n]);

    const READING_PATHS = [
      { label: "Start with Fantastic Four", series: "Fantastic Four" },
      { label: "Start with Amazing Spider-Man", series: "Amazing Spider-Man" },
      { label: "Start with X-Men", series: "X-Men" },
      { label: "Start with Avengers", series: "Avengers" },
    ].filter(p => SERIES_META[p.series]);

    const latestIssue = allItems[allItems.length - 1];

    pageArea.innerHTML = `
      <section class="hero">
        <p class="page-kicker">Earth-616 &middot; ${years[0]}&ndash;${years[years.length - 1]} &middot; ${totalComics.toLocaleString("en-US")} issues</p>
        <h1 class="hero-title">Every issue.<br><em>In the order it hit the stands.</em></h1>
        <p class="hero-lede">A reading order for Marvel's main continuity, from <em>Fantastic Four</em> #1 in 1961 to the present archive year. Search the whole catalogue, or start with a series, a year or a decade.</p>
        <div class="hero-search" id="exploreHeroSearch">
          <input type="text" id="exploreSearchInput" placeholder="Series, issue number, year or writer" autocomplete="off" aria-label="Search the archive" aria-controls="exploreSearchResults">
          <div class="hero-search-results" id="exploreSearchResults" hidden></div>
        </div>
        <dl class="head-figures hero-figures">
          <div><dt>Issues</dt><dd>${totalComics.toLocaleString("en-US")}</dd></div>
          <div><dt>Series</dt><dd>${MANIFEST.seriesCount.toLocaleString("en-US")}</dd></div>
          <div><dt>First</dt><dd>${esc(MANIFEST.firstDate)}</dd></div>
          <div><dt>Latest</dt><dd>${esc(MANIFEST.lastDate)}</dd></div>
        </dl>
      </section>

      <section class="section" aria-labelledby="timelineH">
        <h2 id="timelineH" class="section-title">Cover-date timeline</h2>
        <p class="section-note">Issue counts by era. Each band opens that era in the full reading order.</p>
        ${eraTimeline()}
      </section>

      <div class="split">
        <section class="section" aria-labelledby="seriesH">
          <h2 id="seriesH" class="section-title">Start a series</h2>
          <div class="index-list" id="browseSeriesGrid"></div>
          <a class="text-link" href="/browse" data-link>All ${MANIFEST.seriesCount} series &rarr;</a>
        </section>

        <section class="section" aria-labelledby="pathsH">
          <h2 id="pathsH" class="section-title">Reading paths</h2>
          <div class="index-list" id="readingPathsGrid"></div>
        </section>
      </div>

      <section class="section" aria-labelledby="yearH">
        <h2 id="yearH" class="section-title">Browse by year</h2>
        <div class="year-grid" id="browseYearGrid"></div>
      </section>

      <section class="section" aria-labelledby="randomH">
        <h2 id="randomH" class="section-title">Random issue</h2>
        <div id="randomDiscoveryBox"></div>
      </section>

      <section class="section" aria-labelledby="quickH">
        <h2 id="quickH" class="section-title">Quick access</h2>
        <div class="quick-links" id="quickAccessGrid"></div>
      </section>
    `;

    // ---- Series index rows ----
    const seriesGrid = document.getElementById("browseSeriesGrid");
    FLAGSHIP.forEach(name => {
      const meta = SERIES_META[name];
      seriesGrid.appendChild(makeIndexRow(esc(name), `${meta.count} issues &middot; ${meta.first.y}&ndash;${meta.last.y}`,
        buildPath("series", { seriesName: name })));
    });

    // ---- Reading paths ----
    const rpGrid = document.getElementById("readingPathsGrid");
    READING_PATHS.forEach(p => {
      const first = allItems.find(it => it.series === p.series);
      rpGrid.appendChild(makeIndexRow(esc(p.label),
        first ? `Begin at #${esc(first.i)} &middot; ${esc(first.d)}` : "Open the series",
        buildPath("series", { seriesName: p.series, issue: first ? first.i : null })));
    });
    rpGrid.appendChild(makeIndexRow("Classic Marvel", "Every Essential issue, all eras.", "/all?imp=Essential"));
    rpGrid.appendChild(makeIndexRow("Latest added", "The most recent issue in the archive.",
      "/all/" + slugify(latestIssue.series) + "/" + encodeURIComponent(latestIssue.i)));

    // ---- Years ----
    const yearGrid = document.getElementById("browseYearGrid");
    const counts = new Map();
    allItems.forEach(it => counts.set(it.y, (counts.get(it.y) || 0) + 1));
    years.forEach(y => {
      const a = document.createElement("a");
      a.href = "/all?year=" + y;
      a.setAttribute("data-link", "");
      a.className = "year-chip";
      a.innerHTML = `<span>${y}</span><em>${counts.get(y)}</em>`;
      yearGrid.appendChild(a);
    });

    // ---- Random ----
    const randomBox = document.getElementById("randomDiscoveryBox");
    function drawRandom() {
      const pick = allItems[Math.floor(Math.random() * allItems.length)];
      const enr = enrichmentFor(pick);
      randomBox.innerHTML = `
        <div class="issue-card random-card" id="randomCard">
          <div class="issue-rail"><span class="issue-year">${esc(pick.y)}</span><span class="issue-month">${esc(monthShort(pick.d))}</span></div>
          <div class="issue-main">
            <div class="issue-head">
              <span class="issue-series-tag">${esc(pick.series)}</span><span class="issue-num">#${esc(pick.i)}</span>
              <span class="issue-date">${esc(pick.d)} &middot; ${esc(pick.v)}</span>
            </div>
            ${enr && enr.s ? `<p class="issue-summary">${esc(enr.s)}</p>` : ""}
            <div class="issue-tags">
              ${pick.sy ? `<span class="tag-pill">Story yr ${esc(pick.sy)}</span>` : ""}
              ${enr && enr.w ? `<span class="tag-pill tag-writer">${esc(enr.w)}</span>` : ""}
              ${tagList(pick.tags).map(t => `<span class="tag-pill">${esc(t)}</span>`).join("")}
            </div>
          </div>
          <div class="issue-side"><span class="imp-badge ${impClass(pick.imp)}">${esc(pick.imp)}</span></div>
        </div>
        <button class="ghost-btn" id="shuffleBtn" type="button">Pick another</button>
      `;
      document.getElementById("randomCard").addEventListener("click", () => {
        openModalAt([pick], 0, (item) => "/all/" + slugify(item.series) + "/" + encodeURIComponent(item.i));
      });
      document.getElementById("shuffleBtn").addEventListener("click", drawRandom);
    }
    drawRandom();

    // ---- Quick access ----
    const qaGrid = document.getElementById("quickAccessGrid");
    const QUICK = [
      { label: "Full reading order", href: "/all" },
      { label: "Timeline by year", href: "/timeline" },
      { label: "Creators", href: "/creators" },
      { label: "Event guides", href: "/events" },
      { label: "Reading paths", href: "/paths" },
      { label: "My lists", href: "/lists" },
      { label: "Series index", href: "/browse" },
      { label: "Search the archive", href: "/all?focus=search" },
      { label: "Essentials only", href: "/all?imp=Essential" },
    ];
    QUICK.forEach(q => {
      const a = document.createElement("a");
      a.href = q.href;
      a.setAttribute("data-link", "");
      a.className = "quick-link";
      a.textContent = q.label;
      qaGrid.appendChild(a);
    });

    // ---- Hero search ----
    const heroInput = document.getElementById("exploreSearchInput");
    const heroResults = document.getElementById("exploreSearchResults");
    let heroDebounce;

    function closeHeroResults() {
      heroResults.hidden = true;
      heroResults.innerHTML = "";
    }

    function drawHeroResults(query) {
      const q = query.trim();
      if (q.length < 2) { closeHeroResults(); return; }
      const hits = searchItems(q, allItems).sort((a, b) => b.score - a.score);
      heroResults.hidden = false;
      if (!hits.length) {
        heroResults.innerHTML = `<p class="hero-result-empty">No issue matches &ldquo;${esc(q)}&rdquo;.</p>`;
        return;
      }
      heroResults.innerHTML = hits.slice(0, 8).map(({ r }) => {
        const item = allItems.find(x => x.series === r.series && x.i === r.i);
        const enr = item ? enrichmentFor(item) : getEnrichment(r.series, r.i);
        const sum = enr && enr.s ? enr.s : "";
        return `<a class="hero-result" href="/all/${slugify(r.series)}/${encodeURIComponent(r.i)}" data-link>
          <span class="hero-result-main">
            <span class="hero-result-series">${esc(r.series)} <b>#${esc(r.i)}</b></span>
            <span class="hero-result-meta">${esc(item ? item.d : "")} &middot; ${esc(item ? item.v : "")}</span>
            ${sum ? `<span class="hero-result-sum">${esc(sum)}</span>` : ""}
          </span>
        </a>`;
      }).join("") +
        `<a class="hero-result-all" href="/all?q=${encodeURIComponent(q)}" data-link>See all ${hits.length} matches &rarr;</a>`;
    }

    heroInput.addEventListener("input", (e) => {
      clearTimeout(heroDebounce);
      const val = e.target.value;
      heroDebounce = setTimeout(() => drawHeroResults(val), 160);
    });
    heroInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { heroInput.value = ""; closeHeroResults(); }
      if (e.key === "Enter") {
        const first = heroResults.querySelector("a.hero-result");
        if (first) { e.preventDefault(); navigate(first.getAttribute("href")); }
      }
    });
    if (!window.__heroOutsideClick) {
      window.__heroOutsideClick = true;
      document.addEventListener("click", (e) => {
        const box = document.getElementById("exploreHeroSearch");
        const res = document.getElementById("exploreSearchResults");
        if (box && res && !box.contains(e.target)) { res.hidden = true; res.innerHTML = ""; }
      });
    }
  });
}

function renderNotFound() {
  setSEO({ title: "Page Not Found — The Long Box", description: "This page could not be found.", path: "/" });
  pageArea.innerHTML = `
    <header class="page-head">
      <p class="page-kicker">404</p>
      <h1 class="page-title">Not in the archive</h1>
      <p class="page-lede">That series or page does not exist. <a class="text-link" href="/" data-link>Go to the front page</a> or <a class="text-link" href="/browse" data-link>browse all series</a>.</p>
    </header>
  `;
}

// ---------- Command box (Ctrl/Cmd+K) ----------
let cmdkEl = null;
let cmdkInput = null;
let cmdkResults = null;
let cmdkEntries = [];
let cmdkActive = 0;
let cmdkTrigger = null;
let cmdkIssues = null;
let cmdkLoading = false;

function initCommandPalette() {
  if (cmdkEl) return;
  const el = document.createElement("div");
  el.className = "cmdk";
  el.id = "cmdk";
  el.innerHTML = `
    <div class="cmdk-box" role="dialog" aria-modal="true" aria-label="Jump to a series or issue">
      <label class="visually-hidden" for="cmdkInput">Jump to a series or issue</label>
      <input class="cmdk-input" id="cmdkInput" type="text" autocomplete="off" spellcheck="false" placeholder="Jump to a series or issue">
      <div class="cmdk-results" id="cmdkResults" role="listbox" aria-label="Matches"></div>
      <p class="cmdk-hint">&uarr; &darr; move &middot; Enter open &middot; Esc close</p>
    </div>`;
  document.body.appendChild(el);
  cmdkEl = el;
  cmdkInput = el.querySelector("#cmdkInput");
  cmdkResults = el.querySelector("#cmdkResults");

  cmdkInput.addEventListener("input", () => drawCommandResults(cmdkInput.value));
  cmdkInput.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); moveCommandActive(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); moveCommandActive(-1); }
    else if (e.key === "Enter") {
      e.preventDefault();
      const entry = cmdkEntries[cmdkActive];
      if (entry) chooseCommandEntry(entry);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeCommandBox();
    }
  });
  cmdkResults.addEventListener("click", (e) => {
    const row = e.target.closest("[data-index]");
    if (!row) return;
    const entry = cmdkEntries[Number(row.getAttribute("data-index"))];
    if (entry) chooseCommandEntry(entry);
  });
  el.addEventListener("click", (e) => { if (e.target === el) closeCommandBox(); });
  const searchBtn = document.getElementById("searchBtn");
  if (searchBtn) searchBtn.addEventListener("click", () => openCommandBox(searchBtn));
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "K")) {
      e.preventDefault();
      if (cmdkEl.classList.contains("open")) closeCommandBox(); else openCommandBox(document.activeElement);
    }
  });
}

function openCommandBox(trigger) {
  if (!cmdkEl) return;
  cmdkTrigger = trigger || document.activeElement;
  cmdkEl.classList.add("open");
  cmdkInput.value = "";
  cmdkActive = 0;
  drawCommandResults("");
  cmdkInput.focus();
  if (!cmdkIssues && !cmdkLoading) {
    cmdkLoading = true;
    loadAllIssues().then(items => {
      cmdkIssues = items;
      cmdkLoading = false;
      if (cmdkEl.classList.contains("open")) drawCommandResults(cmdkInput.value);
    }).catch(() => { cmdkLoading = false; });
  }
}
function closeCommandBox() {
  if (!cmdkEl) return;
  cmdkEl.classList.remove("open");
  if (cmdkTrigger && typeof cmdkTrigger.focus === "function") cmdkTrigger.focus();
}
function seriesMatches(q) {
  const needle = q.toLowerCase();
  const starts = [];
  const contains = [];
  for (const name of seriesNames) {
    const low = name.toLowerCase();
    if (low.startsWith(needle)) starts.push(name);
    else if (low.includes(needle)) contains.push(name);
    if (starts.length >= 5) break;
  }
  return starts.concat(contains).slice(0, 5);
}
function drawCommandResults(rawQuery) {
  if (!cmdkResults) return;
  const q = rawQuery.trim();
  const entries = [];
  const seriesList = q ? seriesMatches(q) : seriesNames.slice(0, 8);
  seriesList.forEach(name => {
    const meta = SERIES_META[name];
    entries.push({ type: "series", name, meta });
  });
  if (q.length >= 2 && cmdkIssues) {
    searchItems(q, cmdkIssues)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .forEach(({ r }) => {
        const item = cmdkIssues.find(it => it.series === r.series && it.i === r.i);
        if (item) entries.push({ type: "issue", item });
      });
  }
  cmdkEntries = entries;
  cmdkActive = entries.length ? Math.min(cmdkActive, entries.length - 1) : 0;
  if (!entries.length) {
    cmdkResults.innerHTML = q && !cmdkIssues && cmdkLoading
      ? `<p class="cmdk-empty">Searching issues&hellip;</p>`
      : `<p class="cmdk-empty">No match for &ldquo;${esc(q)}&rdquo;.</p>`;
    return;
  }
  cmdkResults.innerHTML = entries.map((entry, i) => {
    if (entry.type === "series") {
      const m = entry.meta || {};
      return `<a class="cmdk-result${i === cmdkActive ? " is-active" : ""}" data-index="${i}" href="/series/${slugify(entry.name)}" role="option" aria-selected="${i === cmdkActive}">
        <span class="cmdk-type">Series</span>
        <span class="cmdk-name">${esc(entry.name)}</span>
        <span class="cmdk-meta">${m.count ? m.count.toLocaleString() + " issues" : ""}</span>
      </a>`;
    }
    const it = entry.item;
    return `<a class="cmdk-result${i === cmdkActive ? " is-active" : ""}" data-index="${i}" href="/all/${slugify(it.series)}/${encodeURIComponent(it.i)}" role="option" aria-selected="${i === cmdkActive}">
      <span class="cmdk-type">Issue</span>
      <span class="cmdk-name">${esc(it.series)} <b>#${esc(it.i)}</b></span>
      <span class="cmdk-meta">${esc(it.d)}</span>
    </a>`;
  }).join("");
}
function moveCommandActive(delta) {
  if (!cmdkEntries.length) return;
  cmdkActive = (cmdkActive + delta + cmdkEntries.length) % cmdkEntries.length;
  cmdkResults.querySelectorAll("[data-index]").forEach(row => {
    const on = Number(row.getAttribute("data-index")) === cmdkActive;
    row.classList.toggle("is-active", on);
    row.setAttribute("aria-selected", String(on));
    if (on) row.scrollIntoView({ block: "nearest" });
  });
}
function chooseCommandEntry(entry) {
  closeCommandBox();
  if (entry.type === "series") navigate(buildPath("series", { seriesName: entry.name }));
  else navigate("/all/" + slugify(entry.item.series) + "/" + encodeURIComponent(entry.item.i));
}

// ---------- Stats page ----------
function renderStats(token) {
  modalReturnPath = "/stats";
  setSEO({
    title: "Archive statistics — The Long Box",
    description: "Issue counts, cover-date span, issues per decade and year, top writers and top series in The Long Box Marvel Earth-616 reading order.",
    path: "/stats",
  });
  skeletonSimplePage("Statistics", "Where you are", "Counting every issue and filing the numbers.", 8);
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
      String(enr.w).split(/\s*,\s*/).forEach(name => {
        const clean = name.trim();
        if (clean) writerCounts.set(clean, (writerCounts.get(clean) || 0) + 1);
      });
    });
    const topWriters = [...writerCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
    const topSeries = MANIFEST.series.slice().sort((a, b) => b.count - a.count).slice(0, 20);

    const maxDecade = Math.max(...decades.map(d => d.count));
    const maxYear = years.reduce((m, y) => Math.max(m, y[1]), 0);
    const readPct = items.length ? (readCount / items.length) * 100 : 0;

    const barRow = (label, count, max) => `
      <div class="bar-row">
        <span>${esc(label)}</span>
        <span class="bar-track"><span class="bar-fill" style="width:${Math.max(1, Math.round((count / max) * 100))}%"></span></span>
        <span class="bar-value">${count.toLocaleString()}</span>
      </div>`;

    pageArea.innerHTML = `
      <header class="page-head">
        <p class="page-kicker">Statistics</p>
        <h1 class="page-title">Where you are</h1>
        <p class="page-lede">Every number below comes from the archive files themselves, counted when this page loads. No estimates.</p>
      </header>
      <dl class="stat-block-summary">
        <div class="stat-cell"><dt>Issues</dt><dd>${items.length.toLocaleString()}</dd><span class="stat-sub">in reading order</span></div>
        <div class="stat-cell"><dt>Series</dt><dd>${MANIFEST.series.length.toLocaleString()}</dd><span class="stat-sub">titles in the archive</span></div>
        <div class="stat-cell"><dt>Cover dates</dt><dd>${esc(MANIFEST.firstDate || "1961")} &ndash; ${esc(MANIFEST.lastDate || "2026")}</dd><span class="stat-sub">first to last issue</span></div>
        <div class="stat-cell"><dt>Writers</dt><dd>${writerCounts.size.toLocaleString()}</dd><span class="stat-sub">distinct credited names</span></div>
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
            <div class="rank-row"><span class="rank-num">${String(i + 1).padStart(2, "0")}</span><span class="rank-name">${esc(name)}</span><span class="rank-value">${count.toLocaleString()}</span></div>`).join("")}</div>
        </section>
        <section>
          <h2 class="section-title">Top 20 series</h2>
          <div class="rank-list">${topSeries.map((s, i) => `
            <div class="rank-row"><span class="rank-num">${String(i + 1).padStart(2, "0")}</span><span class="rank-name"><a href="/series/${s.slug}" data-link>${esc(s.name)}</a></span><span class="rank-value">${s.count.toLocaleString()}</span></div>`).join("")}</div>
        </section>
      </div>

      <section class="bar-section" style="margin-top:34px">
        <h2 class="section-title">Your reading</h2>
        <div class="read-summary">
          <p>Read marks are stored in this browser only. They are not sent anywhere.</p>
          <div class="read-figure">${readCount.toLocaleString()} / ${items.length.toLocaleString()}</div>
          <div class="read-track"><i style="width:${readPct.toFixed(1)}%"></i></div>
          <p style="margin-top:10px">${readCount ? readPct.toFixed(1) + "% of the archive marked read." : "No issues marked read yet. Use the check box on any issue row."}</p>
          <p class="last-read">${lastRead
            ? `Last read: <a class="text-link" href="/all/${slugify(lastRead.series)}/${encodeURIComponent(lastRead.i)}" data-link>${esc(lastRead.series)} #${esc(lastRead.i)}</a>`
            : "Last read: none yet."}</p>
        </div>
      </section>
    `;
  });
}

// ---------- Where to start ----------
function renderStart(token) {
  modalReturnPath = "/start";
  setSEO({
    title: "Where to start — The Long Box",
    description: "Six guided entry points into the Marvel Earth-616 reading order, with real issue links: 1961, the Bronze Age, the biggest events, a modern #1, a short run and the newest issues.",
    path: "/start",
  });
  skeletonSimplePage("Where to start", "Pick an entry point", "Loading the archive to find real issues to start from.", 6);
  return loadAllIssues().then(items => {
    if (token !== routeToken) return;
    pageArea.removeAttribute("aria-busy");

    const byKey = new Map(items.map(it => [it.series + "#" + it.i, it]));
    const find = (series, issue) => byKey.get(series + "#" + issue);
    const firstOfSeries = (name) => items.find(it => it.series === name);
    const tagHas = (item, tag) => tagList(item.tags).includes(tag);
    const link = (item) => `<a class="start-link" href="/all/${slugify(item.series)}/${encodeURIComponent(item.i)}" data-link>
      <span class="start-link-name">${esc(item.series)} <b>#${esc(item.i)}</b></span>
      <span class="start-link-meta">${esc(item.d)} &middot; ${esc(item.v)}</span>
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
      reason: `${bronzeCount.toLocaleString()} issues carry a 1975 cover date, the start of a new wave of titles. A reader can enter here without the fourteen years before it.`,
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
        reason: `${eventIssueCount.toLocaleString()} issues in the archive are tagged Major Event. Each link below is the first issue of an event series; follow one forward.`,
        links: eventLinks.filter(Boolean).map(link).join(""),
      });
    }

    const modernAll = items.filter(it => it.y >= 2016 && tagHas(it, "Number One Issue"));
    const modernStrong = modernAll.filter(it => it.imp === "Essential" || it.imp === "Major");
    const modern = (modernStrong.length >= 3 ? modernStrong : modernAll).slice(0, 3);
    if (modern.length) {
      stops.push({
        title: "A modern number one",
        reason: `${modernAll.length.toLocaleString()} issues from 2016 onward are tagged as a number one. A fresh first issue is the cleanest modern entry.`,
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
        links: runIssues.map(link).join("") + `<a class="start-link" href="/series/${shortRun.slug}" data-link>
          <span class="start-link-name">All ${esc(shortRun.name)} issues</span>
          <span class="start-link-meta">${shortRun.count} issues &middot; series page</span>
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
        <p class="page-lede">The archive is 29,818 issues deep. Pick one of these entry points and read forward; the full order is always one click away.</p>
      </header>
      ${stops.map((stop, i) => `
        <section class="start-stop">
          <span class="start-num">${String(i + 1).padStart(2, "0")}</span>
          <div>
            <h2 class="start-title">${esc(stop.title)}</h2>
            <p class="start-reason">${esc(stop.reason)}</p>
            <div class="start-links">${stop.links}</div>
          </div>
        </section>`).join("")}
      <p class="page-lede" style="margin-top:26px">Want the numbers behind the archive? <a class="text-link" href="/stats" data-link>See the statistics</a>.</p>
    `;
  });
}

// ---------- Reading lists (local, shareable by link) ----------
const LISTS_KEY = "archive616_lists_v1";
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
function newListId() {
  return "l" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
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

let listDialogEl = null;
let pendingListItems = [];
function initListDialog() {
  if (listDialogEl) return;
  listDialogEl = document.createElement("div");
  listDialogEl.className = "list-dialog";
  listDialogEl.hidden = true;
  listDialogEl.innerHTML = `
    <div class="list-dialog-box" role="dialog" aria-modal="true" aria-labelledby="listDialogTitle">
      <h2 id="listDialogTitle">Add to a list</h2>
      <p class="list-dialog-count" id="listDialogCount"></p>
      <label class="list-dialog-label" id="listDialogSelectLabel">Choose a list
        <select id="listDialogSelect"></select>
      </label>
      <label class="list-dialog-label">Or name a new list
        <input id="listDialogName" type="text" maxlength="80" autocomplete="off" placeholder="My reading list">
      </label>
      <div class="list-dialog-actions">
        <button class="ghost-btn" id="listDialogAdd" type="button">Add</button>
        <button class="ghost-btn" id="listDialogCancel" type="button">Cancel</button>
      </div>
    </div>`;
  document.body.appendChild(listDialogEl);
  const select = document.getElementById("listDialogSelect");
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
  nameInput.addEventListener("keydown", (e) => { if (e.key === "Escape") closeListDialog(); });
}
function addToListDialog(items) {
  initListDialog();
  pendingListItems = items || [];
  const lists = getLists();
  const select = document.getElementById("listDialogSelect");
  select.innerHTML = lists.map(l => `<option value="${esc(l.id)}">${esc(l.name)} (${l.items.length})</option>`).join("");
  document.getElementById("listDialogSelectLabel").hidden = lists.length === 0;
  document.getElementById("listDialogName").value = "";
  document.getElementById("listDialogCount").textContent =
    `${pendingListItems.length} issue${pendingListItems.length === 1 ? "" : "s"} selected.`;
  listDialogEl.hidden = false;
  (lists.length ? document.getElementById("listDialogSelect") : document.getElementById("listDialogName")).focus();
}
function closeListDialog() {
  if (listDialogEl) listDialogEl.hidden = true;
  pendingListItems = [];
}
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

// ---------- Lists pages ----------
function renderLists() {
  modalReturnPath = "/lists";
  setSEO({
    title: "My lists — The Long Box",
    description: "Build a named reading list from any issues in The Long Box, share it as a link, and open it on another device.",
    path: "/lists",
  });
  const lists = getLists();
  pageArea.innerHTML = `
    <header class="page-head">
      <p class="page-kicker">Reading lists</p>
      <h1 class="page-title">My lists</h1>
      <p class="page-lede">Lists live in this browser. A share link carries the whole list, so another device can rebuild it without an account.</p>
    </header>
    <form class="list-create" id="listCreateForm">
      <label class="visually-hidden" for="listCreateName">New list name</label>
      <input id="listCreateName" type="text" maxlength="80" autocomplete="off" placeholder="New list name" required>
      <button class="ghost-btn" type="submit">Create list</button>
    </form>
    <div class="lists-index">
      ${lists.length ? lists.map(list => `
        <div class="list-row">
          <a class="list-row-name" href="/list/${encodeURIComponent(list.id)}" data-link>${esc(list.name)}</a>
          <span class="list-row-meta">${list.items.length} issue${list.items.length === 1 ? "" : "s"}</span>
        </div>`).join("") : `<p class="empty-msg">No lists yet. Create one, then add issues from any row, the issue card, or a series page.</p>`}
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

function renderList(id) {
  modalReturnPath = "/lists";
  setSEO({
    title: "Reading list — The Long Box",
    description: "A shared reading list from The Long Box, rebuilt from the link itself.",
    path: "/list/" + encodeURIComponent(id),
  });
  let list = listById(id);
  let rebuilt = false;
  const hash = window.location.hash || "";
  if (hash.indexOf("#l=") === 0) {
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
    pageArea.removeAttribute("aria-busy");
    pageArea.innerHTML = `
      <header class="page-head">
        <p class="page-kicker">Reading list</p>
        <h1 class="page-title">List not found</h1>
        <p class="page-lede">This list is not in this browser. Open the full share link (it carries the list after the #), or <a class="text-link" href="/lists" data-link>go to My lists</a>.</p>
      </header>`;
    return;
  }
  const shareHref = shareUrlForList(list);
  pageArea.innerHTML = `
    <header class="page-head">
      <p class="page-kicker">Reading list</p>
      <h1 class="page-title">${esc(list.name)}</h1>
      <p class="page-lede">${list.items.length} issue${list.items.length === 1 ? "" : "s"}. Stored in this browser; the share link rebuilds it elsewhere.</p>
      ${rebuilt ? `<p class="list-rebuilt">Rebuilt from the shared link and saved to this browser.</p>` : ""}
    </header>
    <div class="share-box">
      <label class="visually-hidden" for="shareInput">Share link</label>
      <input id="shareInput" type="text" readonly value="${esc(shareHref)}">
      <button class="ghost-btn" id="copyShareBtn" type="button">Copy link</button>
      <span class="share-status" id="shareStatus" role="status"></span>
    </div>
    <div class="list-items">
      ${list.items.length ? list.items.map((it, idx) => `
        <div class="list-item">
          <a class="list-item-link" href="/all/${slugify(it.series)}/${encodeURIComponent(it.i)}" data-link>
            <span class="list-item-name">${esc(it.series)} <b>#${esc(it.i)}</b></span>
            <span class="list-item-meta">Open issue</span>
          </a>
          <button class="list-remove" type="button" data-idx="${idx}" aria-label="Remove ${esc(it.series)} #${esc(it.i)} from the list">Remove</button>
        </div>`).join("") : `<p class="empty-msg">This list is empty. Add issues from any issue row, an issue card, or a series page.</p>`}
    </div>
  `;
  document.getElementById("copyShareBtn").addEventListener("click", async () => {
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
      removeListItem(list.id, item.series, item.i);
      if (hash.indexOf("#l=") === 0) {
        const updated = listById(id);
        history.replaceState(null, "", "/list/" + encodeURIComponent(id) + "#l=" + encodeListPayload(updated));
      }
      renderList(id);
      showToast("Issue removed.");
    });
  });
}

// ---------- Timeline page ----------
function renderTimeline(token) {
  modalReturnPath = "/timeline";
  setSEO({
    title: "Timeline by year — The Long Box",
    description: "Every year of the Marvel Earth-616 archive with its issue count and biggest series. Pick a year to filter the full reading order.",
    path: "/timeline",
  });
  skeletonSimplePage("Timeline", "Year by year", "Loading the archive to count each year.", 8);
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
        <p class="page-lede">${years.length} cover years, ${items.length.toLocaleString("en-US")} issues. Each block names the series with the most issues that year; open a year to filter the reading order.</p>
      </header>
      <div class="timeline-years">
        ${years.map(([year, entry]) => {
          const top = [...entry.series.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
          const pct = Math.max(3, Math.round((entry.count / max) * 100));
          return `<a class="year-block" href="/all?year=${year}" data-link aria-label="${year}: ${entry.count} issues, biggest series ${esc(top[0])}">
            <span class="yb-year">${year}</span>
            <span class="yb-count">${entry.count} issues</span>
            <span class="yb-bar" aria-hidden="true"><i style="width:${pct}%"></i></span>
            <span class="yb-top">${esc(top[0])}</span>
          </a>`;
        }).join("")}
      </div>
    `;
  });
}

// ---------- Creator pages ----------
function splitWriters(value) {
  return String(value || "").split(/\s*,\s*/).map(name => name.trim()).filter(Boolean);
}
function nameSlug(name) {
  return String(name || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "item";
}
const creatorSlug = nameSlug;
const eventSlug = nameSlug;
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
      if (!last || last.series !== it.series || last.i !== it.i) list.push(it);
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
  const bySlug = new Map(list.map(entry => [entry.slug, entry]));
  CREATOR_INDEX = { list, bySlug };
  CREATOR_INDEX_FOR = items;
  return CREATOR_INDEX;
}
function renderCreators(token) {
  modalReturnPath = "/creators";
  setSEO({
    title: "Comic creators — The Long Box",
    description: "Every credited writer in The Long Box archive, with issue counts and a page for each writer.",
    path: "/creators",
  });
  skeletonSimplePage("Creators", "Every credited writer", "Reading the writer field from every issue.", 8);
  return loadAllIssues().then(items => {
    if (token !== routeToken) return;
    pageArea.removeAttribute("aria-busy");
    const { list } = creatorIndex(items);
    const sorted = list.slice().sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name));
    pageArea.innerHTML = `
      <header class="page-head">
        <p class="page-kicker">Creators &middot; writers</p>
        <h1 class="page-title">Every credited writer</h1>
        <p class="page-lede">${list.length.toLocaleString("en-US")} writers, split from the writer field on ${items.length.toLocaleString("en-US")} issues. Co-writer credits are counted for each name.</p>
      </header>
      <div class="directory-filter">
        <label for="creatorFilter">Filter writers</label>
        <input id="creatorFilter" type="search" placeholder="Find a writer" autocomplete="off" aria-controls="creatorResults">
        <span id="creatorFilterCount" role="status" aria-live="polite">${list.length.toLocaleString("en-US")} writers</span>
      </div>
      <div class="creator-list" id="creatorResults">
        ${sorted.map((entry, i) => `<a class="creator-row" href="/creator/${entry.slug}" data-link>
          <span class="creator-rank">${String(i + 1).padStart(3, "0")}</span>
          <span class="creator-name">${esc(entry.name)}</span>
          <span class="creator-meta">${entry.items.length.toLocaleString("en-US")} issues</span>
        </a>`).join("")}
      </div>
    `;
    const filter = document.getElementById("creatorFilter");
    const rows = [...document.querySelectorAll(".creator-row")];
    filter.addEventListener("input", () => {
      const query = filter.value.trim().toLowerCase();
      let visible = 0;
      rows.forEach((row, i) => {
        const show = sorted[i].name.toLowerCase().includes(query);
        row.hidden = !show;
        if (show) visible++;
      });
      document.getElementById("creatorFilterCount").textContent = `${visible.toLocaleString("en-US")} writers`;
    });
  });
}
function renderCreator(slug, token) {
  modalReturnPath = "/creators";
  skeletonSimplePage("Creator", "Loading writer", "Collecting this writer's issues.", 7);
  return loadAllIssues().then(items => {
    if (token !== routeToken) return;
    pageArea.removeAttribute("aria-busy");
    const entry = creatorIndex(items).bySlug.get(slug);
    if (!entry) { renderNotFound(); return; }
    const issues = entry.items;
    const first = issues[0], last = issues[issues.length - 1];
    const filterHref = "/all?writer=" + encodeURIComponent(entry.name);
    const groups = new Map();
    issues.forEach(it => {
      if (!groups.has(it.series)) groups.set(it.series, []);
      groups.get(it.series).push(it);
    });
    setSEO({
      title: `${entry.name} — The Long Box`,
      description: `Every issue credited to ${entry.name} in The Long Box reading order, grouped by series.`,
      path: "/creator/" + entry.slug,
    });
    pageArea.innerHTML = `
      <header class="page-head">
        <p class="page-kicker">Creator &middot; writer</p>
        <h1 class="page-title">${esc(entry.name)}</h1>
        <p class="page-lede">${issues.length.toLocaleString("en-US")} issues across ${groups.size} series, ${first.y}&ndash;${last.y}.</p>
        <div class="creator-actions">
          <a class="ghost-btn" href="${filterHref}" data-link>Open in full reading order</a>
          <button class="ghost-btn" id="addCreatorList" type="button">Add all to a list</button>
        </div>
      </header>
      <div class="creator-groups">
        ${[...groups.entries()].map(([series, seriesIssues]) => `
          <section class="creator-group">
            <h2 class="creator-group-head">
              <a href="/series/${slugify(series)}" data-link>${esc(series)}</a>
              <span>${seriesIssues.length} issue${seriesIssues.length === 1 ? "" : "s"} &middot; ${seriesIssues[0].y}&ndash;${seriesIssues[seriesIssues.length - 1].y}</span>
            </h2>
            <div class="creator-issues">
              ${seriesIssues.map(it => `<a class="creator-issue" href="/all/${slugify(it.series)}/${encodeURIComponent(it.i)}" data-link>
                <span class="ci-num">#${esc(it.i)}</span>
                <span class="ci-date">${esc(it.d)}</span>
              </a>`).join("")}
            </div>
          </section>`).join("")}
      </div>
    `;
    const addBtn = document.getElementById("addCreatorList");
    if (addBtn) addBtn.addEventListener("click", () => addToListDialog(issues.map(it => ({ series: it.series, i: it.i }))));
  });
}

// ---------- Event pages ----------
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
      if (!entry.items.some(x => x.series === it.series && x.i === it.i)) entry.items.push(it);
      const bucket = /^Crossover/i.test(m[1]) ? entry.main : entry.tie;
      if (!bucket.some(x => x.series === it.series && x.i === it.i)) bucket.push(it);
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
function renderEvents(token) {
  modalReturnPath = "/events";
  setSEO({
    title: "Event guides — The Long Box",
    description: "Every event named in The Long Box tags, with issue counts and a guide for each event.",
    path: "/events",
  });
  skeletonSimplePage("Events", "Event guides", "Building the event list from real issue tags.", 8);
  return loadAllIssues().then(items => {
    if (token !== routeToken) return;
    pageArea.removeAttribute("aria-busy");
    const { list } = eventIndex(items);
    pageArea.innerHTML = `
      <header class="page-head">
        <p class="page-kicker">Events &middot; ${list.length} names</p>
        <h1 class="page-title">Event guides</h1>
        <p class="page-lede">Every event name that exists in the issue tags, with its issue count and year span. Open one to see the main series and the tie-ins.</p>
      </header>
      <div class="event-list">
        ${list.map(entry => `<a class="event-row" href="/event/${entry.slug}" data-link>
          <span class="event-name">${esc(entry.name)}</span>
          <span class="event-meta">${entry.items.length} issues &middot; ${entry.items[0].y}&ndash;${entry.items[entry.items.length - 1].y}</span>
        </a>`).join("")}
      </div>
    `;
  });
}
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
    const first = entry.items[0], last = entry.items[entry.items.length - 1];
    const seriesCount = new Set(entry.items.map(it => it.series)).size;
    setSEO({
      title: `${entry.name} event guide — The Long Box`,
      description: `${entry.items.length} issues tagged ${entry.name}, ${first.d} to ${last.d}.`,
      path: "/event/" + entry.slug,
    });
    pageArea.innerHTML = `
      <header class="page-head">
        <p class="page-kicker">Event guide</p>
        <h1 class="page-title">${esc(entry.name)}</h1>
        <p class="page-lede">${entry.items.length.toLocaleString("en-US")} tagged issues across ${seriesCount} series, ${first.d} to ${last.d}.</p>
        <div class="creator-actions">
          <a class="ghost-btn" href="/all?event=${encodeURIComponent(entry.name)}" data-link>Open in full reading order</a>
          <button class="ghost-btn" id="addEventList" type="button">Add all to a list</button>
        </div>
      </header>
      ${entry.main.length ? `<section class="event-section"><h2 class="section-title">Main event series &middot; ${entry.main.length}</h2><div class="event-issues">${entry.main.map(eventIssueRow).join("")}</div></section>` : ""}
      ${entry.tie.length ? `<section class="event-section"><h2 class="section-title">${entry.main.length ? "Tie-ins" : "Tagged issues"} &middot; ${entry.tie.length}</h2><div class="event-issues">${entry.tie.map(eventIssueRow).join("")}</div></section>` : ""}
    `;
    const addBtn = document.getElementById("addEventList");
    if (addBtn) addBtn.addEventListener("click", () => addToListDialog(entry.items.map(it => ({ series: it.series, i: it.i }))));
  });
}

// ---------- Reading paths ----------
function renderPaths(token) {
  modalReturnPath = "/paths";
  setSEO({
    title: "Reading paths — The Long Box",
    description: "Five short guided reading paths through the archive, built only from real issues, and each adds to a shareable list.",
    path: "/paths",
  });
  skeletonSimplePage("Reading paths", "Guided paths", "Finding the issues for each path.", 6);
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
        <p class="page-lede">Five short routes through real issues. Add a whole path to a list in one click, then share it.</p>
      </header>
      ${definitions.map(path => {
        const steps = path.steps.filter(Boolean);
        return `<section class="path-block">
          <div class="path-head">
            <h2>${esc(path.title)}</h2>
            <p>${esc(path.blurb)}</p>
            <button class="ghost-btn path-add" type="button" data-path="${esc(path.title)}">Add path to a list</button>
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

// ---------- Router ----------
let routeToken = 0;
function route() {
  const token = ++routeToken;
  closeMobileNav();
  modalOverlay.classList.remove("open");
  const r = parseRoute();
  updateNavActive(r);
  if (r.name !== "series" || !r.modalIssue) window.scrollTo({ top: 0 });

  const fail = (err) => {
    if (token !== routeToken) return;
    console.error(err);
    pageArea.removeAttribute("aria-busy");
    pageArea.innerHTML = `<p class="empty-msg">Could not load the archive. Check your connection and reload.</p>`;
  };

  currentSeriesView = null;
  currentSeriesProgress = null;
  if (r.name === "home") { renderHome(); }
  else if (r.name === "all") { renderAllOrModal(r.params, token).catch(fail); }
  else if (r.name === "about") { renderAbout(); }
  else if (r.name === "stats") { renderStats(token).catch(fail); }
  else if (r.name === "start") { renderStart(token).catch(fail); }
  else if (r.name === "timeline") { renderTimeline(token).catch(fail); }
  else if (r.name === "lists") { renderLists(); }
  else if (r.name === "list") { renderList(r.listId); }
  else if (r.name === "creators") { renderCreators(token).catch(fail); }
  else if (r.name === "creator") { renderCreator(r.creatorSlug, token).catch(fail); }
  else if (r.name === "events") { renderEvents(token).catch(fail); }
  else if (r.name === "event") { renderEvent(r.eventSlug, token).catch(fail); }
  else if (r.name === "paths") { renderPaths(token).catch(fail); }
  else if (r.name === "explore") { renderExplore(token).catch(fail); }
  else if (r.name === "series") { renderSeries(r.seriesName, r.modalIssue, r.params, token).catch(fail); }
  else { renderNotFound(); }
}

// ---------- Boot ----------
function boot() {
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
    renderNavList("");
    initCommandPalette();
    route();
  }).catch(err => {
    console.error(err);
    pageArea.removeAttribute("aria-busy");
    pageArea.innerHTML = `<p class="empty-msg">Could not load the archive index. Check /data/index.json and reload.</p>`;
  });
}

boot();
