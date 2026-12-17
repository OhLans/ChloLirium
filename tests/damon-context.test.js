import { continuesTopic, keywords, questionTopic, relatedTurn, sourcePlan } from '../public/scripts/chlolirium/memory/context-plan.js';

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
    ['What are we cooking?', 'story'],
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

test('private history follows relevant turns and never replays unrelated or unknown evidence', () => {
    const story = { receipt: { topic: 'story' } };
    expect(relatedTurn(story, 'general', true)).toBe(false);
    expect(relatedTurn(story, 'settings', true)).toBe(false);
    expect(relatedTurn(story, 'story', false)).toBe(true);
    expect(relatedTurn({ ...story, remote: {} }, 'story', true)).toBe(false);
    expect(relatedTurn({ ...story, localMemory: true }, 'story', true)).toBe(false);
    expect(relatedTurn({}, 'general', true)).toBe(false);
    expect(relatedTurn({ general: true }, 'general', false)).toBe(true);
    const book = { receipt: { topic: 'tool-books' } };
    expect(relatedTurn(book, 'tool-books', continuesTopic('Shorten those.'))).toBe(true);
    expect(relatedTurn(book, 'tool-books', continuesTopic('Edit the other lorebook.'))).toBe(false);
    expect(continuesTopic('And how do I change my theme?')).toBe(false);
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

test('older private preferences can be found within the eligible history without replaying the story', async () => {
    const { historyWindow, privateQuestion } = await import('../public/scripts/chlolirium/memory/context-plan.js');
    const question = 'Do you remember what I told you about ivory?';
    const rows = ['I like ivory.', 'one', 'two', 'three', 'four', 'five'].map(question => ({ question, answer: 'OK' }));
    expect(privateQuestion(question)).toBe(true);
    expect(questionTopic(question)).toBe('general');
    expect(historyWindow(rows, question, 4)).toEqual([rows[0], ...rows.slice(-3)]);
    expect(historyWindow(rows, 'Hello', 4)).toEqual(rows.slice(-4));
});

const connection = { provider: 'ChatGPT', route: 'private-account', requested: 'Reader', modelId: 'reader-1' };
const dialogue = { receipt: { ...connection, topic: 'assistant' }, origin: 'chat-y', dialogue: true, linked: [], question: 'Which of our private messages can you see?' };
const exchange = (origin, question, fields) => ({ origin, question, answer: 'OK', task: 'frontend',
    receipt: { ...connection, topic: 'general', consulted: ['Conversation'] }, ...fields });

test('Damon can follow ordinary exchanges both ways without including scoped answers or another account', async () => {
    const { selectHistory } = await import('../public/scripts/chlolirium/memory/context-plan.js');
    const rows = [
        exchange('frontend', 'First', { receipt: { ...connection, requested: 'Reader · Account 1', topic: 'assistant', consulted: ['ChloLirium guide'] } }),
        exchange('chat-x', 'Second'),
        exchange('chat-x', 'private book', { receipt: { ...connection, topic: 'tool-books' } }),
        exchange('chat-x', 'private rules', { sharedDialogue: false }),
        exchange('chat-x', 'private model', { receipt: { ...connection, topic: 'general', modelId: 'other' } }),
        exchange('chat-x', 'private provider', { receipt: { ...connection, topic: 'general', route: 'another' } }),
        exchange('chat-y', 'Third'),
    ];
    const { scope, history } = selectHistory(rows, dialogue);
    expect(history.map(row => row.question)).toEqual(['First', 'Second', 'Third']);
    expect(scope.historyPositions).toEqual([1, 2, 7]);
    expect(scope.historyOmissions).toEqual({ topic: [3], scoped: [4], connection: [5, 6] });
    expect(JSON.stringify(scope)).not.toMatch(/chat-x|chat-y|private|Reader/);
    const home = selectHistory(rows, { ...dialogue, origin: 'frontend' });
    expect(home.history).toEqual(history);
});

test('Auto includes short private history, identifies dividers and accounts for final token trimming', async () => {
    const { selectHistory } = await import('../public/scripts/chlolirium/memory/context-plan.js');
    const { describeRequest } = await import('../public/scripts/chlolirium/memory/knowledge.js');
    const rows = Array.from({ length: 8 }, (_, i) => exchange(i < 3 ? 'frontend' : 'chat-y', 'Topic ' + i));
    const { scope, history } = selectHistory(rows, dialogue);
    expect(history).toHaveLength(8);
    expect(scope.viewChanges).toEqual([{ from: 1, view: 'Home' }, { from: 4, view: 'Character chat' }]);
    const input = { awareness: scope, history: history.slice(3) };
    describeRequest(input);
    expect(input.awareness.historyPositions).toEqual([4, 5, 6, 7, 8]);
    expect(input.awareness.historyOmissions.budget).toEqual([1, 2, 3]);
    input.history = [];
    describeRequest(input);
    describeRequest(input);
    expect(scope.historyPositions).toEqual([]);
    expect(scope.historyOmissions.budget).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const long = rows.map(row => ({ ...row, answer: 'long '.repeat(450) }));
    const answer = selectHistory(long, { ...dialogue, question: 'Can you see my message above the divider?' });
    expect(answer.scope.historyPositions).toEqual([3, 6, 7, 8]);
    expect(answer.scope.historyOmissions.window).toEqual([1, 2, 4, 5]);
    expect(selectHistory(long, { ...dialogue, contextTokens: 'maximum' }).history).toHaveLength(8);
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
