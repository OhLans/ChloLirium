# Hybrid frontend roadmap

Stages 01 through 09 complete · 18 December 2026 · [original audited revision](https://github.com/OhLans/ChloLirium/commit/157ebcd6d4cb9cc948ebd7557560341336cab260)

Stage 01 recorded the original baseline. Stage 02 corrected the startup measurements and viewport coverage. Stage 03 removed the intermediate chapter load. Stage 04 aligned Home artwork on the way into chat and back. Stage 05 unified glass settings across Home and chat. Stage 06 coordinated animation and pointer updates. Stage 07 reduced style recalculation and drawer updates during chat changes. Stage 08 added optional browser-managed rendering for long chats. Stage 09 aligned stream previews with browser frames and corrected automatic scrolling. Stage 10 awaits a separate decision. Compare each change against the same workload.

Keep conversation text, editing, controls and accessibility in the DOM. Home already combines DOM artwork and controls with a 2D canvas. An optional graphics layer can be evaluated after the measured delays are addressed. Follow the [ownership map](architecture.md), the [performance fixture](../tests/performance/README.md) and [existing stabilization work](stabilization-tracker.md).

## Stage 01 findings at the audited revision

1. **A fully opaque layer can have zero height.** The root in [base.css](../public/design/base.css) creates a containing block for fixed descendants. During startup, [the former `fixViewport` call](https://github.com/OhLans/ChloLirium/blob/157ebcd6d4cb9cc948ebd7557560341336cab260/public/script.js) temporarily positions the body absolutely. In a desktop frame the document root and loader dropped from 952 px to 0 and recovered. The [compact stylesheet](../public/design/mobile-styles.css) already positions the body out of flow. In 12 of 12 compact transitions the [cover](../public/scripts/chlolirium/home/transition.js) image measured 14 px high including overscan, versus 818 px for live artwork. Desktop rectangles matched at rest. In a reduced CSS test, reserving a viewport height on the root kept both layers full size. The mobile crop and the moment of the handoff still need separate checks.
2. **Recent chats can open two files.** [openRecentCharacterChat](../public/scripts/welcome-screen.js) awaits character selection before comparing the requested chapter. Selection calls getChat and mounts the remembered chapter. Four of four mismatched selections read both files. Eight of eight matches read one. The second load can repeat rendering, editor population and change events. Verify the group path independently.
3. **Work continues after the first rows appear.** The largest single-read frame gaps were over a second. Profiles include the character editor, right menu, regex drawer, keyboard registration and scroll anchoring. In a separate desktop trace, 25 of 36 layout-tree updates processed over 6,000 elements each. Some geometry reads inside reminder refreshes forced pending style work. Trace the invalidating write and the geometry read together before assigning cost to a feature. Preserve active selections and background services while deferring closed views.
4. **The quantity of mounted history affects streaming.** With a fixed producer and the same 120-message source length, four runs at 100 mounted messages showed 16–20 distinct text updates. Four at 20 showed 37–43. The current [queue](../public/scripts/util/chat-stream-render.js) already spaces preview starts by at least 32 ms and combines pending previews. The [Home loop](../public/scripts/chlolirium/home/journey.js) has its own 32 ms check. Measure them independently. Saving and Stop must use all received text.
5. **The startup stopwatch needs repair.** Both performance scripts use an asynchronous readiness predicate. The control in the audit returned false with the loader attached in six of six starts. Record application readiness, decoded artwork and the first frame after loader removal separately. Discard earlier startup comparisons that rely on the old check.

## Stage 01 baseline for comparisons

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

## Stage 02 results

The [startup sequence](../public/script.js) no longer briefly takes the body out of document flow. The [root](../public/design/base.css) reserves a full dynamic viewport height, including when the compact layout fixes the body in place. The existing glass transform and opening fade remain intact.

The app requests the background list alongside settings, then applies the result after characters as before. Home preloads only the saved scene after account settings are available. A restored chat skips the preload. The Journal skips measuring unpositioned widgets and avoids querying animations on an empty scene. Deferring entire views remains unproven. Starting character and background rendering in parallel slowed reloads in a trial, so that variant was discarded. Damon, Story Tracker and streaming keep their existing initialization and timing.

Both benchmarks now [sample application readiness, artwork and reveal separately](../tests/performance/README.md). The comparison below used a separate frame probe on both revisions. Each pair used the same Stage 01 workload, a clean temporary account and a fresh server per revision. Desktop opened first, then reloaded twice. Compact used a fresh browser context with the same warmed server and two more reloads. Two pairs ran the baseline first and one pair reversed the order.

| Opening measurement | Before | Stage 02 |
| --- | ---: | ---: |
| Desktop first visit, median | 8.00 s | 6.79 s |
| Desktop reload, median | 4.14 s | 4.50 s |
| Compact first visit on warm server, median | 4.89 s | 5.34 s |
| Compact reload, median | 4.43 s | 4.31 s |
| Starts with a sampled loader shorter than the viewport | 18 / 18 | 0 / 18 |

As a cross-check, the full desktop stabilization fixture with the repaired clock reached reveal at 8.53 s before and 7.21 s after in one pair. Both synthetic streams finished with 6,168 characters. The character-refresh fixture also waited for the cover to disappear. Separate delayed milestones confirmed that the clock waits for the last required condition.

The loader covered the viewport height in all 3,042 samples after the fix. First desktop openings were faster. The median desktop reload and first compact visit were slower. Compact reloads were slightly faster. Keep these paths separate when profiling further. Treat the three first visits and six reloads at each width as small samples. A frame sample cannot establish what a physical display presented.

[Opening tests](../tests/frontend/ChloLiriumChatAppearance.e2e.js) measured all four loader edges and held a chat read during rotation and a simulated height reduction. They also checked artwork at reveal, first-run focus, saved-scene requests and restoration directly into chat. The [Composer Glass test](../tests/frontend/ChloLiriumBuiltins.e2e.js) now opens a real chat before checking side placement, a wide chat and a simulated keyboard. The Stage 01 failure came from testing a full-width Journal against centered chat geometry. All picker assertions remain intact.

Lint, 679 unit tests and 22 selected browser cases passed, including independent bars, Hotswap, saved widget sizes, Damon reminders and automatic Story Tracker updates with its panel closed. The tests used local fixtures. Physical iPhone behavior and the detailed artwork crop during the handoff remain separate checks.

## Stage 03 results

[Recent chats](../public/scripts/welcome-screen.js) and [assigned portraits](../public/scripts/chlolirium/home/index.js) open the requested chapter directly. The toolbar can still load chapter names after the switch. A missing assignment opens the picker. A missing recent file leaves Home and the draft in place. Opening a character or group for the first time can still create a greeting.

The [character](../public/script.js) and [group](../public/scripts/group-chats.js) paths share cancellation for foreground selections. Both check ownership again after asynchronous work in case a late response ignores cancellation. A character switch saves only the remembered file name, in order per card. Groups retain their existing save queue. The character editor skips the intermediate blank form and closed-drawer animation. Regex rules still take effect immediately. The closed drawer builds its list on opening.

### Chapter switch measurements

The final comparison replayed Stage 03 and then [Stage 02](https://github.com/OhLans/ChloLirium/commit/ad95aa8a63432d845a55e3361f8faec62e07b912) with the Stage 01 fixture, viewport sizes and sequence above. Each width includes four clicks on the remembered chapter and two on the other chapter, one in each direction. These are medians from the Recent row click. The first milestone is the first animation frame with the requested ID and mounted rows. The second includes the transition through the first frame with the cover gone.

| Chapter selection | First rows, 02 | First rows, 03 | Cover gone, 02 | Cover gone, 03 |
| --- | ---: | ---: | ---: | ---: |
| Desktop, remembered | 1.37 s | 0.65 s | 2.46 s | 2.01 s |
| Desktop, different | 3.58 s | 0.68 s | 4.93 s | 1.79 s |
| Compact, remembered | 1.50 s | 0.66 s | 2.84 s | 1.96 s |
| Compact, different | 3.36 s | 0.68 s | 4.71 s | 1.82 s |

The earlier comparison ran in the opposite order during development. For different chapters the desktop median went from 4.04 to 1.83 s and compact from 4.27 to 1.93 s. These small samples on headless Chromium show the direction of change. Physical phone timing remains unmeasured.

Both comparisons produced 16 transcript reads and 16 activations for 12 clicks before the change, then 12 of each. In the final replay each click mounted 100 messages from the correct 120- or 800-message history. Expanding the last chapter displayed all 800 on both builds at each width. The largest frame gap across the final 12 clicks fell from 1,381 to 485 ms. Visible stalls remain possible.

A separate desktop trace counted style recalculations lasting over 2.5 ms and touching more than 5,000 elements. The remembered chapter fell from 34 such updates to 19 and the other chapter from 54 to 18. The character editor and right menu appeared in 10 and 16 of those call stacks respectively before the change, then zero in both samples. Scroll positioning and other change listeners still forced some style work.

Lint, all 679 unit tests and 26 distinct browser cases passed using temporary profiles. [Chapter tests](../tests/frontend/ChloLiriumChatAppearance.e2e.js) cover character and group selection, missing files, portrait rename and reassignment, refreshes during reads, stale replies that ignore cancellation, ordered saves and draft recovery. Additional checks covered the editors, chat toolbar, group autosave, backgrounds, Regex, Damon reminders and Story Tracker with its panel closed. Streaming cadence is unchanged.

## Stage 04 results

The compact Journal reserved 40 px for the top bar when sizing the painting. The transition used the entire viewport. On desktop, the camera could still move after the cover took its position. Returning to Home also reset the camera. The [Journal and cover now share a viewport crop](../public/design/welcome.css) with 7 px of overscan on each side. Each bar independently insets the controls.

The [painting frame](../public/scripts/templates/welcomePanel.html) clips the overscan. Previously, a 900 px window had 907 px of scrollable document height. Focusing a control could scroll the page by 7 px on both axes, shifting fixed controls and changing where a moved Damon widget appeared after reload.

The [journey](../public/scripts/chlolirium/home/journey.js) holds the camera steady and lets any visible scene blend finish before opening chat. A destination still loading cannot replace the painting after that point. Returning to Home reuses the last image, camera position and lighting for this session. Rapid clicks share [one cover](../public/scripts/chlolirium/home/transition.js) and only the latest selection can remove it.

Starting directly in a restored chat still skips Home artwork. The first return starts the download. The cover uses a solid background if the image is unavailable after 200 ms. If the first scene fails or takes over 1.5 s to decode, the Journal offers **Retry artwork** and allows navigation. A late image can fill the empty scene until the user picks another destination.

We replayed [Stage 03](https://github.com/OhLans/ChloLirium/commit/be6ec71ece2af4db826074780867b4843f1589e0) and Stage 04 on the same Chromium fixture. Select Beyond the Gates, move the pointer near the upper left and open Chapter-0 from Recent chats, then return to Home. Record the image rectangle at every animation frame, including the first and last covered frames. Repeat for all four desktop bar combinations and once in the compact layout.

The largest difference between the live and covering image rectangles fell from 0.69 px on desktop and 40.34 px on compact to 0 px in both layouts. All 396 sampled Stage 04 frames with a cover had the correct painting and full viewport coverage. Every return preserved the original camera offset. Coordinates were recorded to 0.01 CSS px.

The following times include the fade through the first frame after the cover disappears. Desktop values are medians of four visits. Compact values in this table are a single round trip.

| Layout | Open, 03 | Open, 04 | Return, 03 | Return, 04 |
| --- | ---: | ---: | ---: | ---: |
| Desktop | 1,926 ms | 1,867 ms | 1,128 ms | 985 ms |
| Compact | 1,936 ms | 2,033 ms | 925 ms | 1,024 ms |

We repeated the compact test with five round trips per build, running Stage 04 first. Median opening time rose from 1,925 to 2,100 ms. Median return time fell from 949 to 879 ms. The longest interval between animation frames rose from 449 to 475 ms. The painting stayed aligned in all 412 additional Stage 04 samples. These small headless runs show a remaining cost when opening chat at phone width. Physical phone performance is unmeasured.

In a separate check, we paused the attic with the fire and crystal light enabled and hid controls, portraits and moving particles. The painting matched pixel for pixel before opening chat, at full cover during a delayed read and after returning, at both viewport sizes.

Lint, 679 unit tests and 26 browser cases passed with disposable profiles. The [Journal tests](../tests/frontend/ChloLiriumChatAppearance.e2e.js) include scene changes during a blend, failed and stalled images, rapid selection, draft preservation, rotation, reduced motion, Damon placement, both manager portraits and Hotswap scrolling. [Quick Replies](../tests/frontend/ChloLiriumQuickReplies.e2e.js) also checked that opening a drawer keeps the artwork centered.

## Stage 05 results

The [shared glass stylesheet](../public/design/chlolirium-glass.css) reads the existing theme values for the Journal, navigation, drawers, menus and composer. It also supplies the background and blur for the chat canvas and individual cards. The top bar and rail can still be linked or colored separately. The emoji picker, Story Tracker and Damon retain their own controls. No preset or profile migration is required.

- **No Blur Effect** disables backdrop filtering. Users can keep a translucent tint or choose full opacity for a solid panel.
- **Reduced transparency** makes each panel base opaque in its own color and disables blur. Turning the preference off restores the theme immediately. Speaker overlays and portraits remain in place.
- **Composer and menus** keep their controls legible at the selected tint. The composer no longer fades its contents on hover or animates a change of blur on phones. Menus that doubled the configured strength now use the displayed value. The Ask Damon shortcut uses the menu color and strength, independently of the assistant widget.

The [appearance checks](../tests/frontend/ChloLiriumChatAppearance.e2e.js) caught a custom top bar losing its tint when blur was off and a chat canvas retaining 12 px of blur under reduced transparency on [Stage 04](https://github.com/OhLans/ChloLirium/commit/924d8e1e78c128bcf34ea75fd6119bfd7672c928). They compare rendered color channels and filters before and after each switch.

We repeated the Stage 04 journey with eight round trips per build and viewport, reversing build order for the second batch. The fixture used 8 px menu blur, a 68% opaque chat tint, 12 px desktop or 3 px phone chat blur and 100 mounted cards from Chapter-0. Desktop covered all four bar combinations. The table gives median times to uncover the destination and the longest observed interval between animation frames in either direction.

| Viewport | Open 04 | Open 05 | Return 04 | Return 05 | Longest gap 04 | Longest gap 05 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Desktop | 2,162 ms | 2,212 ms | 1,069 ms | 1,038 ms | 574 ms | 490 ms |
| Compact | 2,198 ms | 2,112 ms | 977 ms | 979 ms | 535 ms | 652 ms |

The covering image matched the viewport and chosen painting in all 1,199 Stage 05 samples. The largest measured crop or return offset was 0 px. Opening medians on Stage 05 desktop varied from 2,030 ms to 2,310 ms between batches. The small samples show no consistent speedup. The longest compact gap increased to 652 ms during opening. Keep this case in the motion checks. These are headless Chromium measurements with phone emulation. Physical iPhone performance remains unmeasured.

Lint, all 679 unit tests and 37 distinct browser cases passed with disposable profiles, including the corrected Ask Damon menu case on rerun. Checks covered independent bar controls, Hotswap, message layouts, presets, Quick Replies, Story Tracker and the assistant.

## Stage 06 results

The [Journal](../public/scripts/chlolirium/home/journey.js) uses one display clock for camera movement and butterfly drawing. The camera follows elapsed time while moving and stops writing transforms once it reaches the pointer. The canvas targets 30 draws per second, carries late frames forward and skips missed draws. A burst uses the crop already calculated on resize. The streaming interval is unchanged.

Manual pause survives a chat visit and changes in the operating system. [Reduced motion](../public/scripts/chlolirium/motion.js) applies immediately without saving a temporary system preference to the profile. Hiding the tab finishes the current blend and stops the loop. The opening and chat covers hold the camera until the view is uncovered. On return, the clock starts from the current frame.

[Frame tasks](../public/scripts/util/frame-task.js) group repeated input into one update per frame. A release applies the last pending movement before saving. The Journal computes the opposite corner from the requested size before writing styles. Damon, Story Tracker and Lavender Milk share [floating panel drag handling](../public/scripts/util/floating-panel.js).

### Motion checks

We ran the same glass profile and Chapter-0 fixture on [Stage 05](https://github.com/OhLans/ChloLirium/commit/b4d7a8324256b73fed0aac9c7fb48f1a1f845b1e) and Stage 06, then repeated in reverse order. Chromium ran at 1440 × 900 and an emulated 390 × 844. Each build made eight round trips per width with 100 mounted messages. Compare builds within this run because host timings vary.

| Work during each check | Stage 05 | Stage 06 |
| --- | ---: | ---: |
| Recent chats size reads during 90 synthetic pointer moves and release, including the initial measurement | 91 | 1 |
| Hotspot width and height reads per butterfly burst draw | 28 | 0 |
| Canvas redraws in about half a second with reduced motion enabled | 14–15 | 0 |

The resize check sends all moves before the next paint. A real drag spanning several frames can update once per frame. The [browser checks](../tests/frontend/ChloLiriumChatAppearance.e2e.js) also simulate hiding the document during a blend and switch the system preference during a chat fade.

| Viewport | Median open 05 | Median open 06 | Median return 05 | Median return 06 | Longest gap 05 | Longest gap 06 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Desktop | 3,318 ms | 3,300 ms | 1,444 ms | 1,300 ms | 974 ms | 1,094 ms |
| Compact | 2,836 ms | 2,435 ms | 1,220 ms | 1,089 ms | 1,165 ms | 893 ms |

The clock runs from the open or return action through the first uncovered frame. All 1,070 Stage 06 cover samples showed the selected painting at viewport size, with a maximum measured crop or return offset of 0 px. The longest desktop gap increased. In both batches on both revisions the longest desktop gap occurred while opening the chapter with both bars retracted. Physical iPhone performance remains unmeasured.

We then traced one desktop opening per bar combination and revision using Chromium's Long Animation Frames API. The painting was fully opaque immediately before and after each of the eight largest opening gaps. All eight overlapped forced style and layout work. Six spanned the first appearance of message elements. Both revisions showed delays in callbacks after data loads and during scheduled UI refreshes. The slowest bar combination varied in this separate check. Start Stage 07 by identifying which components force layout as the chat mounts.

Lint, 682 unit tests and 32 browser cases passed with disposable profiles. These covered Journal controls, failed and delayed artwork, Hotswap, both manager portraits, independent bars, Damon, Story Tracker and Lavender Milk.

## Stage 07 results

We reproduced a long pause by changing just the composer's opacity with 100 messages on screen. Two CSS selectors watched inline styles through `:has()`. Disabling both in the test stopped unrelated writes from triggering widespread style recalculation. Document spacing now follows its own checkbox and the sampler selector updates Adaptive-P visibility directly. Memory, Quick Replies, prompt hints and assistant notes now target specific elements.

Changing chats updates the attachment controls and affected lorebook badges in place. The library still rebuilds when its contents or global settings change. The navigation rail reads both themed portraits before updating them. The expression, guidance and image prompt controls restore their default display without measuring hidden panels. Memory releases subscriptions even when there is no page content to animate out.

We repeated the Stage 06 trip from Beyond the Gates to the 800-message chapter and back with 100 messages mounted. We ran [Stage 06](https://github.com/OhLans/ChloLirium/commit/d0ef92ca2446ac3bc74dd1877441c43014065c14) and Stage 07 in both orders, with eight round trips per revision and viewport. Each desktop batch exercised all four combinations of the two retractable bars. Each compact batch repeated the same touch layout four times. Timing ends at the first uncovered frame. The last two columns show the longest interval between frame callbacks across both directions.

| Viewport | Median open 06 | Median open 07 | Median return 06 | Median return 07 | Longest gap 06 | Longest gap 07 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Desktop 1440 × 900 | 3,133 ms | 1,954 ms | 1,397 ms | 1,012 ms | 911 ms | 771 ms |
| Compact 390 × 844 | 2,845 ms | 1,749 ms | 1,323 ms | 924 ms | 942 ms | 535 ms |

All 1,103 Stage 07 cover samples contained the selected painting with full viewport coverage. The maximum measured crop or return offset was 0 px. Each opening retained the 68% card tint and the expected message blur of 12 px on desktop or 3 px on compact. These are synthetic headless Chromium measurements. The compact view emulates touch at a device pixel ratio of 3. Physical iPhone performance remains unmeasured.

In a separate Chromium trace we counted `UpdateLayoutTree` events lasting over 2.5 ms and touching more than 5,000 elements. From the open action until the return action, the four desktop bar combinations produced 19, 17, 16 and 21 events on Stage 06 and 1, 2, 3 and 3 on Stage 07. That is 73 down to 9 in total. Median cumulative time in all `UpdateLayoutTree` events per opening fell from 1,458 ms to 601 ms under tracing. Some remaining work coincides with the chat resize observer reading geometry to maintain scroll position. Use this as a comparison point for Stage 08.

Lint and 683 unit tests passed. Of 28 focused browser cases, 27 passed together. The alignment check reproduced the same failure on Stage 06 because it measured the full-width Journal. It passed on rerun after opening a real fixture chat before checking the drawer at desktop, intermediate and phone widths. The checks also covered both manager portraits, Hotswap, glass, chat attachments, group controls, Memory, Quick Replies, prompt editing and Adaptive-P.

## Stage 08 results

To try the prototype, open **User Settings → Chat & Messages → History & Editing** and turn on **Optimize long chats (experimental)**. It is off by default. Changes apply immediately and survive a reload. **Messages to load** still sets the initial page size. Zero loads the whole chapter.

The browser can skip layout and painting for distant messages using `content-visibility: auto`. Once a message has been drawn, the browser can reuse its measured height. We keep the newest six messages fully laid out to stabilise the live reply, its neighbours and the swipe controls. The browser decides how far beyond the viewport to work. A focused message stays active. The CSS requires support for both automatic content visibility and remembered intrinsic sizes.

Every loaded message keeps its DOM identity, markup and controls. This preserves access to the text for selection, Find and extensions. The number of nodes and the cost of constructing them still grow with history. The transcript, provider context, assistant inputs and saved files follow the existing paths.

Loading earlier replies and changing the switch use the first readable message to correct any residual movement after browser anchoring. With the switch enabled, `/chat-jump` goes directly to the target row because intermediate height estimates can move a fixed pixel destination. The regular mode retains smooth jumps.

### Measurements

We ran the [history fixture](../tests/performance/README.md#long-chat-rendering) twice per build and viewport, reversing the run order for the second pass. [Stage 07](https://github.com/OhLans/ChloLirium/commit/2bebea726ef15f7ade4c3de45a54b69d439251c3) used its default rendering. Stage 08 had the switch on. Both used Chromium 145.0.7632.6 and Node 24.24.0 with the same 800-message chapter and glass theme. Desktop was 1440 × 900 at 1×. Compact was a 390 × 844 touch viewport emulated at 3×.

Each row reports median time between animation frames across 48 upward scroll steps of 160 CSS pixels and 28 separate updates to the latest message preview. Lower is better. Active counts the message bodies Chromium reported as rendered at the end of the chat. Stage 07 rendered every loaded row. Stage 08 rendered six in this fixture. Shorter replies can put more messages on screen at once.

| Viewport | Loaded | Active 08 | Scroll 07 | Scroll 08 | Update 07 | Update 08 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Desktop | 100 | 6 | 47.5 ms | 28 ms | 69.5 ms | 50 ms |
| Desktop | 200 | 6 | 55 ms | 33 ms | 80 ms | 51 ms |
| Desktop | 400 | 6 | 121 ms | 34.5 ms | 137.5 ms | 72.5 ms |
| Desktop | 800 | 6 | 366.5 ms | 34 ms | 337.5 ms | 84 ms |
| Compact | 100 | 6 | 21 ms | 17 ms | 61.5 ms | 32 ms |
| Compact | 200 | 6 | 39 ms | 16.5 ms | 84 ms | 37 ms |
| Compact | 400 | 6 | 114.5 ms | 17 ms | 195 ms | 51.5 ms |
| Compact | 800 | 6 | 450 ms | 17 ms | 400 ms | 99 ms |

At 800 messages the longest observed scroll interval fell from 564 to 175 ms on desktop and from 574 to 88 ms in emulation. Slow frames remain. The desktop update median varied from 73 to 186 ms between the two optimized runs. Adding the final 400 messages still took 989–1,487 ms on desktop and 973–1,256 ms in emulation. Constructing the full history can still cause a visible pause.

In a separate desktop streaming run with 100 messages loaded, the saved reply matched all 6,168 characters across 80 synthetic chunks. The 95th percentile from chunk to frame was 62 ms. All 14 draft keystrokes registered during the reply and the reading position moved 0 px. The 32 ms streaming interval is unchanged.

### Behaviour checks

At both widths we loaded 100 messages from a 160-message chapter and read all 160 through Damon's chapter reader. We checked the reading position across a prepend and delayed image load, selection across four messages, repeated jumps, editing in the middle and swiping the last reply in both directions. The saved switch and a page size of zero survived reload and loaded all 110 messages in a group chat.

Chromium's scripted Find selected the correct offscreen text. It did not scroll in either mode in this headless test, so navigation was verified separately through `/chat-jump`. The browser's Ctrl+F toolbar and physical iPhone behaviour remain unverified.

Lint, 688 unit tests and 23 focused browser cases passed across the initial run and reruns. Three test servers exceeded their startup deadlines during parallel builds. Those cases passed with fewer workers. The interrupted stream test also failed on Stage 07 because it tried to open a missing chapter while switching was locked. The fixture now creates the destination and simulates the send lock releasing before a late chunk. The assertion checks the exact saved text in that chapter. Production switching rules are unchanged.

## Stage 09 · Streaming and reading position

The active turn collects the complete reply. Stream events, reasoning and the final save use the provider data. Only the preview queue chooses which intermediate versions reach the screen. It now coalesces updates on the browser frame clock. After a gap of at least 100 ms, two or more updates before one frame may show the first real snapshot, then the latest one on the following frame. This happens only for an extending reply when the first snapshot is less than 32 ms old. A slow frame, replacement or reduced motion skips that extra step. Finishing and stopping cancel scheduled previews and wait for any active paint. The preview queue can finish in a background tab without waiting for another frame.

As each new line wraps, the follower updates a single scroll target. The remaining distance shrinks exponentially over time. One slow frame could otherwise move almost an entire paragraph at once. Each step normally moves up to 24 px or one quarter of a larger gap. The viewport catches up immediately if needed to keep the unseen tail within a third of its height. Reduced motion and a frame delay of at least one second skip the remaining animation. The loop releases its frame request at rest. The previous scroll handler treated a gap of at least 5 px at the time of a scroll event as a request to stop. In a trace, the browser had already laid out another line when it delivered the event for a position the app had written. The new handler tracks that position and yields when the reader moves back. Returning to the bottom resumes following. The existing auto-scroll switch, reduced motion preferences and special layout positioning remain effective.

### Measurement

Use the [streaming and interaction fixtures](../tests/performance/README.md) with a fresh temporary profile on each run. These figures compare Stage 08 (`dfd54c8`) with Stage 09 on the same runner, using Chromium 145.0.7632.6 and Node 24.24.0. The regular fixture enqueues 80 pieces in the browser at a nominal 25 ms cadence. The table gives the nearest-rank p95 and the first marker time for each normal run, measured from enqueue to a frame that sees the corresponding marker. The reference target is under 125 ms.

| Viewport | Stage 08 p95 | Stage 09 p95 | First marker 08 | First marker 09 |
| --- | ---: | ---: | ---: | ---: |
| 1440 × 900 | 64 / 117 ms | 186 / 136 ms | 120 / 89 ms | 145 / 104 ms |
| 390 × 844, 3× touch emulation | 89 / 62 ms | 107 / 126 ms | 112 / 68 ms | 115 / 102 ms |

Stage 08 met the reference target in all four runs. Stage 09 missed it in both desktop runs. It met the target on the first compact run and missed by 1 ms on the second. An occupied loopback port interrupted setup for the second compact trial. Its replacement used a fresh profile.

The two interactive runs on each build retained all 14 draft characters with zero measured movement of the earlier paragraph. Median input event to frame went from 6 to 15 ms on desktop and 5 to 9.5 ms in emulation. The slowest input took 37 and 57 ms on desktop, 48 and 42 ms in emulation. All standard and interactive runs saved all 6,168 characters exactly.

A separate diagnostic run on desktop added a MutationObserver to record the first DOM change containing each marker. Across 80 chunks, the p95 time from enqueue to that change was 63 ms on Stage 08 and 39 ms on Stage 09. The corresponding frame samples were 193 and 153 ms. This additional pair differs from the regular runs and demonstrates variability. A DOM change can also occur after the sampler has run for that frame. Neither clock measures physical display time. Keep the standard target open.

### Independent replays

The independent producer uses a different clock. Each pair below shows Stage 08 → Stage 09. First is the time from the first browser stream event to a frame containing the marker. The update count records distinct sampled text changes. Gap is the p95 interval between such changes. Finish runs from the last browser event through generation completion and includes the producer's trailing wait. Layout and style are Chromium totals. All times are milliseconds. The last column measures the remaining distance to the bottom 350 ms after generation. Both builds had auto-scroll enabled and no simulated user movement in these replays.

| Viewport | Mode | Rows | First | Updates | Gap | Finish | Layout | Style | Gap to bottom (px) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Desktop | steady | 100 | 55 → 61 | 22 → 19 | 113 → 239 | 229 → 315 | 34 → 31 | 1539 → 2044 | 2656 → 55 |
| Desktop | steady | 20 | 30 → 42 | 23 → 30 | 168 → 108 | 258 → 299 | 45 → 36 | 1060 → 1067 | 2310 → 3 |
| Desktop | steady | 20 | 23 → 35 | 25 → 31 | 191 → 160 | 347 → 298 | 26 → 35 | 924 → 1084 | 2310 → 40 |
| Desktop | steady | 100 | 159 → 55 | 13 → 15 | 245 → 256 | 519 → 406 | 38 → 78 | 2306 → 1824 | 175 → 55 |
| Desktop | burst | 100 | 89 → 64 | 38 → 33 | 339 → 456 | 557 → 597 | 60 → 43 | 3418 → 2187 | 1709 → 0 |
| Compact | steady | 100 | 53 → 63 | 34 → 23 | 88 → 179 | 204 → 516 | 35 → 37 | 1654 → 1951 | 4540 → 0 |
| Compact | steady | 20 | 59 → 38 | 36 → 24 | 128 → 273 | 323 → 406 | 50 → 52 | 1428 → 2090 | 3708 → 16 |
| Compact | steady | 20 | 40 → 34 | 37 → 36 | 139 → 146 | 322 → 303 | 34 → 37 | 1200 → 1549 | 3754 → 4 |
| Compact | steady | 100 | 49 → 105 | 23 → 22 | 155 → 133 | 332 → 389 | 36 → 32 | 1597 → 2199 | 3322 → 18 |
| Compact | burst | 100 | 49 → 59 | 40 → 39 | 327 → 352 | 544 → 529 | 52 → 61 | 2344 → 2667 | 2982 → 0 |
| Desktop | prose | 100 | 11 → 24 | 74 → 75 | 189 → 239 | 326 → 430 | 133 → 137 | 1313 → 1239 | 345 → 0 |

In the ten fast Markdown replays, Stage 08 was 175–4,540 px short of the end at the cutoff. Stage 09 was 0–55 px short. The older build spent less time moving the viewport when it stopped following. Comparing step sizes across these runs would therefore be misleading. The burst replay on desktop had a p95 gap of 456 ms, including the producer's deliberate gaps. Even the steady producer could show several lines at once when the browser fell behind. A separate Chromium trace showed style recalculation across roughly 1,900 elements when inserting formatted content. Appending text to an existing text node was much cheaper in a separate probe. These measurements do not identify a single CSS selector responsible for every delay.

To check whether automatic scrolling had stopped or was still catching up, a second set of Stage 09 replays measured again one second later whenever at least 5 px remained. Three of ten were already at the bottom at 350 ms. The seven others had 10–105 px remaining and were at 0 px when checked again. All ten saved the complete source. These follow-up readings are separate from the timing comparison above.

The desktop prose test sends short pieces at 115 ms intervals and interrupts them with a 1.2 s pause followed by a burst. In an intermediate build the elapsed-time calculation allowed a 128 px jump in one frame. After bounding the step, the largest observed jump in the same fixture was 35 px and the p95 step was 24 px. Both of these builds followed to the end. Stage 08 stopped 345 px short, so its steps are excluded from this comparison. The pause in delivery remained visible. The final build showed the first marker in 24 ms versus 11 ms on Stage 08. The p95 gap between text changes increased from 189 to 239 ms. The smaller movements came with longer waits between some text updates. A frame sample cannot time the physical display or say how long a model spent producing a chunk.

### Behaviour checks

A separate desktop run with Stage 08 viewport rendering switched on saved the entire reply. All 14 draft characters arrived during the stream with zero reading drift. The p95 time from enqueue to frame was 72 ms in this interactive run. The ordinary and independent comparisons above use the default rendering setting.

Lint and 706 unit tests passed. Seven focused browser cases covered handoff to the reader mid-scroll at both widths, resuming at the bottom, reduced motion, busy and cancelled previews, stable markup, reasoning, Stop, interrupted streams, late writes, scene replies, continuation and swipes. All tests used disposable data and synthetic delivery. A physical phone and a live provider remain unverified.

## Work sequence and acceptance checks

| Stage | Work | Evidence needed to proceed |
| --- | --- | --- |
| 01 · Complete | Audit and baseline | Repeated measurements, source paths and exceptions recorded. Lint and 679 unit tests passed. 22 of 23 selected browser cases passed. Stage 02 corrected the Composer Glass test setup. |
| 02 · Complete | Startup and viewport | Repaired both benchmarks. Verified opening coverage, setup focus, saved artwork, chat restoration, rotation, reduced motion and keyboard simulation. Kept Damon and tracker subscriptions active. |
| 03 · Complete | Open the requested chat once | Verified a single read and activation for character and group chapters, assigned portraits, missing files, superseded replies, ordered saves and draft recovery. Profiled the remaining style work. |
| 04 · Complete | Home and chat handoff | Checked the crop, camera, lighting and first and last covered frames in both directions. Verified independent bars, return to the same painting and recovery from slow or failed images. |
| 05 · Complete | Shared glass | Checked menu, chat, bar and widget overrides, solid colors, blur controls and live changes to reduced transparency. |
| 06 · Complete | Motion | Tested frame scheduling, drag and resize, live motion preferences, hidden tabs, Hotswap and independent bars. |
| 07 · Complete | Component cleanup | Scoped style updates, kept lorebook rows across chat changes and reduced hidden panel measurements. Preserved extension events and saved keys. |
| 08 · Complete | Bounded chat rendering prototype | Compared 100 through 800 loaded messages with viewport rendering enabled. Covered anchoring, selection, Find, edits, swipes, jumps, media, complete history and assistant reads. |
| 09 · Complete | Streaming | Replayed steady and interrupted deliveries. Checked automatic scrolling, manual reading, Markdown, reasoning, Stop, disconnect, late writes and complete saves. The latency target remains open. |
| 10 · Next | Storage and indexes | Compare warm and cold reads, invalidation and recovery before any storage change. Preserve import and export formats. |
| 11 · Optional | Graphics foundation | Compare one isolated WebGL layer against 2D. Verify context-loss recovery and fallback. |
| 12 · Optional | Eternal Library prototype | Compare the mirror and butterfly scene for input latency and frame pacing. |
| 13 · Optional | Atmospheric effects | Check motion preferences, sustained cost and background suspension before wider use. |
| 14 · Optional | Graphics controls | Verify persistence, accessible quality controls and a device-specific off switch. |

Performance work should stay reversible by stage. Keep timing logs, traces and profiles outside this repository. Repeat physical-device and real-provider checks before claiming device performance.
