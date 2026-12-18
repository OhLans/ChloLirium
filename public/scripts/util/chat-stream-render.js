import { morphdom } from '../../lib.js';
import { reducedMotion } from '../chlolirium/motion.js';
import { createFrameTask } from './frame-task.js';

// The provider owns the full reply. Preview at most once per display frame,
// without queueing work behind a slow formatter or a suspended tab.
export class ChatStreamRenderQueue {
    #pending = null;
    #active = null;
    #closed = false;
    #lastArrival = null;
    #lead = null;
    #render = createFrameTask(() => {
        // After a quiet spell, reveal the first real chunk of a burst one
        // frame before the rest. Never slice Markdown, invent tokens or let
        // a slow frame accumulate a playback backlog.
        const first = this.#lead;
        const latest = this.#pending;
        const split = first && first.snapshot !== latest && performance.now() - first.time < 32
            && latest.text.length > first.snapshot.text.length && latest.text.startsWith(first.snapshot.text)
            && !reducedMotion();
        const snapshot = split ? first.snapshot : latest;
        this.#lead = null;
        if (!split) this.#pending = null;
        this.#active = Promise.resolve().then(() => this.paint(snapshot)).catch(this.onError).finally(() => {
            this.#active = null;
            if (this.#pending) this.#render();
        });
    });

    constructor(paint, onError) {
        this.paint = paint;
        this.onError = onError;
    }

    push(snapshot) {
        if (this.#closed) return;
        const now = performance.now();
        if (!this.#pending && !this.#active && this.#lastArrival !== null && now - this.#lastArrival >= 100 && snapshot.text) {
            this.#lead = { snapshot, time: now };
        }
        this.#lastArrival = now;
        this.#pending = snapshot;
        if (!this.#active) this.#render();
    }

    async close() {
        this.#closed = true;
        this.#render.cancel();
        this.#lead = null;
        this.#pending = null;
        await this.#active;
    }
}

// One moving target for the current reply. Each new line extends the same
// motion. Never restart a browser smooth-scroll animation on every token.
export class ChatStreamFollower {
    #message = null;
    #written = null;
    #previous = null;
    #step = createFrameTask(() => {
        const chat = this.chat;
        if (!this.canFollow() || !this.#message?.isConnected || !this.#message.classList.contains('last_mes')) {
            this.cancel();
            return;
        }
        const now = performance.now();
        const elapsed = this.#previous === null ? 16 : now - this.#previous;
        const top = chat.scrollTop;
        const bottom = chat.scrollHeight - chat.clientHeight;
        const gap = bottom - top;
        // A wheel, touch, scrollbar drag or keyboard move can precede its scroll event.
        if (this.#written !== null && top < this.#written && gap >= 5) {
            this.cancel();
            return;
        }

        // Ease the remaining distance with elapsed time. Bound the unread tail
        // even after a large paste or a slow frame, then stop completely at rest.
        // A slow frame can include a whole new paragraph. Wall time alone
        // would consume that distance in one jump. Limit the step to roughly
        // a line or one quarter of a larger gap, with the viewport bound above.
        const maxStep = Math.max(24, gap / 4);
        const tail = Math.min(Math.max(gap * Math.exp(-elapsed / 48), gap - maxStep), chat.clientHeight / 3);
        const arrived = tail < 2 || elapsed >= 1000 || reducedMotion();
        // Make progress even when a high refresh rate rounds a tiny step to zero.
        chat.scrollTop = arrived ? bottom : Math.max(top + 1, bottom - tail);
        // A new chunk can raise the bottom before the scroll event arrives.
        // Compare with the actual (possibly rounded) position, even on arrival.
        this.#written = chat.scrollTop;
        this.#previous = arrived ? null : now;
        if (!arrived) this.#step();
    });

    constructor(chat, canFollow) {
        this.chat = chat;
        this.canFollow = canFollow;
    }

    // The placeholder can grow before the initial jump's scroll event.
    // Track it just like later writes so that growth cannot lock the reader.
    jumpToBottom() {
        this.cancel();
        this.chat.scrollTop = this.chat.scrollHeight;
        this.#written = this.chat.scrollTop;
    }

    follow(message) {
        if (this.#message && message !== this.#message) this.cancel();
        this.#message = message;
        this.#step();
    }

    // Native anchoring can advance the scroll position while the placeholder
    // opens. Only movement back toward earlier messages interrupts following.
    ownsScroll() {
        if (this.#written === null || this.chat.scrollTop < this.#written) return false;
        this.#written = this.chat.scrollTop;
        return true;
    }

    cancel() {
        this.#step.cancel();
        this.#message = null;
        this.#written = null;
        this.#previous = null;
    }
}

/**
 * Patch already-sanitized markup without replacing existing paragraphs,
 * links and images just because more text arrived at the end of the reply.
 * @param {HTMLElement} element Existing message content
 * @param {string} html Sanitized HTML
 */
export function patchChatStreamHtml(element, html) {
    const target = /** @type {HTMLElement} */ (element.cloneNode(false));
    target.innerHTML = html;
    morphdom(element, target, {
        childrenOnly: true,
        onBeforeElUpdated: (current, next) => !current.isEqualNode(next),
    });
}
