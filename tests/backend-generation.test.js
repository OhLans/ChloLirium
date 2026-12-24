import { afterAll, afterEach, beforeAll, beforeEach, expect, jest, test } from '@jest/globals';
import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import express from 'express';
import * as fetchModule from 'node-fetch';
import { setConfigFilePath } from '../src/util.js';

const upstream = jest.fn();
jest.unstable_mockModule('node-fetch', () => ({ ...fetchModule, default: upstream }));
jest.unstable_mockModule('../src/endpoints/secrets.js', () => ({
    readSecret: () => 'dummy', SECRET_KEYS: {}, allowKeysExposure: false, writeSecret: jest.fn(), SECRETS_FILE: 'unused',
}));
jest.unstable_mockModule('../src/users.js', () => ({ getCookieSecret: () => 'test' }));

let server, socket;
const marker = () => {};
const model = 'google/gemini-test';
const messages = [{ role: 'system', content: 'Write a story.' }, { role: 'user', content: 'Chapter 1' }];

beforeAll(async () => {
    setConfigFilePath(fileURLToPath(new URL('../default/config.yaml', import.meta.url)));
    const { router } = await import('../src/endpoints/backends/chat-completions.js');
    const app = express();
    app.use(express.json(), (req, res, next) => {
        req.user = { directories: {} };
        socket = req.socket;
        if (!socket.listeners('close').includes(marker)) socket.once('close', marker);
        next();
    });
    app.use(router);
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
});

beforeEach(() => {
    process.env.SILLYTAVERN_GEMINI_ENABLESYSTEMPROMPTCACHE = 'false';
    jest.spyOn(console, 'debug').mockImplementation(() => {});
    upstream.mockReset().mockImplementation(async url => new fetchModule.Response(JSON.stringify(url.endsWith('/models')
        ? { data: [{ id: model, pricing: { input_cache_write: '1' } }] } : { choices: [] })));
});

afterEach(() => {
    delete process.env.SILLYTAVERN_GEMINI_ENABLESYSTEMPROMPTCACHE;
    jest.restoreAllMocks();
});

afterAll(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
});

function generate(stream = false, signal) {
    return fetch('http://127.0.0.1:' + server.address().port + '/generate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages, chat_completion_source: 'openrouter', stream }), signal,
    });
}

test('disabled Gemini prompt caching skips the model lookup and keeps all messages', async () => {
    expect(await (await generate()).json()).toEqual({ choices: [] });
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(JSON.parse(upstream.mock.calls[0][1].body).messages).toEqual(messages);
});

test('completed streams preserve the last bytes and leave other socket listeners alone', async () => {
    upstream.mockImplementation(async () => new fetchModule.Response('data: hello\n\ndata: [DONE]\n\n'));
    expect(await (await generate(true)).text()).toBe('data: hello\n\ndata: [DONE]\n\n');
    expect(socket.listeners('close')).toContain(marker);
    expect(upstream.mock.calls.at(-1)[1].signal.aborted).toBe(false);
});

test('disconnecting a client cancels its pending generation and closes the upstream body', async () => {
    const body = new PassThrough();
    upstream.mockImplementation(async () => new fetchModule.Response(body));
    const controller = new AbortController();
    const closed = once(body, 'close');
    body.write('data: started\n\n');
    const response = await generate(true, controller.signal);
    expect(response.ok).toBe(true);
    controller.abort();
    await closed;
    expect(upstream.mock.calls.at(-1)[1].signal.aborted).toBe(true);
});

test('enabled caching still checks model support and annotates the system message', async () => {
    process.env.SILLYTAVERN_GEMINI_ENABLESYSTEMPROMPTCACHE = 'true';
    expect(await (await generate()).json()).toEqual({ choices: [] });
    expect(JSON.parse(upstream.mock.calls.at(-1)[1].body).messages[0].content).toEqual([
        expect.objectContaining({ text: messages[0].content, cache_control: { type: 'ephemeral' } }),
    ]);
});
