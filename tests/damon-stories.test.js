import { resolveStories } from '../public/scripts/chlolirium/memory/story-selection.js';

const files = ['Ryuken - 1.jsonl', 'Ryuken - 2.jsonl', 'Ryuken - 9.jsonl'];
const series = { name: 'Ryuken Sukuna', avatar: 'sukuna.png', files: [...files, 'Osaka - 1.jsonl'] };
const catalog = [series, { avatar: 'may.png', name: 'May', files: ['Elsewhere.jsonl'] }];
const home = { frontend: true };

test('explicit titles resolve only the requested files and keep the live story in its existing reader', () => {
    const request = 'Go through all nine Ryuken chapters and check when Sukuna first learned about Lee’s plans.';
    expect(resolveStories(request, catalog, home)).toMatchObject([{ files }]);
    expect(resolveStories(request, catalog, { avatar: series.avatar, file: files[2] })).toBeUndefined();
    expect(resolveStories('Read Ryuken - 2.', catalog, home)).toMatchObject([{ files: [files[1]] }]);
    expect(resolveStories('Read the Ryuken Sukuna chats.', catalog, home).clarify).toContain('Osaka');
    expect(resolveStories('Read chapter 2', catalog, home).clarify).toContain('Which saved story');
    expect(resolveStories('Read the Ryuken and Osaka chats', catalog, home).clarify).toContain('Which story');
    expect(resolveStories('Compare Ryuken and Osaka', catalog, home).map(row => row.files)).toEqual([files, ['Osaka - 1.jsonl']]);
    expect(resolveStories('Read the Ryukens chats.', catalog, home)).toBeUndefined();
});

test('same titles on different cards need clarification, including non-Latin titles', () => {
    const story = { name: 'Аня', avatar: 'one.png', files: ['Снег - 1.jsonl'] };
    const other = { ...story, avatar: 'two.png' };
    expect(resolveStories('Прочитай Снег', [story], home)[0].files).toEqual(story.files);
    expect(resolveStories('Прочитай Снег', [story, other], home).clarify).toContain('two');
});

test('a character name inside a scene is not a request to read a different story', () => {
    const current = { avatar: series.avatar, file: files[2] };
    expect(resolveStories('When did May learn about Lee?', catalog, current)).toBeUndefined();
    expect(resolveStories('Show me the summary settings for Elsewhere.', catalog, current)[0].avatar).toBe('may.png');
    const numbered = [{ avatar: 'other.png', files: ['Chapter 02.jsonl'] }];
    expect(resolveStories('Read Chapter 02', numbered, home)[0].files).toEqual(['Chapter 02.jsonl']);
    expect(resolveStories('Read Chapter 02', numbered, current)).toBeUndefined();
});
