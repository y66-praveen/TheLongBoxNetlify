// The Long Box — data layer.
//
// Every page reads issues through getIssues(yearFrom, yearTo). It loads only
// the era files that overlap the requested years and returns a flat array of
// issues. To move to a database later, replace the body of getIssues() and
// getManifest() below; no page or view code has to change.
//
// Era files live in /data. Each one is { from, to, issues: [...] } and each
// issue is: series, i (number), d (cover date), y / m (sort keys), sy (story
// year), imp (importance), tags, v (era name), w (writer) and sum (one-line
// summary). Rows also carry serial and status from the source sheet.
// Boundary years belong to the file that starts at that year: 2015 is in
// 2015-2021.json, 2021 in 2021-2025.json, 2025 in 2025-2030.json.

const LongBoxData = (function () {
  const BASE = "/data/";
  const ERA_FILES = [
    { file: "1960s.json", from: 1960, to: 1969 },
    { file: "1970s.json", from: 1970, to: 1979 },
    { file: "1980s.json", from: 1980, to: 1989 },
    { file: "1990s.json", from: 1990, to: 1999 },
    { file: "2000s.json", from: 2000, to: 2009 },
    { file: "2010-2015.json", from: 2010, to: 2014 },
    { file: "2015-2021.json", from: 2015, to: 2020 },
    { file: "2021-2025.json", from: 2021, to: 2024 },
    { file: "2025-2030.json", from: 2025, to: 2030 },
  ];

  const fileCache = new Map();
  let manifestPromise = null;

  function fetchJson(url) {
    return fetch(url, { credentials: "same-origin" }).then((res) => {
      if (!res.ok) throw new Error("Could not load " + url + " (" + res.status + ")");
      return res.json();
    });
  }

  function loadEra(entry) {
    if (!fileCache.has(entry.file)) {
      const p = fetchJson(BASE + entry.file)
        .then((payload) => (payload.issues || []).map((it) => ({
          series: it.series,
          i: it.i,
          d: it.d,
          y: it.y,
          m: it.m,
          sy: it.sy || "",
          imp: it.imp,
          tags: it.tags || "",
          v: it.v,
          w: it.w || "",
          s: it.sum || "",
          serial: it.serial || "",
          status: it.status || "",
        })))
        .catch((err) => { fileCache.delete(entry.file); throw err; });
      fileCache.set(entry.file, p);
    }
    return fileCache.get(entry.file);
  }

  // The archive manifest: series index (name, slug, count, first/last year),
  // era names with their date ranges, and archive totals. No issue rows.
  function getManifest() {
    if (!manifestPromise) {
      manifestPromise = fetchJson(BASE + "index.json").catch((err) => {
        manifestPromise = null;
        throw err;
      });
    }
    return manifestPromise;
  }

  // The one function every page uses.
  function getIssues(yearFrom, yearTo) {
    const from = Number.isFinite(yearFrom) ? yearFrom : -Infinity;
    const to = Number.isFinite(yearTo) ? yearTo : Infinity;
    const needed = ERA_FILES.filter((e) => e.from <= to && e.to >= from);
    return Promise.all(needed.map(loadEra)).then((chunks) => {
      const out = [];
      chunks.forEach((issues) => issues.forEach((it) => {
        if (it.y >= from && it.y <= to) out.push(it);
      }));
      return out;
    });
  }

  // Real series covers and Marvel series links (/data/covers.json).
  // One fetch per page load, kept in memory like the era files.
  let coversPromise = null;
  function getCovers() {
    if (!coversPromise) {
      coversPromise = fetchJson(BASE + "covers.json").catch((err) => {
        coversPromise = null;
        throw err;
      });
    }
    return coversPromise;
  }

  // Per-issue covers (/data/issue-covers.json), keyed by series slug then issue number.
  // One fetch per page load, kept in memory like covers.json.
  let issueCoversPromise = null;
  function getIssueCovers() {
    if (!issueCoversPromise) {
      issueCoversPromise = fetchJson(BASE + "issue-covers.json").catch((err) => {
        issueCoversPromise = null;
        throw err;
      });
    }
    return issueCoversPromise;
  }

  return { BASE, ERA_FILES, getManifest, getIssues, getCovers, getIssueCovers };
})();
