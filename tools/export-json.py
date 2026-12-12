#!/usr/bin/env python3
"""Export the five Marvel 616 Excel workbooks to the site's era JSON files.

Run from the repo root:

    python tools/export-json.py
    python tools/export-json.py --source "D:/some/other/folder"

Reads every workbook in the source folder (Volume 1, 2, 3, 4 Part 1, 4 Part 2),
reads the header row of the "Complete Reading Order" sheet and maps columns by
name, then writes data/1960s.json ... data/2025-2030.json plus data/index.json.
Also writes tools/export-report.md with the verification summary.

Rules:
- Only rows with a real series title and issue number become issues.
- Blank rows, "YEAR xxxx" spacer lines and repeated header rows are skipped.
- Era files are split by cover year; the era LABEL comes from the source volume.
- All sheet columns are kept (writer, summary, reading status, serial number).
- No cover-image field is invented; "c" is only written if a sheet ever has one.
"""

import argparse
import json
import os
import re
import sys
import unicodedata
from collections import Counter, OrderedDict

try:
    import openpyxl
except ImportError:
    sys.exit("openpyxl is required: pip install openpyxl")

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(REPO, "data")
REPORT_PATH = os.path.join(REPO, "tools", "export-report.md")
SITEMAP_PATH = os.path.join(REPO, "sitemap.xml")
SITE_ORIGIN = "https://thelongboxgo.netlify.app"


def name_slug(name):
    """Same rule the site uses for creator and event URLs."""
    text = unicodedata.normalize("NFKD", str(name or "")).encode("ascii", "ignore").decode()
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug or "item"


def unique_slugs(names):
    used = set()
    slugs = []
    for name in sorted(set(names)):
        slug = base = name_slug(name)
        n = 2
        while slug in used:
            slug = f"{base}-{n}"
            n += 1
        used.add(slug)
        slugs.append(slug)
    return slugs


def write_sitemap(manifest, creator_slugs=None, event_slugs=None):
    """Write sitemap.xml from the real series, creator and event lists."""
    creator_slugs = creator_slugs or []
    event_slugs = event_slugs or []
    from datetime import date
    from xml.sax.saxutils import escape
    today = date.today().isoformat()
    urls = [
        ("/", "1.0", "weekly"),
        ("/browse", "0.9", "weekly"),
        ("/all", "0.9", "weekly"),
        ("/start", "0.8", "monthly"),
        ("/timeline", "0.7", "monthly"),
        ("/paths", "0.7", "monthly"),
        ("/creators", "0.7", "monthly"),
        ("/events", "0.7", "monthly"),
        ("/stats", "0.6", "monthly"),
        ("/about", "0.7", "monthly"),
    ]
    lines = ['<?xml version="1.0" encoding="UTF-8"?>',
             '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    for path, priority, freq in urls:
        lines.append(f'  <url><loc>{escape(SITE_ORIGIN + path)}</loc><lastmod>{today}</lastmod>'
                     f'<changefreq>{freq}</changefreq><priority>{priority}</priority></url>')
    extra = []
    for series in manifest["series"]:
        extra.append(f'/series/{series["slug"]}')
    for slug in creator_slugs:
        extra.append(f"/creator/{slug}")
    for slug in event_slugs:
        extra.append(f"/event/{slug}")
    for path in extra:
        lines.append(f'  <url><loc>{escape(SITE_ORIGIN + path)}</loc><lastmod>{today}</lastmod>'
                     f'<changefreq>monthly</changefreq><priority>0.5</priority></url>')
    lines.append("</urlset>")
    with open(SITEMAP_PATH, "w", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(lines) + "\n")
    return len(extra) + len(urls)

DEFAULT_SOURCE = r"D:\CODE\TheLongboxExcel"

# The five workbooks, in reading order, with the era label each one carries.
SOURCES = [
    ("Marvel_616_Reading_Order_Volume1.xlsx", "Vol. 1 — Silver Age"),
    ("Marvel_616_Reading_Order_Volume2.xlsx", "Vol. 2 — Bronze Age"),
    ("Marvel_616_Reading_Order_Volume3.xlsx", "Vol. 3 — Copper Age"),
    ("Marvel_616_Reading_Order_Volume4_Part1.xlsx", "Vol. 4 — Modern Age"),
    ("Marvel_616_Reading_Order_Volume4_Part2.xlsx", "Vol. 4 — New Era"),
]

# Era files, assigned by cover year. Boundary years belong to the file whose
# name starts at that year (2015 -> 2015-2021, 2021 -> 2021-2025, and so on).
ERA_FILES = [
    ("1960s.json", 1960, 1969),
    ("1970s.json", 1970, 1979),
    ("1980s.json", 1980, 1989),
    ("1990s.json", 1990, 1999),
    ("2000s.json", 2000, 2009),
    ("2010-2015.json", 2010, 2014),
    ("2015-2021.json", 2015, 2020),
    ("2021-2025.json", 2021, 2024),
    ("2025-2030.json", 2025, 2030),
]

EXPECTED_TOTAL = 29818
MONTHS = {m: i for i, m in enumerate(
    ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], 1)}

# Header name (normalised) -> issue field name.
COLUMN_MAP = OrderedDict([
    ("serialnumber", "serial"),
    ("releasedate", "d"),
    ("series", "series"),
    ("issuenumber", "i"),
    ("importance", "imp"),
    ("eventtag", "tags"),
    ("writer", "w"),
    ("onelinesummary", "summary"),
    ("inuniversestoryyear", "sy"),
    ("readingstatus", "status"),
])
REQUIRED = ["releasedate", "series", "issuenumber"]
VALID_STATUS = {"not started", "in progress", "completed"}
VALID_IMPORTANCE = {"essential", "major", "recommended", "semi optional", "optional", "reference only"}


def norm_header(value):
    return re.sub(r"[^a-z0-9]", "", str(value or "").lower())


def clean(value):
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return re.sub(r"\s+", " ", str(value)).strip()


def issue_number(value):
    """Issue numbers are kept exactly as written: 1, 24.NOW, -1, 4B, 1-1."""
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def parse_date(value):
    text = clean(value)
    m = re.match(r"^([A-Za-z]{3,9})\.?\s+(\d{4})$", text)
    if not m:
        return None
    month = MONTHS.get(m.group(1)[:3].title())
    if not month:
        return None
    year = int(m.group(2))
    return {"d": f"{m.group(1)[:3].title()} {year}", "y": year, "m": month}


def find_reading_order_sheet(wb):
    """Find the sheet and header row by name, never by position."""
    for ws in wb.worksheets:
        if ws.title.strip().lower() in ("complete reading order", "reading order"):
            return ws, 1
    for ws in wb.worksheets:
        for row_idx, row in enumerate(ws.iter_rows(min_row=1, max_row=10, values_only=True), 1):
            heads = [norm_header(c) for c in row]
            if "series" in heads and "issuenumber" in heads:
                return ws, row_idx
    return None, None


def slugify(name):
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return slug or "series"


def is_year_line(row):
    first = clean(row[0] if row else "")
    return first.upper().startswith("YEAR")


def is_header_repeat(row):
    heads = [norm_header(c) for c in row]
    return "series" in heads and "issuenumber" in heads


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--source", default=DEFAULT_SOURCE, help="folder holding the five .xlsx files")
    args = ap.parse_args()

    source_dir = args.source
    if not os.path.isdir(source_dir):
        sys.exit(f"Source folder not found: {source_dir}")

    buckets = {name: [] for name, _, _ in ERA_FILES}
    per_file = []
    skipped_total = Counter()
    unplaced = []
    invalid_story_year = []
    prose_status = []
    unknown_importance = Counter()
    odd_issue_numbers = Counter()
    header_maps = []
    extra_columns = Counter()
    series_seen = OrderedDict()
    duplicates = []
    seen_keys = set()
    source_rows = 0

    for filename, era_label in SOURCES:
        path = os.path.join(source_dir, filename)
        if not os.path.isfile(path):
            sys.exit(f"Missing workbook: {path}")
        wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
        ws, header_row = find_reading_order_sheet(wb)
        if ws is None:
            sys.exit(f"No reading-order sheet found in {filename}")

        rows = list(ws.iter_rows(values_only=True))
        headers = rows[header_row - 1]
        col_index = {}
        unmapped = []
        for idx, head in enumerate(headers):
            key = norm_header(head)
            if not key:
                continue
            field = COLUMN_MAP.get(key)
            if field:
                col_index[field] = idx
            else:
                unmapped.append(clean(head))
                extra_columns[clean(head)] += 1

        missing = [h for h in REQUIRED if COLUMN_MAP[h] not in col_index]
        if missing:
            sys.exit(f"{filename}: header row is missing required columns: {missing}")

        skipped = Counter()
        read = 0
        written = 0
        stats = {
            "file": filename,
            "era": era_label,
            "sheet": ws.title,
            "sheet_rows": len(rows),
            "data_rows": 0,
            "written": 0,
            "skipped": skipped,
            "columns": [clean(h) for h in headers],
        }

        for row in rows[header_row:]:
            if not any(clean(c) for c in row):
                skipped["blank row"] += 1
                continue
            if is_year_line(row):
                skipped['"YEAR xxxx" spacer line'] += 1
                continue
            if is_header_repeat(row):
                skipped["repeated header row"] += 1
                continue

            get = lambda field: row[col_index[field]] if field in col_index and col_index[field] < len(row) else None
            series = clean(get("series"))
            number = issue_number(get("i"))
            if not series or not number:
                skipped["no series title or issue number"] += 1
                continue

            read += 1
            parsed = parse_date(get("d"))
            if not parsed:
                skipped["unreadable cover date"] += 1
                unplaced.append((filename, clean(row[0]), series, number, clean(get("d"))))
                continue

            year = parsed["y"]
            bucket = next((name for name, lo, hi in ERA_FILES if lo <= year <= hi), None)
            if bucket is None:
                skipped["cover year outside 1960-2030"] += 1
                unplaced.append((filename, clean(row[0]), series, number, parsed["d"]))
                continue

            story_year = clean(get("sy"))
            if story_year and not re.match(r"^(19|20)\d{2}$", story_year):
                invalid_story_year.append((filename, series, number, story_year))
                story_year = ""

            importance = clean(get("imp"))
            if importance and importance.lower() not in VALID_IMPORTANCE:
                unknown_importance[importance] += 1

            status = clean(get("status"))
            summary = clean(get("summary"))
            if status and status.lower() not in VALID_STATUS:
                # Some rows carry a one-line summary in the Reading Status
                # column. Keep the text instead of dropping it.
                prose_status.append((filename, series, number, status))
                if not summary:
                    summary = status
                status = ""

            key = (series, number)
            if key in seen_keys:
                duplicates.append((filename, series, number))
            seen_keys.add(key)

            if not re.match(r"^\d+([.][A-Za-z0-9]+)?$", number):
                odd_issue_numbers[number] += 1

            issue = OrderedDict()
            issue["serial"] = clean(get("serial"))
            issue["series"] = series
            issue["i"] = number
            issue["d"] = parsed["d"]
            issue["y"] = year
            issue["m"] = parsed["m"]
            issue["sy"] = story_year
            issue["imp"] = importance
            issue["tags"] = clean(get("tags"))
            issue["v"] = era_label
            if get("w") not in (None, ""):
                issue["w"] = clean(get("w"))
            if summary:
                issue["sum"] = summary
            if status:
                issue["status"] = status

            buckets[bucket].append(issue)
            written += 1
            series_seen.setdefault(series, []).append(issue)

        stats["data_rows"] = read
        stats["written"] = written
        stats["unmapped_columns"] = unmapped
        per_file.append(stats)
        source_rows += read
        header_maps.append((filename, [clean(h) for h in headers],
                            [(clean(h), COLUMN_MAP[norm_header(h)]) for h in headers if norm_header(h) in COLUMN_MAP]))
        skipped_total.update(skipped)
        wb.close()

    # ---- Write era files ----
    os.makedirs(DATA_DIR, exist_ok=True)
    era_meta = []
    total_written = 0
    for name, lo, hi in ERA_FILES:
        issues = buckets[name]
        issues.sort(key=lambda it: (it["y"], it["m"], it["series"], it["i"]))
        payload = OrderedDict()
        payload["from"] = lo
        payload["to"] = hi
        payload["issues"] = issues
        with open(os.path.join(DATA_DIR, name), "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False, separators=(",", ":"))
            fh.write("\n")
        total_written += len(issues)
        era_meta.append({"file": name, "from": lo, "to": hi, "count": len(issues),
                         "firstDate": issues[0]["d"] if issues else "",
                         "lastDate": issues[-1]["d"] if issues else ""})

    # ---- Manifest ----
    all_issues = [it for name, _, _ in ERA_FILES for it in buckets[name]]
    all_issues.sort(key=lambda it: (it["y"], it["m"]))
    era_order = []
    era_counts = OrderedDict()
    for label in [label for _, label in SOURCES]:
        era_counts.setdefault(label, {"name": label, "count": 0, "from": "", "to": ""})
    for it in all_issues:
        era = era_counts[it["v"]]
        era["count"] += 1
        if not era["from"]:
            era["from"] = it["d"]
        era["to"] = it["d"]
        if it["v"] not in era_order:
            era_order.append(it["v"])

    used_slugs = {}
    series_meta = []
    for series_name in series_seen:
        issues = sorted(series_seen[series_name], key=lambda it: (it["y"], it["m"]))
        slug = slugify(series_name)
        if slug in used_slugs:
            n = 2
            while f"{slug}-{n}" in used_slugs:
                n += 1
            slug = f"{slug}-{n}"
        used_slugs[slug] = series_name
        series_meta.append(OrderedDict([
            ("name", series_name),
            ("slug", slug),
            ("count", len(issues)),
            ("first", {"y": issues[0]["y"], "d": issues[0]["d"]}),
            ("last", {"y": issues[-1]["y"], "d": issues[-1]["d"]}),
            ("era", issues[0]["v"]),
        ]))

    manifest = OrderedDict([
        ("generated", __import__("datetime").date.today().isoformat()),
        ("issueCount", total_written),
        ("seriesCount", len(series_meta)),
        ("minYear", all_issues[0]["y"] if all_issues else None),
        ("maxYear", all_issues[-1]["y"] if all_issues else None),
        ("firstDate", all_issues[0]["d"] if all_issues else ""),
        ("lastDate", all_issues[-1]["d"] if all_issues else ""),
        ("eras", [era_counts[label] for label in era_order]),
        ("buckets", era_meta),
        ("series", series_meta),
    ])
    with open(os.path.join(DATA_DIR, "index.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, ensure_ascii=False, separators=(",", ":"))
        fh.write("\n")

    creator_names = set()
    event_names = set()
    for it in all_issues:
        for name in re.split(r"\s*,\s*", it.get("w", "") or ""):
            if name.strip():
                creator_names.add(name.strip())
        for tag in (it.get("tags") or "").split(";"):
            m = re.match(r"^(?:Tie In|Crossover)\s*:\s*(.+)$", tag.strip(), re.I)
            if m:
                name = re.sub(r"\[\[|\]\]", "", m.group(1))
                name = re.sub(r"\s*\((?:Event|EVENT)\)\s*$", "", name, flags=re.I).strip()
                if name:
                    event_names.add(name)

    sitemap_urls = write_sitemap(manifest, unique_slugs(creator_names), unique_slugs(event_names))

    # ---- Report ----
    lines = []
    lines.append("# Data export report")
    lines.append("")
    lines.append(f"Generated: {manifest['generated']}  ")
    lines.append(f"Source folder: `{source_dir}`  ")
    lines.append(f"Script: `tools/export-json.py`")
    lines.append("")
    lines.append("## Rows per source file")
    lines.append("")
    lines.append("| File | Era label | Sheet rows | Data rows read | Issues written | Skipped |")
    lines.append("|---|---|---:|---:|---:|---:|")
    for s in per_file:
        lines.append(f"| {s['file']} | {s['era']} | {s['sheet_rows']} | {s['data_rows']} | {s['written']} | {sum(s['skipped'].values())} |")
    lines.append("")
    lines.append("### Skipped rows")
    lines.append("")
    if skipped_total:
        for reason, count in skipped_total.most_common():
            lines.append(f"- {count}: {reason}")
    else:
        lines.append("- None.")
    lines.append("")
    lines.append("## Issues per era file")
    lines.append("")
    lines.append("| Era file | Years | Issues |")
    lines.append("|---|---|---:|")
    for e in era_meta:
        lines.append(f"| {e['file']} | {e['from']}–{e['to']} | {e['count']} |")
    lines.append("")
    lines.append(f"**Grand total written: {total_written}** (expected {EXPECTED_TOTAL}).")
    lines.append(f"Series: {len(series_meta)}. Cover dates: {manifest['firstDate']} – {manifest['lastDate']}.")
    lines.append("")
    lines.append("## Column mapping (by header name)")
    lines.append("")
    for filename, headers, mapping in header_maps:
        lines.append(f"**{filename}**")
        lines.append("")
        lines.append("- Headers: " + ", ".join(f"`{h}`" for h in headers if h))
        lines.append("- Mapped: " + ", ".join(f"`{k}` → `{v}`" for k, v in mapping))
        lines.append("")
    lines.append("## Data notes")
    lines.append("")
    lines.append(f"- Story year not a 4-digit year (left blank, not guessed): {len(invalid_story_year)} rows.")
    if invalid_story_year:
        lines.append("  Examples: " + "; ".join(f"{s} #{n} = \"{v}\"" for _, s, n, v in invalid_story_year[:5]))
    lines.append(f"- Summary text found in the Reading Status column (moved into the summary field): {len(prose_status)} rows.")
    if prose_status:
        lines.append("  Examples: " + "; ".join(f"{s} #{n}" for _, s, n, _ in prose_status[:5]))
    lines.append(f"- Importance values outside the documented tiers: {sum(unknown_importance.values())} rows.")
    if unknown_importance:
        lines.append("  " + ", ".join(f"\"{k}\" x{v}" for k, v in unknown_importance.items()))
    lines.append(f"- Issue numbers that are not a plain integer (kept exactly as written): {sum(odd_issue_numbers.values())} rows.")
    if odd_issue_numbers:
        lines.append("  " + ", ".join(f"\"{k}\" x{v}" for k, v in odd_issue_numbers.most_common(12)))
    lines.append(f"- Duplicate series + issue pairs across all files: {len(duplicates)}.")
    for dup in duplicates[:10]:
        lines.append(f"  - {dup[0]}: {dup[1]} #{dup[2]}")
    lines.append(f"- Extra sheet columns with no site field (stored under no key): {sum(extra_columns.values())}.")
    if extra_columns:
        lines.append("  " + ", ".join(f"\"{k}\"" for k in extra_columns))
    lines.append("")
    lines.append("## Rows that could not be placed")
    lines.append("")
    if unplaced:
        for row in unplaced[:50]:
            lines.append(f"- {row[0]} serial {row[1]}: {row[2]} #{row[3]} ({row[4]})")
    else:
        lines.append("- None.")
    lines.append("")

    with open(REPORT_PATH, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines))

    # ---- Console summary ----
    print("Source folder:", source_dir)
    for s in per_file:
        print(f"  {s['file']}: {s['data_rows']} data rows read, {s['written']} written, {sum(s['skipped'].values())} skipped")
    print("Skipped:", dict(skipped_total) or "none")
    for e in era_meta:
        print(f"  {e['file']}: {e['count']}")
    print("Era totals:", sum(e["count"] for e in era_meta))
    print("Grand total written:", total_written)
    print("Series:", len(series_meta), "| Cover dates:", manifest["firstDate"], "-", manifest["lastDate"])
    print("Sitemap URLs:", sitemap_urls, "(creators:", len(creator_names), "events:", len(event_names), ") ->", SITEMAP_PATH)
    print("Report:", REPORT_PATH)
    if unplaced:
        print("UNPLACED ROWS:", len(unplaced))
    if total_written != EXPECTED_TOTAL:
        print(f"WARNING: expected {EXPECTED_TOTAL} issues, wrote {total_written}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
