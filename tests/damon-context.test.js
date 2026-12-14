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
