# Character editor and library refresh

Review branch: `chlo/stabilize-native-ui`. Compared with `0aec53ca0`, the end of the [previous round](stabilization-tracker.md). This round changes the implementation behind the existing Character drawer. There is no data migration or new setting.

## Editor ownership and compatibility

Previously the drawer moved fields and action buttons out of the application shell, wrapped them in new elements on opening, and forwarded actions back to the original controls. The Character feature now supplies the fixed header and scrolling content together. There is one form and one set of fields; Advanced opens around the fields already on the page. The name, portrait picker and submit button have explicit form ownership. The core character operations still save and export the same formats.

A comparison of the old and new HTML found the same 25 named form controls, with matching names, HTML element/input types and IDs. The browser check goes further: it creates a card with macros, edits its scenario in the expanded editor, saves, renames by keyboard, replaces its portrait, reopens it and downloads its JSON. It checks the stored PNG’s pixel, the exported description, greeting and scenario, the active character macro, stable input elements and editor/edit/rename events. The same flow runs at 1,440 and 390 CSS pixels. See the [ownership map](architecture.md) for the exact files and extension-facing controls.

## Where refresh time went

The old path still assembled a large JSON body on the server to discover that the browser already had it. Inside the browser it reread that body, inserted each visible row separately, and decorated the attached cards afterward. The server now validates the ordered row digests first. For unchanged, small collections, the client can parse the last validated JSON source directly. It still creates fresh objects on every refresh, so an extension’s temporary changes do not become saved card data. The source is bounded at 1,048,576 UTF-16 code units; larger lists rely on the normal HTTP response reader on repeat requests.

The app builds the page in one detached fragment, including the character names and portrait choices. It publishes the new rows together, still emits the page-loaded event, and preserves extension cleanup and the existing full and shallow wire formats. The test exercises a disposable library where an external card replacement, a transcript append or a deletion must be seen on the next read.

On the same machine, each revision ran three times for each server setting in alternating order. Each temporary profile contained 100 distinct generated cards plus the bundled default. The fixture called the real public refresh with the drawer closed and open, and required a fresh, correct page with 50 character rows each time. It recorded seven refreshes per state after warm-up using Node 24.22.3 and Chromium 145.0.7632.6. [Reproduction and field definitions](../tests/performance/README.md).

| Card data | Drawer | Before: three trial medians | After: three trial medians | All samples, median | Slowest individual sample | Through two frames, median |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Full | Closed | 50.0 / 41.0 / 51.8 | 16.3 / 19.5 / 18.2 | 49.4 → 18.1 | 68.3 → 91.1 | 56.6 → 33.2 |
| Full | Open | 59.4 / 60.4 / 63.0 | 28.5 / 28.6 / 31.0 | 61.9 → 28.6 | 115.5 → 52.5 | 79.8 → 62.7 |
| Shallow | Closed | 34.9 / 35.2 / 34.7 | 14.0 / 14.4 / 14.1 | 34.9 → 14.1 | 46.4 → 18.7 | 44.6 → 33.1 |
| Shallow | Open | 75.3 / 53.8 / 55.1 | 26.5 / 26.8 / 28.7 | 62.1 → 26.8 | 106.4 → 79.0 | 81.1 → 55.8 |

Times in milliseconds; arrows mean before → after. Each median in the first two columns of results uses seven refreshes. The last three columns use all 21 per revision and case.

| Card data / drawer | To headers | Body and JSON | Names | Groups | Paging (includes building rows) | Building rows |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Full / closed | 10.9 → 4.1 | 7.7 → 1.1 | 1.0 → 1.0 | 2.7 → 2.6 | 20.2 → 4.5 | 5.8 → 3.6 |
| Full / open | 7.1 → 8.0 | 7.3 → 1.4 | 0.9 → 1.0 | 3.4 → 5.8 | 36.9 → 5.6 | 6.4 → 4.6 |
| Shallow / closed | 3.9 → 3.4 | 0.7 → 0.1 | 0.9 → 0.9 | 2.5 → 2.1 | 20.8 → 3.8 | 6.0 → 3.1 |
| Shallow / open | 6.5 → 7.2 | 0.8 → 0.2 | 1.0 → 0.9 | 3.6 → 6.7 | 47.3 → 5.5 | 6.2 → 4.6 |

Paging was the largest measured change with the drawer open: its median went from 36.9 to 5.6 ms for full cards and 47.3 to 5.5 ms for shallow cards. Full-card body reading and parsing also fell from 7.3 to 1.4 ms with the drawer open. Both revisions already revalidated: Chromium reported a transfer of 300 bytes per measured character-list request throughout. Faster median refreshes therefore cannot be attributed to transmitting fewer bytes.

Individual delays remain. The slowest full-card refresh with the drawer closed increased from 68.3 to 91.1 ms, and the slowest shallow, open-drawer result through two frames rose from 145.2 to 154.9 ms. Header and group-list times also varied with the drawer open. The next performance investigation should record a browser trace of a slow interaction on the target device before changing the renderer again.

## Verification

- All 492 unit checks passed across 30 suites. Production lint passed; test lint had no errors and the two existing macro-suite warnings.
- All 94 browser scenarios in the selected built-in UI, presets, icons, quick replies, regex and lorebook-rename suites passed. These include the single-scene group reply, both macro engines in the preset import flow, portrait selection, compact pagination, scroll position on redraw and reset, character actions and the create/edit/export workflow.
- With server-side lazy character loading enabled, six focused browser checks passed again. They covered full editor operations at both widths, current versus out-of-order reads, external file and transcript changes, the extension-facing refresh event, and drawer paging and group creation. These are repeat runs of scenarios from the 94, not 100 distinct scenarios.
- Temporary profiles and generated artwork were used throughout. The raw before/after timing samples accompany the review archive.

## What these checks do not establish

These are warm loopback measurements from desktop Chromium. Opening a cold library, working on a physical phone, live provider latency and third-party extensions beyond the contracts exercised here are separate checks. Two animation frames include scheduling delay; they do not measure display scanout. Chat streaming and the home page were not changed in this round.
