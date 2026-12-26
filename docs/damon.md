# Using Damon

Select the moon and choose **Open widget**. Type a request below the photos. Sending opens **Conversation**. Collapse it to keep the gallery on screen. Expand **Sources** under an answer to see the material used.

For long conversations, use the **up arrow** to the left of Damon’s name. It opens the conversation and slides the photos and quote away. The **down arrow** brings them back. This updates **Appearance → Keep gallery above replies** in this browser. Collapsing **Conversation** always reveals the full gallery.

Drag the minimized button by the portrait or name to park it anywhere on screen. Click or tap it to reopen Damon. With the button focused, use the arrow keys to move it or press Enter to reopen it. This browser remembers the minimized and open positions separately. Changing **Appearance → Placement** resets both positions.

## What Damon can see

Ask “How does your memory work?” or “How does the front end choose passages?” to use the built-in guide. These questions can include counts of linked chapters, saved and included exchanges and relevant technical help. They skip biographies and chapter text. The same chronological conversation accompanies questions about the interface and questions about your story.

Open **Damon settings → Statistics** and choose an exchange to see input, output and **Estimated input by source**. Estimates allocate input by serialized size. The total uses provider usage when available. A leading ≈ marks an estimate. A token count cannot tell you how much subscription capacity remains. Ask “How many tokens did you use?” for the last recorded task in this location.

Ask “Do you remember what happened with those cookies?” to look for an eligible saved scene. Damon checks matching titles, cues and text first. If those leave a gap, **General → Recall verification** allows up to one more model request using up to three excerpts from linked chapters for the same subject. This option starts enabled. The original task budget applies across both requests. Switching it off keeps the saved scene lookup. A search with no matching saved scene can still use the ordinary chapter search.

## One conversation

Damon follows you between Home, character chats and drawers. The button beside **Memory** shows where you are. Click it to see the available context and the sources used for the last reply. **Sources** under an answer opens the original evidence.

You can leave a chapter or the Presets panel open while talking about something else. Damon starts with your private conversation, applicable preferences, rules and a short description of the current view. Your selected model can reply immediately, ask for a specific source or choose a tool. A word like “temperature” in an ordinary conversation no longer loads a preset. For a question about generation temperature, Damon can check just the numeric settings.

An ordinary answer takes one model request. Evidence and tool requests can add calls. They share the same task budget and appear together in **Statistics**. If a full preset exceeds the available space, Damon can see its numeric settings and an explanation of what was left out. Edits are disabled for that partial view.

**Available here** lists what you can ask about. **Last reply** lists the sources included in that request. **Question only** means no additional sources were included.

- “How are you, Damon?” uses your private conversation, relevant saved preferences, private rules and basic workspace labels. Damon is instructed to answer greetings directly. The first request leaves out fresh story text and reminder previews. Earlier private replies can still quote story material.
- “What do you think of my last reply?” focuses on your latest story message. Ask for a comparison with earlier scenes or a Lorebook to bring in additional context.
- Ask “Why isn’t my tracker updating?” to check update status. Ask “Check the active cast for missing NPCs” to compare tracker data with the story.
- A standalone Lorebook review can read the entire requested book. In a Lorebook request, a title like `[CHAPTER 001]` identifies an entry. To include a transcript, ask “Compare the Lorebook entry [CHAPTER 001] with Chapter 3.” A focused story question looks for matching Lorebook excerpts and can return none.

- Ask “List my saved chats” to see character and group chat titles. “Read this entire chat” and “Read messages 10–20” use the transcript. “Read all my chats” can send a large amount of text to your chosen model. Use a title or a range when you need less.
- Try “Which extensions do I have?” or “Which controls are on my screen?” to inspect installed extensions and visible controls. “Where can I find Extensions?” adds an **Open Extensions** button. Damon can inspect labels, checkboxes and switches. Passwords and text fields stay out of this inspection. Share a draft through a selection.
- From Home or another character chat, try “Read the Ryuken chapters and check when Sukuna first learned about Lee’s plans.” Name the character or saved title. Damon asks for clarification when several stories match. Use “Compare” to put two distinctly named stories side by side.
- Open a Lorebook entry and ask “Does this entry contradict the last three chapters?” Damon reads the saved entry and the requested chapters of your active story. Save draft edits first. Right-clicking an object and choosing **Ask Damon** takes priority.
- Ask about summary settings for a named chat to inspect saved values. Open that chat to change its settings, review its live tracker or use linked Memory tools. In an open group, a recent scene lookup can include excerpts from the last four messages. Ask to read the entire group chat for the full transcript.

Your message appears as soon as you send it. Damon’s reply appears underneath. If you stop the request or it fails, your question returns to the composer when it’s empty. A draft you’ve started stays intact.

When you type a reply with reminders on screen, they appear above your question. Using a reminder’s review button includes just that reminder. The displayed text and preview are saved with the completed exchange. Dismissing a reminder or changing the original scene removes its actions and leaves the conversation intact. Choosing **Later**, **Dismiss** or a review action adds the button label as your reply. Local acknowledgements cost no model tokens. A review that needs a model asks for confirmation first.

The private conversation follows you through Home, individual chats and groups. A divider records a switch of view. A reminder and your reply share one exchange. A new exchange no longer evicts an old one. **Show earlier exchanges** loads older messages into the widget. When you open a chapter with older private messages, Damon adds them once at the beginning of the conversation. A previous Clear prevents this import. Switching chats keeps your draft and removes attachments and pending routines. A proposal can only be applied where it was made.

Click the model in the widget to choose one connection and reasoning level for Damon. On upgrade, an existing Home choice takes priority, followed by a configured chat. Check this choice once. Roleplay and Story Memory retain their own models. Saved agents follow you between Home, character chats and groups. Chapter permissions, unfinished work and private rules stay with their original view.

The conversation you can scroll through can be longer than a model request. Damon sends the newest complete question and answer pairs that fit, in order, to your selected connection. Changing models, providers, accounts or saved profiles keeps the conversation together. For example, when you switch from Astra to Claude, your first message to Claude includes earlier exchanges with Astra. Switching back includes Claude’s replies too. Previous answers can quote material from a book or story. Source attachments, tool instructions and detailed notes stay separate. Replies generated locally, such as the answer to “Where are we?”, also count as conversation. This includes memory requests, reminder replies, named reads, continuity checks and review discussions. Memory settings control separate background notes. A preference you typed can appear in the conversation even if you declined to save it. A specialist receives the transcript only when you choose the Damon conversation source.

At send time Damon gets a short description of the current view, relevant labels and settings, along with a comparison to the previous recorded request. A label identifies an available source. Its text needs a separate read. He cannot see intervening activity that leaves no change at send time. When a question needs more evidence, Damon can check open controls, chat titles, a transcript, Lorebook names, relevant entries in the selected book, the recent scene, enabled descriptions, linked excerpts or tracker status. He can cross-check several sources in one turn. Each source is offered once. If he needs the title first, he can look it up and then read the chat in one turn. Each extra call uses the same task budget. Explicit reviews and chapter requests still have dedicated tools.

Choose an exchange in **Statistics**. **Since the previous request** lists observed changes and the exchanges that entered or left the model context. **Conversation selection** lists the included exchanges and any omissions. Numbers start at #1 in the saved log before the request. Ranges include both ends. Comparisons start with the first compatible record. Earlier versions cannot provide missing receipts or recover previously discarded messages.

A named lookup uses the requested original messages or settings and excludes the open story’s unrelated messages and tracker. Full chapters can take multiple model requests. Looking up a story leaves the active roleplay, saved links and automatic recall alone.

To start fresh, expand **Conversation** and click the trash icon beside the model name. Confirm to clear the shared log everywhere and hide earlier chapter histories. Wait for confirmation before stopping the server. Your unsent draft, personal memories, roleplay, settings, rules and agents stay intact.

Use the moon in the sidebar to open Damon’s settings. The minus button on the right minimizes the widget.

- **General** holds the name, private conversation history controls, context per request and total task budget.
- **Statistics** shows the connection, usage and context behind each exchange. Looking at past usage makes no model calls.
- **Connections** lists supported saved profiles and eligible ChatGPT models. You can also click the model in the widget to get here. **Use for all Damon conversations** saves the choice across Home and chats.
  - Choose **Reasoning effort** for supported ChatGPT models and click **Use for all Damon conversations**. **Provider default** leaves effort unspecified. **Very High** requests `xhigh`. The selection applies to every Damon request on that connection, including section reads. Higher effort may use more time and tokens. **Test connection** sends a short sample without your story.
  - Damon waits for ChatGPT to finish until you press **Stop**, disconnect or sign out. The provider can still end a request. Connection tests and Story Memory retain their own time limits.
- **Appearance** controls the quote, photos, message portraits, glass, layout and position. Click a thumbnail to change one photo or GIF. On desktop, the widget previews changes alongside the drawer.
- **Agents** lists the specialists saved for Home or the current chat. Design one with Damon or enter the instructions yourself.
- **Context** holds the Assistant Lorebook and the character and persona switch.
- **Tools** lets you choose a tool for your own question, inspect a prompt or manage saved routines.
- **Memory** holds Damon’s personal memory. You can also open it from the widget. Find saved routines under **Tools → Routines**.
- **Rules** holds private preferences for Home or the current chat and, when available, rules for the linked tracker timeline.

### Personalizing the widget

In **Appearance**, choose **Glimmer**, **Rosewood**, **Celadon** or **Olive** to change the glass, text and accent colors together. You can still edit each color. The widget keeps its own opacity, frost, wear and lighting when you switch palettes or change the main theme.

Choose **Mint**, **Olive**, **Gold** or **Rose** for your messages, or upload a custom portrait. The assistant has a separate upload and a built-in portrait. You can hide either portrait. Your choices also apply to earlier messages and stay in this browser for your account. Changing a gallery photo leaves both message portraits alone.

### Choosing tools

**Tools → Tool for next question** lets you choose a tool explicitly when a short follow-up could mean several things. Choosing a tool or attaching an item gives Damon that starting point directly. In automatic mode, he uses the conversation to decide what to check. For extension settings, Damon selects the extension and the prompt fields he needs. The initial request includes the names of those fields and leaves out their contents.

You can refer back to earlier replies. Approval applies only to the current request.

- “Can you rewrite this Lorebook? Just asking.” invites an explanation. “Don’t do anything yet” keeps the request read-only.
- “Show me two versions” gives you drafts for a selection. “Let’s go with the second option” replaces the selected text if the draft is still current. You send it yourself.
- “Move your widget to the left” or “Set reminders to every 35 messages” can take effect directly when the exact change matches. “Yes, apply those changes” can confirm the latest eligible widget, context or reminder proposal.
- Review story edits, bulk changes, agent actions and other sensitive operations on their cards.

Only the most recent proposal can be applied. Review the changes before sending another question. A bulk deletion needs a check in that review. Damon creates no extra backups. If the source changed, ask again.

## Reviewing continuity

In a character chat, open **General → Continuity** to check the book assignments. Damon uses the character card’s Lorebook by default. You can choose a different main book for this chapter. Select the other two destinations in **Memory → Story Memory** and **Memory → Flashbacks**.

1. Ask “Check this chapter for lorebook continuity.” You can also start a review from the next chapter preview.
2. Damon compares the current chapter with the main book and the configured flashback book. A long chapter can take several requests. A report based on condensed book entries stays read-only.
3. Expand a suggestion to see the source message number, the reason and the exact passage. Edit the wording, choose **Later** to keep a draft, **Reject** to decline, or **Apply this change** to save that one change. Even in Act mode, every continuity edit needs a click. If the evidence changes, run a fresh review.

Type “Check this chapter for a new flashback.” to focus on earlier events. Review the timeline and the situations that should bring the scene to mind. To merge a saved recap, send “Fold the latest saved summary into Story so far.” Damon needs one enabled **Story so far** entry in the main book and a scene summary for this chat. The saved recap remains intact.

## Suggestions and voice

**General → Personality & replies** changes Damon’s tone and answer length across chats. A shorter answer leaves reasoning effort and roleplay settings alone.

**General → Suggestions** lets you silence individual prompts or use Quiet mode. An envelope on the minimized widget or beside the connection shows the number of unread reminders for this chapter. Click the envelope or restore the minimized widget to jump to the first unread reminder and mark the group as read. Reading uses no model tokens. The cards remain until you act, postpone or dismiss them. Damon remembers which ones you’ve seen across reloads. The widget uses the existing Memory reminders for enrolled chapters. When hidden, the usual Memory notices remain available. Automatic summary settings stay in effect.

- Story Memory normally offers a review after 25 unsummarized messages. The default chapter reminder is 50,000 story tokens. You can postpone it to 70,000. Existing custom thresholds stay in place.
- A saved scene summary of at least 1,000 tokens can trigger a merge suggestion. You can adjust that threshold. A narrated past event can prompt a flashback check. The card includes a message number and preview. Ask “What scene?” to identify a pending reminder locally. **Check flashback** compares that excerpt with the flashback book. The explicit chapter command above still reviews the whole chapter. The review buttons show the request for confirmation before sending. Canceling keeps the suggestion available.
- **General → Continuity → Check new scenes with AI in this chapter** is off by default. Enabling it allows one classification request per new turn while the widget is open or minimized. It can send up to three recent messages and four excerpts from the main book to the selected assistant connection. It can miss details. Use the chapter review for a full check. Changing the connection or book selection can require enabling it again.

Ask “Which chapter are we in?” or “Did you finish reading Chapters 6–8?” to check locally. The answer refers to one saved run. Select **Review details → Ask about this review** to check a particular run. A complete submission records the story messages available at the time, including in an unfinished chapter.

## Reading long stories

In **General**, choose both limits and click **Save context**. These settings apply to Damon across Home and chats. Roleplay and Story Memory have their own settings.

- **Context per request** includes instructions, source material and room for the reply. **Auto** sizes it for the connection. **Maximum** uses the window reported by the model when available. If the size is unavailable, Damon labels the fallback in the receipt and uses 128,000 tokens for ChatGPT or the connection default otherwise. **Custom** accepts 4,096–128,000 tokens. A smaller reported window still applies.
- **Total task budget** covers all model calls for one question. **Unlimited** leaves the number of tokens across those calls uncapped by Damon. Provider limits, timeouts and charges still apply. **Custom** takes at least 4,096 tokens. Damon checks estimated input and reserved reply space before each call. The count uses reported usage when available and estimates otherwise. Use this as a planning limit, not a billing guarantee.

Open the current chapter, check the links in Memory and ask Damon for a read-only comparison. For example, “Read all nine chapters and compare the flashbacks against the Orchard lorebook. Cite the chapter and message numbers. Give recommendations only.”

Damon reads the selected material together when it fits. For larger tasks, Damon takes notes in order, combines them and can recheck up to eight original messages or entries in one extra pass. When a book needs to be split, ask for a specific edit separately after the review. Use the source links to check the original messages yourself.

Three dots beside Damon’s name appear below your message while he types. If he checks a source, a brief note appears in that bubble. His reply replaces it. Each completed exchange has a record in **Statistics**. **Stop** cancels the current request and restores your question. Calls already sent can still count toward provider usage.

Damon saves completed parts of one unfinished review per chat in your private assistant data. After a failure, a stop or a reload, open the same chat and expand **parts saved** to inspect the question and findings. Choose **Resume** to continue. Sending the same question also resumes it. Damon checks the original sources and model again before reusing notes. Keep the same sources and context. You can raise the total task budget if needed. Completed work still counts toward the task budget.

If only the final answer failed, the model can use the saved findings without reading each chapter again. No retry runs automatically. **Discard** removes the unfinished review. When the answer is ready, Damon saves the original section notes with the report. Clearing the private conversation removes completed notes and unfinished reviews.

## Following up on a review

- Ask “Which chapters did you read?” to see the recorded coverage without spending model tokens. Damon counts full chapters separately from selected messages. Full coverage means the model received all eligible story messages. The record cannot show whether it noticed every detail.
- Open **Review details → Reading history** to see which message numbers and Lorebook entries went into each successful request. **Saved findings** holds the section notes for reviews that needed multiple passes. The log and notes stay with their report until you clear the private conversation and are available across views.
- Ask “Explain your findings about Chapter 6 without rereading the chapters.” For a specific earlier report, choose **Review details → Ask about this review**. The **Saved review only** chip applies to the next question. Remove it to return to ordinary requests.
- You can discuss a completed review on any connection you select. Choosing **Ask about this review** uses one read-only model call. In ordinary conversation Damon can request a saved review in a second call. He uses the report, saved notes and shared conversation as space permits. If the context is too small for the report and notes together, Damon prioritizes the notes. If they still exceed the limit, increase the context or narrow the request. The findings describe the story at review time. Ask for a fresh read to check later changes.
- Open **Citations** on a long list to see every verified message link, including links cited only in the section notes. Older reports retain their original source lists. Notes and links discarded by a previous version cannot be recovered from those reports.

## Personal memory

Try “Remember that I prefer light edits when polishing my prose.” Creating the suggestion uses no model call. Your message stays in the conversation and can go to the model on a later turn. A dot on **Memory** marks suggestions for review. Expand **Suggestions** to approve, edit or dismiss one. Use **Add memory** to enter a preference yourself.

- **Ask first** is the default. Suggestions wait for approval before joining the saved preferences Damon uses.
- **Automatic** saves recognized preferences. Requests for discussion only skip automatic learning.
- **Explicit only** learns from direct requests such as “Remember that…” and “Запомни, что…”. Manual entries work in every mode.

Learning recognizes short English and Russian statements such as “I prefer…” and repeated corrections with the same wording in recent private messages. It skips attachments, routines, specialist output and roleplay. It makes no extra model calls. You can disable repeated corrections separately. Turning off personal memory pauses both learning and recall.

Saved preferences belong to your local profile. They survive clearing the conversation, restarting and switching assistant models. Sharing across conversations starts on. Uncheck **Use across conversations** for a local entry. For **Story-specific preferences**, start in **This chat**. A later chapter can use a story preference only when it links to the original chapter and sharing is on. Frontend never receives those entries. Turn off **Remember preferences across conversations** to use only entries from the current conversation.

Damon sends saved preferences to your chosen assistant provider with private requests. Pin important entries to prioritize them within the token limit (512 by default). These preferences stay separate from the roleplay prompt, Story Memory, specialist tasks and agent approvals.

Search, edit or forget individual entries, or check several and choose **Forget selected**. **Clear personal memory** removes saved entries and suggestions across the entire profile after confirmation. It leaves rules and conversation history intact. A preference you discussed can still appear in recent conversation history until you clear that conversation separately.

## Approving agents

Try “Propose an agent called Ada that checks a single Lorebook for contradictory dates.” Read the instructions, data source and connection. Click **Create agent** and confirm to save it. **Dismiss** discards the proposal. Edits and deletions also need confirmation. Act, routines and saved rules cannot grant consent.

A saved agent stays idle. Open **Agents → Ada**, enter a task and review it. For a temporary specialist use **New agent or one-time task → Review one-time delegation**. Every run requires separate confirmation. A one-time run leaves no saved agent.

A run makes two model requests. The specialist receives the reviewed instructions and task, plus the single source shown if you chose one. Choose the active preset, one whole book from **Context**, the open panels and extension inventory, or the Damon conversation within budget. A character chat also supports a tracker snapshot or eight recent story messages. Damon uses the conversation to interpret the findings and answer you. Both steps are read-only and cannot launch another agent. You can expand **Specialist findings** in the saved exchange.

## Choosing where a correction belongs

- “Update your private rules to keep answers brief” proposes a private rule. This affects Damon’s replies in the selected conversation.
- “Fix the tracker cast and make this permanent. Add new arrivals and move anyone who leaves to known characters.” Review the current correction and the future instructions together. The tracker uses those instructions on later reviews of this timeline. You can edit the rules alone without replacing the current tracker state.
- “Show me my Story Tracker cast prompt” inspects account defaults. **Tools → Extension settings and prompts** supports Story Tracker prompts and tracking switches, Story Memory summary and default consolidation prompts and the response limit, and Guided Generations prompts and selected switches. A request can send the supported fields of the named extension to your Assistant provider. Review the before and after text before applying. Story Memory keeps the previous presets and any level overrides. Guided Generations uses your edited text in place of its file default.

## Try it

| Task | Example |
| --- | --- |
| Lorebooks | “Compare my Orchard lorebooks for contradictions. Cite the titles.” Then “Shorten the two repeated entries and show the token savings.” |
| Continuity | “Read Chapters 1–3. When did Mina first learn about the key? Separate what she saw from what she suspected.” Open a citation to check the original. |
| Prompt inspection | “Why does he keep mentioning the key? Inspect the last prompt.” |
| Flashbacks | “Create a flashback about losing the key. Test it against Chapter 2.” Expand **Test selection before saving**, check which scenes should match and run the test. |
| Tracker | “Reconstruct the timeline from the last three chapters.” A correction becomes a new baseline, replacing previous automatic records and alternative swipe reviews for that tracker. |
| Presets | “Compare the Night and Morning presets. Copy the dialogue block from Night into Morning.” Give exact preset names. Review the target and enabled state. Generation parameters are global. |
| Model assignments | “Assign my Light profile to summaries and flashbacks.” Use saved connection names or eligible ChatGPT model names. Review assignments under **Memory settings → Task models**. Damon uses the account-wide choice in Connections. |
| Writing | Select a passage in the composer, right-click, choose **Ask Damon** and ask “Translate this into natural English. Give me two versions.” Replace the selection with one option. You decide when to send. |
| Interface | “Make the character names bigger, remove the glow and widen the lorebook panel.” Try “Show me where to change injection depth.” |
| Routines | “Remember a routine named Evening check. Check my memory system, then inspect the last prompt.” Review and save the steps, then type the name. |
| Investigation | “Check everything in my memory system.” Follow with “Fix everything except the third issue.” Damon groups supported settings fixes for review. Other findings remain advice. |

Right-click works on supported messages, entries, summaries, preset blocks, tracker rows, settings and the composer. An empty selection attaches the whole draft. Remove the attachment with its × before sending. Shift + right-click keeps the browser menu. The shortcut Alt+D can also target a focused element when the browser passes it through.

## Scope and usage

- A request goes to the selected Assistant provider and can include recent chat, Assistant history, descriptions if enabled, and material needed for the tool. A named book review may include all entry text. Specify up to eight books. Named preset comparisons can include the active preset and three others. Full chapter reads and large Lorebook reviews can use multiple requests.
- The accepted Chat Completion text is available for inspection in this tab after a new foreground generation. Review it locally under **Tools → Prompt inspection**. The **Share latest prompt** checkbox includes that text, matching entries and preset with one inspection. Without it, prompt inspection can still send recent messages, settings and diagnostic details. An answer or proposal may quote what you shared and stays in the private Assistant conversation. Token estimates and text matches are clues. Formatting changes can also explain missing text.
- The flashback test samples up to eight scenes and may make a selection request per scene. It ignores cooldown and runs without saving the draft or sending a roleplay reply. Adjust the estimated labels before running. **Refine cues** asks for confirmation before sending a follow-up using the same scenes.
- Moving an entry preserves this chat’s checked summary references. Consolidation links can only connect entries in the same book. Check other chats separately. Merging deletes the source entries after review.
- **Run remaining** advances through read-only routine steps and pauses for proposals. A routine holds up to 20 steps. Each may use model requests. **End routine** clears the remaining queue. Use **Stop** for an active request.
- **Prepare next chapter** checks summary coverage, consolidation, timeline, linked chapters and indexing, and offers the regular summary and chapter reviews. Review drafts with the existing Story Memory prompt. The open chapter is read live. Saved earlier chapters use the archive index.
