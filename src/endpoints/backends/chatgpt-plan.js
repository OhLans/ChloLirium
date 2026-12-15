import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createLocalJWKSet, jwtVerify } from 'jose';
import { createParser } from 'eventsource-parser';
import streamFetch from 'node-fetch';
import { reasoningLevels } from '../../../public/shared/story-memory.js';
import { withPlan } from '../../storage/chatgpt-plan.js';

const issuer = 'https://auth.openai.com';
const resource = 'https://api.openai.com/v1';
const dynamic = 'dynamic_agent_client';
const direct = 'chatgpt.tokens.use.direct';
const scopes = 'openid profile email offline_access resource.invoke ' + direct;
const random = () => randomBytes(32).toString('base64url');

export class PlanError extends Error {
    constructor(message, status = 400, code, requestId) {
        super(message);
        this.status = status;
        this.code = code;
        this.requestId = requestId;
    }
}

function failure(response, body) {
    // Upstream descriptions and request bodies can contain private text.
    const code = body?.error?.code ?? body?.code ?? body?.error;
    const safeCode = typeof code === 'string' && /^[a-z0-9_]{1,100}$/i.test(code) ? code : undefined;
    const status = response.ok ? 502 : response.status;
    if (status === 400 && /^reasoning(?:\.effort)?$/.test(body?.error?.param)) {
        return new PlanError('This model rejected the reasoning level. Choose Provider default in Damon’s Connections and try again.', 400);
    }
    const message = {
        401: 'ChatGPT could not verify this session. Sign in again.',
        403: 'ChatGPT plan usage is unavailable for this account, workspace or region.',
        429: 'ChatGPT usage limit reached. Check Manage usage.',
        503: 'ChatGPT plan usage is temporarily unavailable. Try again later.',
    }[status] || 'ChatGPT could not complete this request.';
    const requestId = response.headers.get('x-request-id') || '';
    return new PlanError(message, status, safeCode, /^[a-z0-9_-]{1,128}$/i.test(requestId) ? requestId : undefined);
}

async function json(url, options = {}) {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000), ...options, redirect: 'error' });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw failure(response, data);
    if (!data) throw new PlanError('OpenAI returned an invalid response.', 502);
    return data;
}

async function discovery(field) {
    const config = await json(issuer + '/.well-known/openid-configuration');
    const url = new URL(config[field]);
    if (config.issuer !== issuer || url.origin !== issuer) throw new PlanError('Could not verify the OpenAI sign-in service.', 502);
    return url.href;
}

export function registration(data, id) {
    const account = data.accounts.find(item => item.id === id);
    if (!account) throw new PlanError('Choose a ChatGPT account in Assistant model.', 409);
    return account;
}

export function accounts(data) {
    return data.accounts.map(({ id, email, tokens }, index) => ({
        id, label: (email || 'ChatGPT') + ' · ' + (index + 1),
        signedIn: !!tokens, enabled: !!tokens?.scopes.includes(direct),
    }));
}

export function authorization(host, account, redirectUri) {
    const state = random(), nonce = random(), verifier = random();
    const params = new URLSearchParams({
        client_id: account?.client || dynamic, ext_agent_host_id: host,
        response_type: 'code', redirect_uri: redirectUri, resource, scope: scopes, state, nonce,
        code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    });
    if (!account) params.set('agent_name_hint', 'ChloLirium');
    else {
        if (account.tokens?.idToken) params.set('id_token_hint', account.tokens.idToken);
        if (account.email) params.set('login_hint', account.email);
        if (account.tokens && !account.tokens.scopes.includes(direct)) params.set('prompt', 'consent');
    }
    const url = issuer + '/api/accounts/authorize?' + params;
    return { state, nonce, verifier, redirectUri, url, account: account?.id, client: account?.client };
}

function grant(client, params) {
    return json(issuer + '/api/accounts/oauth/token', {
        method: 'POST', body: new URLSearchParams({ client_id: client, resource, ...params }),
    });
}

function credentials(result, previous) {
    const granted = typeof result.scope === 'string' ? result.scope.split(/\s+/) : previous?.scopes ?? [];
    if (!result.access_token || !Number.isFinite(result.expires_in) || result.expires_in <= 0 ||
        result.token_type?.toLowerCase() !== 'bearer' || (previous && !result.refresh_token)) {
        throw new PlanError('Incomplete ChatGPT credentials. Sign in again.');
    }
    return {
        access: result.access_token, refresh: result.refresh_token, idToken: result.id_token ?? previous?.idToken,
        expires: Date.now() + result.expires_in * 1000, scopes: granted,
    };
}

export async function exchange(file, attempt, params) {
    if (params.get('state') !== attempt.state) throw new PlanError('Invalid sign-in state.');
    if (params.has('error')) throw new PlanError('ChatGPT sign-in was declined or cancelled.');
    const client = params.get('client_id') ?? attempt.client;
    const code = params.get('code');
    if (!client || client === dynamic || (attempt.client && client !== attempt.client) || !code) {
        throw new PlanError('Incomplete ChatGPT sign-in. Please try again.');
    }
    const result = await grant(client, {
        grant_type: 'authorization_code', code, code_verifier: attempt.verifier, redirect_uri: attempt.redirectUri,
    });
    const keys = createLocalJWKSet(await json(await discovery('jwks_uri')));
    const { payload } = await jwtVerify(result.id_token, keys, {
        issuer, audience: client, algorithms: ['RS256', 'ES256'], requiredClaims: ['exp', 'sub', 'iat', 'nonce'],
    }).catch(() => { throw new PlanError('Could not verify the ChatGPT identity. Sign in again.'); });
    if (!payload.sub || typeof payload.sub !== 'string' || payload.nonce !== attempt.nonce ||
        ((payload.azp || (Array.isArray(payload.aud) && payload.aud.length > 1)) && payload.azp !== client)) {
        throw new PlanError('ChatGPT returned an unexpected identity.');
    }
    return withPlan(file, async (data, save) => {
        let account = data.accounts.find(item => item.client === client);
        if (attempt.account && account?.id !== attempt.account || account && account.subject !== payload.sub) {
            throw new PlanError('The ChatGPT account changed. Choose Add account to use a different one.');
        }
        if (!account) {
            account = { id: randomUUID(), client, subject: payload.sub };
            data.accounts.push(account);
        }
        account.email = typeof payload.email === 'string' ? payload.email : '';
        account.tokens = credentials(result);
        const welcome = !data.welcomed && account.tokens.scopes.includes(direct);
        if (welcome) data.welcomed = true;
        await save();
        return { accounts: accounts(data), id: account.id, welcome };
    });
}

const revoked = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired',
    'refresh_token_invalidated', 'refresh_token_reused']);

export async function accessToken(file, id) {
    return withPlan(file, async (data, save) => {
        const account = registration(data, id);
        const tokens = account.tokens;
        if (!tokens) throw new PlanError('Sign in to ChatGPT again in Assistant model.', 401);
        if (!tokens.scopes.includes(direct)) throw new PlanError('Enable ChatGPT plan usage in Assistant model.', 403);
        if (tokens.expires > Date.now() + 60000) return tokens.access;
        if (!tokens.refresh) throw new PlanError('Your ChatGPT session expired. Sign in again.', 401);
        try {
            const result = await grant(account.client, { grant_type: 'refresh_token', refresh_token: tokens.refresh });
            account.tokens = credentials(result, tokens);
        } catch (error) {
            if (!revoked.has(error.code)) throw error;
            delete account.tokens;
            await save();
            throw new PlanError('Your ChatGPT session ended. Sign in again.', 401);
        }
        await save();
        if (!account.tokens.scopes.includes(direct)) throw new PlanError('ChatGPT plan permission has changed. Sign in again.', 403);
        return account.tokens.access;
    });
}

export async function signOut(file, id) {
    return withPlan(file, async (data, save) => {
        const account = registration(data, id);
        const refresh = account.tokens?.refresh;
        delete account.tokens;
        await save();
        let confirmed = !refresh;
        for (let i = 0; refresh && i < 2; i++) {
            if (i) await delay(500);
            try {
                const url = await discovery('revocation_endpoint');
                const result = await fetch(url, {
                    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(6000),
                    body: new URLSearchParams({ token: refresh, token_type_hint: 'refresh_token', client_id: account.client }),
                });
                confirmed = result.status === 200;
                if (result.status < 500) break;
            } catch { /* Retry once. The UI reports an unconfirmed remote sign-out. */ }
        }
        return { accounts: accounts(data), confirmed };
    });
}

function headers(access) {
    return { Authorization: 'Bearer ' + access, 'Content-Type': 'application/json' };
}

export async function models(access, signal) {
    const data = await json(resource + '/models', { headers: headers(access), signal });
    const choices = data.models?.filter(model => model.visibility === 'list' && model.slug)
        .map(model => {
            const row = { id: model.slug, name: model.display_name || model.slug };
            const size = Number(model.context_window ?? model.context_length ?? model.max_context_window);
            if (Number.isSafeInteger(size) && size > 0) row.context = size;
            const levels = model.supported_reasoning_levels ?? model.supported_reasoning_efforts;
            if (Array.isArray(levels)) row.efforts = levels.map(x => x?.effort ?? x).filter(x => reasoningLevels.has(x));
            return row;
        });
    if (!choices?.length) throw new PlanError('No eligible models were returned for this ChatGPT account.', 403);
    return choices;
}

// The plan route requires a fresh, stateless Responses stream. Never retry
// generation or forward a failed request to another billing provider.
export async function respond(access, model, instructions, text, signal, effort) {
    // Avoid the native fetch client's implicit five-minute headers/body
    // timers during long reasoning gaps. The caller still owns cancellation.
    const response = await streamFetch(resource + '/responses', {
        method: 'POST', headers: headers(access), signal, redirect: 'error',
        body: JSON.stringify({ model, instructions, input: [{ role: 'user', content: text }], store: false, stream: true,
            reasoning: effort ? { effort } : undefined }),
    });
    if (!response.ok) throw failure(response, await response.json().catch(() => null));
    let answer = '', done = false, reportedModel, usage;
    const parser = createParser({
        maxBufferSize: 4 * 1024 * 1024,
        onEvent({ data }) {
            if (done || data === '[DONE]') return;
            const event = JSON.parse(data);
            if (event.type === 'response.output_text.delta') answer += event.delta;
            if (event.type === 'response.failed' || event.type === 'error') throw failure(response, event.response ?? event);
            if (event.type === 'response.incomplete') throw new PlanError('ChatGPT returned an incomplete answer.', 502);
            if (event.type === 'response.completed') {
                done = true;
                if (typeof event.response?.model === 'string') reportedModel = event.response.model;
                const tokens = event.response?.usage;
                if (tokens) {
                    const count = n => Number.isSafeInteger(n) && n >= 0 ? n : undefined;
                    usage = { prompt_tokens: count(tokens.input_tokens), completion_tokens: count(tokens.output_tokens), total_tokens: count(tokens.total_tokens) };
                }
                if (!answer) answer = event.response?.output?.flatMap(item => item.content ?? [])
                    .filter(part => part.type === 'output_text').map(part => part.text).join('') || '';
            }
        },
    });
    const decoder = new TextDecoder();
    for await (const chunk of response.body) {
        parser.feed(decoder.decode(chunk, { stream: true }));
        if (done) break;
    }
    if (!done || !answer.trim()) throw new PlanError('ChatGPT did not finish a text reply. Please try again.', 502);
    return { text: answer.trim(), model: reportedModel, usage };
}
