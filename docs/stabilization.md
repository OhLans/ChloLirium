# Stabilization record: first pass

This record covers the first pass through `2dcacf0cd`. See the [current tracker](stabilization-tracker.md) for subsequent fixes, comparisons and work still open.

Starting point: `95eb451e8` on `staging`. This work is a review branch. It changes neither the chat/main-page design nor the on-disk format of user data. It requires no database migration.

## Bugs with a reproducible trigger

| Trigger | Result on this branch |
| --- | --- |
| Stop a stream just after a chunk arrives, lose the connection, or receive a provider error inside a successful HTTP response | The active turn saves the received text once, including bytes not yet painted. Interrupted turns do not run completion-only follow-ups. A regeneration that receives no content restores the prior reply. |
| Switch chats or swipes during a stream, rapidly select a slow chat then a fast one, or open an unreadable chat | A late read or old turn cannot replace the newer selection. A failed read leaves the current file open instead of writing a greeting over the unreadable file. Late-loading media respects a reader who scrolled up. |
| Reopen the Persona drawer or repeatedly change classes on interactive elements | Persona renders one set of choices and callbacks. Keyboard setup no longer accumulates scroll-reset listeners or fires a native button twice. |
| Reinitialize reasoning controls and save an edit, or open a linked lorebook and immediately rename it | There is one reasoning edit handler. Awaiting a lorebook open now includes the asynchronous setup for that selection; Rename is ready and the link follows the new name. |
| List an unchanged chat/lorebook library repeatedly, replace a file externally, or use same-named character files in two profiles | Returned summaries are bounded and invalidated by file identity and metadata. Disk-cache pruning preserves other profiles' valid entries. The original source files remain authoritative. |

The old Persona markup and the code that moved it into a second view are gone. Upstream help icons and support links were removed from the shipped UI; local guidance, provider account/authorization actions, source credits and licenses remain. [The ownership map](architecture.md) lists the exact paths, preserved public aliases and remaining bridges.

## Measurement

Measured twice per revision on the same host, Node 24.22.3 and Chromium 145.0.7632.6. Both checkouts had dependencies installed inside their own roots, ran on the same filesystem and produced the same 96 × 144 thumbnail. Each trial used a fresh temporary profile: 100 fixture cards, 120 personas (100 displayed), 100 lorebooks and 18 chats, including an 800-message chat with Markdown and images. The browser suite did not run during timings. Except where labeled, the list times are medians of five warm requests. These are local results, not promises about an individual installation.

| Workload | Starting revision: run 1 / 2 | Review branch: run 1 / 2 |
| --- | ---: | ---: |
| App ready (ms) | 863 / 988 | 871 / 814 |
| First history list, including startup contention (ms) | 1030 / 1042 | 839 / 845 |
| Warm history list (ms) | 177 / 51 | 158 / 151 |
| Warm full-text search, no match (ms) | 308 / 279 | 86 / 25 |
| First lorebook list (ms) | 32 / 1294 | 1526 / 75 |
| Warm lorebook list (ms) | 41 / 38 | 16 / 34 |
| First measured character list after hydration (ms) | 58 / 54 | 87 / 117 |
| Warm character list (ms) | 61 / 62 | 83 / 112 |
| Switch between saved chats, median (ms) | 1094 / 1378 | 1025 / 1017 |
| Open and close Persona, median (ms) | 95.5 / 101.5 | 69.5 / 76.5 |
| Elements in Persona with 100 choices | 1921 / 1921 | 578 / 578 |
| Scroll frame interval, p95 (ms) | 33 / 50 | 33 / 50 |
| Worst sampled scroll frame (ms) | 100 / 167 | 167 / 83 |
| Post-GC JS heap change after ten drawer cycles (MiB) | -1.2 / 0 | 0.1 / 0 |
| Receipt of synthetic chunk to visible frame, p95 (ms) | 111 / 205 | 144 / 58 |

The Persona node budget was met in both trials (about 70% fewer descendants), as was the 5 MiB limit on retained JS heap. Storage tests independently verify zero transcript/lorebook body reads on an unchanged warm listing; checking file metadata still costs a filesystem operation. The missing-word search beat half the corresponding baseline time in 2 of 2 trials. The 125 ms streaming target was met in 1 of 2 trials; twelve chunks per run are too few to characterize a real provider. The character list was slower in both warm trials (61/62 ms before, 83/112 ms after), so it remains an explicit profiling target. Warm history was mixed, and scroll p95 was unchanged. Creating uncached portraits still competes with the first history request. Paging a long chat is not the same thing as virtualizing it.

An exploratory comparison that served original portraits on one side was discarded. The harness now rejects that case by decoding a fixture thumbnail and checking its dimensions. [Run the same fixture](../tests/performance/README.md).

## Verification

- 484 unit checks passed across 28 suites. Production lint reported no errors; test lint reported two existing macro-test warnings.
- The full browser sweep initially reported 613 passed, 12 failed and 13 skipped. Five failures exposed the reasoning and lorebook bugs above. After fixing them, exercising current controls instead of removed ones, and giving multi-step workflows their own timing allowance, all 12 passed in focused reruns. This is a full first pass plus targeted verification, not a second full-suite pass. The separate late-read/unreadable-chat regression also passed.
- Browser coverage includes long streamed Markdown, Stop/network/provider interruptions, chat switching and reload, both macro engines, Quick Replies, presets and their regex rules, swipes and Continue, one-response group Scene mode, Persona on desktop and phone layouts, and chat-history backgrounds. No real chat data or provider keys were used. Tests do not establish parity for every third-party extension, provider or physical device.

## Next work, in order

1. Recheck the slowest timing on a physical desktop and phone with a representative, anonymized large library. Trace browser queueing, server work and frame time separately. Keep the synthetic fixture for comparisons, and test a live provider only with a designated test account.
2. When migrating another surface, start with the Character editor. List its native fields, saved keys, slash commands, extension events and keyboard/focus behavior. Replace one view and retire its old mounting code in the same change. The preset prompt form and provider controls still have live consumers; give them the same treatment.
3. Keep the existing chat UI while testing long histories and scroll anchoring. The fixture mounts 100 of an 800-message chat; that is not proof of full virtualization. Benchmark windowing and any storage/index proposal before committing to a rewrite.
4. Redesign the chat and home page, and add agents or trackers, only as separate future work. For every move, keep `AGENTS.md`, the owner map and boundary tests in sync. A future contributor should be able to place a change from the repository alone.
