# Preset editor and provider forms

Review base: `4bece6332` (the Character editor round). There is no settings or preset file migration.

## What was reproducible

1. Open **AI Response Configuration → Presets → Preset tools** and focus **Export**.
2. Trigger the same layout refresh used by preset changes and startup. On the base revision the action was detached and keyboard focus fell back to the page. Three consecutive refreshes reproduced it in the browser fixture.
3. On the migrated view, the action keeps focus. Switching tabs changes visibility and scrolls only this drawer. Editing a prompt in classic mode and reopening it in tabs uses the same text field and saved content.

The provider fixture also saves a proxy named `Workshop "A"`, reloads the app, and deletes that exact entry. Deletion now matches the saved option's value directly, so punctuation in a display name cannot change which option is removed.

## Make the next edit here

| If changing… | Edit… | Preserve… |
| --- | --- | --- |
| Preset library, toolbar and prompt tools | `public/scripts/chlolirium/presets/drawer.html`, `index.js`, `actions.js` | Clicking a card applies it; **Edit** opens its prompt list. The original picker and import/export actions use the existing preset manager. |
| Parameter controls and groups | `presets/parameters.html` and `presets/parameters.js` | Mark the row with its `data-parameter-group`. Provider restrictions remain on that row or its children. The grouping view must not force a provider-hidden field to show. |
| Prompt edit and inspect fields | `presets/prompt-editor.html`, `presets/workspace.js`, `public/scripts/PromptManager.js` | A single edit form, with content, placement, role, triggers, save and cancel. Grouped list order is distinct from generation order. Keep draft confirmation and restore the list position. |
| API Connections fields | `public/scripts/chlolirium/connections/providers.html` and `connections/style.css` | Preserve provider option values, model selectors, visibility attributes, dynamic options and key-input handling. Bind controllers in `public/scripts/openai.js` after the fields mount. |
| Tab navigation and stored layout | `public/scripts/chlolirium/chat-completion-tabs/` | The existing settings key and debugging handle are retained. The classic popup uses the same node in the browser's top layer. |

Paths beginning with `presets/` or `connections/` are relative to `public/scripts/chlolirium/`. `public/script.js` loads the trusted view templates before binding controls. No form is copied or resynchronized between layouts. The five toolbar actions and the layout checkbox are the only controls that change parent when the layout changes; each has one ID and one handler. Ordinary refreshes do not move them.

## Compatibility checks

Compared the source forms to the review base: all 267 named elements are present once, with the same 161 input/select/textarea controls with IDs, 326 option entries and 71 source visibility conditions. The checks compared values and option order as well as names; the unique-owner guard remains in `tests/architecture.test.js`.

The browser fixtures use disposable profiles. They exercise single-click presets, import/export and covers, prompt save/close in both layouts, unsaved edits, actual request order, grouped dragging, Loom macros, keyboard navigation, provider/model switches, proxy presets, and phone-width layouts. Provider requests are local test responses. These tests do not establish live service availability, physical-device performance or a streaming speed improvement.

Round results: 493 unit tests passed, all 31 preset browser scenarios passed, and 12 related app scenarios passed. The final focused run rechecked eight workflows, including saving with Enter in classic mode and reloading the saved classic layout. Application lint passed; test lint retained two existing warnings.
