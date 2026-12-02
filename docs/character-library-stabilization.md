# Character library toolbar

Review base: `074fb62e7`. The library now mounts one toolbar before the app loads settings and binds events. Its search, sort, shape picker, Create menu and bulk actions keep their places while the results change. The card artwork, sizes, crops and themes use the existing design. No profile migration is needed.

## Where to make the next change

| Control | Owner and contract |
| --- | --- |
| Toolbar and Create menu | `public/scripts/chlolirium/courtyard/features/character-panels/toolbar.html` and `toolbar.js`. Add feature controls here. Extensions can continue appending actions to `#rm_buttons_container`, including after startup. |
| Search and order | The permanent `#character_search_bar` sends input to the existing entity filter. The magnifier focuses it. The obsolete search-visibility preference is no longer read or written. `initCharacterSorting()` in `power-user.js` binds to the mounted select; temporary search relevance does not overwrite the saved sort. |
| Grid, portraits and pin | The native grid button changes the existing `power_user.charListGrid` preference. The shape picker still uses `CharacterDrawer_AvatarShape`; it does not change chat avatars. `cards.js` chooses thumbnails or original artwork. The real pin input retains `NavLockOn` and the existing drawer behavior. |
| Results, footer and events | The shell keeps `#rm_print_characters_block` for early consumers and a separate `#rm_print_characters_pagination`. `printCharacters()` still owns paging, scroll position and the public `CHARACTER_PAGE_LOADED` event. A page refresh no longer has to repair or rebind the toolbar. |
| Bulk edit | `BulkEditOverlay.js` owns the selection and its public events. `bulk-edit.js` updates checkboxes, counts and actions from that state. Selection by row, individual checkbox and Select all use the same operation. The checkboxes appear only in bulk edit. |
| Group member picker | `#rm_group_filter` and its data belong to the group builder. The library's New group chat action opens that existing builder. |

## What was reproduced

On the review base, pressing Space on the grid control did nothing at either 1440 or 390 pixels. Bulk-edit checkboxes existed in the DOM but a stylesheet hid all of them. The toolbar also assembled controls from several parents, and the magnifier's hidden/visible preference conflicted with an always-visible search field.

Using the same headless Chromium and a fresh profile for each revision, we opened bulk edit, selected one real row and exited. After three cycles the old version retained 2, 4 and 6 extra document click handlers for character checkboxes; the new version retained 0, 0 and 0. This counts handlers, not frame time. The regression test also selects with a pointer and a keyboard and checks the count through repeated Select all and Clear all operations.

The browser workflows cover search, A–Z and Z–A ordering of actual results, paging, scroll retention, grid/list switching, avatar shapes, original artwork, drawer pinning, extension actions and group creation. The close/return behavior and file picker are exercised by keyboard. A separate scene-reply scenario checks that several characters still produce one saved reply and that Continue and swipes preserve it. Browser tests use temporary profiles; phone-width checks use Chromium, not a physical phone.

Verification: 494 unit tests across 30 suites and all 56 browser scenarios in the Builtins and Icons suites passed. Production lint passed; test lint reported the two existing macro-test warnings and no errors. To repeat the core cases, run the `Character drawer uses local avatar`, `Character toolbar keeps keyboard` and `repeated bulk editing` cases in `tests/frontend/ChloLiriumBuiltins.e2e.js`. The ownership check in `tests/architecture.test.js` guards against reintroducing a second toolbar in the shell.
