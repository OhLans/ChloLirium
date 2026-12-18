import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { measureStartup } from './startup.mjs';

// The producer keeps writing even if Chromium's main thread is busy. Compare
// clocks only within a process. No request or profile goes to a real provider.
const prose = process.argv.includes('--prose');
const pieces = Array.from({ length: 80 }, (_, i) => prose
    ? (i % 8 === 0 ? '\n\n' : ' ') + 'The path turns toward the lake. mapmarker' + i + '!'
    : (i % 4 === 0 ? '\n\n' : ' ') + 'The **north** valley opens. We follow the river past the pines. mapmarker' + i + '!');

export async function measureStreaming(page, url, directory) {
    await measureStartup(page, url);
    await page.evaluate(async () => {
        document.querySelectorAll('dialog[open] .popup-button-ok').forEach(button => button.click());
        const app = await import('/script.js');
        await app.getCharacters();
        const id = app.characters.findIndex(c => c.avatar === 'Archive-0.png');
        await SillyTavern.getContext().selectCharacterById(id, { switchMenu: false });
        await document.fonts.ready;
    });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
    const writes = [];
    const producer = createServer(async (req, res) => {
        res.writeHead(200, { 'Access-Control-Allow-Origin': url, 'Content-Type': 'text/event-stream' });
        res.flushHeaders();
        const burst = req.url === '/burst';
        await delay(prose ? 1200 : 250);
        for (let i = 0; i < pieces.length && !res.destroyed; i++) {
            if ((prose || burst) && i === 32) await delay(1200);
            writes.push(performance.now());
            res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: pieces[i] } }] }) + '\n\n');
            if (prose) await delay(i >= 32 && i < 38 ? 8 : 115);
            else await delay(burst ? (i % 4 === 3 ? 360 : 5) : 25);
        }
        res.end('data: [DONE]\n\n');
    });
    producer.listen(0, '127.0.0.1');
    await once(producer, 'listening');
    const results = [];
    try {
        const counts = prose ? [100] : [100, 20, 20, 100, 100];
        for (const [chapter, mounted] of counts.entries()) {
            const mode = prose ? 'prose' : chapter === 4 ? 'burst' : 'steady';
            await page.evaluate(async ({ chapter, mounted }) => {
                const ctx = SillyTavern.getContext();
                ctx.powerUserSettings.chat_truncation = mounted;
                await ctx.openCharacterChat('Chapter-' + chapter);
                if (ctx.chat.length !== 800 || document.querySelectorAll('#chat > .mes').length !== mounted) throw Error('Wrong fixture history');
            }, { chapter, mounted });
            await delay(650);
            writes.length = 0;
            const before = await metrics();
            const endpoint = 'http://127.0.0.1:' + producer.address().port + '/' + mode;
            const sample = await page.evaluate(sampleReply, endpoint);
            const after = await metrics();
            // The 350 ms cutoff is a fixed comparison point. A heavily loaded
            // browser may still be scrolling. Check again outside that window.
            if (sample.remainingPx >= 5) {
                await delay(1000);
                sample.laterRemainingPx = await page.locator('#chat').evaluate(chat =>
                    chat.scrollHeight - chat.clientHeight - chat.scrollTop);
            }
            const transcript = await readFile(path.join(directory, 'Chapter-' + chapter + '.jsonl'), 'utf8');
            const saved = JSON.parse(transcript.trimEnd().split('\n').at(-1)).mes;
            if (writes.length !== pieces.length || sample.tokenToFrameMs.length !== pieces.length || saved !== pieces.join('').trim()) {
                throw Error('Incomplete stream or saved reply');
            }
            results.push({ mode, mounted, ...sample, writeMs: writes.map(t => Math.round(t - writes[0])),
                layoutMs: Math.round(1000 * (after.LayoutDuration - before.LayoutDuration)),
                styleMs: Math.round(1000 * (after.RecalcStyleDuration - before.RecalcStyleDuration)) });
        }
    } finally {
        producer.close();
        producer.closeAllConnections();
    }
    return results;
}

async function sampleReply(endpoint) {
    const script = await import('/script.js');
    const { oai_settings } = await import('/scripts/openai.js');
    const { eventSource, event_types } = await import('/scripts/events.js');
    oai_settings.stream_openai = true;
    oai_settings.chat_completion_source = 'openrouter';
    script.setOnlineStatus('Connected');
    const chat = document.getElementById('chat');
    const original = window.fetch;
    window.fetch = (input, options) => String(input) === '/api/backends/chat-completions/generate'
        ? original(endpoint, { signal: options.signal }) : original(input, options);
    const arrivals = [], tokenToFrameMs = [], gapsMs = [], stepsPx = [];
    const receive = () => arrivals.push(performance.now());
    eventSource.on(event_types.STREAM_TOKEN_RECEIVED, receive);
    let frame, previous, top;
    function observe() {
        if (arrivals.length) {
            const now = performance.now();
            const text = chat.querySelector('.last_mes .mes_text')?.textContent || '';
            const count = tokenToFrameMs.length;
            while (tokenToFrameMs.length < arrivals.length && text.includes('mapmarker' + tokenToFrameMs.length + '!')) {
                tokenToFrameMs.push(Math.round(now - arrivals[tokenToFrameMs.length]));
            }
            if (count !== tokenToFrameMs.length) {
                if (previous !== undefined) gapsMs.push(Math.round(now - previous));
                previous = now;
            }
            if (top !== undefined && chat.scrollTop > top) stepsPx.push(chat.scrollTop - top);
            top = chat.scrollTop;
        }
        frame = requestAnimationFrame(observe);
    }
    try {
        document.getElementById('send_textarea').value = 'Read the map.';
        observe();
        await script.Generate('normal');
        const finishMs = Math.round(performance.now() - arrivals.at(-1));
        await new Promise(resolve => setTimeout(resolve, 350));
        return { firstMs: tokenToFrameMs[0], tokenToFrameMs, gapsMs, stepsPx, finishMs,
            remainingPx: chat.scrollHeight - chat.clientHeight - chat.scrollTop,
            receivedMs: arrivals.map(t => Math.round(t - arrivals[0])) };
    } finally {
        cancelAnimationFrame(frame);
        eventSource.removeListener(event_types.STREAM_TOKEN_RECEIVED, receive);
        window.fetch = original;
    }
}
