#!/usr/bin/env node
// The Long Box — static build helper.
//
// What it does (no dependencies, reads the data files, never changes them):
//   1. Writes /meta.js — a tiny derived summary (issue counts per year and
//      decade) so the home page needs no era file on first load.
//   2. Checks every route URL for the sitemap. sitemap.xml and the child
//      sitemap files are kept in the repo root and copied to /dist unchanged.
//   3. With --dist: copies the static site into /dist and writes a small HTML
//      shell per indexable route with its own title, description, canonical,
//      Open Graph and JSON-LD. Link preview bots see the right head without
//      running JavaScript. The app itself boots from the same shell.
//
// Usage: node tools/build-routes.mjs [--dist]

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ORIGIN = "https://thelongboxgo.netlify.app";
const DIST = path.join(ROOT, "dist");
const WANT_DIST = process.argv.includes("--dist");

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const manifest = JSON.parse(read("data/index.json"));

// ---------------------------------------------------------------------------
// Load every issue row once (read-only).
// ---------------------------------------------------------------------------
const issues = [];
for (const bucket of manifest.buckets) {
  const payload = JSON.parse(read("data/" + bucket.file));
  (payload.issues || []).forEach((it) => {
    issues.push({
      series: it.series, i: String(it.i), d: it.d, y: it.y, m: it.m,
      sy: it.sy || "", imp: it.imp || "", tags: it.tags || "", v: it.v || "",
      w: it.w || "", s: it.sum || it.s || "",
    });
  });
}
if (issues.length !== manifest.issueCount) {
  throw new Error(`Issue count mismatch: data has ${issues.length}, manifest says ${manifest.issueCount}`);
}

// ---------------------------------------------------------------------------
// Enrichment (writer fallback), same rules as the app.
// ---------------------------------------------------------------------------
const ctx = {};
vm.createContext(ctx);
vm.runInContext(read("enrichment.js") + "; this.__E = ENRICHMENT; this.__R = WRITER_RUNS;", ctx);
vm.runInContext(read("enrichment-sheets.js") + "; this.__S = ENRICHMENT_SHEETS;", ctx);
const ENRICH = ctx.__E;
const RUNS = ctx.__R;
for (const key in ctx.__S) {
  if (!Object.prototype.hasOwnProperty.call(ENRICH, key)) ENRICH[key] = ctx.__S[key];
}
function writerFor(it) {
  if (it.w) return it.w;
  const exact = ENRICH[it.series + "||" + it.i];
  if (exact && exact.w) return exact.w;
  const runs = RUNS[it.series];
  if (runs) {
    const n = parseInt(it.i, 10);
    if (!isNaN(n)) for (const r of runs) if (n >= r.from && n <= r.to) return r.writer;
  }
  return "";
}

// Slugs: creators with long multi-name credits need a URL that fits path
// limits, so anything over 64 characters is cut and given a stable hash.
// script.js uses exactly the same rule.
const fullSlug = (name) => String(name || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "item";
function slugHash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h.toString(36);
}
function slugBase(name) {
  const full = fullSlug(name);
  if (full.length <= 64) return full;
  return full.slice(0, 56).replace(/-+$/g, "") + "-" + slugHash(full);
}

// ---------------------------------------------------------------------------
// Creator index (same as script.js creatorIndex).
// ---------------------------------------------------------------------------
function buildCreators() {
  const byName = new Map();
  for (const it of issues) {
    const writers = String(writerFor(it) || "").split(/\s*,\s*/).map((n) => n.trim()).filter(Boolean);
    for (const name of writers) {
      if (!byName.has(name)) byName.set(name, []);
      byName.get(name).push(it);
    }
  }
  const names = [...byName.keys()].sort();
  // Old site slugs (stripped non-ASCII, uncapped), kept only to emit 301 redirects.
  const legacySlug = (name) => String(name || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x00-\x7f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "item";
  const usedFull = new Set();
  const oldSlugs = new Map();
  names.forEach((name) => {
    let slug = legacySlug(name);
    if (usedFull.has(slug)) {
      let n = 2;
      while (usedFull.has(slug + "-" + n)) n++;
      slug = slug + "-" + n;
    }
    usedFull.add(slug);
    oldSlugs.set(name, slug);
  });
  const used = new Set();
  const list = names.map((name) => {
    let slug = slugBase(name);
    if (used.has(slug)) {
      let n = 2;
      while (used.has(slug + "-" + n)) n++;
      slug = slug + "-" + n;
    }
    used.add(slug);
    let firstYear = null;
    let lastYear = null;
    for (const it of byName.get(name)) {
      if (!it.y) continue;
      if (firstYear === null || it.y < firstYear) firstYear = it.y;
      if (lastYear === null || it.y > lastYear) lastYear = it.y;
    }
    return { name, slug, oldSlug: oldSlugs.get(name), count: byName.get(name).length, firstYear, lastYear };
  });
  return list;
}

// ---------------------------------------------------------------------------
// Event index (same as script.js eventIndex).
// ---------------------------------------------------------------------------
function normaliseEventName(raw) {
  return String(raw || "")
    .replace(/\[\[|\]\]/g, "")
    .replace(/\s*\((?:Event|EVENT)\)\s*$/i, "")
    .replace(/[\[\]]+/g, "")
    .trim();
}
function buildEvents() {
  const map = new Map();
  for (const it of issues) {
    String(it.tags || "").split(";").map((t) => t.trim()).filter(Boolean).forEach((tag) => {
      const m = tag.match(/^(?:Tie In|Crossover)\s*:\s*(.+)$/i);
      if (!m) return;
      const name = normaliseEventName(m[1]);
      if (!name) return;
      if (!map.has(name)) map.set(name, { name, count: 0, years: new Set(), series: new Set() });
      const entry = map.get(name);
      entry.count++;
      entry.years.add(it.y);
      entry.series.add(it.series);
    });
  }
  const list = [...map.values()].map((e) => ({
    name: e.name, count: e.count,
    firstYear: Math.min(...e.years), lastYear: Math.max(...e.years),
    seriesCount: e.series.size,
  }));
  list.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const used = new Set();
  return list.map((entry) => {
    let slug = slugBase(entry.name);
    if (used.has(slug)) {
      let n = 2;
      while (used.has(slug + "-" + n)) n++;
      slug = slug + "-" + n;
    }
    used.add(slug);
    return { ...entry, slug };
  });
}

const creators = buildCreators();
const events = buildEvents();

// ---------------------------------------------------------------------------
// Related series by shared writers, written to /related.json. Series and comic
// pages fetch this file after first paint; no other page loads it.
// Format: { "series-slug": [[related-slug, shared-score, [writer names]], ...] }
// ---------------------------------------------------------------------------
const seriesWriters = new Map();
for (const it of issues) {
  const writers = String(writerFor(it) || "").split(/\s*,\s*/).map((n) => n.trim()).filter(Boolean);
  if (!writers.length) continue;
  if (!seriesWriters.has(it.series)) seriesWriters.set(it.series, new Map());
  const map = seriesWriters.get(it.series);
  for (const w of writers) map.set(w, (map.get(w) || 0) + 1);
}
const writerSeries = new Map();
for (const [seriesName, wmap] of seriesWriters) {
  for (const w of wmap.keys()) {
    if (!writerSeries.has(w)) writerSeries.set(w, []);
    writerSeries.get(w).push(seriesName);
  }
}
const manifestBySlug = new Map(manifest.series.map((s) => [s.slug, s]));
const slugByName = new Map(manifest.series.map((s) => [s.name, s.slug]));
const related = {};
for (const s of manifest.series) {
  const wmap = seriesWriters.get(s.name);
  if (!wmap) continue;
  const top = [...wmap.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8);
  const scores = new Map();
  for (const [w, c] of top) {
    for (const other of writerSeries.get(w) || []) {
      if (other === s.name) continue;
      const otherSlug = slugByName.get(other);
      if (!otherSlug || !manifestBySlug.has(otherSlug)) continue;
      const otherCount = seriesWriters.get(other).get(w) || 0;
      if (!scores.has(otherSlug)) scores.set(otherSlug, { score: 0, writers: [] });
      const entry = scores.get(otherSlug);
      const shared = Math.min(c, otherCount);
      entry.score += shared;
      entry.writers.push([w, shared]);
    }
  }
  const list = [...scores.entries()]
    .sort((a, b) => b[1].score - a[1].score || manifestBySlug.get(b[0]).count - manifestBySlug.get(a[0]).count || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([slug, entry]) => [slug, entry.score, entry.writers.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 2).map((x) => x[0])]);
  if (list.length) related[s.slug] = list;
}
const relatedJson = JSON.stringify(related);
fs.writeFileSync(path.join(ROOT, "related.json"), relatedJson);
// _redirects format is: from  to  [status]. The target carries a trailing
// slash so the redirect lands on the final pretty URL in one hop.
const creatorRedirects = creators
  .filter((c) => c.oldSlug && c.oldSlug !== c.slug)
  .map((c) => `/creator/${c.oldSlug}    /creator/${c.slug}/    301`);

// Page URLs on Netlify end with a trailing slash (Pretty URLs).
const publicPath = (p) => {
  if (!p || p === "/") return "/";
  return p.endsWith("/") ? p : p + "/";
};

// ---------------------------------------------------------------------------
// Derived meta: issue counts per year and decade (written to /meta.js).
// ---------------------------------------------------------------------------
const yearCounts = {};
for (const it of issues) yearCounts[it.y] = (yearCounts[it.y] || 0) + 1;
const decades = [];
for (let d = 1960; d <= 2020; d += 10) {
  let count = 0;
  for (let y = d; y <= d + 9; y++) count += yearCounts[y] || 0;
  if (count) decades.push({ label: d + "s", count });
}
const timelineYearList = Object.keys(yearCounts).map(Number).sort((a, b) => a - b);
const timelineCount = timelineYearList.length;
const timelineFirst = timelineYearList[0];
const timelineLast = timelineYearList[timelineYearList.length - 1];
const meta = {
  generated: manifest.generated,
  issueCount: manifest.issueCount,
  seriesCount: manifest.seriesCount,
  writerCount: creators.length,
  eventCount: events.length,
  yearCounts,
  decades,
};
const metaJs = "// Generated by tools/build-routes.mjs from data/*.json. Do not edit by hand.\n" +
  "window.LONGBOX_META = " + JSON.stringify(meta) + ";\n";
fs.writeFileSync(path.join(ROOT, "meta.js"), metaJs);

// ---------------------------------------------------------------------------
// Shared metadata text (must match seo.js).
// ---------------------------------------------------------------------------
const descHome = `The Long Box is a free comic reading guide and comic database. Follow the Marvel reading order from Fantastic Four #1 in 1961, browse ${manifest.issueCount.toLocaleString("en-US")} comic book issues by year, creator or character, and find where to start with comics. DC comics and more Marvel universes are coming.`;

// Shared text helpers (must match seo.js and script.js).
function seriesTitle(name, firstYear, lastYear) {
  const years = firstYear ? (lastYear && lastYear !== firstYear ? `${firstYear}-${lastYear}` : `${firstYear}`) : "";
  return `${name} comics list${years ? ` (${years})` : ""} | The Long Box`;
}
function seriesFactLine(name, count, firstYear, lastYear) {
  const n = `${count} issue${count === 1 ? "" : "s"}`;
  if (firstYear && lastYear) return firstYear === lastYear ? `${name} has ${n} from ${firstYear}.` : `${name} has ${n} from ${firstYear} to ${lastYear}.`;
  return `${name} has ${n}.`;
}
function creatorFactLine(name, count, firstYear, lastYear) {
  const n = `${count} Marvel comic${count === 1 ? "" : "s"}`;
  let when = "";
  if (firstYear && lastYear) when = firstYear === lastYear ? ` in ${firstYear}` : ` between ${firstYear} and ${lastYear}`;
  return `${name} wrote ${n}${when}.`;
}

function coreRoutes() {
  return [
    { path: "/", title: "The Long Box — Comic Reading Guide & Comic Database", description: descHome, priority: "1.0", freq: "weekly" },
    { path: "/browse", title: "All Series — Comic Database & Reading Guide | The Long Box", description: `Browse every series in The Long Box comic database: ${manifest.seriesCount.toLocaleString("en-US")} titles and ${manifest.issueCount.toLocaleString("en-US")} comic book issues, ${manifest.firstDate} to ${manifest.lastDate}. A comic reading guide with the Marvel reading order at its core.`, priority: "0.9", freq: "weekly" },
    { path: "/all", title: "Full Reading Order — Comic Reading Guide | The Long Box", description: `All ${manifest.issueCount.toLocaleString("en-US")} Marvel Earth-616 issues in comic reading order, month by month from Fantastic Four #1 (1961) to ${manifest.lastDate}. Filter comic book issues by era, year, creator or importance.`, priority: "0.9", freq: "weekly" },
    { path: "/start", title: "Where to start with comics — Marvel reading order | The Long Box", description: "Where to start with the Marvel reading order: six guided entry points into the archive, from the 1961 beginning and 1975 to the big events, a modern number one, a short run and the newest issues. A comic reading guide for new readers.", priority: "0.8", freq: "monthly" },
    { path: "/timeline", title: "Marvel comics timeline | The Long Box", description: `The Marvel comics timeline covers ${timelineCount} years of comics, ${timelineFirst} to ${timelineLast}. Every cover year with its issue count and biggest series; pick a year to open it in the Marvel reading order.`, priority: "0.7", freq: "monthly" },
    { path: "/creators", title: "Comic Writers — Browse by Creator | The Long Box", description: `All ${creators.length.toLocaleString("en-US")} writers credited in The Long Box comic database, with issue counts and a page for each creator. Browse comic book issues by creator and follow their Marvel reading order.`, priority: "0.6", freq: "monthly" },
    { path: "/events", title: "Event Guides — Marvel Crossover Reading Orders | The Long Box", description: `Reading guides for ${events.length} Marvel crossover events, built from the issue tags: main event series and tie-ins in cover-date order. Part of The Long Box comic reading guide.`, priority: "0.6", freq: "monthly" },
    { path: "/paths", title: "Reading paths — Marvel comic reading order | The Long Box", description: "Reading paths through the Marvel reading order: five short guided routes through the archive, from the 1961 starter path to the biggest events. Add a whole path to a shareable list.", priority: "0.6", freq: "monthly" },
    { path: "/stats", title: "Archive Statistics — The Long Box Comic Database", description: `Issue counts, cover-date span, issues per decade and year, top writers and top series in The Long Box comic database of ${manifest.issueCount.toLocaleString("en-US")} Marvel issues.`, priority: "0.5", freq: "monthly" },
    { path: "/about", title: "About The Long Box — Comic Reading Guide & Database", description: "What The Long Box is: a fan-made comic reading guide and comic database. How the importance tiers, event tags and eras work, and what is coming next: DC comics and more Marvel universes.", priority: "0.5", freq: "monthly" },
  ];
}

function seriesRoute(s) {
  const fact = seriesFactLine(s.name, s.count, s.first.y, s.last.y);
  return {
    path: "/series/" + s.slug,
    title: seriesTitle(s.name, s.first.y, s.last.y),
    description: `${fact} Every issue of ${s.name} in comic reading order. Part of The Long Box comic reading guide and Marvel reading order.`,
    priority: "0.7", freq: "monthly",
    crumbs: [{ name: "Series index", path: "/browse" }, { name: s.name, path: "/series/" + s.slug }],
    schema: { "@type": "CollectionPage", name: `${s.name} comics list`, numberOfItems: s.count },
  };
}
function creatorRoute(c) {
  const fact = creatorFactLine(c.name, c.count, c.firstYear, c.lastYear);
  return {
    path: "/creator/" + c.slug,
    title: `${c.name} comics list | The Long Box`,
    description: `${fact} See every issue credited to ${c.name}, grouped by series, in The Long Box comic database and Marvel reading order.`,
    priority: "0.4", freq: "monthly",
    crumbs: [{ name: "Writers", path: "/creators" }, { name: c.name, path: "/creator/" + c.slug }],
    schema: { "@type": "Person", name: c.name },
  };
}
function eventRoute(e) {
  return {
    path: "/event/" + e.slug,
    title: `${e.name} Reading Order — Event Guide | The Long Box`,
    description: `${e.name} reading order: ${e.count} issue${e.count === 1 ? "" : "s"} across ${e.seriesCount} series, ${e.firstYear}–${e.lastYear}. Main event series and tie-ins in cover-date order, part of The Long Box comic reading guide.`,
    priority: "0.5", freq: "monthly",
    crumbs: [{ name: "Event guides", path: "/events" }, { name: e.name, path: "/event/" + e.slug }],
    schema: { "@type": "CollectionPage", name: `${e.name} — Event Guide`, numberOfItems: e.count },
  };
}

const core = coreRoutes();
const seriesRoutes = manifest.series.map(seriesRoute);
const creatorRoutes = creators.map(creatorRoute);
const eventRoutes = events.map(eventRoute);
const allRoutes = [...core, ...seriesRoutes, ...creatorRoutes, ...eventRoutes];

// ---------------------------------------------------------------------------
// Sitemap check. Every route URL is validated; sitemap files are not written
// here. The sitemap index and its child sitemaps live in the repo root.
// ---------------------------------------------------------------------------
function buildSitemap() {
  const seen = new Set();
  const today = new Date().toISOString().slice(0, 10);
  const rows = [];
  for (const r of allRoutes) {
    if (!r.path || seen.has(r.path)) throw new Error("Duplicate or empty sitemap path: " + r.path);
    if (!/^\/([a-z0-9-]+\/[a-z0-9-]+|[a-z0-9-]*)$/.test(r.path)) throw new Error("Bad sitemap path: " + r.path);
    seen.add(r.path);
    rows.push(`  <url><loc>${ORIGIN}${publicPath(r.path)}</loc><lastmod>${today}</lastmod><changefreq>${r.freq}</changefreq><priority>${r.priority}</priority></url>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows.join("\n")}\n</urlset>\n`;
}
buildSitemap();

// Old creator URLs keep working with a 301 to the new slug. Deep issue and
// shared-list links have no static shell, so they are rewritten to the app
// shell. Everything else that is not a file falls through to 404.html with a
// real 404 status.
const redirectsTxt = [
  "# Generated by tools/build-routes.mjs. Do not edit by hand.",
  ...creatorRedirects,
  "",
  "# Client-rendered deep links (rewrites, not redirects)",
  "/series/:slug/:issue    /index.html    200",
  "/tag/:slug    /index.html    200",
  "/all/:slug/:issue    /index.html    200",
  "/lists    /index.html    200",
  "/list/:id    /index.html    200",
].join("\n") + "\n";
fs.writeFileSync(path.join(ROOT, "_redirects"), redirectsTxt);

// Compare against the previous sitemap set so dead URLs are reported.
const previousSitemap = process.env.LONGBOX_PREV_SITEMAP
  ? path.resolve(process.env.LONGBOX_PREV_SITEMAP)
  : path.join(ROOT, ".sitemap.prev.xml");
if (fs.existsSync(previousSitemap)) {
  const oldSet = fs.readFileSync(previousSitemap, "utf8");
  const oldLocs = new Set([...oldSet.matchAll(/<loc>https:\/\/thelongboxgo\.netlify\.app([^<]*)<\/loc>/g)].map((m) => m[1]));
  const newLocs = new Set(allRoutes.map((r) => r.path));
  const dead = [...oldLocs].filter((u) => !newLocs.has(u));
  const added = [...newLocs].filter((u) => !oldLocs.has(u));
  console.log(`Sitemap: previous ${oldLocs.size} URLs, removed dead ${dead.length}${dead.length ? ": " + dead.slice(0, 20).join(", ") : ""}, added ${added.length}`);
}

// ---------------------------------------------------------------------------
// Static route shells for dist/.
// ---------------------------------------------------------------------------
const escAttr = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function headExtras(route) {
  const url = ORIGIN + publicPath(route.path);
  // Same ids seo.js uses, so the app updates these blocks in place instead of
  // adding a second copy on first load.
  const tags = [];
  if (route.crumbs) {
    const breadcrumb = {
      "@context": "https://schema.org", "@type": "BreadcrumbList",
      itemListElement: [{ "@type": "ListItem", position: 1, name: "Home", item: ORIGIN + "/" }].concat(
        route.crumbs.map((c, i) => ({ "@type": "ListItem", position: i + 2, name: c.name, item: ORIGIN + publicPath(c.path) }))),
    };
    tags.push(`<script type="application/ld+json" id="jsonld-breadcrumb">${JSON.stringify(breadcrumb).replace(/</g, "\\u003c")}</script>`);
  }
  if (route.schema) {
    const page = { "@context": "https://schema.org", ...route.schema };
    if (route.schema["@type"] === "Person") {
      page.url = url;
    } else {
      page.description = route.description;
      page.url = url;
      page.inLanguage = "en-US";
      page.isPartOf = { "@type": "WebSite", name: "The Long Box", url: ORIGIN + "/" };
    }
    tags.push(`<script type="application/ld+json" id="jsonld-page">${JSON.stringify(page).replace(/</g, "\\u003c")}</script>`);
  }
  return tags.join("\n");
}

function shellFor(template, route) {
  const url = ORIGIN + publicPath(route.path);
  let html = template;
  const swap = (pattern, replacement) => {
    if (!pattern.test(html)) throw new Error("Shell template is missing: " + pattern);
    html = html.replace(pattern, replacement);
  };
  swap(/<title>[^<]*<\/title>/, `<title>${escAttr(route.title)}</title>`);
  swap(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${escAttr(route.description)}">`);
  swap(/<link rel="canonical" id="canonicalLink" href="[^"]*">/, `<link rel="canonical" id="canonicalLink" href="${url}">`);
  swap(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${escAttr(route.title)}">`);
  swap(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${escAttr(route.description)}">`);
  swap(/<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${url}">`);
  swap(/<meta name="twitter:title" content="[^"]*">/, `<meta name="twitter:title" content="${escAttr(route.title)}">`);
  swap(/<meta name="twitter:description" content="[^"]*">/, `<meta name="twitter:description" content="${escAttr(route.description)}">`);
  const extras = headExtras(route);
  if (extras) html = html.replace("</head>", extras + "\n</head>");
  return html;
}

function writeShell(template, route) {
  const dir = route.path === "/" ? DIST : path.join(DIST, ...route.path.split("/").filter(Boolean));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), shellFor(template, route));
}

function copyTree(src, dest) {
  const skip = new Set(["tools", "dist", ".git", ".freebuff", ".cloud-attachments", "node_modules", ".netlify"]);
  for (const name of fs.readdirSync(src, { withFileTypes: true })) {
    if (skip.has(name.name)) continue;
    const from = path.join(src, name.name);
    const to = path.join(dest, name.name);
    if (name.isDirectory()) {
      fs.mkdirSync(to, { recursive: true });
      copyTree(from, to);
    } else if (name.isFile()) {
      fs.copyFileSync(from, to);
    }
  }
}

if (WANT_DIST) {
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST, { recursive: true });
  copyTree(ROOT, DIST);
  const template = read("index.html");
  let written = 0;
  for (const route of allRoutes) {
    writeShell(template, route);
    written++;
  }
  // 404 stays a standalone page (it is copied by copyTree).
  console.log(`Dist: wrote ${written} route shells to ${path.relative(ROOT, DIST)}/`);
}

console.log(`meta.js: ${metaJs.length} bytes, ${Object.keys(yearCounts).length} years`);
console.log(`related.json: ${relatedJson.length} bytes, ${Object.keys(related).length} series`);
console.log(`Sitemap: ${allRoutes.length} URLs (${core.length} pages, ${seriesRoutes.length} series, ${creatorRoutes.length} creators, ${eventRoutes.length} events)`);
console.log(`Issues: ${issues.length}, series: ${manifest.series.length}, writers: ${creators.length}, events: ${events.length}`);
