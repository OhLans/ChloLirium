# Native ChloLirium interface

Moonlit Echoes, Courtyard's Navigator and character panels, the Persona drawer, Identity
Switch, Chat Completion Tabs, Emoji Picker and Quick Persona are integrated
into core startup. Their source lives in `public/scripts/chlolirium/`, outside
the extension directories. They have no extension manifests, registration,
loader enable flags or entries in extension management.

`public/script.js` calls `initChloLirium()` after settings load, whether or not
extensions are enabled in the server configuration. Startup explicitly calls
each feature's initializer once. The core page owns the composer buttons and
native setting locations. Persona's view mounts from `public/scripts/chlolirium/personas/`
before settings, locale and extension bindings. `public/design/chlolirium-interface.css`
loads the shared interface styles and each feature's local styles. See the
[ownership map](../../docs/architecture.md).

The native Quick Replies drawer, editor and command engine share `public/scripts/chlolirium/quick-replies/`. Saved sets remain in each profile’s `QuickReplies/` folder.

## ChatGPT for Damon and Memory

To try [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source),
open ChloLirium on the same computer that runs the server, using
`127.0.0.1` or `localhost`. This preview works with a local browser connection.
Access through a LAN address or reverse proxy is unavailable.

1. Open a character chat and go to **Damon → Connections** using the moon.
2. Select **Continue with ChatGPT**. Review the permissions in the OpenAI tab.
   Return to ChloLirium after signing in. No API key is required.
3. Choose an eligible model. **Test connection** sends a short fixed sample
   without your conversation or story. It uses your ChatGPT allowance or credits.
4. Choose **Use for this chat** to route Damon’s questions to that model.
   Click its name in the gallery to change it. Select a saved profile or
   **Current chat connection** to switch away from ChatGPT.

**In use for this chat** confirms your selection. The gallery shows the current
choice for your next question. Each new answer shows the connection and the
model reported by the provider. **Requested** means the provider did not
identify the responding model. Older replies show **Model not recorded**.

Refresh any older tabs once after updating. If a second tab changes this
chat’s choice or conversation, the next send pauses and keeps your draft.
Check the updated model and conversation before sending again.

By default, Damon includes the current character and persona descriptions
with each question. Turn off **Include character and persona descriptions**
under **Damon → Context** to omit these fields in this chat. The setting
applies to both the ChatGPT plan and saved profiles. It leaves earlier answers
intact. **Sources** lists which descriptions and chapter excerpts were supplied.

For a chapter recap, the Assistant reads the chapter in full. Focused questions
can use a sample of passages from both speakers when available. It keeps current profile facts separate from
earlier events. Ask for a detailed review if you want more than a brief recap.

**Use for this chat** applies only to Damon. To use a connected account for
Memory, open **Memory settings → Memory model**, choose a ChatGPT model and
select **Save settings**. Opening the list keeps your existing choice.
Group chats use **Story Memory → Summary settings → Memory model**.

In a character chat, **Task models** lets you override the shared choice for
summaries (including consolidation and review) and flashbacks. These settings
carry over to the next chapter. Changes leave Damon’s connection alone. Choose **Use default** to clear an individual task override.

Tasks routed to ChatGPT, including automatic jobs, send the relevant story
text, instructions and references to OpenAI using your allowance or credits.
The summary input warning and reminder schedule still apply. The plan does
not accept the response token limit. A failed request stops without sending
the content to another provider. Roleplay, Story Tracker and embedding
connections stay separate. Use **Manage usage** to check your limits.

When Damon uses ChatGPT, OpenAI receives the question, recent story text,
relevant passages, recent Assistant exchanges, selected Lorebook excerpts,
enabled descriptions and details such as chapter names and the summary schedule.
Your ChatGPT conversation history and saved memories stay separate.
The Assistant still presents proposed changes for review.

**Sign out** ends the selected account's session across chats on this installation.
Tasks using it will need a new sign-in or an explicit change of model.
To review or revoke access, open [ChatGPT usage settings](https://chatgpt.com/settings/usage).
Keep the server's data directory private. The local credential files under
`.chatgpt/` contain secrets and sit outside downloadable user profiles.

## Story Memory

Open **Memory → Story Memory** and choose the **Destination Lorebook**.
All three tabs use this book. Link it to the chat if you want World Info to
use its active entries in replies. Choose a shared model under
**Memory settings → Memory model** or, in group chats, **Summary settings**.

### Summarize

Use **Mark summary start** and **Mark summary end** on the first and last
messages. Choose **Create summary** to draft an individual summary for review.
Story Memory also recognizes existing MemoryBooks markers and book selections.

- In **Summary settings**, choose **Manual**, **Remind me** (default) or
  **Automatic**. Save changes with **Save settings**. The default
  `[000] - {{title}}` produces **001 - Title**. Custom formats can include
  `{{title}}` and `[0]`, `[00]` or `[000]`. Hiding the number preserves the
  sequence. Existing titles stay as saved.
- **Summary prompt** controls manual and automatic summaries. Choose **New**
  to make an editable copy of the selected prompt. Custom prompts belong to
  Story Memory and leave third-party prompt files untouched.
- **Summary context** saves your choices automatically for this chat.
  **Previous summaries** includes the latest five individual summaries by
  default. You can choose up to seven. The writer receives their full text
  from this Lorebook, including inactive entries. Choose **Off** to
  skip them. Current-chat summaries must end before the selected messages.
  The chat recall budget has no effect on these summaries.

**Include relevant memories automatically** is off by default. It adds up
to three related summaries from the same Lorebook. Memory checks the source
messages in this chat or linked chapters to exclude changed swipes. Meaning
search uses the configured embedding provider. Group chats use earlier
summaries from the same group.

Use **Additional references** for specific entries from any Lorebook, such
as character profiles, rules or arc summaries. Existing MemoryBooks context
selections apply until you change them. The writer receives previous summaries
first and skips duplicate text in references and matches. **Summary context used**
shows the titles included in a draft or saved summary. These selections leave
chat activation and consolidation unchanged. Your model's context window applies.

#### Timing and review

**Remind me** offers **Review** when 25 story messages are available after
the last saved summary. Your messages and replies each count once. Swipes
only change the selected text. System messages, empty messages and unchanged
carryovers from the previous chat are skipped. **Later** keeps the same batch
available for a future reminder. **Review** opens **Message range** with
the first and last message numbers and a preview. Adjust either number
before choosing **Create summary**. Only **Save Memory** saves this draft.

**Manual** uses your selection without a reminder. **Automatic** saves
complete batches as inactive drafts. Turn off Automatic Memories in the
original MemoryBooks extension before using Automatic here. Existing
automatic message schedules keep their interval. Old token schedules
switch to review at 25 messages. Choose a destination book for your story.

#### Token warning

The **Token warning threshold** defaults to 25,000 input tokens. Memory
estimates the assembled request with the chat tokenizer, including the
summary instructions, selected messages and references. Counts may differ
from your provider. **Adjust selection** returns to the message range.
**Generate anyway** sends that request in full once. An oversized
automatic draft waits for review. The model's context limit still applies.

The **Response token limit** defaults to 4,096 output tokens. Your summary
prompt controls the desired length. The previous automatic length target
and token milestones no longer apply.

To keep an inaccurate older summary out of automatic context, open it in
**Browse**, check **Exclude from automatic summary context** and save.
This skips the entry in both previous summaries and relevant matches.
You can still select it explicitly in Additional references. Consolidation
reminders and Lorebook activation are independent.

### Consolidate

Choose the level to create. A **Chapter** here is a Lorebook summary.
Use **Start next chapter** in the Library to move to a new chat.

| Create | Default group | Notify when ready |
| --- | --- | --- |
| Arc | 3 summaries | Yes |
| Chapter | 3 arcs | Yes |
| Book | 5 chapters | Yes |
| Legend | 3 books | No |
| Series | 3 legends | No |
| Epic | 3 series | No |

Change each group size and **Notify** preference under **Consolidation
settings**. Expand **Advanced levels** for Legend, Series and Epic.
This tab has its own response token limit. Choose **Save settings** to
apply these preferences across chats. Under **Consolidation prompt**, use
**Apply to** to set a shared default or a specific level's prompt.
`{{stmbchildtier}}` and `{{stmbtier}}` refer to the source and target levels.

**Select next** picks the earliest complete group of unused entries with
text. Imported MemoryBooks entries default to **Manual only** because the
finished arcs or chapters may already live in another Lorebook. To change
this for an entry, open it in **Browse**, change **Keep out of reminders
and Select next**, and save. Entries with a known parent in this book
stay linked to that parent. You can also choose any two or more eligible entries by hand. A
reminder's **Review** button opens the selection. **Later** dismisses the
reminder for that group. Neither action calls a model.

Choose **Create arc** (or the corresponding level) to review a draft.
The token estimate compares the included source text with the edited
draft. Actual chat usage depends on activation. When saving an active
summary, you can uncheck **Deactivate originals when saving** to leave
them active. An inactive draft preserves the original text and activation.
Saving a consolidation marks only included sources as used, even if the new
entry is inactive. Moving or removing that entry later leaves its sources
available for manual selection. Skipped entries stay available.

### Browse and review

Search by title, text or keyword and filter by level. Each level has its
own sequence, such as **[ARC 001] - Title**. Open an entry and expand
**Consolidation history** to follow its sources down to individual summaries
where links exist. **Close memory** returns to the list without applying edits.

For new or saved entries, use **Discuss summary → Revise draft** to request
a correction, or **Check continuity** for a separate review against available
sources. Saved corrections travel with the entry. Choose **Inactive**,
**Keywords (Normal)**, **Vectorized** or **Constant**, then **Save Memory**.
Keywords stay with the entry in every mode. **Usage receipts** shows
provider counts for memory calls separately from the chat reply.

## Flashbacks

Open **Memory → Flashbacks**, choose a dedicated **Flashback
Lorebook**, turn on **Recall relevant flashbacks** and choose **Save
settings**. Keep the book out of the regular active Lorebooks so that
existing keywords cannot trigger it separately. The entries themselves
must be enabled and non-constant. Pausing an entry in Flashbacks affects
only Memory. New flashbacks start with no activation keys.

Use **When to recall** to describe a specific situation, for example
“Someone asks why the blue tin was kept. Ordinary tea breaks don’t count.”
The Memory model compares recent turns with up to 72 candidates, ranked
locally for larger books. The selector receives titles, eras, cues and the
situation. The selector can return no match. Only selected flashback text
can reach the writing prompt. The default maximum is two per
reply, subject to the Memory budget. The default cooldown skips the same
entry for the next four user messages. Swipes replace the selection for
that turn. **Recently recalled** shows entries included in recent prompts.

**Suggest from chapter** sends up to six excerpts from one saved linked
chapter to the Memory model when requested. An optional focus searches
for words in that chapter. Review the cited passage and edit the draft
before choosing **Save flashback**. Existing chapters and summaries stay
unchanged. Linking a chapter does not add its contents to the flashback
book. Automatic recall can still retrieve chapter passages separately.

## Story Tracker

Open **Wand → Story Tracker** in a solo chat. Import a timeline JSON or
start from an in-story date. Pick a **Tracking connection** and enable
**Update after each reply**. The tracker reads the new prose in the
background. It keeps unconfirmed or remembered dates from changing the clock
and rechecks edits or swipes since tracking began in this chat. Changing
chapters does not advance the story time. In the new chat, choose the
earlier timeline and **Continue in this chat**.

On desktop, drag the clock widget or use the handle's arrow keys. Collapse
it to the story date. On phones, **Chat controls → Tracker** opens the same
timeline and character views inside the header. Scroll within the tracker
to read longer timelines or see all the relationship meters. Tap the chat
to return to reading. Automatic tracking continues while the tray is closed.
You can adjust the colors and glass under **Interface → Story Tracker**.

## Recall

Open **Memory → Recall** in a chat with one character. Search all saved chats
for that character, or just the chats linked to your current story. Results
show the original passage, the chat, and the speaker. **View full message**
opens the complete turn. **Use in next reply** or **Use full message** attaches
one reference to one reply in the current chat. In Recall, you can remove a
queued reference or see the last references included in a reply.

**Words and phrases** works locally. **Words and meaning** adds semantic
matches using the local model, OpenAI, or OpenRouter selected in
**Memory settings → Automatic recall**. With an online provider the search sends it the cue and any
passages that still need embeddings. Recall keeps the resulting vectors
in its own index. Unchanged passages reuse their vectors. You don’t need
to export anything to Data Bank.

### Linked chapter index

In **Memory settings → Linked chapters**, select earlier chats in this
timeline. Under **Automatic recall**, choose **Keywords and meaning**.
Enable **Use local Qdrant for meaning search** to store vectors in Qdrant.
Save settings to start indexing the linked chats in the background.

**Memory → Library → Chapters** and **Memory settings → Linked chapters**
show how many saved links are indexed. The current chat is excluded.
Opening the list checks coverage without requesting embeddings.

- **Indexed** means the saved passages match the local cache for the selected
  model. With Qdrant enabled, the count for the current batch must also match.
- **Indexing…** means preparation is in progress. The list updates automatically.
- **Needs attention** gives a reason. Check moved or replaced chats under
  **Linked chapters**. If Qdrant is offline, Recall can still use local vectors.

Use **Refresh index** to retry after starting Qdrant or changing a chapter.
It reuses unchanged vectors. Online embedding providers may charge for
missing or changed passages. Keyword search remains available while the
index is being prepared.

Recall does not create, revise, or activate Story Memory summaries.
An excerpt is labeled as a quote from a past chat, so it can provide
context for a recollection without being treated as an event happening now.

## Edit with instructions

Open **Wand → Edit with instructions** in a chat with one character, or
choose it in a message’s actions. If you highlighted text in one message,
the editor starts with that passage. If the formatting makes it ambiguous,
select the passage again in the original text shown in the drawer.

Enter what should change, choose **Highlighted text**, **Messages** (one
number or a list or range), or **Entire chat**, and choose **Suggest edits**.
The wand remembers your last choice of **Messages** or **Entire chat**.
Opening from a message or highlight starts there. **Entire chat** defaults
to the character’s replies and remembers your **Whose messages?** choice.
The selection count includes story messages hidden from normal replies.
Reviewing or editing them does not unhide them. System notices and tool
messages are excluded.
The agent sees the editable text and nearby dialogue for context. It proposes exact
replacements and can flag lines it couldn’t resolve. Choose the current
connection or any supported saved Chat Completion profile under **Editing
connection**. The editor uses **Max Response Length** and the generation
parameters from the chosen profile’s preset, with current **Parameters** as
the default. It always sends its own editing instructions.

The editor reviews up to two batches at once and shows the suggestions in
message order. The results show how many messages and batches were reviewed,
even when the model finds no changes. If a request fails, an already running
batch can finish before the review pauses. **Continue review** processes the
unfinished batches one at a time, keeping suggestions from completed batches.
If the model stops early or returns an unreadable answer, the editor splits
just that batch.
You can skip a batch that still fails and keep reviewing.

Select the changes you want and choose **Save changes**. Use **Select all**
beside it to select every suggestion, including ones below **Show more changes**.
The open chat updates
immediately, and each edit affects only the version of the reply you reviewed.
With chat backups enabled, the server backs up the previous version before
applying the changes. If a reviewed message changed in the meantime, reopen
the chat and review it again.

## Settings and controls

- ChloLirium's appearance is always active. Under **User Settings → Interface**,
  use **Theme & Colors** to choose, save or export a UI theme. A saved UI theme
  includes both standard and extended appearance values. Older Moonlit themes
  keep their appearance values; the retired `enabled` switch is dropped.
- **Theme & Colors → Navigation & portraits** includes Hotswap, favorites and the
  character switcher. On desktop, clear **Auto-hide navigator buttons** to keep
  both reveal buttons visible. Clear **Show bottom portraits when collapsed**
  to tuck the two portraits away with the left rail. The top portraits have
  their own controls.
- **Theme & Colors → Notifications & accessibility** controls notification
  position, sounds and reduced motion. **Interface effects** includes text
  scale, menu blur and animated thumbnails.
- **Advanced Appearance → CSS & Snippets** holds custom CSS, override CSS and
  the snippets manager.
- **Parameters → Advanced → Panel layout** holds the switch for separating
  Presets, Parameters and Prompts into tabs. Both layouts use the same fields.
- The persona selector and emoji button belong to the chat composer. The emoji
  picker opens beside the chat when it fits, or above the composer otherwise.
  It shows recent emoji immediately and stays open while typing and selecting
  multiple emojis. Close and Escape dismiss it.
- Theme & Colors → Backgrounds controls the top bar, left rail, and emoji
  picker tint and opacity. The left rail follows the top bar by default, and
  both navigation bars use Menu blur under Interface effects. The emoji
  picker keeps its own blur control and can follow the top bar's tint or use
  its own. UI themes preserve these choices. **No Blur Effect** turns off
  backdrop blur throughout the interface, including chat. To clear menus
  and bars while keeping chat blur, leave it off and set **Menu blur** to 0.

## Mobile Interface

Open **User Settings → Interface → Mobile Interface** below **Speaker Styles**.
You can set up the phone layout on a computer. On a phone, the **Mobile
Interface** shortcut in Chat Interface opens the same page. The phone layout
applies at widths up to 1000 CSS pixels.

- **General** controls scrollbars and swipe gestures. Swipe gestures are
  saved with your account.
- **Chat appearance** follows the desktop style by default. Turn off **Follow
  desktop style** to choose a phone style, including Muse, and surface.
  Turning it back on clears both phone choices. You can also adjust the
  default phone panel blur and put message details next to the name.
- **Message visibility** lets you hide token counts, message numbers, the
  menu and pencil, and past swipe counters independently. The latest reply
  keeps its usual swipe controls. **Chat controls → Visibility** shows the
  same switches. Tap **Reading** to hide all four temporarily. Tap it again
  to restore your previous choices. Changing a switch while Reading Mode is
  active exits the mode and keeps the combination you see.
- **Artwork** sets default Echo and Ripple portrait sizes and can hide the
  Echo illustration. Specific style and chat overrides still take priority.
- **Composer** adds space below the input. **Quick Replies** sets the row
  limit and places shortcuts above or below the input.

Use **Save** for theme changes. The standard mobile composer works with older
themes regardless of their compact input or tablet layout flags. Desktop input
spacing stays under **Chat Interface → Size & Spacing → Composer**.

## Chat appearance

Open the existing wand next to the message input and choose **Chat appearance**.
The drawer gives you **Chat Interface** and **Theme & Colors** using the same
controls as User Settings. Position, sizing and color changes preview in the chat.
Center and Right placement apply on desktop. Phone layouts fit the available
width. The chat window and composer have separate size and corner controls.
**Reset chat layout** centers the window, restores the active theme's width, and
resets the other dimensions and spacing. It keeps the current style and colors.

**Echo**, **Whisper** and **Ripple** each remember **Canvas** or **Cards**. In Cards,
each message keeps its own panel with the selected tint and blur, the wallpaper
shows in the gaps, and the composer has its own margin. The welcome panel keeps
the same layout regardless of the chat style or surface.
**Tide** groups paragraphs under a single speaker in a centered thread;
**Bubbles** puts the entire turn in one rounded bubble. Both leave the canvas off
and let long messages grow with the chat width.
**Document** uses the theme's Chat panel color, opacity and blur.

On Cards, **Message Details → Fade bottom edge** fades the card tint
in the bottom 12 pixels of the chat as you scroll. Text, portraits, controls
and panel blur stay unchanged. Air has no card tint. The option is hidden
when your system reduces transparency or your browser lacks scroll-driven
CSS animations.

**Hide avatars in this style** only affects the selected style. Echo's large
message illustrations remain when its small avatars are hidden. **Message
details & layout** controls the number badge and short token count next to the
sender. Echo places them above the sender's name. The alternative reply count
and swipe buttons are below the message.

## Native preset panel and generation settings

With tabs enabled, **AI Response Configuration** opens to a searchable list of
preset cards. Clicking a card applies it; **Edit** applies it if needed and opens
its prompt blocks. Changing a cover or moving a card leaves the current selection
alone. Drag or use Up/Down on a handle to reorder the library without changing the
sending order inside a preset.

**Preset tools** holds Import and Export, and each card has its own Delete button.
**Prompt tools** on the Prompts tab holds Save, Rename and Save as. The same toolbar
actions return to their classic positions when tabs are off. Parameter and prompt
fields stay in their own views in both layouts.

Selecting a Chat Completion preset applies its prompts and any generation settings
it supplies, such as temperature, context length, maximum reply length, streaming or
reasoning options. Omitted generation fields keep their current values, so a
prompt-only preset leaves those settings alone. The same rule applies to cards,
imports, the classic selector, `/preset` and character bindings. The active
connection profile still controls the provider, model, endpoint and credentials.

**Save** and **Save as** write the current prompts and generation settings. The
[preset serializer](../../public/scripts/chlolirium/presets/model.js) uses file keys
such as `temperature` for live settings such as `temp_openai`, and preserves explicit
`0` and `false` values. Export uses the stored preset, so it includes the generation
values already saved there. Saving a previously prompt-only preset can therefore
give it generation settings that apply the next time it is selected.

The Prompts tab shows the block list. Selecting a block opens the real native
edit/inspect form in the same column. Save block keeps it open and Close editor
returns to the previous list position. Switching away from
an unsaved block asks before discarding its form text. Find a block searches
names and contents, including collapsed groups. Add block opens the native
form and, on Save, inserts the enabled block after the previously selected
block (or at the end). The original prompt pool, insert, import/export and
reset controls remain under Available blocks & tools. Native roles, depth,
triggers, override controls, macro autocomplete and inspection are retained.

The default Editor layout view collects Instructions first and Context & structure
afterward. Native context markers, tag-only wrappers (including `{{trim}}`),
and standalone context macros belong to the second group. Planeswalker Identity,
character/protagonist wrappers and summary labels are recognized for display.
Settings macros and
text-bearing instructions retain their relative order in the first. Existing
`chlo_category` labels remain visible in row metadata. Each row shows its native
preset position or in-chat depth; the groups never change stored `prompt_order`,
macro evaluation, roles, injections or prompt assembly.
Visible block handles drag within and between editor groups; Up/Down keys on
a handle move it within its group. Show group controls exposes per-block group
selectors and up/down buttons. Search and layout controls occupy their own
full-width strip above the rows and scroll with the drawer content.
Dragging is disabled while a search is active so a
filtered list cannot accidentally change positions; clearing search restores it.
Sending order is the separate native sequence view, whose drag handler updates
the actual prompt_order. Disabling the tab layout restores native ordering and
dragging. Editor layout changes are isolated in
`chlo_preset.editor_layout` and travel with native Save preset, save-as, import
and export. They never modify native prompt_order or add prompt text.

Cards show existing raster/HTTP cover images instead of the book tile. Clicking
the tile lets the user upload, replace or remove a cover. Uploaded images are
resized to at most 384×384 and embedded as JPEG in `chlo_preset.cover`; they travel
with native saves, rename, save-as, export and backups. This saves the preset
file immediately, including current prompt edits when it is the active preset;
it never selects an inactive preset or changes the active generation parameters.
Cancel leaves the file unchanged. SVG uploads and active URL schemes are rejected.

Two original examples, **Chlo - Loom example** and **Chlo - Legacy example**, are
seeded through the normal content index on startup. Existing files are not
overwritten and the active preset is not switched. The source fixtures are in
`tests/fixtures/chlolirium`; tests compare the installed examples with actual
conversion results. Deleted examples stay deleted after later starts, as with
other bundled content.

The existing Import action also accepts JSON `.loom` files. `presets/import.js`
converts a limited Loom subset to native ST prompts: text blocks, categories,
enabled state, system/user/assistant roles, known ST content markers, ordered or
in-history placement, depth, generation triggers and portable prompt formatting.
Empty category headers remain presentation metadata; category content is kept
as a real prompt, because presets can use it to initialize variables. Imported
absolute blocks receive distinct native priorities to preserve interleaved roles.
Files that need dynamic repositioning around Chat History are rejected with an
explanation rather than silently changing visible order. Loom sampler overrides
are not mapped by this adapter, so converted prompt-only files retain the current
parameters. Connection profiles remain independent. This is not a complete Loom runtime: block-variable definitions/placement bindings,
append roles, radio categories, protected blocks, character-tag conditions,
custom request bodies, unknown markers and nonportable macros are rejected
before import writes or changes selection. The current supported macro subset
is explicit in the adapter. Legacy ST text fields and native prompt-manager
exports also import through this same action. Existing native extension data
is retained. No unsupported block is silently dropped.

For newly converted Loom presets (`chlo_preset.loom_compat: 1`), an isolated
resolver evaluates enabled prompts in native order. It supports identity/card
macros, comments, trim/noop/newline/space, inline and scoped setvar/setchatvar,
getvar/getchatvar, nested if/else with truthiness/negation, weighted random lists,
numeric random ranges and NdS dice. Local variables reset for each collection;
chat variables live in `chat_metadata.chlo_loom_variables` and use the normal
chat save. Disabled and untriggered blocks have no side effects. Unchosen
conditional branches are not evaluated. Native presets and ST's macro-engine
preference are unchanged. Group nudges resolve groupOthers without the user or
focused character. This subset does not support Loom expression conditions,
macro flags, JSON/iteration macros or other advanced services.

Portable regex rules are converted once into native preset-scoped scripts,
retaining sort order, disabled state, flags, targets, edit behavior and depths.
Identical root/embedded collections are not installed twice. Native permission
and Regex enable controls still apply. Converted scripts retain Loom's `none`
or `escaped` replacement semantics, including JS captures; captured chat prose
is never evaluated as a macro. Only persisted chat-variable and identity reads
are supported in escaped regex templates. Other modes/actions/scopes abort
import before any write. The native regex editor retains compatibility when
previewing and saving; unsupported Raw substitution and capture trimming are
disabled for converted rules. Ordinary native regex editing is unchanged.
The supplied Sola preset is used only for local QA;
the repository contains original neutral fixtures, not that preset's content.

The importer accepts portable Loom JSON, not database/API records. Format
reference: LumiVerse's portable `LoomPreset` / `PromptBlock` definitions
and ST marker map at commit
[`3ca135a`](https://github.com/prolix-oc/Lumiverse/tree/3ca135a20a31f4ba18c8e96b24724cd73ad7c8eb/frontend/src/lib/loom).
This fork uses its own small conversion adapter, not LumiVerse's runtime.

Historical storage keys are retained for compatibility; their names do not
imply extension loading:

| Feature | Preserved settings |
| --- | --- |
| Moonlit appearance | `extension_settings.SillyTavernMoonlitEchoesTheme`, all controls, named/active presets, raw CSS, original-avatar preference |
| Courtyard | `extension_settings.moonlitCourtyardSuit` and existing Navigator/browser view preferences |
| Identity | `extension_settings.identitySwitch`, with `charSwitch`/`charSwitchx` fallbacks; `showPersonaAvatar` defaults to true |
| Completion tabs | `extension_settings.ChatCompletionTabs`; the opening page defaults to Presets |
| Emoji | Imports existing Emoji Mart recents and retains the browser's skin tone preference |
| Quick Persona | Native persona, avatar, title and default-persona data |

## Updating an existing installation

`main` is the only update branch. On Windows, run `UpdateAndStart.bat` from the
existing ChloLirium folder. If the copy still tracks an old branch, follow the
[one-time switch instructions](../../docs/updating.txt). The update keeps your
chats, characters, personas, lorebooks, API profiles, themes and installed add-ons
in the existing profile.

The [integrated features registry](../../public/shared/compat/integrated-extensions.js)
excludes known standalone copies and obsolete bundles from extension loading.
Installed copies remain on disk. Migration clears retired bundle switches and the
old migration marker while keeping third-party checkbox choices and preferences such
as the completion tab layout. Native features start independently of the extension
loader.

The former `em-emoji-picker` positioning/color snippet no longer applies and
can be removed from custom CSS.

## Retained fixes and maintenance

- Portraits share size, crop, visible-circle geometry and vertical clearance in
  both toolbar layouts. Fractional character-only positioning and geometry
  animations remain removed. Narrow toolbar observers and native events
  replace Identity's polling interval.
- The native picker uses the local Emoji Mart catalog and prepares its search
  index when idle or on demand. It draws only the selected category's visible
  rows and a small buffer. Insertion respects the caret. Popover positioning
  handles transformed page roots and phone keyboards.
- Quick Persona retains asynchronous menu safeguards and native persona events.
  Identity discards stale asynchronous character portraits.
- Theme presets, color/alpha controls, checkbox CSS rules and avatar settings
  retain their original keys. Core live bindings replace the extension API
  global. Original authorship, licenses and translation files are retained.

Exact source revisions and the supplied Identity archive hash are recorded in
`builtin-sources.json`. Emoji Mart translations and `@emoji-mart/data` 1.2.1
are MIT-licensed. Courtyard's original MingCute assets retain Apache 2.0 attribution;
shared icons use the fork's Lucide mappings. No CDN or new package install is
required at runtime.

```sh
npm run lint
npm run test:unit --prefix tests -- --runInBand
npm exec --prefix tests -- playwright test --config tests/playwright.config.js ChloLiriumBuiltins.e2e.js ChloLiriumIcons.e2e.js --workers=1
node src/chlolirium/build-icons.mjs --check
```

Browser tests use isolated data and make no paid model requests. They cover
migration from unchecked bundles/originals, no duplicate loading, initialization
without the extension system, theme settings/presets, native setting locations,
portrait geometry/preferences, emoji behavior, persona/character selection,
API tabs and phone viewport bounds. Actual Windows and iPhone hardware remain
separate manual validation targets.
