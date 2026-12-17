# Hybrid frontend roadmap

Stage 01 complete · 17 December 2026 · [audited revision](https://github.com/OhLans/ChloLirium/commit/157ebcd6d4cb9cc948ebd7557560341336cab260)

This audit establishes a baseline. No runtime, settings, dependencies or saved data changed. Stage 02 is proposed. Each later stage needs a separate decision and a comparison against the same workload.

Keep conversation text, editing, controls and accessibility in the DOM. Home already combines DOM artwork and controls with a 2D canvas. An optional graphics layer can be evaluated after the measured delays are addressed. Follow the [ownership map](architecture.md), the [performance fixture](../tests/performance/README.md) and [existing stabilization work](stabilization-tracker.md).

## Findings in priority order

1. **A fully opaque layer can have zero height.** The root in [base.css](../public/design/base.css) creates a containing block for fixed descendants. During startup, [fixViewport](../public/script.js) temporarily positions the body absolutely. In a desktop frame the document root and loader dropped from 952 px to 0 and recovered. The [compact stylesheet](../public/design/mobile-styles.css) already positions the body out of flow. In 12 of 12 compact transitions the [cover](../public/scripts/chlolirium/home/transition.js) image measured 14 px high including overscan, versus 818 px for live artwork. Desktop rectangles matched at rest. In a reduced CSS test, reserving a viewport height on the root kept both layers full size. The mobile crop and the moment of the handoff still need separate checks.
2. **Recent chats can open two files.** [openRecentCharacterChat](../public/scripts/welcome-screen.js) awaits character selection before comparing the requested chapter. Selection calls getChat and mounts the remembered chapter. Four of four mismatched selections read both files. Eight of eight matches read one. The second load can repeat rendering, editor population and change events. Verify the group path independently.
3. **Work continues after the first rows appear.** The largest single-read frame gaps were over a second. Profiles include the character editor, right menu, regex drawer, keyboard registration and scroll anchoring. In a separate desktop trace, 25 of 36 layout-tree updates processed over 6,000 elements each. Some geometry reads inside reminder refreshes forced pending style work. Trace the invalidating write and the geometry read together before assigning cost to a feature. Preserve active selections and background services while deferring closed views.
4. **The quantity of mounted history affects streaming.** With a fixed producer and the same 120-message source length, four runs at 100 mounted messages showed 16–20 distinct text updates. Four at 20 showed 37–43. The current [queue](../public/scripts/util/chat-stream-render.js) already spaces preview starts by at least 32 ms and combines pending previews. The [Home loop](../public/scripts/chlolirium/home/journey.js) has its own 32 ms check. Measure them independently. Saving and Stop must use all received text.
5. **The startup stopwatch needs repair.** Both performance scripts use an asynchronous readiness predicate. The control in the audit returned false with the loader attached in six of six starts. Record application readiness, decoded artwork and the first frame after loader removal separately. Discard earlier startup comparisons that rely on the old check.

## Baseline for comparisons

Linux headless Chromium 145.0.7632.6, Node 24.24.0, loopback and disposable accounts. Desktop 1440 × 900, compact 390 × 844 at DPR 3. The second replay used 1920 × 952 desktop and a glass theme, enabled after boot. Timings describe this runner. They do not predict a physical phone, GPU or provider.

| Measure | Desktop | Compact |
| --- | ---: | ---: |
| Navigation to frame after loader removal, one visit and two reloads | 7.74 / 5.90 / 4.46 s | 5.30 / 4.52 / 4.65 s |
| Recent chat to cover removal, median of four single reads | 3.40 s | 3.12 s |
| Same path, median of two double reads | 6.60 s | 5.32 s |
| Return to Home, median of six | 1.51 s | 1.14 s |
| Existing synthetic stream, p95 per normal run | 103 / 179 ms | 154 / 187 ms |
| Typing while streaming, draft keys and reading drift | 14/14 and 0 px | 14/14 and 0 px |

Use 100 fixture cards, 120 personas, 100 books with 60 entries apiece and 18 chats. Use Chapter-0 with 800 messages as the remembered file and Chapter-1 with 120 as the alternate. Open 0, 1, 1, 0, 0, 0 from Home with a return between each, retaining 100 mounted messages for the opening measurement. Include an 800-message expansion before the final return. Compare the same chapter in each direction. The initial visible rows and cover removal are separate milestones.

For streams, run the standard script twice per layout, then once with `--interact`. Report nearest-rank p95 by run against the existing under-125-ms target. Keep a second replay with an independent loopback server writing 80 chunks every 25 ms. Alternate mounted counts 100, 20, 20, 100. Keep CPU sampling separate from the comparison. Compare the saved fixture byte for byte, the first visible marker, gaps, layout and style, finalization and input. Only compare matching clocks.

## Work sequence and acceptance checks

| Stage | Work | Evidence needed to proceed |
| --- | --- | --- |
| 01 · Complete | Audit and baseline | Repeated measurements, source paths and exceptions recorded. Lint and 679 unit tests passed. 22 of 23 selected browser cases passed. See the separate test issue below. |
| 02 · Next | Startup and viewport | First correct the stopwatch. Keep the loader and transition layer covering every viewport edge while the body changes position. Test cold and warm starts, motion preferences, first run, orientation and the keyboard. Then time any deferral of nonessential view construction. Retain Damon and tracker subscriptions. |
| 03 | Open the requested chat once | One intended read and one completed activation. Test remembered and different chapters, groups, assignments, missing files, fast changes, stale replies and draft recovery. Check closed editors and repeated style work. |
| 04 | Home and chat handoff | Keep artwork continuous through the change. Verify the crop, camera offset and first and last covered frames with both bars in each state. Return to the same scene. Test slow and failed images. |
| 05 | Shared glass | Reuse [existing material variables](../public/design/chlolirium-glass.css) for panels, messages, menus, bars and widgets. Honor individual tints, opacity, blur, solid mode and reduced transparency. |
| 06 | Motion | Coordinate frame timing, pause and visibility. Keep dragging, resizing, hotswap and independent bars responsive. Preserve reduced motion. |
| 07 | Component cleanup | Remove duplicate work only after checking extensions, selectors, saved keys and event consumers. Update ownership and boundary tests with any move. |
| 08 | Bounded chat rendering prototype | Compare 100 through 800 messages with a bounded alternative. Preserve scroll anchors, selection, find, edit, swipes, jumps, media, complete history and agent access. No change to model context. |
| 09 | Streaming | Repeat the baseline after 03 and 08. Compare current coalescing with frame-aligned previews if delays persist. Verify Markdown, reasoning, Stop, disconnect, late writes and complete saves. |
| 10 | Storage and indexes | Compare warm and cold reads, invalidation and recovery before any storage change. Preserve import and export formats. |
| 11 · Optional | Graphics foundation | Compare one isolated WebGL layer against 2D. Verify context-loss recovery and fallback. |
| 12 · Optional | Eternal Library prototype | Compare the mirror and butterfly scene for input latency and frame pacing. |
| 13 · Optional | Atmospheric effects | Check motion preferences, sustained cost and background suspension before wider use. |
| 14 · Optional | Graphics controls | Verify persistence, accessible quality controls and a device-specific off switch. |

## Separate test issue

The Composer Glass case enables the composer on full-width Home and expects the side placement of a centered chat. The bottom offset was 61.5 px on Home. In a diagnostic copy that entered a real chat, the 3 px expectation, wide layout and simulated keyboard assertions passed. Split the two states before changing picker behavior. Keep the original suite result visible until the committed test passes.

Performance work should stay reversible by stage. Keep timing logs, traces and profiles outside this repository. Repeat physical-device and real-provider checks before claiming device performance.
