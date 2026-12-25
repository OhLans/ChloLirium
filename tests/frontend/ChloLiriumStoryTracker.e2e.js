import { openTool } from './frontent-test-utils.js';
import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { trackerBlockLabels, trackerFormat } from '../../public/scripts/chlolirium/story-tracker/model.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const book = 'Old Events';
const canon = 'Station History';
const memoryText = 'A rook stole a sandwich at the riverside picnic last winter.';
const privateThought = 'I should see who is out there.';
const oversizedThought = `I should ${'check the door and look under the counter and '.repeat(5)}see whether the Visitor has come back.`;
const narratorThought = 'He’s determined to search the station.';
const reviewInstruction = 'Review the newest story message';
const thoughtRetryInstruction = 'Retry one missing character thought';
const firstReply = 'Ten minutes later, the bell rang.';
const changedReply = 'Twenty minutes later, the bell rang.';
const swipeReplies = [
    {
        text: 'Ten minutes later, the Archivist reached for the Visitor’s hand.',
        cue: 'Ten minutes later',
        thought: 'I hope this feels as right to the Visitor as it does to me. I almost let the moment pass, and I want to remember how their hand felt before I start second-guessing why I reached for it.',
        spark: 9, grudge: 0,
    },
    { text: 'Twenty minutes later, the Visitor pulled away from the Archivist.', cue: 'Twenty minutes later', thought: 'I thought there was trust between us.', spark: 7, grudge: 3 },
];
const appendedReply = 'Fifteen minutes later, the train arrived.';
const nextDayReply = 'The next morning, the station reopened.';
const olderAffection = 'The guide had written private letters to the visitor for months, but the visitor had no romantic interest.';
const olderRivalry = 'The guide had resented the archivist ever since their argument at the station.';
const establishedAffection = 'The Archivist had been hoping to ask the Reader out for months.';
const canonRivalry = 'The Courier resented the Guide after years of disputes.';
const canonFlirtation = 'The Courier flirted with the Archivist, who only saw the Courier as a friend.';
const canonAlliance = 'The Ticket Clerk and Porter formed a partnership over the winter.';
const privateCanon = 'A private note from an unrelated persona.';
const disabledCanon = 'An unused story about a rival out of town.';
const memoryFeud = 'The Clockmaker’s feud with the Guide went back years.';
const memoryInterest = 'The Clockmaker wrote love letters to the Archivist, who only wanted a friendship.';
const seed = { format: trackerFormat, name: 'Clock test', flashbackBook: book, clock: { date: '2017-08-30', time: '09:00' },
    events: [{ date: '2017-08-09', text: 'First meeting.' }, { date: '2017-08-30', time: '17:00', kind: 'plan', text: 'Train planned.' }],
    cast: { present: ['Archivist'], known: ['Visitor'] } };
let dataRoot, userRoot, server, url, requests;

test.beforeEach(async ({ page }) => {
    test.setTimeout(85_000);
    page.setDefaultTimeout(10_000);
    dataRoot = await mkdtemp(path.join(tmpdir(), 'chlo-tracker-'));
    userRoot = path.join(dataRoot, 'default-user');
    for (const dir of ['characters', 'chats/archivist', 'worlds']) await mkdir(path.join(userRoot, dir), { recursive: true });
    await copyFile(path.join(root, 'default/content/default_Seraphina.png'), path.join(userRoot, 'characters', 'archivist.png'));
    const settings = JSON.parse(await readFile(path.join(root, 'default/content/settings.json'), 'utf8'));
    settings.firstRun = false;
    settings.main_api = 'openai';
    settings.extension_settings.connectionManager = {
        selectedProfile: '',
        profiles: [{ id: 'tracker-qa', name: 'Tracking model', mode: 'cc', api: 'openrouter', model: 'qa/tracker' }],
    };
    await writeFile(path.join(userRoot, 'settings.json'), JSON.stringify(settings));
    await writeFile(path.join(userRoot, 'worlds', book + '.json'), JSON.stringify({ entries: {
        0: { uid: 0, comment: 'The old picnic', key: ['riverside picnic'], constant: false, content: memoryText },
        1: { uid: 1, comment: 'Old piano', key: ['broken piano'], constant: false, content: 'Unrelated piano flashback.' },
    } }));
    await writeFile(path.join(userRoot, 'worlds', canon + '.json'), JSON.stringify({ entries: {
        0: { uid: 0, comment: 'Rivalry', key: [], constant: true, content: canonRivalry },
        1: { uid: 1, comment: 'Flirting', key: [], constant: true, content: canonFlirtation },
        2: { uid: 2, comment: 'Alliance', key: [], constant: true, content: canonAlliance },
        3: { uid: 3, comment: 'Unused', key: [], constant: true, disable: true, content: disabledCanon },
        4: { uid: 4, comment: 'Private', key: [], constant: true, content: privateCanon,
            characterFilter: [{ type: 'persona', name: 'another-avatar.png', state: 'required' }] },
    } }));
    for (const file of ['Current story', 'Next chapter', 'Alternative']) {
        await writeFile(path.join(userRoot, 'chats/archivist', file + '.jsonl'), [
            { user_name: 'Reader', character_name: 'Archivist', chat_metadata: { integrity: file } },
            { name: 'Archivist', is_user: false, mes: 'We are here.' },
        ].map(x => JSON.stringify(x)).join('\n'));
    }

    const config = path.join(dataRoot, 'config.yaml');
    await copyFile(path.join(root, 'default/config.yaml'), config);
    const socket = createServer().listen(0, '127.0.0.1');
    await once(socket, 'listening');
    url = 'http://127.0.0.1:' + socket.address().port;
    await new Promise(resolve => socket.close(resolve));
    server = spawn(process.execPath, ['server.js', '--configPath', config, '--dataRoot', dataRoot, '--port', new URL(url).port,
        '--listen', 'false', '--browserLaunchEnabled', 'false'], { cwd: root });
    let log = '';
    for (const pipe of [server.stdout, server.stderr]) pipe.on('data', chunk => { log = (log + chunk).slice(-6000); });
    for (let i = 0; ; i++) {
        if (i === 400 || server.exitCode !== null) throw new Error(log);
        try { if ((await fetch(url + '/csrf-token')).ok) break; } catch { /* Starting. */ }
        await delay(100);
    }

    requests = [];
    await page.route('**/api/backends/chat-completions/generate', async route => {
        const payload = route.request().postDataJSON();
        const all = payload.messages.map(row => row.content).join('\n');
        requests.push({ ...payload, all });
        const input = () => JSON.parse(payload.messages.find(message => message.role === 'user').content);
        let content;
        if (all.includes('Select up to two genuinely useful past memories')) {
            expect(payload.model).toBe('qa/tracker');
            content = JSON.stringify({ ids: input().turns.at(-1)?.text?.includes('stolen lunch') ? ['0'] : [] });
        } else if (all.includes('Review earlier relationships in author-supplied timeline notes')) {
            expect(payload.model).toBe('qa/tracker');
            const { sources, focusPairs } = input();
            const affection = sources.find(row => row.text.endsWith(olderAffection));
            const rivalry = sources.find(row => row.text === olderRivalry);
            const established = sources.find(row => row.text.includes(establishedAffection));
            const courierRivalry = sources.find(row => row.source === 'lorebook' && row.text === canonRivalry);
            const courierFlirtation = sources.find(row => row.source === 'lorebook' && row.text === canonFlirtation);
            const stationPartnership = sources.find(row => row.source === 'lorebook' && row.text === canonAlliance);
            const feud = focusPairs && sources.find(row => row.source === 'memory' && row.text === memoryFeud);
            const interest = focusPairs && sources.find(row => row.source === 'memory' && row.text === memoryInterest);
            content = JSON.stringify({ bonds: [
                ...(affection ? [{ message: affection.index, quote: olderAffection, pair: ['Guide', 'Visitor'], spark: 12, attractionFrom: ['Guide'] }] : []),
                ...(rivalry ? [{ message: rivalry.index, quote: olderRivalry, pair: ['Guide', 'Archivist'], grudge: 7 }] : []),
                ...(established ? [{ message: established.index, quote: establishedAffection, pair: ['Archivist', 'Reader'], spark: 14, attractionFrom: ['Archivist'] }] : []),
                ...(courierRivalry ? [{ message: courierRivalry.index, quote: canonRivalry, pair: ['Courier', 'Guide'], grudge: 9 }] : []),
                ...(courierFlirtation ? [{ message: courierFlirtation.index, quote: canonFlirtation, pair: ['Archivist', 'Courier'], spark: 7, attractionFrom: ['Courier'] }] : []),
                ...(stationPartnership ? [{ message: stationPartnership.index, quote: canonAlliance, pair: ['Ticket Clerk', 'Porter'] }] : []),
                ...(feud ? [{ message: String(feud.index), quote: memoryFeud.replace('’', '\''), pair: ['Clockmaker', 'Guide'], grudge: '8' }] : []),
                ...(interest ? [{ message: interest.index, quote: memoryInterest, pair: ['Clockmaker', 'Archivist'], spark: 7, attractionFrom: ['Clockmaker'] }] : []),
            ] });
        } else if (all.includes(thoughtRetryInstruction)) {
            expect(payload.model).toBe('qa/tracker');
            const turn = input().turns.at(-1);
            const swipe = swipeReplies.find(reply => reply.text === turn.text);
            content = JSON.stringify({ thoughts: [{ who: 'Archivist', thought: swipe?.thought ?? privateThought, inferred: true }] });
        } else if (all.includes(reviewInstruction)) {
            expect(payload.model).toBe('qa/tracker');
            const turn = input().turns.at(-1);
            const swipe = swipeReplies.find(reply => reply.text === turn.text);
            const quote = swipe?.cue ?? (turn.text === changedReply ? 'Twenty minutes later' : turn.text === firstReply ? 'Ten minutes later'
                : turn.text === appendedReply ? 'Fifteen minutes later'
                    : turn.text === nextDayReply ? 'The next morning' : '');
            const message = turn.text === changedReply ? String(turn.index) : turn.index;
            content = JSON.stringify({
                clock: quote ? { message, quote } : null,
                event: quote ? { message, quote, text: turn.text === nextDayReply ? 'The station reopened.' : 'The bell rang.' } : null,
                present: null, bonds: swipe ? [{ pair: ['Archivist', 'Visitor'], spark: swipe.spark, grudge: swipe.grudge, message, quote: turn.text }] : [],
                ...(swipe === swipeReplies[0] ? {} : {
                    thoughts: [swipe ? `${swipe.thought} ${oversizedThought}` : privateThought, narratorThought].map(thought => ({ who: 'Archivist', thought, inferred: true,
                        message: turn.index, quote: turn.text.slice(0, 40) })),
                }),
            });
            if (turn.text === changedReply) content = 'Here is the update.\n\x60\x60\x60json\n' + content + '\n\x60\x60\x60';
        } else {
            expect(payload.model).toBe('qa/writer');
            const swipeCount = requests.filter(request => request.model === 'qa/writer' && request.type === 'swipe').length;
            content = payload.type === 'swipe' ? swipeReplies[Math.min(swipeCount - 1, 1)].text : all.includes('Let’s skip to next morning') ? nextDayReply
                : (all.includes('stolen lunch') && !all.includes('Other scene') ? firstReply : 'Nothing changes.');
        }
        if (payload.stream) {
            await route.fulfill({
                contentType: 'text/event-stream',
                body: `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\ndata: [DONE]\n\n`,
            });
        } else {
            await route.fulfill({ json: { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }] } });
        }
    });
    await page.goto(url);
    await openChat(page, 'Current story');
});

test.afterEach(async () => {
    if (server?.exitCode === null && server.signalCode === null) {
        const done = once(server, 'exit');
        server.kill('SIGTERM');
        await done;
    }
    if (dataRoot) await rm(dataRoot, { recursive: true, force: true });
});

async function openChat(page, file) {
    await page.evaluate(async file => {
        const { eventSource, event_types } = await import('/scripts/events.js');
        if (!eventSource.autoFireLastArgs.has(event_types.APP_READY)) await new Promise(resolve => eventSource.once(event_types.APP_READY, resolve));
        const context = SillyTavern.getContext();
        await context.getCharacters();
        const index = context.characters.findIndex(card => card.avatar === 'archivist.png');
        if (index !== context.characterId) await context.selectCharacterById(index, { switchMenu: false });
        await context.openCharacterChat(file);
    }, file);
    await expect(page.locator('.splash-screen')).toBeHidden();
}

async function reply(page, text, stream = false) {
    await page.evaluate(async ({ message, stream }) => {
        const script = await import('/script.js');
        const { oai_settings } = await import('/scripts/openai.js');
        oai_settings.stream_openai = stream;
        oai_settings.chat_completion_source = 'openrouter';
        oai_settings.openrouter_model = 'qa/writer';
        script.setOnlineStatus('Connected');
        document.getElementById('send_textarea').value = message;
        await script.Generate('normal');
    }, { message: text, stream });
}

async function tracker(page) {
    await page.locator('#extensionsMenuButton').click();
    await page.locator('#extensionsMenu').getByRole('button', { name: 'Story Tracker', exact: true }).click();
    const panel = page.locator('#chlo-tracker');
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAccessibleName('Story Tracker');
    return panel;
}

async function trackerSettings(page) {
    const drawer = page.locator('#rm_extensions_block');
    await openTool(page, 'extensions');
    await drawer.getByRole('button', { name: 'Story Tracker', exact: true }).click();
    const settings = drawer.locator('#chlo-tracker-settings');
    await expect(settings).toBeVisible();
    return settings;
}

const latestWriter = () => requests.findLast(req => req.model === 'qa/writer')?.all ?? '';

// Existing installations may have a saved Flashbacks preference in the tracker.
async function legacyFlashbacks(page, flashbacks) {
    await page.evaluate(async flashbacks => {
        const { changeTrackerOptions } = await import('/scripts/chlolirium/story-tracker/chronicle.js');
        changeTrackerOptions({ features: { flashbacks } });
    }, flashbacks);
}

test('recovers offscreen bonds from saved story sources and adds only new days to the timeline', async ({ page }) => {
    const bookFile = path.join(userRoot, 'worlds', book + '.json');
    const lore = JSON.parse(await readFile(bookFile, 'utf8'));
    lore.entries[2] = { uid: 2, comment: 'Earlier rivalry', key: ['station argument'], content: olderRivalry };
    await writeFile(bookFile, JSON.stringify(lore));
    const earlier = { ...seed, cast: { ...seed.cast, known: [...seed.cast.known, 'Courier'] },
        events: [{ date: '2017-08-29', text: olderAffection }, ...seed.events.map(event =>
            event.kind === 'plan' ? { ...event, date: '2017-08-31' } : event)] };
    const panel = await tracker(page);
    await panel.locator('[name=import]').setInputFiles({ name: 'story.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(earlier)) });
    await panel.getByRole('button', { name: 'Close Story Tracker' }).click();
    const settings = await trackerSettings(page);
    await settings.getByLabel('Tracking connection').selectOption('tracker-qa');
    await settings.getByRole('button', { name: 'Open Tracker' }).click();
    await panel.getByRole('tab', { name: 'Characters' }).click();
    await panel.getByText('Bonds', { exact: true }).click();
    const affection = panel.getByRole('meter', { name: 'Guide / Visitor Spark' });
    await expect(affection).toHaveAttribute('value', '12');
    await expect(affection).toHaveAttribute('max', '20');
    await expect(panel.getByText('Guide → Visitor', { exact: true })).toBeVisible();
    await expect(panel.locator('[data-part=bonds]')).not.toContainText('Guide / Visitor');
    const rivalry = panel.getByRole('meter', { name: 'Guide / Archivist Grudge' });
    await expect(rivalry).toHaveAttribute('value', '7');

    await reply(page, 'Tell me about the stolen lunch. ' + establishedAffection);
    await expect(panel.locator('[data-part=clock]')).toContainText('09:10');
    await expect(panel.locator('[data-part=timeline] li')).toHaveCount(2);
    await expect(panel.getByText('The bell rang.', { exact: true })).toHaveCount(0);
    await expect(affection).toHaveAttribute('value', '12');
    await expect(rivalry).toHaveAttribute('value', '7');
    const delivered = latestWriter();
    expect(delivered).toContain('"pair":["Guide","Visitor"],"spark":12');
    expect(delivered).toContain('"pair":["Guide","Archivist"],"spark":0,"grudge":7');
    await expect(panel.getByRole('status')).toContainText('Reviewed through message #');
    await page.evaluate(async ({ canon, narratorThought }) => {
        const { chat_metadata, saveMetadata, saveSettings } = await import('/script.js');
        const { METADATA_KEY } = await import('/scripts/world-info.js');
        const { trackerStory } = await import('/scripts/chlolirium/story-tracker/chronicle.js');
        const story = trackerStory();
        const record = story.records[0];
        story.bondHistoryReviewed = 3;
        record.bondsReviewed = 3;
        story.base.bonds.push({ pair: ['Ticket Clerk', 'Porter'], spark: 15, grudge: 0 });
        record.update.bonds = [{ pair: ['Archivist', 'Reader'], spark: 1, grudge: 0 },
            { pair: ['Archivist', 'Porter'], spark: 6, grudge: 0 }];
        story.records.at(-1).update.thoughts = [{ who: 'Archivist', thought: narratorThought, inferred: true }];
        chat_metadata[METADATA_KEY] = canon;
        await saveMetadata();
        await saveSettings();
    }, { canon, narratorThought });
    const requestCount = requests.length;
    await page.reload();
    await openChat(page, 'Current story');
    await tracker(page);
    await panel.getByRole('tab', { name: 'Characters' }).click();
    await panel.getByText('Bonds', { exact: true }).click();
    await expect(panel.getByRole('meter', { name: 'Archivist / Reader Spark' })).toHaveAttribute('value', '14');
    await expect(panel.getByRole('meter', { name: 'Courier / Guide Spark' })).toHaveAttribute('value', '0');
    await expect(panel.getByRole('meter', { name: 'Courier / Guide Grudge' })).toHaveAttribute('value', '9');
    await expect(panel.getByRole('meter', { name: 'Archivist / Courier Spark' })).toHaveAttribute('value', '7');
    await expect(panel.getByRole('meter', { name: 'Ticket Clerk / Porter Spark' })).toHaveCount(0);
    await expect(panel.getByRole('meter', { name: 'Archivist / Porter Spark' })).toHaveCount(0);
    await expect(panel.getByText('Courier → Archivist', { exact: true })).toBeVisible();
    const retained = await page.evaluate(async () => {
        const { trackerStory } = await import('/scripts/chlolirium/story-tracker/chronicle.js');
        return trackerStory().base.bonds.find(row => row.pair.includes('Ticket Clerk'));
    });
    expect(retained?.spark).toBe(15);
    await panel.getByText('Thoughts', { exact: true }).click();
    await expect(panel.getByText('No thoughts for this scene.')).toBeVisible();
    const trackerRequests = requests.slice(requestCount).filter(request => request.model === 'qa/tracker').map(request => request.all).join('\n');
    expect(trackerRequests).toContain(canonRivalry);
    expect(trackerRequests).not.toContain(disabledCanon);
    expect(trackerRequests).not.toContain(privateCanon);

    await reply(page, 'Let’s skip to next morning');
    expect(latestWriter()).toContain('"pair":["Courier","Guide"],"spark":0,"grudge":9');
    expect(latestWriter()).not.toContain('"pair":["Ticket Clerk","Porter"]');
    expect(latestWriter()).not.toContain('"pair":["Archivist","Porter"]');
    expect(latestWriter()).not.toContain(narratorThought);
    await expect(panel.getByText(privateThought, { exact: false })).toBeVisible();
    await expect(panel.getByText(narratorThought, { exact: false })).toHaveCount(0);
    await panel.getByRole('tab', { name: 'Timeline' }).click();
    await expect(panel.getByText('The station reopened.', { exact: true })).toBeVisible();
    await expect(panel.locator('[data-part=timeline] li')).toHaveCount(3);
    await expect(panel.locator('[data-part=plans]')).toContainText('Train planned.');
});

test.describe('tracker with a Russian browser locale', () => {
    test.use({ locale: 'ru-RU' });

    test('keeps numeric dates and recovers omitted relationships from the selected book with recall off', async ({ page }) => {
        await page.evaluate(() => localStorage.setItem('language', 'en'));
        await page.reload();
        await openChat(page, 'Current story');
        expect(await page.evaluate(() => navigator.language)).toBe('ru-RU');
        const bookFile = path.join(userRoot, 'worlds', book + '.json');
        const memories = JSON.parse(await readFile(bookFile, 'utf8'));
        memories.entries[2] = { uid: 2, comment: 'Earlier feud', content: memoryFeud };
        memories.entries[3] = { uid: 3, comment: 'The letters', content: memoryInterest };
        await writeFile(bookFile, JSON.stringify(memories));

        const settings = await trackerSettings(page);
        const open = settings.getByRole('button', { name: 'Open Tracker' });
        await legacyFlashbacks(page, false);
        await open.click();
        const panel = page.getByRole('region', { name: 'Story Tracker' });
        const close = panel.getByRole('button', { name: 'Close Story Tracker' });
        const story = { ...seed, name: 'Station — History', cast: { present: ['Guide', 'Archivist'], known: ['Clockmaker'] },
            bonds: [{ pair: ['Guide', 'Archivist'], spark: 18 }] };
        await panel.locator('[name=import]').setInputFiles({ name: 'story.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(story)) });
        await close.click();
        await trackerSettings(page);
        await settings.getByLabel('Tracking connection').selectOption('tracker-qa');
        await open.click();
        await expect(panel.locator('[data-part=clock]')).toHaveText('30.08.2017 · 09:00');
        await expect(panel.locator('[data-part=timeline] time')).toHaveText('09.08.2017');
        await expect(panel.locator('[data-part=plans]')).toContainText('30.08.2017 at 17:00');
        await expect(panel.locator('details[data-section=flashbacks]')).toHaveCount(0);
        await panel.getByRole('tab', { name: 'Characters' }).click();
        await panel.getByText('Bonds', { exact: true }).click();
        await expect(panel.getByRole('meter', { name: 'Clockmaker / Guide Grudge' })).toHaveAttribute('value', '8');
        await expect(panel.getByRole('meter', { name: 'Clockmaker / Archivist Spark' })).toHaveAttribute('value', '7');
        await expect(panel.getByRole('meter', { name: 'Guide / Archivist Spark' })).toHaveAttribute('value', '18');
        await expect(panel.getByRole('meter', { name: 'Archivist / Courier Spark' })).toHaveCount(0);

        await close.click();
        await trackerSettings(page);
        const before = requests.length;
        await settings.getByRole('button', { name: 'Update now' }).click();
        await expect.poll(() => requests.slice(before).some(request => request.all.includes('Review earlier relationships'))).toBe(true);
        await expect(settings.locator(':scope > [data-part=status]')).toHaveText('Reviewed earlier relationships.');
        await open.click();
        await reply(page, 'Tell me about the stolen lunch.');
        expect(latestWriter()).toContain('"pair":["Clockmaker","Guide"],"spark":0,"grudge":8');
        expect(latestWriter()).toContain('"pair":["Clockmaker","Archivist"],"spark":7');
        expect(latestWriter()).not.toContain(memoryText);
        expect(latestWriter()).toContain('"date":"2017-08-30"');
    });
});

test('resumes automatic tracking on a later streamed reply while the panel is closed', async ({ page }) => {
    const panel = await tracker(page);
    await panel.locator('[name=import]').setInputFiles({ name: 'story.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(seed)) });
    await panel.getByRole('button', { name: 'Close Story Tracker' }).click();
    const settings = await trackerSettings(page);
    await settings.getByLabel('Tracking connection').selectOption('tracker-qa');
    const automatic = settings.getByLabel('Update after each message');
    await expect(automatic).toBeChecked();
    await automatic.uncheck();
    await automatic.check();
    await settings.getByRole('button', { name: 'Open Tracker' }).click();
    let failed = false;
    await page.route('**/api/backends/chat-completions/generate', async route => {
        const request = route.request().postDataJSON();
        if (!failed && request.messages[0]?.content.includes(reviewInstruction)) {
            failed = true;
            await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: 'Please try again.' } }] } });
            return;
        }
        if (request.stream && request.model === 'qa/writer') {
            // The Stop button can disappear before a reply is committed.
            await page.locator('#mes_stop').evaluate(button => { button.style.display = 'none'; });
        }
        await route.fallback();
    });

    await reply(page, 'Tell me about the stolen lunch.');
    await expect(panel.getByRole('status')).toContainText('Update now');
    await panel.getByRole('button', { name: 'Close Story Tracker' }).click();
    await reply(page, 'Other scene: read the schedule.', true);
    await expect.poll(async () => JSON.parse(await readFile(path.join(userRoot, 'settings.json'), 'utf8'))
        .extension_settings.chloStoryTracker?.stories?.[0]?.records?.length).toBe(4);
    await tracker(page);
    await expect(panel.locator('[data-part=clock]')).toContainText('09:10');
});

test('refreshes thoughts and bonds for a player message with the tracker closed', async ({ page }) => {
    const panel = await tracker(page);
    const tracked = { ...seed, bonds: [{ pair: ['Archivist', 'Visitor'], spark: 7 }] };
    await panel.locator('[name=import]').setInputFiles({ name: 'story.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(tracked)) });
    await panel.getByRole('button', { name: 'Close Story Tracker' }).click();
    let settings = await trackerSettings(page);
    await settings.getByLabel('Tracking connection').selectOption('tracker-qa');
    const line = 'I told the Archivist that the Visitor asked for another meeting.';
    const thought = 'I did not expect the Visitor to come looking for me. I thought I would have until morning to decide what to tell them, and now I need to choose before they come through that door.';
    let reviews = 0;
    await page.route('**/api/backends/chat-completions/generate', async route => {
        const request = route.request().postDataJSON();
        const input = request.model === 'qa/tracker' && JSON.parse(request.messages[1].content);
        const turn = input?.turns?.at(-1);
        if (turn?.text !== line) return route.fallback();
        reviews++;
        if (reviews > 1) {
            expect(request.messages[0].content).toContain(thoughtRetryInstruction);
            expect(input.turns).toHaveLength(1);
            expect(input).not.toHaveProperty('preset');
            expect(input).not.toHaveProperty('bonds');
        }
        const content = JSON.stringify(reviews === 1 ? { clock: null, event: null, present: null,
            bonds: [{ pair: ['Archivist', 'Visitor'], spark: 9, grudge: 0, message: turn.index, quote: line }],
            thoughts: [{ who: 'Archivist', thought: oversizedThought, inferred: true, message: turn.index, quote: line }],
        } : { thoughts: [{ who: 'Archivist', thought, inferred: true }] });
        await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content } }] } });
    });

    await page.evaluate(async line => {
        const { sendMessageAsUser } = await import('/script.js');
        await sendMessageAsUser(line, '', null, false, 'Reader');
    }, line);
    await expect.poll(() => reviews).toBe(2);
    await settings.getByRole('button', { name: 'Open Tracker' }).click();
    await panel.getByRole('tab', { name: 'Characters' }).click();
    await panel.getByText('Thoughts', { exact: true }).click();
    await expect(panel.getByText(thought, { exact: false })).toBeVisible();
    await panel.getByText('Bonds', { exact: true }).click();
    await expect(panel.getByRole('meter', { name: 'Archivist / Visitor Spark' })).toHaveAttribute('value', '9');
    await expect(panel.locator('[data-part=clock]')).toContainText('09:00');
    await panel.getByRole('tab', { name: 'Timeline' }).click();
    await expect(panel.locator('[data-part=plans]')).toContainText('Train planned.');

    const saved = await page.evaluate(async () => {
        const { trackerStory } = await import('/scripts/chlolirium/story-tracker/chronicle.js');
        const { saveSettings } = await import('/script.js');
        const record = trackerStory().records.at(-1);
        const recovered = structuredClone(record);
        record.update.thoughts = [];
        record.update.note = 'The tracking model didn’t supply a usable character thought.';
        await saveSettings();
        return recovered;
    });
    await panel.getByRole('button', { name: 'Close Story Tracker' }).click();
    settings = await trackerSettings(page);
    const beforeRepair = requests.length;
    await settings.getByRole('button', { name: 'Update now' }).click();
    await expect.poll(() => page.evaluate(async () => {
        const { trackerStory } = await import('/scripts/chlolirium/story-tracker/chronicle.js');
        return trackerStory().records.at(-1);
    })).toEqual(saved);
    expect(reviews).toBe(3);
    expect(requests).toHaveLength(beforeRepair);
});

test('sends the preset blocks and confirms their delivery from the accepted chat request', async ({ page }) => {
    const names = Object.entries(trackerBlockLabels);
    const presetContext = 'An unused prompt for the tracker reference.';
    await page.evaluate(async ({ names, presetContext }) => {
        const { getChatCompletionPreset, saveChatCompletionPromptPreset } = await import('/scripts/openai.js');
        const preset = getChatCompletionPreset();
        const rows = names.map(([identifier, name]) => ({ identifier, name, content: '', role: 'system', system_prompt: false,
            injection_position: 1, injection_depth: 1, injection_order: 100 }));
        rows.push({ identifier: 'unused-qa', name: 'Disabled reference', content: presetContext, role: 'system', system_prompt: false });
        preset.prompts.push(...rows);
        for (const { order } of preset.prompt_order) order.push(...rows.map(({ identifier }) => ({ identifier, enabled: identifier !== 'unused-qa' })));
        await saveChatCompletionPromptPreset('Tracker QA', preset, { select: true, apply: true });
    }, { names, presetContext });

    const config = page.locator('#rn-left-rail [data-rn-key="aiconfig"]');
    await config.click();
    await page.locator('#openai-tab-btn-prompts').click();
    await page.locator('[data-pm-identifier="chlo-tracker-timeline"] .prompt-manager-edit-action').click();
    await expect(page.locator('#completion_prompt_manager_popup_entry_source')).toHaveText('Story Tracker fills this block when the chat request is built.');
    await expect(page.locator('#completion_prompt_manager_popup_entry_form_prompt')).toBeHidden();
    await config.click();

    const panel = await tracker(page);
    const check = panel.locator('[data-part=delivery]');
    await panel.locator('[name=import]').setInputFiles({ name: 'story.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(seed)) });
    await panel.getByRole('button', { name: 'Close Story Tracker' }).click();
    let settings = await trackerSettings(page);
    await settings.getByLabel('Tracking connection').selectOption('tracker-qa');
    await settings.getByLabel('Thought sharing').selectOption('next-message');
    await settings.getByText('Appearance', { exact: true }).click();
    await settings.getByLabel('Sent checkmark').fill('#29aa61');
    await settings.getByRole('button', { name: 'Open Tracker' }).click();

    await reply(page, 'Tell me about the stolen lunch.', true);
    const sent = latestWriter();
    for (const header of ['current continuity', 'relevant flashbacks', 'cast and bonds']) {
        expect(sent.split('Story Tracker: ' + header)).toHaveLength(2);
    }
    expect(sent).toContain(memoryText);
    expect(sent).not.toContain(presetContext);
    await expect(check).toHaveAttribute('title', /Sent to chat: Timeline, Flashbacks, Cast & Bonds/);
    await expect(check).toHaveCSS('color', 'rgb(41, 170, 97)');
    await expect(panel.locator('[data-part=clock]')).toContainText('09:10');
    const review = requests.find(req => req.all.includes(reviewInstruction));
    const input = JSON.parse(review.messages.find(message => message.role === 'user').content);
    expect(input.preset.name).toBe('Tracker QA');
    expect(input.preset.settings.prompts).toContainEqual(expect.objectContaining({ identifier: 'unused-qa', content: presetContext }));
    expect(input.preset.activeOrder).toContainEqual({ identifier: 'unused-qa', enabled: false });

    await reply(page, 'Other scene: read the schedule.');
    expect(latestWriter()).toContain(privateThought);
    expect(latestWriter()).not.toContain(narratorThought);
    expect(latestWriter()).not.toContain(memoryText);
    await expect(check).toHaveAttribute('title', /Reviewed through message #/);

    await page.evaluate(async () => {
        const { eventSource, event_types } = await import('/scripts/events.js');
        eventSource.once(event_types.CHAT_COMPLETION_SETTINGS_READY, payload => {
            payload.messages = payload.messages.filter(message => !String(message.content).includes('Story Tracker:'));
        });
    });
    await reply(page, 'Other scene: read the schedule again.');
    expect(latestWriter()).not.toContain('Story Tracker:');
    await expect(check).toHaveAttribute('title', 'No tracker data in the last chat request');
    await expect(check).toHaveCSS('color', 'rgb(146, 146, 146)');

    await panel.getByRole('button', { name: 'Close Story Tracker' }).click();
    settings = await trackerSettings(page);
    await settings.getByLabel('Enable Story Tracker').uncheck();
    await expect(settings.getByRole('button', { name: 'Update now' })).toBeDisabled();
    await settings.getByRole('button', { name: 'Open Tracker' }).click();
    await expect(check).toHaveAttribute('title', 'Story Tracker paused');
    await panel.getByRole('button', { name: 'Close Story Tracker' }).click();
    const requestCount = requests.length;
    await reply(page, 'Tell me about the stolen lunch.');
    expect(latestWriter()).not.toContain('Story Tracker:');
    expect(requests.slice(requestCount).map(request => request.model)).toEqual(['qa/writer']);
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const phone = viewport.width === 390;
    test.describe(`${phone ? 'phone' : 'desktop'}`, () => {
        test.use({ viewport, hasTouch: phone, isMobile: phone });

        async function fold(panel) {
            await panel.getByRole('button', { name: phone ? 'Close Story Tracker' : 'Collapse Story Tracker' }).click();
        }

        async function unfold(page, panel) {
            if (phone) {
                await page.locator('.cm-brand').tap();
                await page.locator('.cm-tracker').tap();
                await expect(panel).toBeVisible();
            } else {
                await panel.getByRole('button', { name: 'Expand Story Tracker' }).click();
            }
        }

        test('edits and restores Story Tracker agent prompts through Extensions', async ({ page }) => {
            const panel = await tracker(page);
            const close = panel.getByRole('button', { name: 'Close Story Tracker' });
            await panel.locator('[name=import]').setInputFiles({ name: 'story.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(seed)) });
            await close.click();
            const settings = await trackerSettings(page);
            const open = settings.getByRole('button', { name: 'Open Tracker' });
            const prompts = settings.locator('[data-part=agent-prompts]');
            const summary = prompts.getByText('Agent prompts', { exact: true });
            const choice = prompts.getByRole('combobox', { name: 'Prompt', exact: true });
            const instructions = prompts.getByRole('textbox', { name: 'Instructions' });
            const save = prompts.getByRole('button', { name: 'Save prompt' });
            const restore = prompts.getByRole('button', { name: 'Restore default' });
            const systemPrompt = phrase => requests.findLast(row => row.model === 'qa/tracker' && row.messages[0].content.includes(phrase))?.messages[0].content ?? '';
            await settings.getByLabel('Tracking connection').selectOption('tracker-qa');
            await expect(settings.locator(':scope > [data-part=status]')).toHaveText('Reviewed earlier relationships.');

            await summary.click();
            await expect(instructions).toHaveValue(new RegExp(reviewInstruction));
            await expect(restore).toBeDisabled();
            await choice.selectOption('thoughts');
            const builtInThoughts = await instructions.inputValue();
            expect(builtInThoughts).toContain('short first-person paragraph');
            const thoughts = 'Write brief inner thoughts in the speaker’s own voice.';
            await instructions.fill(thoughts);

            const earlier = 'Review earlier relationships in author-supplied timeline notes';
            const historyLine = 'Account for each NPC in earlier conversations independently.';
            await choice.selectOption('history');
            const history = await instructions.inputValue() + '\n' + historyLine;
            await instructions.fill(history);
            await save.click();
            await expect(prompts.getByRole('status')).toHaveText('Prompt saved.');
            await expect.poll(() => systemPrompt(earlier)).toContain(historyLine);

            await choice.selectOption('thoughts');
            await expect(instructions).toHaveValue(thoughts);
            await save.click();
            const recall = 'Select up to two genuinely useful past memories';
            const flashbackLine = 'Favor memories about questions the reader has just asked.';
            await expect(choice.locator('option[value=flashbacks]')).toHaveCount(0);
            const flashbacks = await page.evaluate(async line => {
                const { trackerAgentPrompts } = await import('/scripts/chlolirium/story-tracker/prompts.js');
                const { setTrackerAgentPrompt } = await import('/scripts/chlolirium/story-tracker/chronicle.js');
                const prompt = trackerAgentPrompts.flashbacks.text + '\n' + line;
                setTrackerAgentPrompt('flashbacks', prompt);
                return prompt;
            }, flashbackLine);
            await expect.poll(async () => JSON.parse(await readFile(path.join(userRoot, 'settings.json'), 'utf8'))
                .extension_settings.chloStoryTracker.agentPrompts).toEqual({ history, thoughts, flashbacks });

            await page.reload();
            await openChat(page, 'Current story');
            await trackerSettings(page);
            await summary.click();
            await choice.selectOption('thoughts');
            await expect(instructions).toHaveValue(thoughts);
            await expect(prompts.locator('[data-part=agent-prompt-format]')).toHaveText('{"clock":null,"event":null,"present":null,"castEvidence":null,"bonds":[],"thoughts":[]}');
            await open.click();
            await reply(page, 'Tell me about the stolen lunch.');
            await expect(panel.getByRole('status')).toContainText('Reviewed through message #');
            expect(systemPrompt(reviewInstruction)).toContain(thoughts);
            expect(systemPrompt(recall)).toContain(flashbackLine);
            expect(latestWriter()).toContain(memoryText);
            expect(latestWriter()).not.toContain(thoughts);
            expect(latestWriter()).not.toContain(flashbackLine);

            await close.click();
            await trackerSettings(page);
            await restore.click();
            await expect(instructions).toHaveValue(builtInThoughts);
            await expect(prompts.getByRole('status')).toHaveText('Default prompt restored.');
            await expect.poll(async () => JSON.parse(await readFile(path.join(userRoot, 'settings.json'), 'utf8'))
                .extension_settings.chloStoryTracker.agentPrompts).toEqual({ history, flashbacks });
            await open.click();
            await reply(page, 'Other scene: read the schedule.');
            await expect.poll(() => systemPrompt(reviewInstruction)).toContain(builtInThoughts);
        });

        test('switches tracker sections independently and keeps the saved data for disabled sections', async ({ page }) => {
            let settings = await trackerSettings(page);
            const feature = name => settings.getByRole('checkbox', { name, exact: true });
            const sharing = () => settings.getByLabel('Thought sharing');
            await expect(feature('Flashbacks')).toHaveCount(0);
            await legacyFlashbacks(page, false);
            for (const name of ['Timeline', 'Cast', 'Thoughts', 'Bonds']) {
                await expect(feature(name)).toBeChecked();
                await feature(name).uncheck();
            }
            await expect(sharing()).toBeDisabled();
            await settings.getByRole('button', { name: 'Open Tracker' }).click();
            const panel = page.getByRole('region', { name: 'Story Tracker' });
            const sections = panel.locator('details[data-section]:visible > summary');
            const close = panel.getByRole('button', { name: 'Close Story Tracker' });
            const delivery = panel.locator('[data-part=delivery]');
            const directedBond = { pair: ['Archivist', 'Visitor'], spark: 7, grudge: 0, attractionFrom: ['Visitor'] };
            const tracked = { ...seed, bonds: [directedBond] };
            await panel.locator('[name=import]').setInputFiles({ name: 'story.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(tracked)) });
            await expect(panel.getByRole('status')).toHaveText('All tracker features are off.');
            await expect(sections).toHaveCount(0);
            await expect(panel.getByRole('tablist')).toBeHidden();
            await expect(delivery).toHaveAttribute('title', 'All tracker features are off');

            await close.click();
            settings = await trackerSettings(page);
            await expect(settings.getByRole('button', { name: 'Update now' })).toBeDisabled();
            await settings.getByLabel('Tracking connection').selectOption('tracker-qa');
            await feature('Bonds').check();
            await settings.getByRole('button', { name: 'Open Tracker' }).click();
            await expect(panel.getByRole('tab')).toHaveText(['Characters']);
            await expect(panel.getByRole('tab', { selected: true })).toHaveText('Characters');
            await expect(sections).toHaveText(['Bonds']);
            await expect(panel.locator('[data-part=clock]')).toHaveText(seed.name);
            await reply(page, 'Tell me about the stolen lunch.');
            await expect(panel.getByRole('status')).toContainText('Reviewed through message #');
            await expect(delivery).toHaveAttribute('title', /^Sent to chat: Bonds ·/);
            expect(latestWriter()).toContain('"pair":["Archivist","Visitor"],"spark":7');
            for (const excluded of ['Story Tracker: current continuity', '"sceneCast":', privateThought, memoryText]) {
                expect(latestWriter()).not.toContain(excluded);
            }
            const review = requests.find(req => req.all.includes(reviewInstruction));
            const input = JSON.parse(review.messages.find(message => message.role === 'user').content);
            expect(input.bonds).toEqual([directedBond]);
            expect(input).not.toHaveProperty('clock');
            expect(input).not.toHaveProperty('cast');

            await close.click();
            settings = await trackerSettings(page);
            await feature('Bonds').uncheck();
            await legacyFlashbacks(page, true);
            await expect(settings.getByRole('button', { name: 'Update now' })).toBeDisabled();
            await expect.poll(async () => JSON.parse(await readFile(path.join(userRoot, 'settings.json'), 'utf8'))
                .extension_settings.chloStoryTracker.features).toEqual({ timeline: false, cast: false, thoughts: false, bonds: false, flashbacks: true });
            await settings.getByRole('button', { name: 'Open Tracker' }).click();
            await expect(panel.getByRole('tablist')).toBeHidden();
            await expect(sections).toHaveCount(0);
            const requestCount = requests.length;
            await reply(page, 'What else do you remember about the stolen lunch?');
            await expect(delivery).toHaveAttribute('title', /^Sent to chat: Flashbacks ·/);
            expect(latestWriter()).toContain(memoryText);
            expect(latestWriter()).not.toContain('"relationships":');
            expect(requests.slice(requestCount).map(request => request.model)).toEqual(['qa/tracker', 'qa/writer']);

            await close.click();
            settings = await trackerSettings(page);
            await feature('Bonds').check();
            await settings.getByRole('button', { name: 'Open Tracker' }).click();
            await expect(sections).toHaveText(['Bonds']);
            await panel.getByText('Bonds', { exact: true }).click();
            const pair = panel.getByRole('rowheader');
            const spark = panel.getByRole('meter', { name: 'Archivist / Visitor Spark' });
            const grudge = panel.getByRole('meter', { name: 'Archivist / Visitor Grudge' });
            await expect(pair).toHaveText(['Visitor → Archivist']);
            await expect(spark).toHaveAttribute('value', '7');
            await expect(spark).toHaveAttribute('max', '20');
            await expect(grudge).toHaveAttribute('value', '0');
            const [pairBox, sparkBox, grudgeBox] = await Promise.all([pair.boundingBox(), spark.boundingBox(), grudge.boundingBox()]);
            expect(pairBox.height).toBeGreaterThanOrEqual(40);
            expect(sparkBox.height).toBeGreaterThanOrEqual(10);
            expect(sparkBox.width).toBeGreaterThanOrEqual(40);
            expect(sparkBox.y).toBeCloseTo(grudgeBox.y);
        });

        test('shares only the selected reply thought on a new message', async ({ page }) => {
            const panel = await tracker(page);
            await panel.locator('[name=import]').setInputFiles({ name: 'story.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(seed)) });
            const close = panel.getByRole('button', { name: 'Close Story Tracker' });
            const thoughts = panel.locator('[data-part=thoughts]');
            const last = page.locator('#chat .last_mes');
            const delivery = panel.locator('[data-part=delivery]');
            const status = panel.locator('[data-part=status]');
            await close.click();
            let settings = await trackerSettings(page);
            await settings.getByLabel('Tracking connection').selectOption('tracker-qa');
            await legacyFlashbacks(page, false);
            await expect(settings.getByLabel('Thought sharing')).toHaveValue('tracker-only');
            await settings.getByLabel('Thought sharing').selectOption('next-message');
            await settings.getByRole('button', { name: 'Open Tracker' }).click();

            await reply(page, 'Tell me about the stolen lunch.', phone);
            await expect(thoughts).toContainText(privateThought);
            expect(latestWriter()).not.toContain('"thoughts":');
            await expect(delivery).toHaveAttribute('title', /^Sent to chat: Timeline, Cast & Bonds ·/);

            await reply(page, 'Other scene: wait by the door.', phone);
            expect(latestWriter()).toContain(privateThought);
            await expect(status).toContainText('Reviewed through message #4.');
            await fold(panel);
            const swipe = async direction => {
                if (phone && await panel.isVisible()) await fold(panel);
                await page.waitForFunction(async () => (await import('/script.js')).isSwipingAllowed());
                await last.locator('.swipe_' + direction).click();
                if (phone) await unfold(page, panel);
            };
            await swipe('right');
            await expect(last.locator('.mes_text')).toContainText(swipeReplies[0].text);
            expect(latestWriter()).not.toContain('"thoughts":');
            expect(latestWriter()).toContain('"relationships":');
            await expect(thoughts).toContainText(swipeReplies[0].thought);

            await swipe('right');
            await expect(thoughts).toContainText(swipeReplies[1].thought);
            expect(latestWriter()).not.toContain('"thoughts":');
            const beforeBrowsing = requests.length;
            await swipe('left');
            await expect(thoughts).toContainText(swipeReplies[0].thought);
            expect(requests).toHaveLength(beforeBrowsing);

            await reply(page, 'Other scene: I reach for the window.', phone);
            expect(latestWriter()).toContain(swipeReplies[0].thought);
            expect(latestWriter()).not.toContain(swipeReplies[1].thought);
            await expect(delivery).toHaveAttribute('title', /^Sent to chat: Timeline, Cast, Bonds & Thoughts ·/);
            await expect(last.locator('.mes_text')).not.toContainText(swipeReplies[0].thought);
            await expect(status).toContainText('Reviewed through message #6.');

            for (const type of ['continue', 'regenerate', 'normal']) {
                const before = requests.filter(request => request.model === 'qa/writer').length;
                await page.evaluate(async type => {
                    document.getElementById('send_textarea').value = '';
                    await (await import('/script.js')).Generate(type);
                }, type);
                expect(requests.filter(request => request.model === 'qa/writer')).toHaveLength(before + 1);
                expect(latestWriter()).not.toContain('"thoughts":');
            }

            await close.click();
            settings = await trackerSettings(page);
            await settings.getByLabel('Thought sharing').selectOption('tracker-only');
            await expect(settings.getByRole('checkbox', { name: 'Thoughts', exact: true })).toBeChecked();
            await settings.getByRole('button', { name: 'Open Tracker' }).click();
            await swipe('right');
            await expect(thoughts).toContainText(swipeReplies[1].thought);
            expect(latestWriter()).not.toContain('"thoughts":');
            await reply(page, 'Other scene: I open the window.', phone);
            expect(latestWriter()).not.toContain('"thoughts":');
            expect(latestWriter()).toContain('"sceneCast":');
            await expect(delivery).toHaveAttribute('title', /^Sent to chat: Timeline, Cast & Bonds ·/);
            await expect(thoughts).toContainText(privateThought);
            await expect.poll(async () => JSON.parse(await readFile(path.join(userRoot, 'settings.json'), 'utf8'))
                .extension_settings.chloStoryTracker.sendThoughts).toBe(false);
        });

        test('refreshes generated swipes and restores saved thoughts and bonds without another request', async ({ page }) => {
            test.setTimeout(120_000);
            const file = 'Swipe story';
            const original = 'The archivist reaches for the bell.';
            const unreviewed = 'The Archivist looks at the station clock.';
            await writeFile(path.join(userRoot, 'chats/archivist', file + '.jsonl'), [
                { user_name: 'Reader', character_name: 'Archivist', chat_metadata: { integrity: file } },
                { name: 'Archivist', is_user: false, mes: 'We are here.' },
                { name: 'Reader', is_user: true, mes: 'Tell me about the stolen lunch.' },
                { name: 'Archivist', is_user: false, mes: original, swipe_id: 0, swipes: [original, unreviewed], swipe_info: [{}, {}] },
            ].map(value => JSON.stringify(value)).join('\n'));
            await openChat(page, file);
            const panel = await tracker(page);
            await panel.locator('[name=import]').setInputFiles({ name: 'story.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(seed)) });
            await panel.getByRole('button', { name: 'Close Story Tracker' }).click();
            const settings = await trackerSettings(page);
            await settings.getByLabel('Tracking connection').selectOption('tracker-qa');
            await settings.getByRole('button', { name: 'Open Tracker' }).click();
            if (phone) {
                // Exercise an already-linked timeline saved before the reply anchor existed.
                await page.evaluate(async () => {
                    const { trackerStory } = await import('/scripts/chlolirium/story-tracker/chronicle.js');
                    const { saveSettings } = await import('/script.js');
                    delete trackerStory().anchor;
                    await saveSettings();
                });
                await page.reload();
                await openChat(page, file);
                await tracker(page);
            }
            const characters = panel.getByRole('tab', { name: 'Characters' });
            await characters.click();
            await fold(panel);
            await page.evaluate(async () => {
                const script = await import('/script.js');
                const { oai_settings } = await import('/scripts/openai.js');
                oai_settings.stream_openai = true;
                oai_settings.chat_completion_source = 'openrouter';
                oai_settings.openrouter_model = 'qa/writer';
                script.setOnlineStatus('Connected');
            });
            const last = page.locator('#chat .last_mes');
            const clock = panel.locator('[data-part=clock]');
            const indicator = panel.locator('[data-part=delivery]');
            const swipe = async direction => {
                if (phone && await panel.isVisible()) await fold(panel);
                await page.waitForFunction(async () => (await import('/script.js')).isSwipingAllowed());
                await last.locator('.swipe_' + direction).click();
                if (phone) await unfold(page, panel);
            };
            const reviewCount = () => requests.filter(request => request.all.includes(reviewInstruction)).length;
            const thoughtRetryCount = () => requests.filter(request => request.all.includes(thoughtRetryInstruction)).length;
            const assertReview = async (reply, time) => {
                await expect(clock).toContainText(time);
                if (!phone) await unfold(page, panel);
                await expect(characters).toHaveAttribute('aria-selected', 'true');
                for (const section of ['thoughts', 'bonds']) {
                    const detail = panel.locator(`details[data-section="${section}"]`);
                    if (await detail.getAttribute('open') === null) await detail.locator('summary').click();
                }
                await expect(panel.getByText(`Archivist (inferred): ${reply.thought}`, { exact: true })).toBeVisible();
                await expect(panel.getByRole('meter', { name: 'Archivist / Visitor Spark' })).toHaveAttribute('value', String(reply.spark));
                await expect(panel.getByRole('meter', { name: 'Archivist / Visitor Grudge' })).toHaveAttribute('value', String(reply.grudge));
                await expect(panel.getByText('The bell rang.', { exact: true })).toHaveCount(0);
                await fold(panel);
            };
            await expect(last.locator('.mes_text')).toContainText(original);
            await swipe('right');
            await expect(last.locator('.mes_text')).toContainText(unreviewed);
            await expect(panel.locator('[data-part=status]')).toHaveText('No saved tracker review for this swipe.');
            await expect(clock).toContainText('09:00');
            expect(reviewCount()).toBe(0);

            let finishReview;
            let reviewStarted = false;
            const reviewGate = new Promise(resolve => { finishReview = resolve; });
            const holdReview = async route => {
                const request = route.request().postDataJSON();
                if (request.messages[0]?.content.includes(reviewInstruction) && JSON.parse(request.messages[1].content).turns.at(-1)?.text === swipeReplies[0].text) {
                    reviewStarted = true;
                    await reviewGate;
                }
                await route.fallback();
            };
            await page.route('**/api/backends/chat-completions/generate', holdReview);
            try {
                await swipe('right');
                await expect(last.locator('.mes_text')).toContainText(swipeReplies[0].text);
                await expect(indicator).toHaveClass(/is-sent/);
                await expect.poll(() => reviewStarted).toBe(true);
                await swipe('left');
                await expect(last.locator('.mes_text')).toContainText(unreviewed);
            } finally {
                finishReview();
            }
            await expect.poll(async () => JSON.parse(await readFile(path.join(userRoot, 'settings.json'), 'utf8'))
                .extension_settings.chloStoryTracker?.stories?.[0]?.alternateReviews?.at(-1)?.update.thoughts?.[0]?.thought).toBe(swipeReplies[0].thought);
            await page.unroute('**/api/backends/chat-completions/generate', holdReview);
            await swipe('right');
            await assertReview(swipeReplies[0], '09:10');
            expect(reviewCount()).toBe(1);
            expect(thoughtRetryCount()).toBe(1);

            await swipe('right');
            await expect(last.locator('.mes_text')).toContainText(swipeReplies[1].text);
            expect(latestWriter()).toContain('"time":"09:00"');
            expect(latestWriter()).not.toContain('"time":"09:10"');
            await assertReview(swipeReplies[1], '09:20');
            expect(reviewCount()).toBe(2);

            await swipe('left');
            await assertReview(swipeReplies[0], '09:10');
            await swipe('right');
            await assertReview(swipeReplies[1], '09:20');
            expect(reviewCount()).toBe(2);
            expect(thoughtRetryCount()).toBe(1);
            expect(requests.filter(request => request.model === 'qa/writer')).toHaveLength(2);
            await page.evaluate(async appended => {
                const script = await import('/script.js');
                script.chat.at(-1).mes += '\n\n' + appended;
                script.syncMesToSwipe();
                await script.saveChatConditional();
                await script.eventSource.emit(script.event_types.MESSAGE_EDITED, script.chat.length - 1);
            }, appendedReply);
            if (phone) await unfold(page, panel);
            await expect(clock).toContainText('09:35');
            if (!phone) {
                await expect.poll(async () => JSON.parse(await readFile(path.join(userRoot, 'settings.json'), 'utf8'))
                    .extension_settings.chloStoryTracker?.stories?.[0]?.records?.at(-1)?.update.clock.time).toBe('09:35');
                await page.reload();
                await openChat(page, file);
                await tracker(page);
                await expect(clock).toContainText('09:35');
            }
        });

        test('keeps the empty tracker usable after reopening in the phone tray or dragging on desktop', async ({ page }) => {
            const panel = await tracker(page);
            const close = panel.getByRole('button', { name: 'Close Story Tracker' });
            const collapse = panel.getByRole('button', { name: 'Collapse Story Tracker' });
            await expect(panel).toHaveCSS('position', phone ? 'static' : 'fixed');
            let moved;
            if (phone) {
                const controls = page.locator('#chlo-mobile');
                const trackerButton = controls.locator('.cm-tracker');
                await expect(controls.locator('#cm-tracker-slot #chlo-tracker')).toBeVisible();
                await expect(trackerButton).toHaveAttribute('aria-expanded', 'true');
                await expect(collapse).toBeHidden();
                await controls.locator('.cm-visibility').tap();
                await expect(panel).toBeHidden();
                await expect(controls.locator('#cm-message-visibility')).toBeVisible();
                await trackerButton.tap();
                await expect(panel).toBeVisible();
                await expect(controls.locator('#cm-message-visibility')).toBeHidden();
                await page.touchscreen.tap(155, 640);
                await expect(panel).toBeHidden();
                await unfold(page, panel);
                await expect(page.locator('#chlo-tracker')).toHaveCount(1);
            } else {
                const original = await panel.boundingBox();
                const title = await panel.getByRole('heading', { name: 'Story Tracker' }).boundingBox();
                await page.mouse.move(title.x + title.width / 2, title.y + title.height / 2);
                await page.mouse.down();
                await page.mouse.move(2, viewport.height - 2, { steps: 6 });
                await page.mouse.up();
                moved = await panel.boundingBox();
                const rail = await page.locator('#rn-left-rail').boundingBox();
                expect(moved.x).toBeGreaterThanOrEqual(rail ? rail.x + rail.width : 0);
                expect(moved.y).toBeGreaterThan(original.y);
                expect(moved.height).toBe(original.height);
                expect(moved.y + moved.height).toBeLessThanOrEqual(viewport.height);
                const [closeIcon, collapseIcon] = await Promise.all([close.locator('i').boundingBox(), collapse.locator('i').boundingBox()]);
                expect(closeIcon.y + closeIcon.height / 2).toBeCloseTo(collapseIcon.y + collapseIcon.height / 2);
            }
            await close.click();
            const settings = await trackerSettings(page);
            const appearance = settings.locator('[data-part=appearance]');
            await appearance.getByText('Appearance', { exact: true }).click();
            await expect(appearance).toHaveAttribute('open', '');
            const swatches = appearance.locator('input[type=color]');
            await expect(swatches).toHaveCount(6);
            const colors = await swatches.evaluateAll(inputs => inputs.map(input => {
                const swatch = input.getBoundingClientRect();
                const row = input.closest('label').getBoundingClientRect();
                return {
                    round: swatch.width === swatch.height && getComputedStyle(input).borderRadius === '50%',
                    aligned: Math.abs(swatch.right - row.right) < 1 && Math.abs((swatch.top + swatch.bottom) - (row.top + row.bottom)) < 1,
                };
            }));
            expect(colors).toEqual(Array(6).fill({ round: true, aligned: true }));
            await settings.getByRole('button', { name: 'Open Tracker' }).click();
            await expect(panel).toBeVisible();
            await close.click();
            await tracker(page);
            await expect(panel.getByText('Appearance', { exact: true })).toHaveCount(0);
            if (!phone) expect(await panel.boundingBox()).toEqual(moved);

            const chooser = page.waitForEvent('filechooser');
            await panel.getByRole('button', { name: 'Import timeline' }).press('Enter');
            await chooser;

            if (!phone) await expect.poll(async () => JSON.parse(await readFile(path.join(userRoot, 'settings.json'), 'utf8'))
                .extension_settings.chloStoryTracker?.appearance?.y).toBe(moved.y);
            await page.route('**/story-tracker/style.css', async route => {
                await delay(400);
                await route.continue();
            });
            await page.reload();
            await openChat(page, 'Current story');
            await tracker(page);
            await expect(panel).toHaveCSS('position', phone ? 'static' : 'fixed');
            if (!phone) expect(await panel.boundingBox()).toEqual(moved);
        });

        test('imports a pinned clock, rechecks edited replies, and injects only relevant flashbacks in the linked chat', async ({ page }) => {
            const panel = await tracker(page);
            const box = await panel.boundingBox();
            expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
            expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
            await panel.locator('[name=import]').setInputFiles({ name: 'story.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(seed)) });
            await expect(panel.locator('[data-part=clock]')).toContainText('09:00');
            await expect(panel.getByText('First meeting.')).toBeVisible();
            if (phone) {
                await expect(page.locator('.cm-tracker')).toHaveAttribute('data-state', 'active');
                await page.setViewportSize({ width: 780, height: 375 });
                await expect(page.locator('#extensionTopBar')).toBeHidden();
                await expect(panel).toBeInViewport({ ratio: 0.99 });
                await expect(panel.getByText('First meeting.')).toBeInViewport();
                await page.setViewportSize(viewport);
                await expect(page.locator('#extensionTopBar')).toBeVisible();
            }
            const views = panel.getByRole('tablist', { name: 'Tracker views' });
            const timeline = views.getByRole('tab', { name: 'Timeline' });
            const characters = views.getByRole('tab', { name: 'Characters' });
            await expect(views.getByRole('tab')).toHaveText(['Timeline', 'Characters']);
            await expect(timeline).toHaveAttribute('aria-selected', 'true');
            const [timelineBox, charactersBox] = await Promise.all([timeline.boundingBox(), characters.boundingBox()]);
            expect(timelineBox.y).toBeCloseTo(charactersBox.y);
            expect(timelineBox.width).toBeCloseTo(charactersBox.width, 0);
            await expect(panel.locator('details[data-section=flashbacks]')).toHaveCount(0);

            await panel.getByRole('button', { name: 'Close Story Tracker' }).click();
            const settings = await trackerSettings(page);
            await expect(settings.getByLabel('Flashback Lorebook')).toHaveCount(0);
            expect(await page.evaluate(async () => {
                const { preferences } = await import('/scripts/chlolirium/memory/story.js');
                const { recallSession } = await import('/scripts/chlolirium/recall/generation.js');
                return preferences(recallSession()).flashbook;
            })).toBe(book);
            await settings.getByLabel('Tracking connection').selectOption('tracker-qa');
            await expect(settings.getByLabel('Update after each message')).toBeChecked();
            const date = settings.getByLabel('Correct story date');
            const time = settings.getByLabel('Time (optional)');
            await expect(date).toHaveCSS('color-scheme', 'dark');
            await expect(time).toHaveCSS('color-scheme', 'dark');
            const [dateBox, timeBox] = await Promise.all([date.boundingBox(), time.boundingBox()]);
            expect(dateBox.y).toBeCloseTo(timeBox.y);
            expect(dateBox.width).toBeCloseTo(timeBox.width, 0);

            await settings.getByRole('button', { name: 'Open Tracker' }).click();
            await fold(panel);
            await expect(panel.getByText('First meeting.')).toBeHidden();
            await unfold(page, panel);

            await reply(page, 'Tell me about the stolen lunch.');
            expect(latestWriter()).toContain('Story Tracker: current continuity');
            expect(latestWriter()).toContain(memoryText);
            expect(latestWriter()).not.toContain('Unrelated piano flashback');
            const selection = requests.find(req => req.all.includes('Select up to two'));
            expect(selection?.all).toContain('The old picnic');
            expect(selection?.all).not.toContain(memoryText);
            const lastReply = page.locator('#chat .last_mes .mes_text');
            await expect(lastReply).toContainText(firstReply);
            await expect(panel.locator('[data-part=clock]')).toContainText('09:10');
            const beforeSwitch = requests.length;
            await characters.click();
            await expect(characters).toHaveAttribute('aria-selected', 'true');
            await expect(panel.getByText('First meeting.')).toBeHidden();
            const characterView = panel.getByRole('tabpanel', { name: 'Characters' });
            for (const name of ['Cast', 'Thoughts', 'Bonds']) await characterView.getByText(name, { exact: true }).click();
            await expect(characterView.getByText('Present: Archivist')).toBeVisible();
            await expect(characterView.getByText(privateThought, { exact: false })).toBeVisible();
            await expect(characterView.getByText('No relationship changes are recorded yet.')).toBeVisible();

            await characters.press('ArrowLeft');
            await expect(timeline).toBeFocused();
            await expect(timeline).toHaveAttribute('aria-selected', 'true');
            await expect(characterView).toBeHidden();
            await expect(panel.getByRole('tabpanel', { name: 'Timeline' }).getByText('First meeting.')).toBeVisible();
            await expect(panel.locator('[data-part=plans]')).toContainText('Train planned.');
            await timeline.press('ArrowRight');
            await expect(characters).toBeFocused();
            await expect(characterView.getByText(privateThought, { exact: false })).toBeVisible();
            await expect(lastReply).toContainText(firstReply);
            expect(requests).toHaveLength(beforeSwitch);

            await page.evaluate(async message => {
                const { chat, eventSource, event_types, saveChatConditional } = await import('/script.js');
                chat.at(-1).mes = message;
                await saveChatConditional();
                await eventSource.emit(event_types.MESSAGE_EDITED, chat.length - 1);
            }, changedReply);
            await expect(panel.locator('[data-part=clock]')).toContainText('09:20');
            await reply(page, 'Other scene: read the schedule.');
            expect(latestWriter()).toContain('"time":"09:20"');
            expect(latestWriter()).not.toContain(privateThought);
            expect(latestWriter()).not.toContain(memoryText);
            expect(latestWriter()).toContain('"plans":[{"date":"2017-08-30","time":"17:00"');
            await expect(panel.getByText('The bell rang.', { exact: true })).toHaveCount(0);

            await expect.poll(async () => JSON.parse(await readFile(path.join(userRoot, 'settings.json'), 'utf8'))
                .extension_settings.chloStoryTracker?.stories?.[0]?.records?.some(record => record.update.clock?.time === '09:20')).toBe(true);
            await openChat(page, 'Alternative');
            await reply(page, 'Other scene: hello.');
            expect(latestWriter()).not.toContain('Story Tracker: current continuity');
            await openChat(page, 'Next chapter');
            if (phone) await unfold(page, panel);
            await expect(panel.getByRole('button', { name: 'Continue in this chat' })).toBeVisible();
            await panel.getByRole('button', { name: 'Continue in this chat' }).click();
            await expect(panel.locator('[data-part=clock]')).toContainText('09:20');
            await panel.getByRole('button', { name: 'Close Story Tracker' }).click();
            await trackerSettings(page);
            await date.fill('2017-08-30');
            await time.fill('10:45');
            await settings.getByRole('button', { name: 'Set story clock' }).click();
            await settings.getByRole('button', { name: 'Open Tracker' }).click();
            await expect(panel.locator('[data-part=clock]')).toContainText('10:45');
        });
    });
}
