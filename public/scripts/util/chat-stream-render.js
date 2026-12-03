import { morphdom } from '../../lib.js';

// Keep ingestion independent of rendering. At most one paint is running and
// only the latest pending snapshot matters: it already contains every chunk.
const UPDATE_INTERVAL = 32;

export class ChatStreamRenderQueue {
    #pending = null;
    #timer = null;
    #active = null;
    #lastPaint = -Infinity;
    #closed = false;

    constructor(paint, onError) {
        this.paint = paint;
        this.onError = onError;
    }

    push(snapshot) {
        if (this.#closed) return;
        this.#pending = snapshot;
        this.#schedule();
    }

    #schedule() {
        if (this.#timer !== null || this.#active || !this.#pending || this.#closed) return;
        this.#timer = setTimeout(() => {
            this.#timer = null;
            const snapshot = this.#pending;
            this.#pending = null;
            this.#lastPaint = performance.now();
            this.#active = Promise.resolve().then(() => this.paint(snapshot)).catch(this.onError).finally(() => {
                this.#active = null;
                this.#schedule();
            });
        }, Math.max(0, UPDATE_INTERVAL - (performance.now() - this.#lastPaint)));
    }

    async close() {
        this.#closed = true;
        clearTimeout(this.#timer);
        this.#timer = null;
        this.#pending = null;
        await this.#active;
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
