# Data export report

Generated: 2026-12-13  
Source folder: `D:\CODE\TheLongboxExcel`  
Script: `tools/export-json.py`

## Rows per source file

| File | Era label | Sheet rows | Data rows read | Issues written | Skipped |
|---|---|---:|---:|---:|---:|
| Marvel_616_Reading_Order_Volume1.xlsx | Vol. 1 — Silver Age | 1242 | 1232 | 1232 | 9 |
| Marvel_616_Reading_Order_Volume2.xlsx | Vol. 2 — Bronze Age | 4831 | 4814 | 4814 | 16 |
| Marvel_616_Reading_Order_Volume3.xlsx | Vol. 3 — Copper Age | 2412 | 2404 | 2404 | 7 |
| Marvel_616_Reading_Order_Volume4_Part1.xlsx | Vol. 4 — Modern Age | 14394 | 14367 | 14367 | 26 |
| Marvel_616_Reading_Order_Volume4_Part2.xlsx | Vol. 4 — New Era | 7013 | 7001 | 7001 | 11 |

### Skipped rows

- 69: "YEAR xxxx" spacer line

## Issues per era file

| Era file | Years | Issues |
|---|---|---:|
| 1960s.json | 1960–1969 | 1232 |
| 1970s.json | 1970–1979 | 3331 |
| 1980s.json | 1980–1989 | 3180 |
| 1990s.json | 1990–1999 | 5261 |
| 2000s.json | 2000–2009 | 5332 |
| 2010-2015.json | 2010–2014 | 3688 |
| 2015-2021.json | 2015–2020 | 4032 |
| 2021-2025.json | 2021–2024 | 2483 |
| 2025-2030.json | 2025–2030 | 1279 |

**Grand total written: 29818** (expected 29818).
Series: 4316. Cover dates: Nov 1961 – Nov 2026.

## Column mapping (by header name)

**Marvel_616_Reading_Order_Volume1.xlsx**

- Headers: `Serial Number`, `Release Date`, `Series`, `Issue Number`, `Importance`, `Event Tag`, `Writer`, `One Line Summary`, `In-Universe Story Year`, `Reading Status`
- Mapped: `Serial Number` → `serial`, `Release Date` → `d`, `Series` → `series`, `Issue Number` → `i`, `Importance` → `imp`, `Event Tag` → `tags`, `Writer` → `w`, `One Line Summary` → `summary`, `In-Universe Story Year` → `sy`, `Reading Status` → `status`

**Marvel_616_Reading_Order_Volume2.xlsx**

- Headers: `Serial Number`, `Release Date`, `Series`, `Issue Number`, `Importance`, `Event Tag`, `Writer`, `One Line Summary`, `In-Universe Story Year`, `Reading Status`
- Mapped: `Serial Number` → `serial`, `Release Date` → `d`, `Series` → `series`, `Issue Number` → `i`, `Importance` → `imp`, `Event Tag` → `tags`, `Writer` → `w`, `One Line Summary` → `summary`, `In-Universe Story Year` → `sy`, `Reading Status` → `status`

**Marvel_616_Reading_Order_Volume3.xlsx**

- Headers: `Serial Number`, `Release Date`, `Series`, `Issue Number`, `Importance`, `Event Tag`, `Writer`, `One Line Summary`, `In-Universe Story Year`, `Reading Status`
- Mapped: `Serial Number` → `serial`, `Release Date` → `d`, `Series` → `series`, `Issue Number` → `i`, `Importance` → `imp`, `Event Tag` → `tags`, `Writer` → `w`, `One Line Summary` → `summary`, `In-Universe Story Year` → `sy`, `Reading Status` → `status`

**Marvel_616_Reading_Order_Volume4_Part1.xlsx**

- Headers: `Serial Number`, `Release Date`, `Series`, `Issue Number`, `Importance`, `Event Tag`, `Writer`, `One Line Summary`, `In-Universe Story Year`, `Reading Status`
- Mapped: `Serial Number` → `serial`, `Release Date` → `d`, `Series` → `series`, `Issue Number` → `i`, `Importance` → `imp`, `Event Tag` → `tags`, `Writer` → `w`, `One Line Summary` → `summary`, `In-Universe Story Year` → `sy`, `Reading Status` → `status`

**Marvel_616_Reading_Order_Volume4_Part2.xlsx**

- Headers: `Serial Number`, `Release Date`, `Series`, `Issue Number`, `Importance`, `Event Tag`, `Writer`, `One Line Summary`, `In-Universe Story Year`, `Reading Status`
- Mapped: `Serial Number` → `serial`, `Release Date` → `d`, `Series` → `series`, `Issue Number` → `i`, `Importance` → `imp`, `Event Tag` → `tags`, `Writer` → `w`, `One Line Summary` → `summary`, `In-Universe Story Year` → `sy`, `Reading Status` → `status`

## Data notes

- Story year not a 4-digit year (left blank, not guessed): 1997 rows.
  Examples: Kid Colt Outlaw (1961) #101 = "Stan Lee"; Linda Carter, Student Nurse (1961) #2 = "Stan Lee"; Life With Millie (1961) #14 = "Stan Lee"; Rawhide Kid (1961) #25 = "Stan Lee"; Kid Colt Outlaw (1961) #102 = "Stan Lee"
- Summary text found in the Reading Status column (moved into the summary field): 179 rows.
  Examples: Sgt. Fury (1963) #1; Marvel Super-Heroes King-Size Special (1966) #1; Not Brand Echh (1967) #1; Capt. Savage and his Leatherneck Raiders (1968) #1; Iron Man and Sub-Mariner (1968) #1
- Importance values outside the documented tiers: 0 rows.
- Issue numbers that are not a plain integer (kept exactly as written): 22 rows.
  "-1" x8, "1-1" x5, "1-2" x4, "4B" x1, "14AU" x1, "27AU" x1, "15AU" x1, "4AU" x1
- Duplicate series + issue pairs across all files: 0.
- Extra sheet columns with no site field (stored under no key): 0.

## Rows that could not be placed

- None.
