# Using Damon

Open a character chat, select the moon and choose **Open widget**. Type a request below the photos. Sending opens **Conversation**. Collapse it to keep the gallery on screen. Expand **Sources** under an answer to see the material used.

The moon and the sliders in the widget open Damon’s settings.

- **General** holds the name, permissions, private conversation history controls and context limit.
- **Connections** lists supported saved profiles and eligible ChatGPT models. You can also click the model in the widget to get here. **Use for this chat** changes only Damon’s connection for this chat.
- **Appearance** controls the quote, photos, glass, layout and position. Click a thumbnail to change one photo or GIF. On desktop, the widget previews changes alongside the drawer.
- **Context** holds the Assistant Lorebook and the character and persona switch.
- **Tools** lets you choose a tool, inspect a prompt or start a question from a shortcut. Shortcuts fill your private composer and wait for you to send.
- **Routines** lets you create, reorder, edit, start and delete named routines. You can also teach one through conversation.

**Tools → Tool for next question** lets you choose a tool explicitly when a short follow-up could mean several things. Automatic tool selection works best with English requests.

| Mode | What happens |
| --- | --- |
| Ask | Read and explain. No edit proposals or automatic changes. |
| Review | Inspect proposed changes before applying them. This is the default. |
| Act | Damon may apply an explicit widget or reminder change directly. Other edits still require review. Reloading returns Act to Review. |

Only the most recent proposal can be applied. Review the changes before sending another question. A bulk deletion needs a check in that review. Damon creates no extra backups. If the source changed, ask again.

## Try it

| Task | Example |
| --- | --- |
| Lorebooks | “Compare my Orchard lorebooks for contradictions. Cite the titles.” Then “Shorten the two repeated entries and show the token savings.” |
| Continuity | “Read Chapters 1–3. When did Mina first learn about the key? Separate what she saw from what she suspected.” Open a citation to check the original. |
| Prompt inspection | “Why does he keep mentioning the key? Inspect the last prompt.” |
| Flashbacks | “Create a flashback about losing the key. Test it against Chapter 2.” Expand **Test selection before saving**, check which scenes should match and run the test. |
| Tracker | “Reconstruct the timeline from the last three chapters.” A correction becomes a new baseline, replacing previous automatic records and alternative swipe reviews for that tracker. |
| Presets | “Compare the Night and Morning presets. Copy the dialogue block from Night into Morning.” Give exact preset names. Review the target and enabled state. Generation parameters are global. |
| Model assignments | “Assign my Light profile to summaries and flashbacks.” Use saved connection names or eligible ChatGPT model names. Review assignments under **Memory settings → Task models**. Your choice in Damon’s Connections takes priority for the current chat. |
| Writing | Select a passage in the composer, right-click, choose **Ask Damon** and ask “Translate this into natural English. Give me two versions.” Replace the selection with one option. You decide when to send. |
| Interface | “Make the character names bigger, remove the glow and widen the lorebook panel.” Try “Show me where to change injection depth.” |
| Routines | “Remember a routine named Evening check. Check my memory system, then inspect the last prompt.” Review and save the steps, then type the name. |
| Investigation | “Check everything in my memory system.” Follow with “Fix everything except the third issue.” Damon groups supported settings fixes for review. Other findings remain advice. |

Right-click works on supported messages, entries, summaries, preset blocks, tracker rows, settings and the composer. An empty selection attaches the whole draft. Remove the attachment with its × before sending. Shift + right-click keeps the browser menu. The shortcut Alt+D can also target a focused element when the browser passes it through.

## Scope and usage

- A request goes to the selected Assistant provider and can include recent chat, Assistant history, descriptions if enabled, and material needed for the tool. A named book review may include all entry text. Specify up to eight books. Named preset comparisons can include the active preset and three others. If a review is too large, narrow the request or adjust the Assistant context. Full chapter reads can use multiple requests.
- The accepted Chat Completion text is available for inspection in this tab after a new foreground generation. Review it locally under **Tools → Prompt inspection**. The **Share latest prompt** checkbox includes that text, matching entries and preset with one inspection. Without it, prompt inspection can still send recent messages, settings and diagnostic details. An answer or proposal may quote what you shared and stays in the private Assistant conversation. Token estimates and text matches are clues. Formatting changes can also explain missing text.
- The flashback test samples up to eight scenes and may make a selection request per scene. It ignores cooldown and runs without saving the draft or sending a roleplay reply. Adjust the estimated labels before running. **Refine cues** prepares a follow-up using the same scenes.
- Moving an entry preserves this chat’s checked summary references. Consolidation links can only connect entries in the same book. Check other chats separately. Merging deletes the source entries after review.
- **Run remaining** advances through read-only routine steps and pauses for proposals. A routine holds up to 20 steps. Each may use model requests. **End routine** clears the remaining queue. Use **Cancel** for an active request.
- **Prepare next chapter** checks summary coverage, consolidation, storylines, timeline, linked chapters and indexing, and offers the regular summary and chapter reviews. Review drafts with the existing Story Memory prompt. The open chapter is read live. Saved earlier chapters use the archive index.
