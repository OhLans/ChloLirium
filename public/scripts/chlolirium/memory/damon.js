import { localforage } from '../../../lib.js';
import { getCurrentUserHandle } from '../../user.js';
import { bindFloatingPanelDrag } from '../../util/floating-panel.js';
import { switchDrawer } from '../drawers.js';
import { button, node, report } from './controls.js';

const tints = {
    Glimmer: ['#1e1e1e', '#c6c6c6', '#c1a9a9'],
    Rosewood: ['#2a2523', '#f4eae1', '#cf948d'],
    Celadon: ['#202c2b', '#e1efeb', '#a6cec1'],
    Olive: ['#292b24', '#eeeede', '#adb28a'],
};
const defaults = {
    name: 'Damon', quote: 'I kept a place for you\nbetween the lines.',
    layout: 'grid', side: 'left', width: 380, opacity: 65, blur: 26, wear: 65,
    glass: tints.Glimmer[0], ink: tints.Glimmer[1], pearl: tints.Glimmer[2],
    showUser: true, showAssistant: true, userPortrait: 'rose',
    glow: true, ribbon: true, point: null, miniPoint: null,
};
// These are the only browser preferences exposed to the assistant.
// The photos, quote, display name and exact coordinates stay local.
export const widgetLabels = {
    side: 'Placement', layout: 'Layout', glass: 'Glass', ink: 'Text', pearl: 'Accent', width: 'Width',
    blur: 'Frost', opacity: 'Opacity', wear: 'Dust and scratches', glow: 'Candlelight', ribbon: 'Photo strip',
};

export function messageBubble(user, ...contents) {
    const row = node('div', '', 'damon-message ' + (user ? 'from-user' : 'from-assistant'));
    const bubble = node('div', '', user ? 'mw-me' : 'damon-bubble');
    bubble.append(...contents);
    row.append(bubble);
    return row;
}

export function mountDamon(host, drawer, onOpen, onSection) {
    const find = selector => host.querySelector(selector) ?? drawer.querySelector(selector);
    const widget = find('.widget');
    const mini = find('.mini');
    const floatingParent = host.parentElement;
    const floatingTitle = mini.title;
    const wand = document.getElementById('chlo-damon-action');
    const tailor = find('.tailor');
    const input = find('#mw-ask textarea');
    const log = find('#damon-log');
    const scroll = find('.scroll');
    const galleryToggle = find('[data-damon=gallery]');
    const picker = find('[type=file]');
    const portraits = new Map();
    const urls = new Map();
    for (const choice of drawer.querySelectorAll('.portrait-row [data-user]')) {
        const id = choice.dataset.user;
        const src = new URL('./portraits/' + id + '.webp', import.meta.url);
        portraits.set(id, 'url("' + src + '")');
        choice.style.setProperty('--portrait', portraits.get(id));
    }
    const account = getCurrentUserHandle();
    const store = localforage.createInstance({ name: 'ChloLirium_Damon', storeName: 'photos' });
    const key = 'chlo-damon:' + account;
    let state = { ...defaults, visible: false, minimized: false };
    try {
        Object.assign(state, JSON.parse(localStorage.getItem(key)));
    } catch { /* Fall back to the original glass if storage is unavailable. */ }
    let expanded = false, reading;
    let section = 'general';
    const name = () => state.name.trim() || defaults.name;
    function save() {
        try {
            localStorage.setItem(key, JSON.stringify(state));
        } catch { report(new Error('Could not save the widget appearance in this browser.')); }
    }

    function place(x, y) {
        const { width, height } = host.getBoundingClientRect();
        const top = document.getElementById('top-settings-holder')?.getBoundingClientRect().bottom || 0;
        // A drawer may cover the assistant, but never changes its bounds.
        const inset = document.getElementById('rn-left-rail')?.offsetWidth || 0;
        const max = window.innerWidth - width - 8;
        const left = Math.min(max, inset + 8);
        const point = {
            x: Math.max(left, Math.min(x ?? (state.side === 'right' ? max - 14 : left + 14), max)),
            y: Math.min(window.innerHeight - height - 8, Math.max(top + 6, y ?? (window.innerHeight - height + top) / 2)),
        };
        host.style.left = point.x + 'px';
        // Use the live safe area even when the phone header is retracted or
        // restored without a viewport resize. Keep the saved drag point intact.
        host.style.top = 'clamp(var(--damon-top, 0px), ' + point.y + 'px, calc(100dvh - ' + (height + 8) + 'px - var(--cm-bottom, 0px)))';
        return point;
    }
    const drag = bindFloatingPanelDrag(widget, {
        move: place,
        commit(point) { state.point = point; save(); },
    });
    const floating = () => host.parentElement === floatingParent;
    const miniDrag = bindFloatingPanelDrag(mini, {
        canDrag: floating,
        move: place,
        commit(point) { state.miniPoint = point; save(); },
        activate: () => {
            open();
            if (!find('#damon-inbox').hidden) find('#damon-inbox').click();
        },
    });
    function fit() {
        const toggle = find('[data-damon=toggle]');
        const label = !host.hidden && !state.minimized && window.innerWidth > 1000 ? 'Hide widget' : 'Open widget';
        if (toggle.textContent !== label) toggle.textContent = label;
        find('[data-damon=hide]').hidden = host.hidden || window.innerWidth > 1000 && !state.minimized;
        // The Journal uses its own menu, so it still needs a floating restore button.
        const dock = !host.hidden && state.minimized && window.innerWidth <= 1000 && !document.querySelector('#chat > .welcomePanel')
            ? document.querySelector('#chlo-toolbar-mobile-slot .cm-tools') : null;
        const parent = dock ?? floatingParent;
        if (host.parentElement !== parent) {
            miniDrag.cancel();
            parent.append(host);
            mini.title = dock ? 'Restore assistant' : floatingTitle;
        }
        if (host.hidden || dock) return;
        const point = state.minimized ? miniDrag.point ?? state.miniPoint ?? state.point : drag.point ?? state.point;
        place(point?.x, point?.y);
    }
    new ResizeObserver(fit).observe(host);
    // Keep the latest reply in view as the gallery slides back down, unless
    // the reader has scrolled up to an earlier passage.
    let previousHeight = 0;
    const followEnd = new ResizeObserver(() => {
        const height = log.clientHeight;
        if (height && log.scrollHeight - Math.max(height, previousHeight) - log.scrollTop <= 2) {
            if (height < previousHeight) log.scrollTop = log.scrollHeight;
            // A short viewport can make the gallery and chat scroll together.
            if (log.lastElementChild?.id === 'damon-progress') scroll.scrollTop = scroll.scrollHeight;
        }
        previousHeight = height;
    });
    followEnd.observe(log);
    followEnd.observe(scroll);
    window.addEventListener('resize', fit);
    function updateWand() {
        if (wand) wand.querySelector('span').textContent = (host.hidden ? 'Show ' : 'Hide ') + name();
    }
    function paint() {
        updateWand();
        for (const prop of ['glass', 'ink', 'pearl']) host.style.setProperty('--' + prop, state[prop]);
        host.style.setProperty('--tonal', state.glass.slice(1).match(/../g).map(pair => parseInt(pair, 16)).join(' '));
        host.style.setProperty('--frost', state.opacity / 100);
        host.style.setProperty('--film', state.wear / 100);
        host.style.setProperty('--blur', state.blur + 'px');
        host.style.setProperty('--width', state.width + 'px');
        for (const label of host.querySelectorAll('[data-name]')) label.textContent = name();
        drawer.querySelector('[data-name]').textContent = name();
        find('.poem').textContent = state.quote;
        input.placeholder = 'Ask ' + name() + '…';
        widget.classList.toggle('still', !state.glow);
        for (const mode of ['banner', 'strip']) widget.classList.toggle(mode, state.layout === mode);
        const face = state.userPortrait === 'custom' && urls.get(':user')
            ? 'url("' + urls.get(':user') + '")' : portraits.get(state.userPortrait) || portraits.get(defaults.userPortrait);
        host.style.setProperty('--user-face', face);
        host.toggleAttribute('data-user-face', state.showUser);
        host.toggleAttribute('data-assistant-face', state.showAssistant);
        for (const el of [host, drawer]) {
            if (urls.get(':assistant')) el.style.setProperty('--assistant-face', 'url("' + urls.get(':assistant') + '") center / cover');
            else el.style.removeProperty('--assistant-face');
        }
        for (const el of drawer.querySelectorAll('[data-user]')) el.setAttribute('aria-pressed', String(state.userPortrait === el.dataset.user));
        for (const el of drawer.querySelectorAll('[data-remove]')) el.hidden = !urls.get(':' + el.dataset.remove);
        find('[data-user=custom]').hidden = !urls.get(':user');
        for (const el of drawer.querySelectorAll('[data-tint]')) {
            el.setAttribute('aria-pressed', String(tints[el.dataset.tint].every((value, i) => value === [state.glass, state.ink, state.pearl][i])));
        }
        const compact = expanded && !state.ribbon;
        widget.classList.toggle('compact', compact);
        galleryToggle.title = compact ? 'Show gallery' : 'Hide gallery';
        galleryToggle.setAttribute('aria-label', galleryToggle.title);
        galleryToggle.setAttribute('aria-expanded', String(!compact));
        for (const field of drawer.querySelectorAll('.tailor [name], input[name="name"]')) {
            if (field.type === 'checkbox') field.checked = state[field.name];
            else if (field.value !== String(state[field.name])) field.value = state[field.name];
        }
    }

    function closeSettings() {
        if (drawer.hidden) return;
        drawer.hidden = true;
        drawer.classList.remove('open');
        onSection(null);
        for (const b of document.querySelectorAll('button[aria-controls="damon-settings"]')) b.setAttribute('aria-expanded', 'false');
    }
    function settings(next) {
        if (drawer.hidden) return switchDrawer(drawer, () => openSettings(next));
        openSettings(next);
    }
    function openSettings(next = section) {
        section = next;
        drawer.hidden = false;
        drawer.classList.add('open');
        for (const b of document.querySelectorAll('button[aria-controls="damon-settings"]')) b.setAttribute('aria-expanded', 'true');
        for (const b of drawer.querySelectorAll('[data-section]')) b.setAttribute('aria-pressed', String(b.dataset.section === section));
        for (const el of drawer.querySelectorAll('[data-settings]')) el.hidden = el.dataset.settings !== section;
        onSection(section);
    }
    function show(next) {
        if (next === 'style') return settings('appearance');
        if (next === 'options') return settings('context');
        if (expanded && next !== 'history') reading = { first: log.firstChild, top: log.scrollTop };
        expanded = next === 'history';
        widget.classList.toggle('chatting', expanded);
        log.hidden = !expanded;
        find('[data-damon=history]').setAttribute('aria-expanded', String(expanded));
        paint();
        if (expanded) {
            log.scrollTop = reading && reading.first === log.firstChild ? reading.top : log.scrollHeight;
            reading = null;
        }
        scroll.scrollTop = 0;
    }
    function display(visible, minimized = false) {
        state.visible = visible;
        state.minimized = minimized;
        host.hidden = !visible;
        updateWand();
        host.classList.toggle('open', visible);
        for (const control of document.querySelectorAll('button[aria-controls="chlo-damon"]')) control.setAttribute('aria-expanded', String(visible));
        mini.hidden = !minimized;
        widget.hidden = minimized;
        fit();
        save();
    }
    function open(next = expanded ? 'history' : 'gallery', minimized = false) {
        closeSettings();
        display(true, minimized);
        show(next);
        onOpen();
    }
    wand?.addEventListener('click', () => {
        if (host.hidden) open(undefined, state.minimized);
        else display(false, state.minimized);
    });
    const actions = {
        history: () => show(expanded ? 'gallery' : 'history'),
        gallery: () => {
            const ribbon = expanded && !state.ribbon;
            if (!expanded) show('history');
            customize({ ribbon });
        },
        close: closeSettings,
        toggle: () => {
            if (host.hidden || state.minimized || window.innerWidth <= 1000) open();
            else display(false);
        },
        hide: () => display(false),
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
        choice.dataset.tint = title;
        choice.style.setProperty('--tone', pearl);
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
            if (value !== before[key] || key === 'side' && (state.point || state.miniPoint)) changes[key] = value;
        }
        if (Object.keys(changes).length) return { widget: changes, before };
    }
    function customize(changes) {
        Object.assign(state, changes);
        if (changes.side) state.point = state.miniPoint = null;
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
    drawer.addEventListener('input', ({ target }) => {
        if (!target.name || !target.closest('.tailor') && target.name !== 'name') return;
        const value = target.type === 'checkbox' ? target.checked : target.type === 'range' ? target.valueAsNumber : target.value;
        customize({ [target.name]: value });
    });
    function photo(i, file) {
        if (urls.get(i)) URL.revokeObjectURL(urls.get(i));
        urls.set(i, file ? URL.createObjectURL(file) : '');
        if (typeof i === 'string') return paint();
        const slots = [host, drawer].map(el => el.querySelector('.f' + i + ' .photo'));
        if (i === 0) slots.push(find('.mini-image'));
        for (const frame of slots) {
            frame.classList.toggle('user', !!file);
            frame.replaceChildren();
            if (file) {
                const image = new Image();
                image.alt = '';
                image.src = urls.get(i);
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
        if (i === ':user' && (file || state.userPortrait === 'custom')) customize({ userPortrait: file ? 'custom' : defaults.userPortrait });
    }
    for (const i of [0, 1, 2, 3, ':user', ':assistant']) {
        store.getItem(key + i).then(file => { if (file && !urls.has(i)) photo(i, file); }).catch(report);
    }
    function choose(first, several) {
        picker.value = '';
        picker.multiple = several;
        picker.onchange = async () => {
            try {
                for (const [offset, file] of [...picker.files].slice(0, 4).entries()) await replace(several ? first + offset : first, file);
            } catch (error) { report(error); }
        };
        picker.click();
    }
    for (const el of [host, drawer]) el.addEventListener('click', event => {
        const target = event.target.closest('button');
        if (!target) return;
        const { slot, user, upload, remove, damon } = target.dataset;
        if (target.dataset.section) settings(target.dataset.section);
        if (slot !== undefined) choose(Number(slot), false);
        if (damon) Promise.resolve(actions[damon]()).catch(report);
        if (user) customize({ userPortrait: user });
        if (upload) choose(':' + upload, false);
        if (remove) replace(':' + remove, null).catch(report);
    });
    input.oninput = () => {
        input.style.height = 'auto';
        input.style.height = input.scrollHeight + 'px';
    };
    for (const el of [host, drawer]) el.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
        // A docked restore button leaves Escape to the Chat controls menu.
        if (el === host && !floating()) return;
        event.preventDefault();
        event.stopPropagation();
        if (!drawer.hidden) closeSettings();
        else if (expanded) show('gallery');
        else display(false);
    });
    show('gallery');
    return { open, show, name, fit, settings, closeSettings, appearance, review, apply, minimize: actions.min, restore: () => { if (state.visible) open('gallery', state.minimized); },
        openSettings };
}
