import { captureChatAnchor, setChatRenderWindow } from '../public/scripts/util/chat-render-window.js';

function reader() {
    const chat = { scrollTop: 140, scrollHeight: 2400, clientHeight: 700, getBoundingClientRect: () => ({ top: 100 }) };
    function row(top, bottom, message = true) {
        return {
            parentElement: chat,
            classList: { contains: name => message && name === 'mes' },
            getBoundingClientRect: () => ({ top: top - chat.scrollTop, bottom: bottom - chat.scrollTop }),
        };
    }
    const first = row(185, 460);
    chat.children = [row(100, 240), row(260, 270, false), first, row(460, 750)];
    return { chat, first };
}

test.each([0, 130, 500])('a prepend corrects only the shift left by native anchoring of %i px', native => {
    const { chat, first } = reader();
    const restore = captureChatAnchor(chat);
    first.getBoundingClientRect = () => ({ top: 685 - chat.scrollTop, bottom: 960 - chat.scrollTop });
    chat.scrollTop += native;
    restore();
    expect(chat.scrollTop).toBe(640);
});

test('a replaced anchor cannot move the next chapter', () => {
    const { chat, first } = reader();
    const restore = captureChatAnchor(chat);
    first.parentElement = null;
    chat.scrollTop = 55;
    restore();
    expect(chat.scrollTop).toBe(55);
});

test('changing rendering policy at the end follows the new bottom exactly once', () => {
    const { chat } = reader();
    chat.scrollTop = 1700;
    let enabled = false;
    chat.classList = {
        contains: () => enabled,
        toggle: (_, value) => {
            enabled = value;
            chat.scrollHeight = 3100;
        },
    };
    setChatRenderWindow(chat, true);
    // Browsers clamp the requested scrollHeight to the maximum scrollTop.
    expect(chat.scrollTop).toBe(3100);
    chat.scrollTop = 70;
    setChatRenderWindow(chat, true);
    expect(chat.scrollTop).toBe(70);
});

test.each([
    [null, 478], ['touchstart', 140], ['wheel', 140], ['pointerdown', 140], ['keydown', 140],
])('layout settling corrects estimated heights unless interrupted by %s', (event, expected) => {
    const { chat, first } = reader();
    const frames = [];
    chat.ownerDocument = new EventTarget();
    chat.ownerDocument.defaultView = { requestAnimationFrame: callback => frames.push(callback) };
    chat.classList = { contains: () => false, toggle: () => {} };
    // A subpixel sliver of the previous row must not become the anchor.
    chat.children[0].getBoundingClientRect = () => ({ top: 0, bottom: 100.25 });
    setChatRenderWindow(chat, true);
    frames.shift()();
    first.getBoundingClientRect = () => ({ top: 185 + 338 - chat.scrollTop, bottom: 460 + 338 - chat.scrollTop });
    if (event) chat.ownerDocument.dispatchEvent(new Event(event));
    frames.shift()();
    expect(chat.scrollTop).toBe(expected);
});
