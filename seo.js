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
      upsertJsonLd("jsonld-page", {
        "@context": "https://schema.org",
        ...meta.schema,
        description,
        url: canonical,
        inLanguage: "en-US",
        isPartOf: { "@type": "WebSite", name: SITE_NAME, url: ORIGIN + "/" },
      });
    } else {
      removeJsonLd("jsonld-page");
    }

    if (meta.article) upsertJsonLd("jsonld-article", meta.article);
    else removeJsonLd("jsonld-article");
  }

  function clearArticle() {
    removeJsonLd("jsonld-article");
  }

  function issueArticle(item, enr, path) {
    const article = {
      "@context": "https://schema.org",
      "@type": "Article",
      headline: `${item.series} #${item.i}`,
      mainEntityOfPage: absolute(path),
      publisher: { "@type": "Organization", name: SITE_NAME },
      inLanguage: "en-US",
      image: ORIGIN + DEFAULT_IMAGE,
    };
    const summary = (enr && enr.s) || item.s || "";
    const writer = (enr && enr.w) || item.w || "";
    if (summary) article.description = summary;
    if (writer) article.author = { "@type": "Person", name: writer };
    if (item.y) article.datePublished = item.m ? `${item.y}-${String(item.m).padStart(2, "0")}` : String(item.y);
    return article;
  }

  return { ORIGIN, SITE_NAME, apply, clearArticle, issueArticle };
})();
