// ===========================================================================
// depth.js — motion layer for The Long Box.
//
// Decorative only. It never calls into script.js and nothing depends on it:
// delete this file and its <script> tag and the site still works, just flat.
//
// What it adds:
//   1. A staggered "sheet settle" reveal for cards, rows and panels as they
//      enter the viewport (opacity + 12px rise, 14ms stagger, capped).
//   2. A short wipe on #pageArea whenever the router swaps in a new view.
//   3. A hairline reading-progress rule pinned under the header.
//
// All of it is skipped when the user asks for reduced motion.
// ===========================================================================
(function () {
  "use strict";

  var reduceMotion = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  var REVEAL = ".series-row, .index-row, .issue-card, .era-band, .year-chip, .hero, .toolbar, .about-box, .section-title, .timeline-strip";
  var STAGGER_MS = 14;
  var STAGGER_CAP = 9;

  // ---------------------------------------------------------------------
  // 1. Staggered reveal
  // ---------------------------------------------------------------------
  var io = null;
  var counter = 0;

  if (!reduceMotion && "IntersectionObserver" in window) {
    io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("r-in");
        io.unobserve(entry.target);
      });
    }, { threshold: 0.06, rootMargin: "0px 0px -30px 0px" });
  }

  function prepare(el) {
    if (el.__revealBound) return;
    el.__revealBound = true;
    if (!io) return;
    el.classList.add("r-init");
    el.style.setProperty("--r-delay", (Math.min(counter % STAGGER_CAP, STAGGER_CAP) * STAGGER_MS) + "ms");
    counter++;
    // Two frames so the hidden state paints before observation starts.
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { io.observe(el); });
    });
  }

  function wire(node) {
    if (node.nodeType !== 1) return;
    if (node.matches && node.matches(REVEAL)) prepare(node);
    if (!node.querySelectorAll) return;
    var found = node.querySelectorAll(REVEAL);
    for (var i = 0; i < found.length; i++) prepare(found[i]);
  }

  // ---------------------------------------------------------------------
  // 2. View wipe on route change
  // ---------------------------------------------------------------------
  function replayWipe(pageArea) {
    if (reduceMotion) return;
    pageArea.classList.remove("view-wipe");
    void pageArea.offsetWidth; // restart the animation
    pageArea.classList.add("view-wipe");
  }

  // ---------------------------------------------------------------------
  // 3. Reading-progress hairline
  // ---------------------------------------------------------------------
  var rail = null;
  function ensureRail() {
    if (rail || reduceMotion) return rail;
    rail = document.createElement("div");
    rail.setAttribute("aria-hidden", "true");
    rail.style.cssText = [
      "position:fixed", "top:0", "left:0", "height:2px", "width:0%",
      "background:var(--accent)", "z-index:120", "pointer-events:none",
      "transition:width .12s linear", "opacity:.85"
    ].join(";");
    document.body.appendChild(rail);
    return rail;
  }

  function init() {
    var pageArea = document.getElementById("pageArea");
    if (!pageArea) return;

    wire(pageArea);

    var observer = new MutationObserver(function (mutations) {
      var swapped = false;
      for (var m = 0; m < mutations.length; m++) {
        if (mutations[m].target === pageArea) swapped = true;
        var added = mutations[m].addedNodes;
        for (var n = 0; n < added.length; n++) wire(added[n]);
      }
      if (swapped) {
        counter = 0;
        replayWipe(pageArea);
      }
    });
    observer.observe(pageArea, { childList: true, subtree: true });

    if (!reduceMotion) {
      ensureRail();
      var ticking = false;
      window.addEventListener("scroll", function () {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(function () {
          var doc = document.documentElement;
          var max = doc.scrollHeight - window.innerHeight;
          var pct = max > 0 ? (window.scrollY / max) * 100 : 0;
          if (rail) rail.style.width = pct.toFixed(2) + "%";
          ticking = false;
        });
      }, { passive: true });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
