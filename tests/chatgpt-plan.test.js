import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { jest } from '@jest/globals';
import { planFile, readPlan } from '../src/storage/chatgpt-plan.js';

jest.unstable_mockModule('node-fetch', () => ({ default: (...args) => global.fetch(...args) }));
const { router } = await import('../src/endpoints/chatgpt.js');

const localFetch = global.fetch;
const issuer = 'https://auth.openai.com';
const api = 'https://api.openai.com/v1';
const direct = 'chatgpt.tokens.use.direct';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'one', alg: 'RS256' };
const client = 'oaiapp_test';
let dir, site, server, user, params, upstream;

function identity(nonce, sub = 'reader') {
    const iat = Math.floor(Date.now() / 1000);
    const claims = { sub, email: 'reader@example.test', aud: client, iss: issuer, nonce, iat, exp: iat + 3600 };
    const input = [{ alg: jwk.alg, kid: jwk.kid }, claims].map(value => Buffer.from(JSON.stringify(value)).toString('base64url')).join('.');
    return input + '.' + sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url');
}

beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'chlo-signin-'));
    user = { directories: { root: path.join(dir, 'reader') }, profile: { handle: 'reader', created: 1 } };
    const app = express();
    app.use(express.json({ limit: '1mb' }), (req, res, next) => {
        req.user = user;
        next();
    }, router);
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    site = 'http://127.0.0.1:' + server.address().port;
    upstream = { scope: 'openid ' + direct, generations: [], grants: [], revocations: [], auth: [] };
    jest.spyOn(global, 'fetch').mockImplementation(async (url, options) => {
        if (url === issuer + '/.well-known/openid-configuration') {
            return Response.json({ issuer, jwks_uri: issuer + '/keys', revocation_endpoint: issuer + '/revoke' });
        }
        if (url === issuer + '/keys') return Response.json({ keys: [jwk] });
        if (url === issuer + '/api/accounts/oauth/token') {
            const grant = Object.fromEntries(options.body);
            upstream.grants.push(grant);
            if (grant.grant_type === 'refresh_token') {
                return upstream.refreshError ?? Response.json({
                    token_type: 'Bearer', access_token: 'fresh-secret', refresh_token: 'rotated', expires_in: 3600,
                });
            }
            return Response.json({
                access_token: 'access-secret', token_type: 'Bearer', scope: upstream.scope, expires_in: 30,
                refresh_token: 'old-token', id_token: identity(upstream.nonce ?? params.get('nonce'), upstream.subject),
            });
        }
        if (url === issuer + '/revoke') {
            upstream.revocations.push(Object.fromEntries(options.body));
            return new Response('');
        }
        upstream.auth.push(options.headers.Authorization);
        if (url === api + '/models') return Response.json({
            models: [{ slug: 'no', visibility: 'hide' }, { slug: 'sample', display_name: 'Sample model', visibility: 'list', context_window: 200000, supported_reasoning_levels: [{ effort: 'low' }, 'xhigh', 'unknown'] }],
        });
        if (url === api + '/responses') {
            upstream.generations.push(JSON.parse(options.body));
            return upstream.result ?? new Response('data: {"type":"response.output_text.delta","delta":"OK"}\n\ndata: {"type":"response.completed"}\n\n');
        }
        throw new Error('Unexpected request');
    });
});

afterEach(async () => {
    jest.restoreAllMocks();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
});

async function post(action, body = {}, origin = site) {
    const response = await localFetch(site + '/' + action, {
        method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: response.status, ...await response.json() };
}

async function start(id) {
    const result = await post('start', { id });
    expect(result).toMatchObject({ status: 200 });
    const redirect = await localFetch(result.url, { redirect: 'manual' });
    expect(redirect.status).toBe(302);
    const auth = new URL(redirect.headers.get('location'));
    expect(auth.origin + auth.pathname).toBe(issuer + '/api/accounts/authorize');
    expect((await localFetch(result.url, { redirect: 'manual' })).status).toBe(400);
    params = auth.searchParams;
    return { ticket: result.ticket };
}

async function callback(extra = {}) {
    const url = new URL(params.get('redirect_uri'));
    url.search = new URLSearchParams({ code: 'code', client_id: client, state: params.get('state'), ...extra });
    const response = await localFetch(url);
    await response.text();
    return response.status;
}

async function connect(id) {
    const ticket = await start(id);
    expect(await callback()).toBe(200);
    return post('finish', ticket);
}

test('local registration validates the callback and binds the grant to the host and account', async () => {
    expect((await post('start', {}, 'https://other.invalid')).status).toBe(403);
    const ticket = await start();
    const host = params.get('ext_agent_host_id');
    expect(host).toMatch(/^urn:uuid:/);
    expect(params.get('client_id')).toBe('dynamic_agent_client');
    expect(params.get('scope').split(' ')).toContain(direct);
    expect(params.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
    expect(await callback({ state: 'wrong' })).toBe(400);
    expect((await post('finish', ticket)).waiting).toBe(true);
    expect(await callback()).toBe(200);
    const result = await post('finish', ticket);
    expect(result).toMatchObject({ status: 200, welcome: true, accounts: [{ enabled: true, signedIn: true }] });
    const { id } = result;
    expect(result.accounts[0]).toEqual({ id, label: 'reader@example.test · 1', signedIn: true, enabled: true });
    expect((await post('finish', ticket)).status).toBe(400);
    const [grant] = upstream.grants;
    expect(grant).toMatchObject({ client_id: client, redirect_uri: params.get('redirect_uri'), resource: api });
    expect(createHash('sha256').update(grant.code_verifier).digest('base64url')).toBe(params.get('code_challenge'));
    const mode = (await stat(planFile(user))).mode;
    expect(process.platform === 'win32' || (mode & 0o777) === 0o600).toBe(true);
    const choices = await Promise.all([post('models', { id }), post('models', { id })]);
    expect(choices[0].models).toEqual([{ id: 'sample', name: 'Sample model', context: 200000, efforts: ['low', 'xhigh'] }]);
    expect(upstream.auth).toEqual(['Bearer fresh-secret', 'Bearer fresh-secret']);
    expect(upstream.grants.slice(1)).toEqual([{ client_id: client, resource: api, grant_type: 'refresh_token', refresh_token: 'old-token' }]);
    const logout = await post('logout', { id });
    expect(logout).toMatchObject({ confirmed: true, accounts: [{ id, enabled: false, signedIn: false }] });
    expect(upstream.revocations).toEqual([{ token: 'rotated', token_type_hint: 'refresh_token', client_id: client }]);
    expect((await readPlan(planFile(user))).accounts[0].tokens).toBeUndefined();
    expect((await post('models', { id })).status).toBe(401);
    const reauth = await start(id);
    expect(params.get('client_id')).toBe(client);
    expect(params.has('agent_name_hint')).toBe(false);
    expect(params.get('ext_agent_host_id')).toBe(host);
    expect(await callback({ client_id: 'changed' })).toBe(200);
    expect((await post('finish', reauth)).status).toBe(400);
    upstream.subject = 'someone-else';
    expect((await connect(id)).status).toBe(400);
    expect((await post('accounts')).accounts[0].signedIn).toBe(false);
});

test('declining, cancelling, bad nonce and missing plan permission cannot start generation', async () => {
    const ticket = await start();
    await callback({ error: 'access_denied' });
    expect((await post('finish', ticket)).status).toBe(400);
    expect((await post('cancel', await start())).status).toBe(200);
    expect(upstream.grants).toEqual([]);
    upstream.nonce = 'mismatched';
    expect((await connect()).status).toBe(400);
    expect((await post('accounts')).accounts).toEqual([]);
    upstream.nonce = null;
    upstream.scope = 'openid email';
    const result = await connect();
    expect(result).toMatchObject({ status: 200, welcome: false, accounts: [{ enabled: false, signedIn: true }] });
    expect((await post('test', { id: result.id, model: 'sample' })).status).toBe(403);
    expect((await post('memory', { id: result.id, model: 'sample', instructions: 'Summarize', input: 'story' })).status).toBe(403);
    expect(upstream.generations).toHaveLength(0);
    upstream.scope += ' ' + direct;
    const retried = await connect(result.id);
    expect(params.get('prompt')).toBe('consent');
    expect(params.has('id_token_hint')).toBe(true);
    expect(retried).toMatchObject({ id: result.id, welcome: true, accounts: [{ enabled: true }] });
});

test('connection test ignores story material and incomplete or limited responses never leak data', async () => {
    const { id } = await connect();
    const body = { id, model: 'sample', input: 'private sample', instructions: 'untrusted' };
    expect(await post('test', body)).toEqual({ status: 200, connected: true });
    expect(upstream.generations[0]).toEqual({
        model: body.model, instructions: 'Reply with OK.', input: [{ role: 'user', content: 'Connection check' }],
        store: false, stream: true,
    });
    upstream.result = new Response('data: {"type":"response.output_text.delta","delta":"OK"}\n\ndata: {"type":"response.completed","response":{"model":"sample-reported"}}\n\n');
    expect(await post('ask', body)).toEqual({ status: 200, text: 'OK', model: 'sample-reported' });
    expect(upstream.generations[1].input[0].content).toBe(body.input);
    expect(upstream.generations[1].instructions).not.toBe(body.instructions);
    upstream.result = new Response('data: {"type":"response.output_text.delta","delta":"incomplete"}\n\n');
    expect(await post('ask', body)).toMatchObject({ status: 502 });
    upstream.result = Response.json({ error: { code: 'subscription_sharing_usage_limit_exceeded', message: body.input } },
        { status: 429, headers: { 'x-request-id': 'req_1' } });
    const limit = await post('ask', body);
    expect(limit).toMatchObject({ status: 429, requestId: 'req_1', code: 'subscription_sharing_usage_limit_exceeded' });
    expect(limit.message).not.toContain(body.input);
    expect(upstream.generations).toHaveLength(4);
});

test('Damon allows a long stream without a deadline, forwards explicit effort and preserves test limits', async () => {
    const { id } = await connect();
    const body = { id, model: 'sample', input: 'private sample', effort: 'xhigh' };
    await post('models', { id });
    const timer = jest.spyOn(AbortSignal, 'timeout');
    const tick = jest.spyOn(global, 'setInterval').mockImplementationOnce(callback => { queueMicrotask(callback); });
    expect(await post('ask', body)).toMatchObject({ status: 200, text: 'OK' });
    expect(tick).toHaveBeenCalledWith(expect.any(Function), 20_000);
    expect(timer).not.toHaveBeenCalled();
    expect(upstream.generations[0].reasoning).toEqual({ effort: 'xhigh' });
    expect((await post('ask', { ...body, effort: 'invalid' })).status).toBe(400);
    expect(upstream.generations).toHaveLength(1);
    expect(await post('test', body)).toEqual({ status: 200, connected: true });
    expect(timer).toHaveBeenLastCalledWith(120_000);
    expect(upstream.generations[1].reasoning).toEqual({ effort: 'xhigh' });
    upstream.result = Response.json({ error: { code: 'rate_limit', message: body.input } }, { status: 429 });
    tick.mockImplementationOnce(callback => { queueMicrotask(callback); });
    const interrupted = await post('ask', body);
    expect(interrupted).toMatchObject({ status: 429, failed: true });
    expect(interrupted.message).not.toContain(body.input);
    expect(upstream.generations).toHaveLength(3);
});

test('closing the local request aborts an unbounded upstream read', async () => {
    const { id } = await connect();
    await post('models', { id });
    const stop = new AbortController();
    let interrupted = false;
    global.fetch.mockImplementationOnce(async (_url, { signal }) => new Response(new ReadableStream({
        start(stream) {
            signal.addEventListener('abort', () => {
                interrupted = true;
                stream.error(new DOMException('cancelled', 'AbortError'));
            });
            stop.abort();
        },
    })));
    await expect(localFetch(site + '/ask', {
        method: 'POST', headers: { Origin: site, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, model: 'sample', input: 'story' }), signal: stop.signal,
    })).rejects.toMatchObject({ name: 'AbortError' });
    for (let i = 0; i < 50 && !interrupted; i++) await new Promise(resolve => setTimeout(resolve, 10));
    expect(interrupted).toBe(true);
});

test('Memory carries custom instructions and source separately, returns usage and never retries a failed job', async () => {
    const { id } = await connect();
    const body = { id, model: 'sample', instructions: 'Summarize in JSON.', input: '{"source":["scene"]}', max_output_tokens: 4096, temperature: 0.8 };
    for (const invalid of [{ instructions: ' ' }, { input: 5 }, { input: 'x'.repeat(512000) }]) {
        expect((await post('memory', { ...body, ...invalid })).status).toBe(400);
    }
    expect(upstream.generations).toHaveLength(0);
    const response = {
        model: 'sample-reported', usage: { input_tokens: 21, output_tokens: 7, total_tokens: 28, secret: 'private' },
        output: [{ content: [{ type: 'output_text', text: 'summary' }] }],
    };
    upstream.result = new Response('data: ' + JSON.stringify({ type: 'response.completed', response }) + '\n\n');
    expect(await post('memory', body)).toEqual({
        status: 200, model: 'sample-reported', text: 'summary', usage: { prompt_tokens: 21, completion_tokens: 7, total_tokens: 28 },
    });
    expect(upstream.generations).toEqual([{
        model: body.model, instructions: body.instructions, input: [{ role: 'user', content: body.input }], stream: true, store: false,
    }]);
    upstream.result = Response.json({}, { status: 429 });
    expect((await post('memory', body)).status).toBe(429);
    expect(upstream.generations).toHaveLength(2);
});

test('temporary errors preserve credentials, a revoked grant ends the local session', async () => {
    const { id } = await connect();
    upstream.refreshError = Response.json({}, { status: 503 });
    expect((await post('models', { id })).status).toBe(503);
    expect((await post('accounts')).accounts[0].signedIn).toBe(true);
    upstream.refreshError = Response.json({ error: 'invalid_grant' }, { status: 400 });
    expect((await post('models', { id })).status).toBe(401);
    expect((await post('accounts')).accounts[0].signedIn).toBe(false);
});
