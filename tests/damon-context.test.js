import { approvalChoice, capability, discussion, greeting, replyFocus, routineChange } from '../public/scripts/chlolirium/memory/conversation.js';
import { keywords, questionTopic, sourcePlan, selectHistory } from '../public/scripts/chlolirium/memory/context-plan.js';

test.each([
    ['Good morning, Damon! :D', 'general'],
    ['Hey, could you polish this paragraph?', 'general'],
    ['How do I open the character panel?', 'general'],
    ['What are our options for the interface?', 'general'],
    ['What is the capital of Italy?', 'general'],
    ['Привет, Дэймон!', 'general'],
    ['Do I have automatic summaries enabled or just reminders?', 'settings'],
    ['Set previous summaries to 2.', 'settings'],
    ['How often should I be creating summaries?', 'settings'],
    ['Какие у меня настройки памяти?', 'settings'],
    ['What are we cooking?', 'general'],
    ['What are we cooking in this scene?', 'story'],
    ['What’s the weather like up there?', 'general'],
    ['Can you see all the messages?', 'general'],
    ['What changed since I last asked?', 'general'],
    ['Does Sukuna know about this conversation?', 'story'],
    ['Does the Archivist actually know about this?', 'story'],
    ['Did Ryuken Sukuna tell Lee?', 'story'],
    ['Когда он об этом узнал?', 'story'],
    ['Draft my next reply in my persona’s voice.', 'story'],
    ['Do you remember the lingonberry cookies?', 'story'],
    ['What happened in messages 2–17?', 'story'],
    ['Can you edit Gift to make it shorter?', 'excerpts'],
])('classifies %s locally', (question, topic) => {
    expect(questionTopic(question, { previous: 'story', hasBook: true })).toBe(topic);
});

test('attachments, tools and group messages have independent story requirements', () => {
    const plan = (stage, question) => sourcePlan(stage, question, questionTopic(question), 'Group');
    expect(plan('tool-books', 'Check this book for duplicates.').story).toBe(false);
    expect(plan('tool-books', 'Does this entry contradict the last chapter?').story).toBe(true);
    expect(plan('tool-writing', 'Translate this selection.').story).toBe(false);
    expect(plan('tool-writing', 'Check continuity with earlier events.').story).toBe(true);
    expect(plan('tool-frontend', 'Hello!').story).toBe(false);
    expect(plan('tool-frontend', 'What happened in our chat?').story).toBe(true);
    expect(plan('tool-tracker', 'Why isn’t my tracker updating?')).toMatchObject({ story: false, trackerStatus: true });
    expect(sourcePlan('tool-tracker', 'Tell me more.', 'general', null, 'tracker-status')).toMatchObject({ story: false, trackerStatus: true });
    expect(plan('tool-tracker', 'Check the cast against Chapter 3.').story).toBe(true);
});

test('Lorebook review keeps chapter labels separate from explicit transcript requests', () => {
    const sources = question => sourcePlan('tool-books', question, questionTopic(question)).story;
    const labels = 'Read the entries [CHAPTER 001] - Arrival and [Chapter #002] - Departure.';
    expect(sources(labels)).toBe(false);
    expect(sources(labels + ' For each chapter, preserve the promises and emotional detail of our story.')).toBe(false);
    expect(sources('Shorten the chapter summaries in this Lorebook.')).toBe(false);
    expect(sources(labels + ' Compare with our story.')).toBe(true);
    expect(sources(labels + ' Check against all nine chapters.')).toBe(true);
    expect(sources(labels + ' Compare with messages 20–35.')).toBe(true);
    expect(sources('Does [Ch. 1] contradict Chapter 3?')).toBe(true);
    expect(sources('Прочитай записи [ГЛАВА 001] и [ГЛАВА 002].')).toBe(false);
});

test('common question words cannot make an unrelated lorebook entry relevant', () => {
    const query = keywords('Does she know about the blue tin?');
    expect([...keywords('The piano was left behind.')].some(word => query.has(word))).toBe(false);
    expect([...query]).toEqual(['blue', 'tin']);
});

test.each(['front end', 'frontend', 'front-end'])('a question about Damon and the %s needs no story evidence', term => {
    const question = 'Damon, is there anything about the chat or the ' + term + ' that you don’t understand? Is there something you’re missing, failing to grasp, unable to remember, or perhaps something whose inner workings you don’t quite understand?';
    const topic = questionTopic(question, { previous: 'story', hasBook: true });
    expect(topic).toBe('general');
    expect(sourcePlan('tool-frontend', question, topic, 'Group')).toMatchObject({ story: false, appHelp: true });
});

test('technical help and story recall stay separate, including after trimming', async () => {
    const { rankMemories, recallQuestion, assistantQuestion } = await import('../public/scripts/chlolirium/memory/context-plan.js');
    const { describeRequest, guideFor } = await import('../public/scripts/chlolirium/memory/knowledge.js');
    const question = 'Do you remember what happened with those cookies?';
    expect(assistantQuestion(question)).toBe(false);
    expect(recallQuestion(question)).toBe(true);
    expect(questionTopic(question)).toBe('story');
    expect(questionTopic('How does your memory work in this chat?')).toBe('general');
    expect(guideFor('How does chapter retrieval work?')).toHaveProperty('Recall');
    const match = { title: 'The kitchen', text: 'She brought lingonberry cookies.' };
    expect(rankMemories([{ title: 'Remember', text: 'That incident happened before.' }, match], question)).toEqual([match]);
    const input = { awareness: { retainedExchanges: 24 }, history: [{}, {}], recent: [{}], profiles: [{}] };
    describeRequest(input);
    expect(input.awareness).toMatchObject({ exchangesIncluded: 2, recentMessages: 1, profiles: 1, excerpts: 0 });
    input.history = [];
    describeRequest(input);
    expect(input.awareness).toMatchObject({ retainedExchanges: 24, exchangesIncluded: 0 });
});

test('reminders count a narrated incident, never padding, a question or private speculation', async () => {
    const { pastScene } = await import('../public/scripts/chlolirium/memory/flashback-state.js');
    const padding = 'This is a very long present-day passage. '.repeat(15);
    const line = 'Remember when you wouldn’t eat? Remember me chasing you around the kitchen with a rice ball?';
    expect(pastScene([{ text: padding + line + padding }])).toBeUndefined();
    expect(pastScene([{ text: padding + 'Years ago I wondered about him. I feared the winter would last forever. I wished I could make things right. I hoped he would take my side.' }])).toBeUndefined();
    const scene = 'Years ago she bought a silver umbrella at the station and took it home to her brother. He broke the handle opening the door. They laughed at their terrible luck.';
    expect(pastScene([{ text: padding + scene, index: 8 }])).toEqual({ index: 8, offset: padding.length, length: scene.length });
});

const connection = { provider: 'ChatGPT', route: 'private-account', requested: 'Reader', modelId: 'reader-1' };
const dialogue = { origin: 'chat-y' };
const exchange = (origin, question, fields) => ({ origin, question, answer: 'OK', task: 'frontend',
    receipt: { ...connection, topic: 'general', consulted: ['Conversation'] }, ...fields });

test('one conversation spans providers, accounts, legacy records, views and topics without replaying source objects', () => {
    const rows = [
        exchange('frontend', 'First', { receipt: { ...connection, requested: 'Reader · Account 1', topic: 'assistant' } }),
        exchange('chat-x', 'Second'),
        exchange('chat-x', 'Tool conversation', { receipt: { ...connection, topic: 'tool-books' }, sources: [{ text: 'hidden book' }] }),
        exchange('chat-x', 'Unshared memory', { receipt: { ...connection, privateToView: true } }),
        exchange('chat-x', 'Different model', { receipt: { ...connection, topic: 'general', modelId: 'other' } }),
        exchange('chat-x', 'Other account', { receipt: { ...connection, topic: 'general', route: 'another' } }),
        exchange('chat-y', 'Third', { receipt: { ...connection, topic: 'story' }, proposal: { draft: 'hidden draft' } }),
        exchange('frontend', 'Not approved', { localMemory: true }),
        exchange('chat-y', 'Claude', { receipt: { provider: 'openrouter', route: 'saved-profile' } }),
        exchange('frontend', 'Before receipts', { receipt: undefined }),
        exchange('frontend', 'Before routes', { receipt: { provider: 'ChatGPT' } }),
    ];
    const { scope, history } = selectHistory(rows, dialogue);
    expect(history).toEqual(rows.map(({ question, answer }) => ({ question, answer })));
    expect(scope.historyPositions).toEqual(rows.map((_, i) => i + 1));
    expect(scope.historyOmissions).toEqual({});
    expect(JSON.stringify({ scope, history })).not.toMatch(/chat-x|chat-y|private-account|saved-profile|Reader|hidden/);
    expect(selectHistory(rows, { ...dialogue, origin: 'frontend' }).history).toEqual(history);
});

test('visible local replies and story clarifications are dialogue, including on legacy rows', () => {
    const rows = [
        exchange('frontend', 'Where are we?', { localOnly: true, answer: 'Home', receipt: { provider: 'Local record' } }),
        exchange('chat-x', 'Which story?', { localMemory: true, clarification: true }),
        exchange('group:test', 'And now?', { receipt: { provider: 'openrouter', route: 'saved' } }),
    ];
    const { scope, history } = selectHistory(rows, dialogue);
    expect(history).toEqual(rows.map(({ question, answer }) => ({ question, answer })));
    expect(scope.historyOmissions).toEqual({});
    expect(scope.viewChanges.at(-1)).toEqual({ from: 3, view: 'Group' });
});

test('conversation contains the visible reminder, never its hidden source key or tool state', () => {
    const row = exchange('chat-x', 'What scene?', { reminders: [{ key: 'secret', text: 'Check the scene', preview: 'The park' }] });
    const { history } = selectHistory([row]);
    expect(history).toEqual([{ question: 'What scene?', answer: 'OK', reminders: [{ text: 'Check the scene', preview: 'The park' }] }]);
});

test('history follows actual budget, with reversible context probes and no turn or character cap', async () => {
    const { describeRequest } = await import('../public/scripts/chlolirium/memory/knowledge.js');
    const rows = Array.from({ length: 60 }, (_, i) => exchange(i < 3 ? 'frontend' : 'chat-y', 'Topic ' + i,
        { answer: 'long '.repeat(450) }));
    const { scope, history } = selectHistory(rows, dialogue);
    expect(history).toHaveLength(60);
    expect(scope.viewChanges).toEqual([{ from: 1, view: 'Home' }, { from: 4, view: 'Character chat' }]);
    const input = { awareness: scope, history: history.slice(3) };
    describeRequest(input);
    expect(scope.historyPositions).toEqual(['4-60']);
    expect(scope.historyOmissions.budget).toEqual([1, 2, 3]);
    input.history = [];
    describeRequest(input);
    expect(scope.historyPositions).toEqual([]);
    expect(scope.historyOmissions.budget).toEqual(['1-60']);
    input.history = history;
    describeRequest(input);
    expect(scope.historyPositions).toEqual(['1-60']);
    expect(scope.historyOmissions).toEqual({});
});

test('compare the final payload against the previous recorded request without leaking account data', async () => {
    const { compareWithPrevious, describeRequest } = await import('../public/scripts/chlolirium/memory/knowledge.js');
    const old = { screen: { view: 'Home' }, settings: { model: 'old', context: 16000 }, historyPositions: ['1-50'] };
    const previous = { origin: 'frontend', receipt: { ...connection, awareness: old, ruleStamp: 'oldHash' } };
    const rows = Array.from({ length: 51 }, (_, i) => exchange('frontend', 'Question ' + i));
    const { scope, history } = selectHistory(rows, dialogue);
    scope.screen = { view: 'Character chat', panel: 'Lorebooks', uid: 0 };
    scope.settings = { model: 'new', context: 8000 };
    compareWithPrevious(scope, { ...connection, ruleStamp: 'newHash' }, previous, 'chat-y');
    const input = { awareness: scope, history };
    describeRequest(input);
    input.history = history.slice(3);
    describeRequest(input);
    expect(scope.since).toMatchObject({ entered: [51], left: [1, 2, 3], rulesChanged: true, viewChanged: true,
        changed: { view: ['Home', 'Character chat'], uid: [null, 0], model: ['old', 'new'], context: [16000, 8000] } });
    expect(JSON.stringify(input)).not.toMatch(/Hash|private-account|chat-y/);
    const fresh = { screen: old.screen, settings: old.settings };
    compareWithPrevious(fresh, { ...connection, route: 'different' }, previous, 'frontend');
    expect(fresh.since).toMatchObject({ connectionChanged: true, viewChanged: false, changed: {} });
    expect(JSON.stringify(fresh)).not.toMatch(/different|private-account/);
});

test('questions about a missing Damon message avoid the saved review and roleplay readers', async () => {
    const { researchRequest } = await import('../public/scripts/chlolirium/memory/research.js');
    const { dialogueQuestion } = await import('../public/scripts/chlolirium/memory/context-plan.js');
    for (const q of ['Why did you miss my earlier message?', 'What did I say above the divider?', 'Ты видишь моё предыдущее сообщение?']) {
        expect(dialogueQuestion(q)).toBe(true);
        expect(questionTopic(q)).toBe('general');
        expect(researchRequest(q, [{ reviewId: 'previous-review' }])).toBeUndefined();
    }
    expect(dialogueQuestion('Did you miss any story messages in chapter 3?')).toBe(false);
    expect(researchRequest('Did you miss any story messages in chapter 3?', [])).toHaveProperty('answer');
});

test('conversation intent is scoped to one request, including explicit holds', () => {
    expect(capability('Can you rewrite this Lorebook?')).toBe(true);
    expect(discussion('Move your widget to the left. Don’t do anything yet, just asking.')).toBe(true);
    expect(discussion('Could you change it? Don\'t make changes yet.')).toBe(true);
    expect(discussion('Просто спрашиваю, пока ничего не делай.')).toBe(true);
    expect(discussion('Show me two versions of the selection.')).toBe(false);
    expect(discussion('Move your widget to the left.')).toBe(false);
});

test('salutations and requests for a single reply have distinct source scopes', () => {
    expect(greeting('How are you, Damon?')).toBe(true);
    expect(greeting('Hey, Night Owl! How are you today? :D', 'Night Owl')).toBe(true);
    expect(greeting('Привет, Дэймон!')).toBe(true);
    expect(greeting('Hi! Can you check this chapter?')).toBe(false);
    expect(replyFocus('Could you critique my last reply?')).toBe('user');
    expect(replyFocus('What do you think of his latest message?')).toBe('character');
    expect(replyFocus('Compare my last reply against the previous chapter.')).toBeUndefined();
    expect(replyFocus('Why did your last reply use so many tokens?')).toBeUndefined();
});

test('direct adjustments must match the request and all fields in the proposal', () => {
    const move = 'Please move your widget to the left.';
    expect(routineChange(move, { widget: { side: 'left' } })).toBe(true);
    expect(routineChange(move, { widget: { side: 'right' } })).toBe(false);
    expect(routineChange(move, { widget: { side: 'left', wear: 50 } })).toBe(false);
    expect(routineChange('Preview this. ' + move, { widget: { side: 'left' } })).toBe(false);
    expect(routineChange('Set reminders to every 35 messages.', { changes: { interval: 35 }, before: { creation: 'auto' } })).toBe(false);
    expect(routineChange('Set reminders to every 35 messages.', { changes: { interval: 50 }, before: {} })).toBe(false);
});

test('typed approvals resolve a single known choice and cannot approve unrelated changes', () => {
    const variants = { tool: 'writing', variants: ['golden', 'pink'] };
    expect(approvalChoice('Let’s go with the second option.', variants)).toBe(1);
    expect(approvalChoice('Use the fourth one.', variants)).toBeUndefined();
    expect(approvalChoice('Yes, apply those changes.', variants)).toBeUndefined();
    expect(approvalChoice('Yes, apply those changes.', { widget: { side: 'right' } })).toBe(0);
    for (const proposal of [{ tool: 'rules' }, { tool: 'specialist' }, { plan: {} }, { changes: { creation: 'auto' }, before: {} }]) {
        expect(approvalChoice('Yes, apply those changes.', proposal)).toBeUndefined();
    }
});

test('an unrelated private request keeps quick replies and omits the original scene preview', () => {
    const thread = [{ question: 'Review the chapter', choice: 'Review chapter', answer: 'Done.', reminders: [{ text: 'Ready?', preview: 'A piece of the story' }] }];
    const { history } = selectHistory(thread, false);
    expect(history).toEqual([{ question: 'Review chapter', answer: 'Done.', reminders: [{ text: 'Ready?' }] }]);
    expect(thread[0].reminders[0].preview).toBe('A piece of the story');
});
