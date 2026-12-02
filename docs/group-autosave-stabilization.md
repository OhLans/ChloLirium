# Group settings autosave

Changing two group names within one typing pause used to save only the second. A library refresh could also replace an unsaved name, and a late edit could recreate a group after deletion. The fixes apply to settings on an existing group, including its name, members and reply strategy. A new, never-saved group is still a draft in the builder.

| Situation | What to expect |
| --- | --- |
| Edit group A, then group B without pausing | Each group saves separately. A slow earlier write for one group finishes before its newest edit; it does not hold up the other group. |
| Refresh the library or reload the page immediately after typing | In-flight list reads cannot roll the group back. On reload in the same tab and account, the app restores the unsaved fields against the latest file. If browser storage is unavailable, the app requests the browser's usual warning before leaving with unsaved edits. |
| A request fails | The drawer keeps the edit visible and offers **Retry save**. A failed request does not trigger a refresh as though it had succeeded. If another tab deleted the group, the app clears the obsolete draft and refreshes the list. The `/member-add` command returns a name only once the addition is saved. Recovery is scoped to the tab; it is not a backup after closing the tab. |
| The saved file changed in another tab | Changes to different fields are combined. For competing changes to a field, the drawer offers **Save my changes** or **Use saved settings**. The first preserves unrelated saved fields; the second discards this group's pending changes. |
| A group is deleted while a write is pending | The app waits for an already-sent edit and cancels unsent ones when deletion succeeds. A stale edit reaching the server afterward returns 404. If deletion fails, pending edits resume. |

## Ownership and compatibility

- `public/scripts/group-chats.js` normalizes old group formats, connects edits and refreshes to the queue, and reports outcomes. Markup, actions and styling for the retry notice belong to the existing native group drawer.
- `public/scripts/util/group-autosave.js` orders writes per group, records which fields changed, protects in-flight reads and resolves conflicts. `group-save-recovery.js` journals pending fields in account-scoped session storage when needed. Group settings, not full conversations, enter the recovery journal.
- `src/storage/group-definitions.js` checks the current file revision and writes the replacement atomically. `src/endpoints/groups.js` owns the HTTP contract. The native list opts into revisions with `X-Group-Revisions: 1`; ordinary list requests still return the original array. Existing clients may still edit an existing group without a revision. Only the creation route creates a new group. No group, transcript or profile migration is required.
- Group chat generation, including **Scene reply**, still uses its existing path. The unit tests control outstanding reads, writes and deletes; the browser tests use the real API and verify the resulting group files rather than relying only on the visible name.

## Verification on the review branch

All 502 unit checks passed across 31 suites. The broader browser run passed 75 scenarios covering built-ins, icons and macro slash commands. After extending the member-command failure check, all eight targeted group and scene scenarios passed again. Production lint passed; test lint reported the two existing macro-test warnings and no errors.

On the final code, the synthetic library contained 100 fixture characters, 120 personas, 100 lorebooks and an 800-message chat. Each normal run streamed 80 chunks while 20 uncached portraits loaded. A second run per viewport scrolled back and typed while streaming. All four saved replies matched all 6,168 delivered characters on disk.

| Chromium viewport | Normal stream: chunk to visible frame, p95 | Draft keys received during stream | Largest change in reading position | Slowest input event to next browser frame |
| --- | ---: | ---: | ---: | ---: |
| Desktop · 1440 × 900 | 73 ms | 14 of 14 | 0 CSS px | 35 ms |
| Phone emulation · 390 × 844 | 96 ms | 14 of 14 | 0 CSS px | 37 ms |

These are individual local runs using a synthetic provider, not a before/after speed comparison. Input was sent through Chromium; physical keyboards, touch scrolling, Safari and provider network latency are outside the measurement. Run the same [fixture](../tests/performance/README.md) with the documented flags to repeat it.

## Remaining device and provider check

On a physical phone and a desktop browser, use a test chat with a long history and the provider you normally use. Start a long reply, scroll up to an identifiable line, and type one sentence without sending it. Check that the line stays in view, the draft remains intact, and the final paragraph survives reopening the chat. Record the device, browser, provider/model, and the step where any pause or jump occurs. The chat text and API key are not needed. See the [fixture instructions](../tests/performance/README.md) for what the automated checks can measure separately.
