#!/usr/bin/env node
// Rebuild the static tag index after changing data/*.json: node tools/build-tags.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const data = path.join(root, "data");
const manifest = JSON.parse(fs.readFileSync(path.join(data, "index.json"), "utf8"));
const buckets = manifest.buckets.map(bucket => bucket.file);
const tags = new Map();

function slugHash(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash.toString(36);
}
function slugFor(key) {
  const words = key.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "tag";
  return words.slice(0, 56).replace(/-+$/g, "") + "-" + slugHash(key);
}

buckets.forEach((file, bucketIndex) => {
  const issues = JSON.parse(fs.readFileSync(path.join(data, file), "utf8")).issues || [];
  issues.forEach((issue, rowIndex) => {
    const seen = new Set();
    for (const raw of String(issue.tags || "").split(";")) {
      const label = raw.trim();
      const key = label.toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      let tag = tags.get(key);
      if (!tag) {
        tag = { key, slug: slugFor(key), forms: new Map(), issues: [] };
        tags.set(key, tag);
      }
      tag.forms.set(label, (tag.forms.get(label) || 0) + 1);
      tag.issues.push([bucketIndex, rowIndex]);
    }
  });
});

const slugs = new Set();
const entries = [...tags.values()].sort((a, b) => a.key.localeCompare(b.key)).map(tag => {
  if (slugs.has(tag.slug)) throw new Error(`Tag slug collision: ${tag.slug}`);
  slugs.add(tag.slug);
  const label = [...tag.forms].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
  return { key: tag.key, slug: tag.slug, label, issues: tag.issues };
});

fs.writeFileSync(path.join(data, "tags-index.json"), JSON.stringify({ buckets, tags: entries }) + "\n");
console.log(`Indexed ${entries.length} tags from ${buckets.length} era files.`);
