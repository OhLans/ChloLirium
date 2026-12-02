import { morphdom } from '../../lib.js';

// Paint once per display frame, always from the latest complete snapshot.
// A costly render leaves an equally long turn for input, layout and other work.
export class ChatStreamRenderQueue {
    #pending = null;
    #scheduled = null;
    #active = null;
    #nextPaint = 0;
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
        if (this.#scheduled || this.#active || !this.#pending || this.#closed) return;
        const run = () => {
            this.#scheduled = null;
            if (performance.now() < this.#nextPaint) return this.#schedule();
            const snapshot = this.#pending;
            this.#pending = null;
            const start = performance.now();
            this.#active = Promise.resolve().then(() => this.paint(snapshot)).catch(this.onError).finally(() => {
                const end = performance.now();
                this.#nextPaint = end + Math.min(32, end - start);
                this.#active = null;
                this.#schedule();
            });
        };
        if (document.hidden) {
            const id = setTimeout(run, 100);
            this.#scheduled = () => clearTimeout(id);
        } else {
            const id = requestAnimationFrame(run);
            this.#scheduled = () => cancelAnimationFrame(id);
        }
    }

    async close() {
        this.#closed = true;
        this.#scheduled?.();
        this.#scheduled = null;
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
