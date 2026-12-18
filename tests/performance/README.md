# Stabilization benchmark

Run from the root with Node 20+ and the dependencies installed in both the root and `tests/`:

    node tests/performance/stabilization.mjs

Pass `--phone` for a 390 × 844 Chromium viewport with touch emulation and a 3× device scale. Pass `--interact` to scroll back to an earlier message and type a 14-character draft while the 80-chunk reply streams. This run checks that all keystrokes reached the composer during streaming, that the draft survived, and that the anchored message moved no more than four CSS pixels. It reports input-event to next animation-frame timings. These samples do not measure a hardware keyboard or the physical display. Compare normal streaming runs with other normal runs; scrolling, typing and tracking the anchor add work.

Set `CHROMIUM_PATH` to an installed Chromium binary or install Playwright's browser. Optional `ST_BENCH_ROOT` selects another checkout with its server dependencies installed inside that checkout. Do not symlink the entire dependency tree to a different worktree: the image codec must be able to load its own shipped assets. In every case run **the same copy of the harness**. Use checkouts on the same filesystem and the same browser, Node, machine and settings. Do not run browser suites concurrently with a timing run.

The script starts a loopback server with a fresh temporary data root and an isolated copy of the checkout's default configuration. It creates its own cards, personas, lorebooks and transcripts; the streaming provider is synthetic. It checks list sizes, that the deliberately missing search word has no results, and that decoding the resulting portrait gives a real 96 × 144 thumbnail. It never uses an existing user profile.

Both benchmarks use [the same startup measurement](startup.mjs). Each value is in milliseconds from navigation start, sampled with the page's animation frame clock.

| Field | First observed condition |
| --- | --- |
| `appReadyMs` | The application finished dispatching `APP_READY`. |
| `artMs` | Home inserted its decoded image. Omitted on paths without Home artwork. |
| `revealMs` | The opening cover is absent. |
| `startupMs` | App readiness, cover removal and any required Home image are all present in the sample. |

Use the same harness on both revisions. Earlier startup values taken with the asynchronous wait could stop while the cover was still on screen. These samples indicate browser readiness and do not measure display scanout. The disposable profiles skip onboarding.

The JSON includes app startup, unique avatar thumbnail URLs requested before the first chat opens, six samples per list/search route, five real chat switches, ten drawer open/close cycles, scroll frame intervals and post-GC heap. Library measurements start after client hydration. The character-list measurement follows the revision's actual native request method. `firstRequestTiming` separates browser queueing, time to headers, transfer and remaining client time where available. `steadyCharacters` repeats the native request after background traffic settles and records body sizes. Within each set, report the first value separately and the median of the next five as warm.

The mixed workload opens the 800-message chat and delivers **80 synthetic SSE chunks** (6,168 characters total) at a nominal 25 ms cadence. The producer does not wait for a paint before enqueueing the next chunk. `chunkToFrameMs` measures browser enqueue to the first animation frame at which the marker is present in the DOM. JavaScript timers and sampling share the browser's main thread; this is neither provider latency nor physical display timing. The saved reply must match the complete source string. While this runs, a separate client fetches 20 unseen fixture portraits, six at a time, and times small loopback HTTP requests on another connection (`coldPortraits.probeMs`). These measure server availability, separately from browser rendering. Use the nearest-rank p95 for each independent run. The older 12-chunk, paint-gated results in the first-pass report are not directly comparable.

Targets set before the comparison: render 100 visible Persona choices with fewer than 700 total drawer descendants; read unchanged transcript and lorebook bodies zero times on warm listings; scan a missing word once per message and take less than half the baseline median. Ten drawer cycles should retain less than 5 MiB after collection, and the p95 synthetic chunk-to-frame time should stay below 125 ms on the reference runner. Report slow first loads, startup, chat switching and scroll tails alongside warm improvements. See the [first-pass results](../../docs/stabilization.md) and [current stabilization tracker](../../docs/stabilization-tracker.md).

## Long chat rendering

Run each command separately from the same checkout. Set `ST_BENCH_ROOT` to an earlier revision for a baseline using the same harness. Both revisions need their own installed dependencies. Use `--windowed` only with a revision supporting the experimental switch.

    node tests/performance/stabilization.mjs --history
    node tests/performance/stabilization.mjs --history --windowed
    node tests/performance/stabilization.mjs --history --phone
    node tests/performance/stabilization.mjs --history --phone --windowed

For the mixed streaming and typing workload with the same rendering option, run `node tests/performance/stabilization.mjs --windowed --interact` without `--history`.

This mode uses the Journal glass profile and an 800-message chapter in a fresh temporary profile. It opens 100 messages from Recent chats, then prepends 100, 200 and 400 more. Each step verifies the complete source length and the order of every loaded message. For 100 messages, `elapsedMs` runs through the first uncovered frame. Subsequent values measure the prepend through two animation frames. Treat those as different operations.

At each step, `count` is the number of loaded rows. `active` counts message bodies Chromium reports as rendered via `checkVisibility({ contentVisibilityAuto: true })` near the end of the chat. The browser controls the distance around the viewport. All loaded nodes stay connected.

`updateMs` records 14 frame intervals while applying successively longer last-message previews. Each preview uses the normal message update function. The test restores the original text, then records 24 intervals in `scrollMs` while scrolling up 160 CSS pixels per frame. Compare medians within each array across matching runs. These are local rendering measurements. This mode does not contact a provider, exercise the streaming queue or measure physical display refresh.

## Character library refresh

    node tests/performance/character-refresh.mjs
    node tests/performance/character-refresh.mjs --shallow

Use the same Chromium binary, Node version and copy of this harness on both checkouts. `ST_BENCH_ROOT` selects the app revision; `--shallow` switches the server’s actual list setting. Alternate the order of the two revisions. Each run creates 100 different character cards with generated PNG portraits and varied descriptions in a new temporary profile; the app also installs its bundled default card. No provider is needed.

After startup, the harness calls the public character refresh with the drawer closed, then open. It discards one warm-up per state and records seven more refreshes. It checks the configured representation and verifies that the page really replaced 50 card elements, including the first card’s name and ID. Both states render the list; only one has a visible drawer.

The response-to-headers column includes browser queueing and server work; body/JSON includes reading and parsing the validated representation. The other fields measure name sanitization, the group-list request, and paging, including its row-building callback. These are nested timings: do not add them together. `refresh` ends when the app operation returns; `throughFrames` includes the next two animation frames as well. The latter is a browser scheduling measure, not a physical display or input-latency measurement. Compare per-run medians and individual slow samples. See the [Character round report](../../docs/character-stabilization.md).

## Stream timing and scrolling

    node tests/performance/stabilization.mjs --stream
    node tests/performance/stabilization.mjs --stream --phone

Use the same harness on both revisions with `ST_BENCH_ROOT`. Each command opens five copies of the 800-message chapter in the Journal glass profile. The independent loopback server writes the same 80 pieces used in the ordinary run, without waiting for the browser to paint. Four steady replays request 25 ms spacing, with 100, 20, 20 and 100 history rows mounted. The fifth uses 100 rows and groups of four pieces 5 ms apart with 360 ms between groups. After group eight it pauses for an additional 1.2 seconds. This is a synthetic interruption, not a reconstruction of any provider's delivery times.

`writeMs` and `receivedMs` each start at their own first sample. Never subtract times from different clocks. `tokenToFrameMs` measures the browser's stream event to a frame sampling the corresponding text marker. `firstMs` is its first element. `gapsMs` records intervals between distinct marker updates. `stepsPx` measures positive scroll movement between sampled frames. Always check `remainingPx` first. A chat that stops following can have tiny steps yet leave most of the reply below the viewport. `finishMs` runs from the last browser event through generation completion, including the producer's final wait. Chromium's layout and style totals include the send and a 350 ms settling interval. If the gap at that point is at least 5 px, `laterRemainingPx` checks the same position again one second later, outside the measured interval. Each run compares the saved reply with the complete source. These metrics complement the ordinary and interactive tests above, which use different clocks and workloads.

Add `--prose` to either streaming command to isolate reading motion. This uses a single chapter with 100 mounted messages, 80 short plain-text pieces, one paragraph per eight pieces, an initial wait of 1.2 seconds and 115 ms between writes. After piece 32 the producer adds a 1.2 second pause, then uses 8 ms spacing for six intervals. The per-piece markers are still included for measurement. Compare scroll steps only with runs that followed the reply to its end.
