import { localforage } from '../../../lib.js';
import { getCurrentUserHandle } from '../../user.js';
import { bindFloatingPanelDrag } from '../../util/floating-panel.js';
import { button, report } from './controls.js';

const tints = {
    Opal: ['#362c3b', '#ffefeb', '#f2d4d1'],
    Rose: ['#5b2939', '#ffe5ef', '#ffc1cf'],
    Dusk: ['#1b3152', '#e7f3ff', '#c3dafa'],
    Honey: ['#52361c', '#fff0d9', '#fbdaa8'],
};
const defaults = {
    name: 'Damon', quote: 'I kept a place for you\nbetween the lines.',
    layout: 'grid', side: 'left', width: 380, opacity: 65, blur: 26, wear: 65,
    glass: tints.Opal[0], ink: tints.Opal[1], pearl: tints.Opal[2],
    glow: true, ribbon: true, point: null,
};
// These are the only browser preferences exposed to the assistant.
// The photos, quote, display name and exact coordinates stay local.
export const widgetLabels = {
    side: 'Placement', layout: 'Layout', glass: 'Glass', ink: 'Text', pearl: 'Accent', width: 'Width',
    blur: 'Frost', opacity: 'Opacity', wear: 'Dust and scratches', glow: 'Candlelight', ribbon: 'Photo strip',
};

const prompts = {
    recall: 'Find the original scene where ',
    books: 'Review my entire selected Lorebook for duplicates and suggest what to tidy up.',
    draft: 'Draft my next reply in my persona’s voice. ',
};

export function mountDamon(host, onOpen) {
    const find = selector => host.querySelector(selector);
    const widget = find('.widget');
    const mini = find('.mini');
    const tailor = find('.tailor');
    const input = find('#mw-ask textarea');
    const log = find('#damon-log');
    const options = find('#damon-options');
    const picker = find('[type=file]');
    const account = getCurrentUserHandle();
    const store = localforage.createInstance({ name: 'ChloLirium_Damon', storeName: 'photos' });
    const key = 'chlo-damon:' + account;
    let state = { ...defaults, visible: false, minimized: false };
    try {
        Object.assign(state, JSON.parse(localStorage.getItem(key)));
    } catch { /* Fall back to the original glass if storage is unavailable. */ }
    let previous = 'gallery';
    let page = 'gallery';
    const name = () => state.name.trim() || defaults.name;
    function save() {
        try {
            localStorage.setItem(key, JSON.stringify(state));
        } catch { report(new Error('Could not save the widget appearance in this browser.')); }
    }

    function place(x, y) {
        const { width, height } = host.getBoundingClientRect();
        const top = document.getElementById('top-settings-holder')?.getBoundingClientRect().bottom || 0;
        const inset = document.querySelector('#rn-left-rail')?.getBoundingClientRect().right || 0;
        const max = window.innerWidth - width - 8;
        const left = Math.min(max, inset + 8);
        const point = {
            x: Math.max(left, Math.min(x ?? (state.side === 'right' ? max - 14 : left + 14), max)),
            y: Math.min(window.innerHeight - height - 8, Math.max(top + 6, y ?? (window.innerHeight - height + top) / 2)),
        };
        host.style.left = point.x + 'px';
        host.style.top = point.y + 'px';
        return point;
    }
    const drag = bindFloatingPanelDrag(widget, {
        move: place,
        commit(point) { state.point = point; save(); },
    });
    function fit() {
        if (host.hidden) return;
        const point = drag.point || state.point;
        place(point?.x, point?.y);
    }
    new ResizeObserver(fit).observe(host);
    window.addEventListener('resize', fit);
    function paint() {
        for (const prop of ['glass', 'ink', 'pearl']) host.style.setProperty('--' + prop, state[prop]);
        host.style.setProperty('--tonal', state.glass.slice(1).match(/../g).map(pair => parseInt(pair, 16)).join(' '));
        host.style.setProperty('--frost', state.opacity / 100);
        host.style.setProperty('--film', state.wear / 100);
        host.style.setProperty('--blur', state.blur + 'px');
        host.style.setProperty('--width', state.width + 'px');
        for (const label of host.querySelectorAll('[data-name]')) label.textContent = name();
        find('.poem').textContent = state.quote;
        input.placeholder = 'Ask ' + name() + '…';
        widget.classList.toggle('still', !state.glow);
        for (const mode of ['banner', 'strip']) widget.classList.toggle(mode, page === 'gallery' && state.layout === mode);
        find('.cover').hidden = page === 'style' || (page !== 'gallery' && !state.ribbon);
        for (const field of tailor.querySelectorAll('[name]')) {
            if (field.type === 'checkbox') field.checked = state[field.name];
            else if (field.value !== String(state[field.name])) field.value = state[field.name];
        }
    }

    function show(next) {
        if (next === 'style' && page !== 'style') previous = page;
        page = next;
        const reading = page === 'history' || page === 'options';
        widget.classList.toggle('chatting', page !== 'gallery');
        tailor.hidden = page !== 'style';
        find('.conversation').hidden = !reading;
        find('.widget-foot').hidden = page === 'style';
        log.hidden = page !== 'history';
        options.hidden = page !== 'options';
        const control = find('[data-damon=options]');
        control.setAttribute('aria-pressed', String(page === 'options'));
        control.title = page === 'options' ? 'Return to conversation' : 'Assistant settings';
        find('[data-damon=history]').title = reading ? 'Gallery' : 'Conversation';
        paint();
        if (page === 'history') log.scrollTop = log.scrollHeight;
        find('.scroll').scrollTop = 0;
    }
    function display(visible, minimized = false) {
        state.visible = visible;
        state.minimized = minimized;
        host.hidden = !visible;
        host.classList.toggle('open', visible);
        for (const control of document.querySelectorAll('button[aria-controls="chlo-damon"]')) control.setAttribute('aria-expanded', String(visible));
        mini.hidden = !minimized;
        widget.hidden = minimized;
        fit();
        save();
    }
    function open(next = page, minimized = false) {
        display(true, minimized);
        show(next);
        onOpen();
    }
    const actions = {
        gallery: () => show('gallery'),
        history: () => show(['gallery', 'style'].includes(page) ? 'history' : 'gallery'),
        options: () => show(page === 'options' ? 'history' : 'options'),
        style: () => show('style'),
        done: () => show(previous),
        hide: () => { show('gallery'); display(false); },
        min: () => display(true, true),
        photos: () => choose(0, true),
        defaults: async () => {
            if (confirm('Restore the original four photos?')) await Promise.all([0, 1, 2, 3].map(i => replace(i, null)));
        },
        reset: () => { Object.assign(state, defaults); paint(); fit(); save(); },
    };
    for (const [title, [glass, ink, pearl]] of Object.entries(tints)) {
        const choice = button(title, () => {
            Object.assign(state, { glass, ink, pearl });
            paint();
            save();
        });
        choice.style.background = glass;
        choice.style.color = ink;
        find('.choices').append(choice);
    }
    function appearance() {
        return Object.fromEntries(Object.keys(widgetLabels).map(key => [key, state[key]]));
    }
    function validField(key, value) {
        if (!Object.hasOwn(widgetLabels, key)) return false;
        const field = tailor.querySelector('[name="' + key + '"]');
        if (field.type === 'checkbox') return typeof value === 'boolean';
        if (field.type === 'color') return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
        if (field.type === 'range') {
            return Number.isInteger(value) && value >= Number(field.min) && value <= Number(field.max)
                && (value - Number(field.min)) % Number(field.step || 1) === 0;
        }
        return [...field.options].some(option => option.value === value);
    }
    function review(patch, before) {
        if (typeof patch !== 'object' || !patch || Array.isArray(patch)) throw new Error('Try a specific widget adjustment.');
        const changes = {};
        for (const [key, value] of Object.entries(patch)) {
            if (!validField(key, value)) throw new Error('Check the widget controls for the available options.');
            if (value !== before[key] || key === 'side' && state.point) changes[key] = value;
        }
        if (Object.keys(changes).length) return { widget: changes, before };
    }
    function customize(changes) {
        Object.assign(state, changes);
        if (changes.side) state.point = null;
        paint();
        fit();
        save();
    }
    function apply({ widget, before }) {
        const verified = review(widget, before);
        if (!verified || Object.keys(widget).some(key => before[key] !== state[key])) {
            throw new Error('The widget changed since this proposal. Ask for a fresh review.');
        }
        customize(verified.widget);
    }
    tailor.addEventListener('input', ({ target }) => {
        if (!target.name) return;
        const value = target.type === 'checkbox' ? target.checked : target.type === 'range' ? target.valueAsNumber : target.value;
        customize({ [target.name]: value });
    });
    const urls = [];
    function photo(i, file) {
        if (urls[i]) URL.revokeObjectURL(urls[i]);
        urls[i] = file ? URL.createObjectURL(file) : '';
        const slot = find('.f' + i + ' .photo');
        slot.classList.toggle('user', !!file);
        for (const frame of i === 0 ? [slot, find('.mini-image')] : [slot]) {
            frame.replaceChildren();
            if (file) {
                const image = new Image();
                image.alt = '';
                image.src = urls[i];
                frame.append(image);
            }
        }
    }
    async function replace(i, file) {
        if (file) {
            if (!/^image\/(gif|png|webp|jpeg|avif)$/.test(file.type)) throw new Error('Choose a GIF, PNG, WebP, JPEG or AVIF.');
            const image = new Image();
            image.src = URL.createObjectURL(file);
            try { await image.decode(); } finally { URL.revokeObjectURL(image.src); }
            await store.setItem(key + i, file.slice(0, file.size, file.type));
        } else await store.removeItem(key + i);
        photo(i, file);
    }
    for (let i = 0; i < 4; i++) {
        store.getItem(key + i).then(file => { if (file && urls[i] === undefined) photo(i, file); }).catch(report);
    }
    function choose(first, several) {
        picker.value = '';
        picker.multiple = several;
        picker.onchange = async () => {
            try {
                for (const [offset, file] of [...picker.files].slice(0, 4).entries()) await replace(first + offset, file);
                show('gallery');
            } catch (error) { report(error); }
        };
        picker.click();
    }
    mini.onclick = () => open();
    host.addEventListener('click', event => {
        const target = event.target.closest('button');
        if (!target) return;
        const { slot, task, damon } = target.dataset;
        if (slot !== undefined) choose(Number(slot), false);
        if (damon) Promise.resolve(actions[damon]()).catch(report);
        if (task) {
            show(task === 'books' ? 'options' : 'history');
            if (!input.value.trim()) input.value = prompts[task];
            input.dispatchEvent(new Event('input'));
            input.focus();
        }
    });
    input.oninput = () => {
        input.style.height = 'auto';
        input.style.height = input.scrollHeight + 'px';
    };
    host.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        if (page !== 'gallery') show('gallery');
        else display(false);
    });
    show('gallery');
    return { open, show, name, appearance, review, apply, minimize: actions.min, restore: () => { if (state.visible) open('gallery', state.minimized); },
        toggle: () => host.hidden || state.minimized ? open() : display(false) };
}
