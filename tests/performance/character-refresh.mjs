// Time the public refresh, including its real list rendering, on a disposable varied library.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdtemp, mkdir, writeFile, copyFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import encode from '../../src/png/encode.js';
import { write as writeCard } from '../../src/character-card-parser.js';

const root = path.resolve(process.env.ST_BENCH_ROOT || fileURLToPath(new URL('../../', import.meta.url)));
const shallow = process.argv.includes('--shallow');
const temp = await mkdtemp(path.join(tmpdir(), 'character-refresh-'));
const user = path.join(temp, 'default-user');
const probe = createServer();
probe.listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const url = 'http://127.0.0.1:' + port;
const count = 100;
let server, browser, log = '';

function portrait(seed) {
    const w = 96, h = 144, header = Buffer.alloc(13), pixels = Buffer.alloc((3 * w + 1) * h);
    header.writeUInt32BE(w); header.writeUInt32BE(h, 4); header[8] = 8; header[9] = 2;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const offset = y * (3 * w + 1) + 1 + x * 3;
            pixels[offset] = x + seed; pixels[offset + 1] = y + seed * 9; pixels[offset + 2] = x ^ y ^ seed;
        }
    }
    return Buffer.from(encode([{ name: 'IHDR', data: header }, { name: 'IDAT', data: deflateSync(pixels) }, { name: 'IEND', data: Buffer.alloc(0) }]));
}

try {
    await mkdir(path.join(user, 'characters'), { recursive: true });
    const settings = JSON.parse(await readFile(path.join(root, 'default/content/settings.json'), 'utf8'));
    settings.firstRun = false;
    await writeFile(path.join(user, 'settings.json'), JSON.stringify(settings));
    for (let i = 0; i < count; i++) {
        const name = 'Atlas ' + String(i).padStart(3, '0');
        const description = Array.from({ length: 10 + (i * 13) % 70 }, (_, j) => name + ' catalogs river ' + (i * 193 + j * 7) + ' and road ' + (j * 17) + '.').join(' ');
        const data = { name, description, creator_notes: 'Notes for ' + name, first_mes: 'The map is open.', character_version: String(i), extensions: { fixture: i } };
        const card = { spec: 'chara_card_v2', spec_version: '2.0', chat: 'Map ' + i, data };
        await writeFile(path.join(user, 'characters', name + '.png'), writeCard(portrait(i), JSON.stringify(card)));
    }
    await copyFile(path.join(root, 'default/config.yaml'), path.join(temp, 'config.yaml'));
    server = spawn(process.execPath, ['server.js', '--configPath', path.join(temp, 'config.yaml'), '--dataRoot', temp, '--port', String(port), '--listen', 'false', '--browserLaunchEnabled', 'false'], {
        cwd: root, env: { ...process.env, SILLYTAVERN_PERFORMANCE_LAZYLOADCHARACTERS: String(shallow) }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const pipe of [server.stdout, server.stderr]) pipe.on('data', chunk => { log = (log + chunk).slice(-6000); });
    for (let i = 0; ; i++) {
        if (server.exitCode !== null || i === 450) throw Error(log);
        try { if ((await fetch(url + '/csrf-token')).ok) break; } catch { /* Starting. */ }
        await delay(100);
    }
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(url);
    await page.waitForFunction(async () => !document.querySelector('#preloader') && (await import('/scripts/events.js')).eventSource.autoFireLastArgs.has('app_ready'));
    await page.evaluate(async () => {
        performance.setResourceTimingBufferSize(5000);
        performance.clearResourceTimings();
        for (const btn of document.querySelectorAll('dialog[open] .popup-button-ok')) btn.click();
        await SillyTavern.getContext().getCharacters();
        await document.fonts.ready;
    });
    const results = {};
    for (const state of ['closed', 'open']) {
        const panel = page.locator('#right-nav-panel');
        if ((await panel.isVisible()) !== (state === 'open')) await page.locator('#rightNavHolder > .drawer-toggle').evaluate(node => node.click());
        await panel.waitFor({ state: state === 'open' ? 'visible' : 'hidden' });
        await page.waitForLoadState('networkidle');
        results[state] = await page.evaluate(async ({ count, shallow }) => {
            const ctx = SillyTavern.getContext();
            const { DOMPurify } = await import('/lib.js');
            const originalFetch = window.fetch, originalSanitize = DOMPurify.sanitize, originalPagination = $.fn.pagination;
            const now = () => performance.now();
            const frames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const parse = JSON.parse;
            const rows = [];
            let m, capturingNames = false, cardBody = false;
            try {
                window.fetch = async (...args) => {
                    const route = String(args[0]);
                    if (!['/api/characters/all', '/api/groups/all'].includes(route)) return originalFetch(...args);
                    const cards = route.includes('characters');
                    if (!cards) { capturingNames = false; cardBody = false; }
                    const start = now(), res = await originalFetch(...args);
                    if (cards) { m.headers = now() - start; capturingNames = true; cardBody = true; }
                    const json = res.json.bind(res);
                    res.json = async () => {
                        const t = now(), value = await json();
                        if (cards) { m.bodyAndJson = now() - t; capturingNames = true; }
                        else m.groups = now() - start;
                        return value;
                    };
                    if (cards) {
                        const text = res.text.bind(res);
                        res.text = async () => { const t = now(); const value = await text(); m.bodyAndJson += now() - t; return value; };
                    }
                    return res;
                };
                JSON.parse = function (...args) {
                    if (!cardBody) return parse.apply(this, args);
                    const start = now(), result = parse.apply(this, args);
                    m.bodyAndJson += now() - start;
                    return result;
                };
                DOMPurify.sanitize = function (...args) {
                    if (!capturingNames) return originalSanitize.apply(this, args);
                    const t = now(), result = originalSanitize.apply(this, args);
                    m.sanitize += now() - t; m.names++; return result;
                };
                // The plugin reads $.fn.pagination.defaults while it renders, even inside a wrapped call.
                $.fn.pagination = Object.assign(function (...args) {
                    if (this[0]?.id !== 'rm_print_characters_pagination') return originalPagination.apply(this, args);
                    const options = args[0];
                    if (options && typeof options.callback === 'function') {
                        const paint = options.callback;
                        options.callback = function (data, ...rest) {
                            m.pageRows = data.length;
                            const start = now(), result = paint.call(this, data, ...rest);
                            m.cardRender = now() - start;
                            return result;
                        };
                    }
                    const t = now(), result = originalPagination.apply(this, args);
                    m.pagination += now() - t; return result;
                }, originalPagination);
                for (let i = 0; i < 8; i++) {
                    m = { sanitize: 0, names: 0, pagination: 0, bodyAndJson: 0 };
                    const previous = document.querySelector('#rm_print_characters_block .character_select');
                    const start = now();
                    await ctx.getCharacters();
                    m.refresh = now() - start;
                    await frames();
                    m.throughFrames = now() - start;
                    const entry = performance.getEntriesByName(location.origin + '/api/characters/all').at(-1);
                    m.bytes = entry?.transferSize; m.decoded = entry?.decodedBodySize;
                    const cards = ctx.characters.filter(card => card.avatar?.startsWith('Atlas '));
                    if (cards.length !== count || Boolean(cards[0].shallow) !== shallow || !document.querySelector('#rm_print_characters_block .character_select')) throw Error('Wrong fixture or representation');
                    const displayed = document.querySelectorAll('#rm_print_characters_block > .character_select');
                    if (m.pageRows !== 50 || displayed.length !== 50 || displayed[0] === previous || displayed[0].querySelector('.ch_name').textContent !== ctx.characters[Number(displayed[0].dataset.chid)].name) throw Error('A refresh must actually render 50 fresh, correct rows');
                    if (i > 0) rows.push(Object.fromEntries(Object.entries(m).map(([k, v]) => [k, Math.round(v * 10) / 10])));
                }
            } finally {
                JSON.parse = parse; window.fetch = originalFetch; DOMPurify.sanitize = originalSanitize; $.fn.pagination = originalPagination;
            }
            return rows;
        }, { count, shallow });
    }
    console.log(JSON.stringify({ count, shallow, results }));
} finally {
    if (browser) await browser.close();
    if (server && server.exitCode === null) { const stopped = once(server, 'exit'); server.kill(); await stopped; }
    await rm(temp, { recursive: true, force: true });
}
