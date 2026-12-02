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
before settings, locale and extension bindings; `public/design/chlolirium-interface.css` owns shared
styles. Theme styles remain switchable with the appearance setting.

The native Quick Replies drawer, editor and command engine share `public/scripts/chlolirium/quick-replies/`. Saved sets remain in each profile’s `QuickReplies/` folder.

## Settings and controls

- **User Settings → Moonlit Echoes Theme** holds all 59 appearance controls,
  named presets, custom CSS, theme enable switch and original-image preference.
  The existing sidebar shortcut and popout remain available. A Customize
  Moonlit appearance shortcut beside UI Theme opens the same controls.
- **User Settings → Navigation portraits** holds character/persona visibility
  and character-switcher favorite/count preferences.
- **Parameters → Panel layout** holds the existing switch for separating the
  collection, parameters and prompts into pages. Changing API and presets uses
  native events, with no polling timer.
- The persona selector and emoji button belong to the chat composer. The emoji
  picker opens beside the chat when it fits, or above the composer otherwise.
  It shows recent emoji immediately and stays open while typing and selecting
  multiple emojis. Close and Escape dismiss it.
- Theme & Colors → Backgrounds controls the top bar, left rail, and emoji
  picker tint and opacity. The left rail follows the top bar by default, and
  both navigation bars use Menu blur under Layout & Background. The emoji
  picker keeps its own blur control and can follow the top bar's tint or use
  its own. UI themes preserve these choices. No Blur Effect turns off all
  backdrop blur.

## Native preset panel and generation settings

With the tab layout enabled, AI Configuration stays in the native SillyTavern
drawer. Its position, width and height follow the native layout, and opening
it does not resize or hide the chat. The title, pin and close button sit above
the tabs. Library, Parameters and Prompts each use a single column and the
same drawer scroll area. Theme colors, API profiles and all native parameter
nodes are retained.
The opening page is a searchable vertical preset list with cover cards.
Clicking a card activates the preset through the native select; Edit opens its blocks.
The active preset stays visible in the list. Cover, edit, delete and drag actions do not
select the card. Drag or use Up/Down on a handle to reorder the library without changing
the native select indices or the order of blocks inside a preset.
Parameters is another page in the workspace. Loading a preset applies
the generation settings it actually contains. Prompt-only presets leave those
settings current; missing fields never require manual reconfiguration.

Import, Export and Delete are on the collection page, with the active preset
named beneath them. Save, Rename and Save as are below the open preset's name
on the Prompts page. The duplicate native toolbar is replaced while this layout
is active. These are the actual native control nodes, moved with their IDs and
handlers intact; disabling the layout restores their original positions.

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

Native chat-completion preset selection applies supplied context, response
length, sampler, streaming, reasoning/tool and prompt settings through ST's
existing field map and input handlers. This covers imports, cards, the native
selector, `/preset` and character bindings. Fields omitted by a preset remain
current. `presets/model.js` normalizes live aliases such as `temp_openai` back
to `temperature` when saving, including Save as, rename and cover changes;
stored presets already using canonical keys are preserved too. Save/export
therefore retain generation settings, including zero and false values.
API, model, endpoint and credentials stay with the active connection profile.
Existing prompt-only presets remain valid; previously discarded parameter
values require the original file to be reimported. Text-completion behavior
is unchanged.

Saving a prompt preset writes prompt fields only. Existing legacy files remain
in place and their embedded generation values are ignored when selecting them;
they are replaced with prompt-only data when explicitly saved. Native legacy
prompt migrations may still rewrite the migrated preset as before. Export a
copy before saving if the original combined parameter values are needed in
another frontend. The obsolete bind-preset-to-connection switch is hidden;
the setting key and node remain for older integrations.

The original tab manager places the live parameter controls in their page.
Native theme colors remain live. Advanced message formatting remains prompt
content and uses its existing native controls.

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

Run `UpdateAndStart.bat` on this fork's `staging` branch and hard-refresh the
browser. Chats, characters, personas, lorebooks, API profiles, theme files and
standalone extension folders are not relocated or deleted.

`legacy-extensions.js` excludes known standalone copies and stale `chlo-*`
bundles before scripts, styles or update checks can run. This prevents duplicate
implementations; original standalone files remain available as backups. The
six obsolete bundle manifests and tracked extension files are removed by Git.

Unchecked standalone-extension boxes do not disable native features. Migration
removes only obsolete `chlo-*` disabled flags and the previous bundle migration
marker. It preserves original third-party checkbox choices and feature-level
preferences, including a deliberately disabled Moonlit theme or completion
tabs. Old standalone folders may be removed after verifying the native UI.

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
