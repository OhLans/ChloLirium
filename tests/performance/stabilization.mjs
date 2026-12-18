// Opt-in benchmark. Only a temporary data root, local fixture images and a synthetic stream are used.
import { configureHistory, measureHistory } from './history.mjs';
import { measureStartup } from './startup.mjs';
import { measureStreaming } from './streaming.mjs';
import { chromium } from '@playwright/test';
import { imageSize } from 'image-size';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { copyFile, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = path.resolve(process.env.ST_BENCH_ROOT || fileURLToPath(new URL('../../', import.meta.url)));
const temp = await mkdtemp(path.join(tmpdir(), 'chlo-bench-'));
const user = path.join(temp, 'default-user');
const port = 27000 + Math.floor(Math.random() * 12000);
const url = 'http://127.0.0.1:' + port;
const prose = 'On the old map, **the river** turns through the pines. '.repeat(16);
const sizes = { characters: 100, personas: 120, lorebooks: 100, chats: 18, longChat: 800, otherChats: 120 };
let server, browser, serverLog = '';
try {
    for (const dir of ['characters', 'User Avatars', 'worlds', 'chats/Archive-0']) {
        await mkdir(path.join(user, dir), { recursive: true });
    }
    const settings = JSON.parse(await readFile(path.join(root, 'default/content/settings.json'), 'utf8'));
    settings.firstRun = false;
    const history = process.argv.includes('--history');
    const streaming = process.argv.includes('--stream');
    const windowed = process.argv.includes('--windowed');
    if (windowed) settings.power_user.chat_render_window = true;
    if (history || streaming) configureHistory(settings);
    settings.power_user.personas = {};
    for (let i = 0; i < sizes.personas; i++) {
        const name = 'Reader-' + i + '.png';
        await copyFile(path.join(root, 'default/content/user-default.png'), path.join(user, 'User Avatars', name));
        settings.power_user.personas[name] = 'Reader ' + i;
    }
    await writeFile(path.join(user, 'settings.json'), JSON.stringify(settings));
    for (let i = 0; i < sizes.characters; i++) {
        await copyFile(path.join(root, 'default/content/default_Seraphina.png'), path.join(user, 'characters', 'Archive-' + i + '.png'));
    }
    const book = { entries: Object.fromEntries(Array.from({ length: 60 }, (_, uid) => [uid, { uid, key: ['river'], comment: 'Map', content: prose }])) };
    for (let i = 0; i < sizes.lorebooks; i++) await writeFile(path.join(user, 'worlds', 'Atlas-' + i + '.json'), JSON.stringify(book));
    for (let i = 0; i < sizes.chats; i++) {
        const header = { character_name: 'Archivist', user_name: 'Reader', chat_metadata: {} };
        const lines = Array.from({ length: i ? sizes.otherChats : sizes.longChat }, (_, j) => ({
            name: j % 2 ? 'Archivist' : 'Reader', is_user: !(j % 2), send_date: '2026-01-01T10:00:00Z',
            mes: j + ' ' + prose + (j % 11 === 0 ? '\n\n![Map](/img/ai4.png)' : ''),
        }));
        await writeFile(path.join(user, 'chats/Archive-0', 'Chapter-' + i + '.jsonl'), [header, ...lines].map(row => JSON.stringify(row)).join('\n'));
    }
    if (streaming) {
        // Use the same long chapter for every independent request.
        const chats = path.join(user, 'chats/Archive-0');
        for (let i = 1; i < 5; i++) await copyFile(path.join(chats, 'Chapter-0.jsonl'), path.join(chats, `Chapter-${i}.jsonl`));
    }
    if (history) {
        // The large chapter was written first. Put it at the top of Recent chats.
        const latest = new Date(Date.now() + 3000);
        await utimes(path.join(user, 'chats/Archive-0/Chapter-0.jsonl'), latest, latest);
    }
    await copyFile(path.join(root, 'default/config.yaml'), path.join(temp, 'config.yaml'));
    server = spawn(process.execPath, ['server.js', '--configPath', path.join(temp, 'config.yaml'), '--dataRoot', temp, '--port', String(port), '--listen', 'false', '--browserLaunchEnabled', 'false'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const pipe of [server.stdout, server.stderr]) pipe.on('data', chunk => { serverLog = (serverLog + chunk).slice(-6000); });
    for (let i = 0; ; i++) {
        if (server.exitCode !== null || i === 450) throw Error(serverLog);
        try { if ((await fetch(url)).ok) break; } catch { /* Start-up. */ }
        await delay(100);
    }
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
    const phone = process.argv.includes('--phone');
    const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
    const page = await browser.newPage({ viewport, isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 3 : 1 });
    page.setDefaultTimeout(45000);
    if (streaming) {
        const replays = await measureStreaming(page, url, path.join(user, 'chats/Archive-0'));
        console.log(JSON.stringify({ viewport, chromium: browser.version(), node: process.version, windowed, replays }));
    } else if (history) {
        const results = await measureHistory(page, url, windowed);
        console.log(JSON.stringify({ viewport, phoneEmulation: phone, sizes, chromium: browser.version(), node: process.version, ...results }));
    } else {
        await measureStabilization(page, viewport, phone);
    }
} catch (error) {
    console.error(serverLog);
    throw error;
} finally {
    await browser?.close();
    if (server && server.exitCode === null && server.signalCode === null) {
        const stopped = once(server, 'exit');
        server.kill('SIGTERM');
        await stopped;
    }
    await rm(temp, { recursive: true, force: true });
}

async function measureStabilization(page, viewport, phone) {
    const startupPortraits = new Set();
    let listMethod;
    page.on('request', request => {
        const resource = new URL(request.url());
        if (resource.pathname === '/api/characters/all') listMethod = request.method();
        if (resource.pathname === '/thumbnail' && resource.searchParams.get('type') === 'avatar') startupPortraits.add(resource.searchParams.get('file'));
    });
    const startup = await measureStartup(page, url);
    await page.evaluate(() => document.querySelectorAll('dialog[open] .popup-button-ok').forEach(button => button.click()));
    const cdp = await page.context().newCDPSession(page);
    const heap = async () => { await cdp.send('HeapProfiler.collectGarbage'); return Math.round((await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576 * 10) / 10; };
    // APP_READY precedes some background library work. Wait for hydrated character data so
    // faster history/search routes do not move the character timing into the startup window.
    await page.evaluate(async () => { await SillyTavern.getContext().getCharacters(); await document.fonts.ready; });
    if (!listMethod) throw Error('Native character library did not load');
    const { libraries, firstRequestTiming } = await page.evaluate(async ({ sizes, listMethod }) => {
        performance.setResourceTimingBufferSize(10000);
        const firstRequestTiming = {};
        const ctx = SillyTavern.getContext(), results = {};
        for (const [label, endpoint, data] of [
            ['history', '/api/chats/search', { avatar_url: 'Archive-0.png', include_background: true, query: '' }],
            ['missingText', '/api/chats/search', { avatar_url: 'Archive-0.png', query: 'nowhereonthismap' }],
            ['lorebooks', '/api/worldinfo/list', {}],
            ['characters', '/api/characters/all', {}],
        ]) {
            const times = [];
            for (let i = 0; i < 6; i++) {
                const start = performance.now();
                const res = label === 'characters' && listMethod === 'GET' ? await fetch(endpoint)
                    : await fetch(endpoint, { method: 'POST', headers: ctx.getRequestHeaders(), body: JSON.stringify(data) });
                const items = await res.json();
                const minimum = { history: sizes.chats, lorebooks: sizes.lorebooks, characters: sizes.characters, missingText: 0 }[label];
                if (!res.ok || !Array.isArray(items) || items.length < minimum || (label === 'missingText' && items.length)) {
                    throw Error(endpoint + ': unexpected fixture count ' + items.length);
                }
                const end = performance.now();
                times.push(Math.round(end - start));
                if (i === 0) {
                    const timing = performance.getEntriesByName(new URL(endpoint, location.href).href).findLast(entry => entry.startTime >= start - 1 && entry.startTime <= end);
                    if (timing) firstRequestTiming[label] = {
                        requestQueueMs: Math.round(timing.requestStart - start),
                        firstByteMs: Math.round(timing.responseStart - timing.requestStart),
                        transferMs: Math.round(timing.responseEnd - timing.responseStart),
                        afterResponseMs: Math.round(end - timing.responseEnd),
                    };
                }
            }
            results[label] = times;
        }
        return { libraries: results, firstRequestTiming };
    }, { sizes, listMethod });
    const portraitsBeforeOpeningChat = startupPortraits.size;
    // Also measure a refresh after startup traffic settles. A faster startup can otherwise
    // cause the same "warm" request to land in a completely different contention window.
    await page.waitForLoadState('networkidle');
    const steadyCharacters = await page.evaluate(async ({ sizes, listMethod }) => {
        const endpoint = '/api/characters/all', samples = [];
        for (let i = 0; i < 6; i++) {
            const start = performance.now();
            const request = listMethod === 'GET' ? {} : { method: 'POST', headers: SillyTavern.getContext().getRequestHeaders(), body: '{}' };
            const response = await fetch(endpoint, request);
            if (!response.ok || (await response.json()).length < sizes.characters) throw Error('Steady refresh lost cards');
            const totalMs = Math.round(performance.now() - start);
            const resource = performance.getEntriesByName(new URL(endpoint, location.href).href).findLast(e => e.startTime >= start - 1);
            samples.push({ totalMs, transferredBytes: resource?.transferSize, decodedBytes: resource?.decodedBodySize });
        }
        return samples;
    }, { sizes, listMethod });
    const chatMs = await page.evaluate(async windowed => {
        const ctx = SillyTavern.getContext();
        if (!ctx.characters.some(c => c.avatar === 'Archive-0.png')) await ctx.getCharacters();
        const index = SillyTavern.getContext().characters.findIndex(c => c.avatar === 'Archive-0.png');
        if (index < 0) throw Error('Fixture character missing: ' + JSON.stringify(ctx.characters.slice(0, 3).map(c => c.avatar)));
        await ctx.selectCharacterById(index, { switchMenu: false });
        const times = [];
        for (const chapter of [0, 1, 0, 1, 0]) {
            const start = performance.now();
            await ctx.openCharacterChat('Chapter-' + chapter);
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            times.push(Math.round(performance.now() - start));
        }
        if (ctx.chat.length !== 800) throw Error('Fixture chat missing');
        if (windowed && !document.querySelector('#chat.chlo-render-window')) throw Error('Windowed layout was not enabled');
        const { accountStorage } = await import('/scripts/util/AccountStorage.js');
        accountStorage.setItem('Personas_PerPage', '100');
        await (await import('/scripts/personas.js')).getUserAvatars();
        return times;
    }, process.argv.includes('--windowed'));
    const beforeMiB = await heap();
    const ui = await page.evaluate(async () => {
        const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
        const persona = document.querySelector('#PersonaManagement');
        const metrics = { personaRows: persona.querySelectorAll('#user_avatar_block > .avatar-container').length, personaNodes: persona.querySelectorAll('*').length, mountedMessages: document.querySelectorAll('#chat > .mes').length, drawerMs: [], scrollFramesMs: [] };
        for (let i = 0; i < 10; i++) {
            const toggle = document.querySelector('#persona-management-button > .drawer-toggle');
            const start = performance.now();
            toggle.click();
            await $(persona).promise();
            await frame();
            if (!persona.getClientRects().length) throw Error('Drawer did not open');
            metrics.drawerMs.push(Math.round(performance.now() - start));
            toggle.click();
            await $(persona).promise();
            await frame();
        }
        const chat = document.querySelector('#chat');
        let previous = await frame();
        for (let i = 0; i < 60; i++) {
            chat.scrollTop = chat.scrollHeight * (1 - i / 60);
            const now = await frame();
            metrics.scrollFramesMs.push(Math.round(now - previous));
            previous = now;
        }
        return metrics;
    });
    const afterMiB = await heap();
    // A second socket probes the real server while it generates previously unseen portraits.
    // These private fixture files do not appear in the earlier library listing.
    const coldFiles = Array.from({ length: 20 }, (_, i) => 'Cold-' + i + '.png');
    for (const name of coldFiles) await copyFile(path.join(root, 'default/content/default_Seraphina.png'), path.join(user, 'characters', name));
    let portraitLoad;
    async function loadColdPortraits() {
        let active = true;
        const probes = [], queue = [...coldFiles];
        const start = performance.now();
        const probe = (async () => {
            do {
                const t = performance.now();
                const res = await fetch(url + '/csrf-token');
                if (!res.ok) throw Error('Server probe failed');
                await res.arrayBuffer();
                probes.push(Math.round(performance.now() - t));
                await delay(25);
            } while (active);
        })();
        try {
            await Promise.all(Array.from({ length: 6 }, async () => {
                while (queue.length) {
                    const res = await fetch(url + '/thumbnail?type=avatar&file=' + queue.shift());
                    if (!res.ok) throw Error('Cold portrait failed');
                    const size = imageSize(new Uint8Array(await res.arrayBuffer()));
                    if (size.width !== 96 || size.height !== 144) throw Error('Cold portrait fell back to the full image');
                }
            }));
        } finally { active = false; await probe; }
        return { count: coldFiles.length, elapsedMs: Math.round(performance.now() - start), probeMs: probes };
    }
    await page.exposeFunction('startColdPortraits', () => { portraitLoad = loadColdPortraits(); });
    const interactive = process.argv.includes('--interact');
    const draft = 'Save my place.';
    if (interactive) await page.exposeFunction('typeFixtureDraft', () => page.locator('#send_textarea').pressSequentially(draft, { delay: 20 }));
    const stream = await page.evaluate(async ({ interactive, draft }) => {
        const script = await import('/script.js');
        const { oai_settings } = await import('/scripts/openai.js');
        const { power_user } = await import('/scripts/power-user.js');
        oai_settings.stream_openai = true;
        oai_settings.chat_completion_source = 'openrouter';
        power_user.play_message_sound = false;
        script.setOnlineStatus('Connected');
        const original = window.fetch;
        let release, controller;
        const connected = new Promise(resolve => { release = resolve; });
        window.fetch = (input, options) => {
            if (String(input) !== '/api/backends/chat-completions/generate') return original(input, options);
            const body = new ReadableStream({ start(c) { controller = c; release(); } });
            return Promise.resolve(new Response(body, { headers: { 'content-type': 'text/event-stream' } }));
        };
        try {
            document.querySelector('#send_textarea').value = 'Read the map.';
            const generation = script.Generate('normal');
            await Promise.race([connected, generation.then(() => { throw Error('Fixture stream never opened'); })]);
            const encoder = new TextEncoder();
            const count = 80, receipt = [], visible = [], pieces = [];
            let painted = 0, finished = false, raf;
            const mark = i => 'mapmarker' + i + '!';
            const chat = document.getElementById('chat'), input = document.getElementById('send_textarea');
            let anchor, anchorTop, typing;
            const interaction = { inputToFrameMs: [], keysDuringStream: 0, maxAnchorShiftPx: 0 };
            const inputSeen = e => {
                if (receipt.length < count) interaction.keysDuringStream++;
                requestAnimationFrame(() => interaction.inputToFrameMs.push(Math.round(performance.now() - e.timeStamp)));
            };
            const observeAnchor = () => {
                if (anchor) interaction.maxAnchorShiftPx = Math.max(interaction.maxAnchorShiftPx, Math.abs(anchor.getBoundingClientRect().top - anchorTop));
            };
            const observe = () => {
                const text = document.querySelector('#chat .last_mes .mes_text')?.textContent || '';
                const now = performance.now();
                while (painted < receipt.length && text.includes(mark(painted))) {
                    visible.push(Math.round(now - receipt[painted++]));
                }
                observeAnchor();
                if (!finished) raf = requestAnimationFrame(observe);
            };
            await window.startColdPortraits();
            raf = requestAnimationFrame(observe);
            try {
                for (let i = 0; i < count; i++) {
                    if (interactive && i === 12) {
                        chat.scrollTop = Math.max(0, chat.scrollHeight - chat.clientHeight * 3);
                        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                        const midpoint = chat.getBoundingClientRect().top + chat.clientHeight / 2;
                        anchor = [...chat.querySelectorAll('.mes:not(.last_mes)')].find(el => {
                            const box = el.getBoundingClientRect();
                            return box.top <= midpoint && box.bottom >= midpoint;
                        });
                        if (!anchor || chat.scrollHeight - chat.clientHeight - chat.scrollTop < chat.clientHeight) throw Error('Could not establish an earlier reading position');
                        anchorTop = anchor.getBoundingClientRect().top;
                        input.addEventListener('input', inputSeen);
                        typing = window.typeFixtureDraft();
                    }
                    const piece = (i % 4 === 0 ? '\n\n' : ' ') + 'The **north** valley opens. We follow the river past the pines. ' + mark(i);
                    pieces.push(piece);
                    receipt.push(performance.now());
                    controller.enqueue(encoder.encode('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: piece } }] }) + '\n\n'));
                    // Fixed cadence; a slow paint must not gate the next delivery.
                    await new Promise(resolve => setTimeout(resolve, 25));
                }
                controller.enqueue(encoder.encode('data: [DONE]\n\n'));
                controller.close();
                await generation;
                if (interactive) await typing;
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                if (painted !== count || SillyTavern.getContext().chat.at(-1).mes !== pieces.join('').trim()) throw Error('Stream did not preserve all fixture text: ' + painted);
                const text = pieces.join('').trim();
                if (interactive) {
                    observeAnchor();
                    if (input.value !== draft || interaction.keysDuringStream !== draft.length || interaction.inputToFrameMs.length !== draft.length) throw Error('Draft input was lost or missed the active stream: ' + JSON.stringify(interaction));
                    if (!anchor.isConnected || interaction.maxAnchorShiftPx > 4) throw Error('Reading position moved while streaming: ' + JSON.stringify(interaction));
                }
                return { ms: visible, characters: text.length, text, interaction: interactive ? interaction : undefined };
            } finally { finished = true; cancelAnimationFrame(raf); input.removeEventListener('input', inputSeen); }
        } finally { window.fetch = original; }
    }, { interactive, draft });
    const coldPortraits = await portraitLoad;
    const transcript = await readFile(path.join(user, 'chats/Archive-0/Chapter-0.jsonl'), 'utf8');
    if (JSON.parse(transcript.trimEnd().split('\n').at(-1)).mes !== stream.text) throw Error('Saved reply differs from the delivered chunks');
    // A checkout with missing local image-codec assets can silently serve full PNGs.
    // Verify real thumbnail generation after timing; such a fallback is a different workload.
    const thumbnailPixels = await page.evaluate(async () => {
        const response = await fetch('/thumbnail?type=avatar&file=Archive-0.png');
        if (!response.ok) throw Error('Fixture portrait could not be loaded');
        const bitmap = await createImageBitmap(await response.blob());
        const size = [bitmap.width, bitmap.height];
        bitmap.close();
        return size;
    });
    if (thumbnailPixels[0] !== 96 || thumbnailPixels[1] !== 144) throw Error('Expected the default 96 × 144 thumbnail; received ' + thumbnailPixels.join(' × ') + '. Install dependencies inside the selected checkout.');
    console.log(JSON.stringify({ viewport, phoneEmulation: phone, sizes, chromium: browser.version(), node: process.version, thumbnailPixels, ...startup, listMethod, portraitsBeforeOpeningChat, steadyCharacters, libraries, firstRequestTiming, chatMs, ui, beforeMiB, afterMiB, coldPortraits, streamCharacters: stream.characters, chunkToFrameMs: stream.ms, interaction: stream.interaction }));
}
