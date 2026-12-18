import { jest } from '@jest/globals';

let reduced = false;
jest.unstable_mockModule('../public/lib.js', () => ({ morphdom: jest.fn() }));
jest.unstable_mockModule('../public/scripts/chlolirium/motion.js', () => ({ reducedMotion: () => reduced }));
const { ChatStreamFollower, ChatStreamRenderQueue } = await import('../public/scripts/util/chat-stream-render.js');

const frames = new Map();
const previous = { requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
let time;

beforeEach(() => {
    time = 0;
    reduced = false;
    jest.spyOn(performance, 'now').mockImplementation(() => time);
    let id = 0;
    globalThis.requestAnimationFrame = callback => {
        frames.set(id, callback);
        return id++;
    };
    globalThis.cancelAnimationFrame = id => frames.delete(id);
});

afterEach(() => {
    frames.clear();
    jest.restoreAllMocks();
    for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete globalThis[key];
        else globalThis[key] = value;
    }
});

function tick(ms = 16) {
    time += ms;
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach(draw => draw());
}

function setup() {
    const chat = { scrollHeight: 1100, clientHeight: 500, scrollTop: 500 };
    const message = { isConnected: true, classList: { contains: name => name === 'last_mes' } };
    let enabled = true;
    const follower = new ChatStreamFollower(chat, () => enabled);
    follower.follow(message);
    return { chat, message, follower, disable: () => { enabled = false; } };
}

test('new lines move the current target without queuing a second animation', () => {
    const { chat, message, follower } = setup();
    tick();
    expect(chat.scrollTop).toBeGreaterThan(500);
    expect(chat.scrollTop).toBeLessThan(600);
    const first = chat.scrollTop;
    chat.scrollHeight += 35;
    for (let i = 0; i < 10; i++) follower.follow(message);
    expect(frames.size).toBe(1);
    expect(follower.ownsScroll()).toBe(true);
    tick();
    expect(chat.scrollTop).toBeGreaterThan(first);
    expect(chat.scrollTop).toBeLessThan(635);
    for (let i = 0; i < 16; i++) tick();
    expect(chat.scrollTop).toBe(635);
    expect(frames.size).toBe(0);
    // A scroll event dispatched after the next line was laid out still belongs to us.
    chat.scrollHeight += 25;
    expect(follower.ownsScroll()).toBe(true);
});

test('a reader can take over between a scroll write and its event', () => {
    const { chat, follower } = setup();
    tick();
    chat.scrollTop -= 12;
    const position = chat.scrollTop;
    expect(follower.ownsScroll()).toBe(false);
    tick();
    expect(chat.scrollTop).toBe(position);
    expect(frames.size).toBe(0);
});

test.each(['disabled', 'removed', 'superseded', 'cancelled'])('stops following when %s', reason => {
    const { chat, message, follower, disable } = setup();
    tick();
    const position = chat.scrollTop;
    if (reason === 'disabled') disable();
    if (reason === 'removed') message.isConnected = false;
    if (reason === 'superseded') message.classList.contains = () => false;
    if (reason === 'cancelled') follower.cancel();
    tick();
    expect(chat.scrollTop).toBe(position);
    expect(frames.size).toBe(0);
});

test('bounded catch-up and live reduced motion leave no idle animation', () => {
    const { chat } = setup();
    chat.scrollHeight += 9000;
    tick();
    expect(9600 - chat.scrollTop).toBeLessThanOrEqual(167);
    reduced = true;
    tick();
    expect(chat.scrollTop).toBe(9600);
    expect(frames.size).toBe(0);
});

test('elapsed time gives the same position at different frame rates and catches up after suspension', () => {
    const a = setup();
    const b = setup();
    tick();
    const pending = [...frames.values()];
    frames.clear();
    time += 8;
    pending[0]();
    time += 8;
    pending[1]();
    pending[0]();
    expect(a.chat.scrollTop).toBeCloseTo(b.chat.scrollTop);
    tick(5000);
    expect(a.chat.scrollTop).toBe(600);
    expect(b.chat.scrollTop).toBe(600);
    expect(frames.size).toBe(0);
});

test('completion while frames are suspended discards stale work without waiting for a paint', async () => {
    const paint = jest.fn();
    const queue = new ChatStreamRenderQueue(paint, error => { throw error; });
    queue.push({ text: 'one' });
    queue.push({ text: 'one two' });
    expect(frames.size).toBe(1);
    await queue.close();
    expect(frames.size).toBe(0);
    tick();
    expect(paint).not.toHaveBeenCalled();
});

async function paintFrame(ms = 16) {
    tick(ms);
    await new Promise(resolve => setImmediate(resolve));
}

test('the first frame coalesces immediately, a fresh burst can show two complete provider snapshots', async () => {
    const seen = [];
    const queue = new ChatStreamRenderQueue(chunk => seen.push(chunk), error => { throw error; });
    const first = { text: 'Before **rain**', reasoning: 'a' };
    const lead = { text: first.text + ' 🌧️', reasoning: 'b' };
    const last = { text: lead.text + ' and **after**', reasoning: 'c' };
    queue.push({ text: 'Before' });
    queue.push(first);
    await paintFrame();
    expect(seen).toEqual([first]);
    time += 1200;
    queue.push(lead);
    queue.push({ text: lead.text + ' and' });
    queue.push(last);
    await paintFrame();
    expect(seen).toEqual([first, lead]);
    await paintFrame();
    expect(seen).toEqual([first, lead, last]);
    expect(frames.size).toBe(0);
});

test.each(['slow', 'reduced', 'replacement', 'continuous'])('skip intermediate snapshots for %s updates', async reason => {
    const paint = jest.fn();
    const queue = new ChatStreamRenderQueue(paint, error => { throw error; });
    queue.push({ text: 'start' });
    await paintFrame();
    reduced = reason === 'reduced';
    time += reason === 'continuous' ? 5 : 500;
    queue.push({ text: 'start here' });
    const last = { text: reason === 'replacement' ? 'a different snapshot' : 'start here now' };
    queue.push(last);
    await paintFrame(reason === 'slow' ? 64 : 16);
    expect(paint).toHaveBeenLastCalledWith(last);
    expect(frames.size).toBe(0);
});

test('rounded scrollTop at 240 Hz still settles and releases the frame clock', () => {
    const { chat } = setup();
    let top = chat.scrollTop;
    Object.defineProperty(chat, 'scrollTop', {
        get: () => top,
        set: value => { top = Math.round(value); },
    });
    tick();
    for (let i = 0; i < 80; i++) tick(4);
    expect(chat.scrollTop).toBe(600);
    expect(frames.size).toBe(0);
});

test('the initial placeholder scroll also stays owned if more text arrives before its event', () => {
    const { chat, follower, message } = setup();
    Object.defineProperty(chat, 'scrollTop', {
        get() { return this.offset; },
        set(value) { this.offset = Math.min(value, this.scrollHeight - this.clientHeight); },
    });
    follower.jumpToBottom();
    expect(frames.size).toBe(0);
    expect(chat.scrollTop).toBe(600);
    chat.scrollHeight += 90;
    follower.follow(message);
    expect(follower.ownsScroll()).toBe(true);
    tick();
    expect(chat.scrollTop).toBeGreaterThan(600);
    chat.scrollTop -= 20;
    expect(follower.ownsScroll()).toBe(false);
});

test('native anchoring toward the end while a placeholder grows keeps following', () => {
    const { chat, follower, message } = setup();
    tick();
    const previousTop = chat.scrollTop;
    chat.scrollTop += 11;
    chat.scrollHeight += 316;
    expect(follower.ownsScroll()).toBe(true);
    follower.follow(message);
    tick();
    expect(chat.scrollTop).toBeGreaterThan(previousTop + 11);
    chat.scrollTop -= 12;
    expect(follower.ownsScroll()).toBe(false);
});

test('a late frame during a burst does not jump the entire new paragraph', () => {
    const { chat, follower, message } = setup();
    chat.scrollHeight = 1023;
    tick();
    const before = chat.scrollTop;
    chat.scrollHeight += 115;
    follower.follow(message);
    tick(140);
    expect(chat.scrollTop).toBeGreaterThan(before);
    expect(chat.scrollTop - before).toBeLessThan(35);
    for (let i = 0; i < 16; i++) tick();
    expect(chat.scrollTop).toBe(638);
    expect(frames.size).toBe(0);
});
