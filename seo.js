// ===========================================================================
// seo.js — head metadata and structured data for The Long Box.
//
// One entry point: LongBoxSEO.apply({ title, description, path, crumbs,
// schema, article, noindex }). It writes the document title, meta
// description, canonical link, Open Graph and Twitter tags, and the JSON-LD
// blocks for the current route. Canonical URLs never include query strings.
// ===========================================================================
const LongBoxSEO = (function () {
  "use strict";

  const ORIGIN = "https://thelongboxgo.netlify.app";
  const SITE_NAME = "The Long Box";
  const DEFAULT_IMAGE = "/social-preview.png";
  const IMAGE_W = "1200";
  const IMAGE_H = "630";

  function upsertMeta(attr, key, content) {
    let el = document.head.querySelector(`meta[${attr}="${key}"]`);
    if (!el) {
      el = document.createElement("meta");
      el.setAttribute(attr, key);
      document.head.appendChild(el);
    }
    el.setAttribute("content", content);
  }

  function upsertJsonLd(id, data) {
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement("script");
      el.type = "application/ld+json";
      el.id = id;
      document.head.appendChild(el);
    }
    el.textContent = JSON.stringify(data);
  }

  function removeJsonLd(id) {
    const el = document.getElementById(id);
    if (el) el.remove();
  }

  // Netlify serves page routes with a trailing slash (Pretty URLs), so
  // canonical and structured-data URLs use that same form. Issue deep links
  // (/series/<slug>/<issue>, /all/<slug>/<issue>) are rewritten in place and
  // shared lists (/list/<id>) are noindex, so those keep their plain path.
  function publicPath(path) {
    const p = String(path || "/").split("?")[0].split("#")[0] || "/";
    if (p === "/" || p.endsWith("/")) return p;
    const segs = p.split("/").filter(Boolean);
    if (segs.length >= 2 && (segs[0] === "series" || segs[0] === "all" || segs[0] === "list" || segs[0] === "creator" || segs[0] === "event")) {
      if (segs[0] === "series" && segs.length === 2) return p + "/";
      if (segs[0] === "creator" && segs.length === 2) return p + "/";
      if (segs[0] === "event" && segs.length === 2) return p + "/";
      return p;
    }
    return p + "/";
  }

  function absolute(path) {
    return ORIGIN + publicPath(path);
  }

  function breadcrumbs(crumbs) {
    const items = [{ "@type": "ListItem", position: 1, name: "Home", item: ORIGIN + "/" }];
    (crumbs || []).forEach((c, i) => {
      items.push({ "@type": "ListItem", position: i + 2, name: c.name, item: absolute(c.path) });
    });
    return { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: items };
  }

  function apply(meta) {
    const title = meta.title || SITE_NAME;
    const description = meta.description || "";
    const canonical = absolute(meta.path || "/");
    const image = ORIGIN + DEFAULT_IMAGE;

    document.title = title;
    upsertMeta("name", "description", description);
    upsertMeta("name", "robots", meta.noindex ? "noindex, follow" : "index, follow");

    const link = document.getElementById("canonicalLink");
    if (link) link.setAttribute("href", canonical);

    upsertMeta("property", "og:title", title);
    upsertMeta("property", "og:description", description);
    upsertMeta("property", "og:url", canonical);
    upsertMeta("property", "og:type", meta.type || "website");
    upsertMeta("property", "og:image", image);
    upsertMeta("property", "og:image:width", IMAGE_W);
    upsertMeta("property", "og:image:height", IMAGE_H);
    upsertMeta("property", "og:site_name", SITE_NAME);

    upsertMeta("name", "twitter:card", "summary_large_image");
    upsertMeta("name", "twitter:title", title);
    upsertMeta("name", "twitter:description", description);
    upsertMeta("name", "twitter:image", image);

    if (meta.crumbs && meta.crumbs.length) upsertJsonLd("jsonld-breadcrumb", breadcrumbs(meta.crumbs));
    else removeJsonLd("jsonld-breadcrumb");

    if (meta.schema) {
      const page = { "@context": "https://schema.org", ...meta.schema };
      if (meta.schema["@type"] === "Person") {
        // Person keeps only its real fields: name and url.
        page.url = canonical;
      } else {
        page.description = description;
        page.url = canonical;
        page.inLanguage = "en-US";
        page.isPartOf = { "@type": "WebSite", name: SITE_NAME, url: ORIGIN + "/" };
      }
      upsertJsonLd("jsonld-page", page);
    } else {
      removeJsonLd("jsonld-page");
    }

    if (meta.article) upsertJsonLd("jsonld-article", meta.article);
    else removeJsonLd("jsonld-article");
  }

  function clearArticle() {
    removeJsonLd("jsonld-article");
  }

  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

  // Shared title and sentence text. tools/build-routes.mjs repeats the series
  // and creator text so the static shells carry the same wording.
  function issueTitle(item) {
    const year = item.y ? ` (${item.y})` : "";
    return `${item.series} #${item.i}${year} | ${SITE_NAME}`;
  }

  function issueDateLine(item) {
    if (!item || !item.y) return "";
    const month = item.m && MONTHS[item.m - 1] ? MONTHS[item.m - 1] + " " : "";
    return `${item.series} #${item.i} was published in ${month}${item.y}.`;
  }

  function issueSchema(item, seriesSlug) {
    const schema = { "@type": "ComicIssue" };
    if (item.series && item.i != null && item.i !== "") {
      schema.name = `${item.series} #${item.i}`;
      schema.issueNumber = String(item.i);
    }
    if (item.y) schema.datePublished = item.m ? `${item.y}-${String(item.m).padStart(2, "0")}` : String(item.y);
    if (seriesSlug && item.series) {
      schema.partOfSeries = { "@type": "Series", name: item.series, url: absolute("/series/" + seriesSlug) };
    }
    return schema;
  }

  function seriesTitle(name, firstYear, lastYear) {
    const years = firstYear ? (lastYear && lastYear !== firstYear ? `${firstYear}-${lastYear}` : `${firstYear}`) : "";
    return `${name} comics list${years ? ` (${years})` : ""} | ${SITE_NAME}`;
  }

  function seriesFactLine(name, count, firstYear, lastYear) {
    const n = `${count} issue${count === 1 ? "" : "s"}`;
    if (firstYear && lastYear) return firstYear === lastYear ? `${name} has ${n} from ${firstYear}.` : `${name} has ${n} from ${firstYear} to ${lastYear}.`;
    return `${name} has ${n}.`;
  }

  function creatorTitle(name) {
    return `${name} comics list | ${SITE_NAME}`;
  }

  function creatorFactLine(name, count, firstYear, lastYear) {
    const n = `${count} Marvel comic${count === 1 ? "" : "s"}`;
    let when = "";
    if (firstYear && lastYear) when = firstYear === lastYear ? ` in ${firstYear}` : ` between ${firstYear} and ${lastYear}`;
    return `${name} wrote ${n}${when}.`;
  }

  return { ORIGIN, SITE_NAME, apply, clearArticle, issueTitle, issueDateLine, issueSchema, seriesTitle, seriesFactLine, creatorTitle, creatorFactLine };
})();
