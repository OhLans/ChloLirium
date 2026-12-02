# Group builder and member picker

The group drawer, reply settings and member picker now have a permanent home in `public/scripts/chlolirium/groups/`. The sidebar still opens from the right. Creating a group still defaults to Natural order; existing groups keep their saved strategy. For a single ensemble response, open **Reply settings → Group reply strategy → Scene reply** with a Chat Completion connection.

## Behavior verified

| Workflow | Previous behavior | Current behavior |
| --- | --- | --- |
| Mute someone with the floating roster open | Only the clicked row changed. The other roster still showed an unmuted member and could show an Add action. | Both rosters reflect the same saved cast. Paging back to a member shows their current mute state. Reordering works from either roster. |
| Run a member command while a different group draft is open | Commands simulated clicks on rendered rows. If the member was outside the current page, commands temporarily enlarged the page; with a separate draft open the actual cast could remain unchanged. | Commands identify the active chat's group and the member's avatar filename. Adding, removing, moving or muting a member does not open the drawer or change its page size. Draft name and selected members are independent. |
| Set join fields before saving a group | Selecting a joined-card mode in a new draft did not reveal its prefix and suffix. | The fields follow the selected strategy immediately. Switching to Scene reply hides them; switching back retains the draft values. |
| Use the floating roster with a keyboard or mouse | Several actions were clickable divs. The floating view was copied from the drawer into a repurposed portrait window. | Member actions are buttons. The window opens with focus on Close; Escape or Close returns focus to its opener while the drawer is visible. Clicking in the floating roster no longer dismisses its open drawer. |

## Where to make the next change

- **Markup and layout:** `drawer.html` owns the real form, member row and floating-window template. `view.js` mounts the form before handlers bind and manages the window. `style.css` owns their styles; the previous stylesheet URL forwards here for themes that import it.
- **Rendering:** `members.js` uses each entity's existing character ID and renders the current page into a fragment. Each roster owns its page; only preferences such as page size are shared. Names and avatar filenames remain data, never HTML or selectors.
- **Behavior:** `public/scripts/group-chats.js` owns the draft, saved groups, cast mutations, public events and generation. Slash commands call the same roster operation as the buttons. The shell still owns the stable `#rm_group_chats_block` host and the Character library's separate group-entry template.
- **Compatibility:** Existing control IDs, row actions, extension-facing selectors, per-account pagination preferences, group files and chat transcripts keep their formats. Removing a member also removes their mute flag, so re-adding them starts unmuted.

## What the tests cover

The desktop and 390-pixel browser checks use disposable profiles. They create real characters and groups, search and select members, exercise two visible rosters, change reply settings, preview a member without switching chats, and read saved group membership after slash commands run with a separate draft open. A separate scene test uses an emulated Chat Completion endpoint to verify one request and one saved cast-wide reply, including muted-cast exclusion, Continue, swipes and regeneration.

The boundary test in `tests/architecture.test.js` checks that the shell and group view do not both define the same control IDs. No live provider, personal chat, physical phone or production deployment is part of these checks. This round does not claim a measured improvement to overall chat speed.
