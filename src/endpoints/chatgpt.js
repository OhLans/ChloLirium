import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import express from 'express';
import { planFile, readPlan, withPlan } from '../storage/chatgpt-plan.js';
import { accessToken, accounts, authorization, exchange, models, PlanError, registration, respond, signOut } from './backends/chatgpt-plan.js';
import { assistantInputLimit, memoryInputLimit, assistantInstructions, reasoningLevels } from '../../public/shared/story-memory.js';

export const router = express.Router();
const pending = new Map();
const active = new Map();

function cancel(id) {
    const attempt = pending.get(id);
    if (!attempt) return;
    clearTimeout(attempt.timer);
    attempt.server.close();
    pending.delete(id);
}

// Only the short-lived loopback listener sees an authorization code. It
// never travels through the chat server's access logger or page scripts.
async function start(file, id) {
    const { host, account } = await withPlan(file, data => ({
        host: data.host, account: id ? registration(data, id) : undefined,
    }));
    const ticket = randomUUID();
    const launch = '/sign-in/' + randomUUID();
    let attempt;
    const server = createServer((request, response) => {
        response.setHeader('Cache-Control', 'no-store');
        response.setHeader('Referrer-Policy', 'no-referrer');
        response.setHeader('Content-Security-Policy', 'default-src \'none\'; frame-ancestors \'none\'');
        response.setHeader('Content-Type', 'text/plain; charset=utf-8');
        let url;
        try {
            url = new URL(request.url, attempt.redirectUri);
        } catch { /* Invalid callback. */ }
        const valid = url && request.method === 'GET' && request.headers.host === url.host &&
            url.origin === origin && !attempt.params && pending.has(ticket);
        // Keep the reauthorization hint out of the web app. Only the
        // browser following this single-use redirect sends it to OpenAI.
        if (valid && url.pathname === launch && attempt.url) {
            response.writeHead(302, { Location: attempt.url }).end();
            delete attempt.url;
            return;
        }
        if (!valid || url.origin + url.pathname !== attempt.redirectUri || url.searchParams.get('state') !== attempt.state) {
            response.writeHead(400).end('Invalid or expired sign-in. Return to ChloLirium.');
            return;
        }
        attempt.params = url.searchParams;
        response.end('Return to ChloLirium to check your ChatGPT connection. You can close this tab.');
        server.close();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    server.unref();
    for (const [key, prior] of pending) if (prior.file === file) cancel(key);
    const origin = 'http://127.0.0.1:' + server.address().port;
    const redirect = origin + '/auth/callback';
    attempt = { ...authorization(host, account, redirect), file, server, timer: setTimeout(() => cancel(ticket), 300000).unref() };
    pending.set(ticket, attempt);
    return { ticket, url: origin + launch };
}

function local(request) {
    const { remoteAddress, localPort, encrypted } = request.socket;
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress)) return false;
    if (request.headers.forwarded || request.headers['x-forwarded-for'] || request.headers['x-forwarded-host']) return false;
    return ['localhost', '127.0.0.1', '[::1]'].some(host => {
        const site = new URL((encrypted ? 'https://' : 'http://') + host + ':' + localPort);
        return request.headers.origin === site.origin && request.headers.host === site.host;
    });
}

async function run(action, file, body, signal) {
    const { id, ticket, model, input, instructions } = body;
    if (action === 'accounts') return { accounts: accounts(await readPlan(file)) };
    if (action === 'start') return start(file, id);
    if (action === 'finish' || action === 'cancel') {
        const attempt = pending.get(ticket);
        if (!attempt || attempt.file !== file) throw new PlanError('Sign-in expired. Start again.');
        if (action === 'finish' && !attempt.params) return { waiting: true };
        cancel(ticket);
        return action === 'cancel' ? {} : exchange(file, attempt, attempt.params);
    }
    const key = JSON.stringify([file, id]);
    if (action === 'logout') {
        for (const controller of active.get(key) ?? []) controller.abort();
        for (const [token, prior] of pending) if (prior.file === file && prior.account === id) cancel(token);
        return signOut(file, id);
    }
    if (!['models', 'test', 'ask', 'memory'].includes(action)) throw new PlanError('Unknown action.', 404);
    if (action !== 'models' && (typeof model !== 'string' || !model || model.length > 200)) throw new PlanError('Select a ChatGPT model.');
    if (action === 'ask' && (typeof input !== 'string' || !input || input.length > assistantInputLimit)) throw new PlanError('Invalid Assistant input.');
    if (action === 'memory' && (typeof input !== 'string' || typeof instructions !== 'string'
        || input.length + instructions.length > memoryInputLimit || !input.trim() || !instructions.trim())) {
        throw new PlanError('Check the Memory prompt and input size. Try a smaller selection.');
    }
    const effort = ['ask', 'test'].includes(action) ? body.effort : undefined;
    if (effort !== undefined && !reasoningLevels.has(effort)) throw new PlanError('Select a supported reasoning level.');
    const controller = new AbortController();
    const jobs = active.get(key) ?? new Set();
    jobs.add(controller);
    active.set(key, jobs);
    let stop;
    try {
        const access = await accessToken(file, id);
        const signals = [signal, controller.signal];
        if (action !== 'ask') signals.push(AbortSignal.timeout(action === 'models' ? 20_000 : 120_000));
        stop = AbortSignal.any(signals);
        stop.throwIfAborted();
        if (action === 'models') return { models: await models(access, stop) };
        if (action === 'test') {
            await respond(access, model, 'Reply with OK.', 'Connection check', stop, effort);
            return { connected: true };
        }
        if (action === 'memory') return await respond(access, model, instructions, input, stop);
        let stage;
        try { stage = JSON.parse(input)?.stage; } catch { /* Plain questions use the default. */ }
        return await respond(access, model, assistantInstructions(stage), input, stop, effort);
    } catch (error) {
        // Reading an interrupted response body can throw a generic AbortError.
        // The combined signal retains the reason that actually stopped the job.
        if (stop?.reason?.name === 'TimeoutError') {
            throw new PlanError('The ChatGPT request timed out. Please try again.', 504);
        }
        throw error;
    } finally {
        jobs.delete(controller);
        if (!jobs.size) active.delete(key);
    }
}

router.post('/:action', async (request, response) => {
    response.set('Cache-Control', 'no-store');
    if (!local(request) || !request.is('application/json')) {
        return response.status(403).json({ message: 'Open ChloLirium on the server computer using 127.0.0.1 or localhost.' });
    }
    const controller = new AbortController();
    response.once('close', () => controller.abort());
    // Whitespace before the JSON keeps the local HTTP connection alive.
    // Once headers are sent, encode errors in the same response body.
    const keepAlive = request.params.action === 'ask' && setInterval(() => {
        if (controller.signal.aborted) return;
        if (!response.headersSent) response.type('application/json');
        response.write('\n');
        response.flush?.();
    }, 20_000);
    const finish = (status, data) => {
        if (controller.signal.aborted) return;
        if (!response.headersSent) return response.status(status).json(data);
        response.end(JSON.stringify(status === 200 ? data : { ...data, failed: true, status }));
    };
    try {
        const result = await run(request.params.action, planFile(request.user), request.body, controller.signal);
        finish(200, result);
    } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof PlanError) {
            const { message, code, requestId, status } = error;
            return finish(status, { message, code, requestId });
        }
        // Never log upstream responses, URLs, credentials or Assistant input.
        finish(502, { message: 'Could not complete the ChatGPT request. Check the connection and try again.' });
    } finally {
        if (keepAlive) clearInterval(keepAlive);
    }
});
