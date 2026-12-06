import { eventSource, event_types } from '../../events.js';
import { extension_settings } from '../../extensions.js';
import { ConnectionManagerRequestService } from '../../extensions/shared.js';
import { download } from '../../utils.js';
import { world_names } from '../../world-info.js';
import { addTimeline, availableTimelines, changeTrackerAppearance, continueTimeline, correctTimelineClock, detachTimeline, exportTimeline,
    projectStory, readFlashbackBook, trackerAppearance, trackerEvents, trackerFeedback, trackerSession, trackerStory,
    updateStoryNow, updateTimelineSettings } from './chronicle.js';
import { calendarDays, trackerFormat } from './model.js';

let widget, mounting, activeView = 'timeline', shownStory, bookView, frame;
let drag;
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
const displayDate = date => dateFormat.format(new Date(date + 'T00:00:00Z'));

const part = name => widget.querySelector('[data-part="' + name + '"]');
const field = name => widget.querySelector('[name="' + name + '"]');
const button = name => widget.querySelector('[data-action="' + name + '"]');
const make = (tag, text, cls) => Object.assign(document.createElement(tag), { textContent: text ?? '', ...(cls ? { className: cls } : {}) });

function populate(select, choices, value) {
    const sig = JSON.stringify(choices);
    if (select.dataset.options !== sig) {
        select.replaceChildren(...choices.map(([key, title]) => new Option(title, key)));
        select.dataset.options = sig;
    }
    if (value !== undefined) select.value = value;
}

function position(x, y) {
    const topBar = document.getElementById('top-bar')?.getBoundingClientRect()?.bottom || 0;
    const px = Math.max(6, Math.min(x, window.innerWidth - widget.offsetWidth - 6));
    const py = Math.max(topBar + 4, Math.min(y, window.innerHeight - Math.max(widget.querySelector('header').offsetHeight, 48) - 6));
    Object.assign(widget.style, { left: px + 'px', top: py + 'px', right: 'auto',
        maxHeight: Math.max(widget.querySelector('header').offsetHeight, window.innerHeight - py - 8) + 'px' });
    return { x: px, y: py };
}

function clampPosition() {
    if (!widget.hidden && widget.style.left) position(parseFloat(widget.style.left), parseFloat(widget.style.top));
}

function applyAppearance() {
    for (const key of ['accent', 'spark', 'grudge']) widget.style.setProperty('--tracker-' + key, field(key).value);
    const theme = field('theme').checked;
    field('tint').disabled = field('ink').disabled = theme;
    const rgb = field('tint').value.slice(1).match(/../g).map(x => parseInt(x, 16)).join(' ');
    const opacity = Number(field('opacity').value) / 100;
    widget.style.setProperty('--tracker-tint', theme
        ? 'color-mix(in srgb, color-mix(in srgb, var(--chlo-panel-tint, #27252d) 85%, var(--SmartThemeChatTintColor, #25232c)) ' + field('opacity').value + '%, transparent)'
        : 'rgb(' + rgb + ' / ' + opacity + ')');
    widget.style.setProperty('--tracker-ink', theme ? 'var(--SmartThemeBodyColor, #f0edf3)' : field('ink').value);
    widget.style.setProperty('--tracker-filter', document.body.classList.contains('no-blur') ? 'none' : 'blur(' + field('blur').value + 'px)');
}

function setCollapsed(folded) {
    widget.classList.toggle('is-folded', folded);
    widget.querySelector('#chlo-tracker-content').hidden = folded;
    button('collapse').setAttribute('aria-expanded', String(!folded));
    button('collapse').setAttribute('aria-label', (folded ? 'Expand' : 'Collapse') + ' Story Tracker');
    button('collapse').textContent = folded ? '⌄' : '⌃';
    clampPosition();
}

function setView(view) {
    activeView = view;
    for (const tab of widget.querySelectorAll('[data-view]')) tab.setAttribute('aria-pressed', String(tab.dataset.view === view));
    for (const panel of widget.querySelectorAll('[data-view-panel]')) panel.hidden = panel.dataset.viewPanel !== view;
}

function renderTimeline(state) {
    const sorted = state.events.filter(row => row.kind !== 'plan').sort((a, b) => a.date.localeCompare(b.date));
    part('timeline').replaceChildren(...sorted.map(row => {
        const node = make('li');
        const time = make('time', displayDate(row.date) + (row.time ? ' · ' + row.time : ''));
        time.dateTime = row.date + (row.time ? 'T' + row.time : '');
        node.append(time, make('span', row.text));
        return node;
    }));
    const plans = state.events.filter(row => row.kind === 'plan' && row.date >= state.clock.date)
        .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''));
    part('plans').textContent = plans.length ? 'Planned · ' + plans.map(row =>
        displayDate(row.date) + (row.time ? ' at ' + row.time : '') + ' — ' + row.text).join(' • ') : '';
}

function renderBonds(state) {
    const bonds = part('bonds');
    if (!state.bonds.length) {
        bonds.textContent = 'No relationship changes are recorded yet.';
        return;
    }
    const cap = Math.max(1, ...state.bonds.flatMap(row => [row.spark, row.grudge]));
    const header = make('div', undefined, 'chlo-tracker-bond');
    header.append(make('strong', 'Pair'), make('strong', 'Spark'), make('strong', 'Grudge'));
    bonds.replaceChildren(header);
    for (const row of state.bonds) {
        const entry = make('div', undefined, 'chlo-tracker-bond');
        const label = row.pair.join(' / ');
        entry.append(make('span', label));
        for (const [key, title] of [['spark', 'Spark'], ['grudge', 'Grudge']]) {
            const stat = make('span', undefined, 'chlo-tracker-stat' + (key === 'grudge' ? ' is-grudge' : ''));
            const meter = make('meter');
            meter.min = 0;
            meter.max = cap;
            meter.value = row[key];
            meter.setAttribute('aria-label', label + ' ' + title);
            stat.append(meter, make('span', String(row[key])));
            entry.append(stat);
        }
        bonds.append(entry);
    }
}

function renderFlashbacks(story) {
    if (activeView !== 'flashbacks') return;
    if (!story.book) {
        part('flashbacks').textContent = 'Choose a Flashback Lorebook in Tracker settings.';
        return;
    }
    if (bookView?.story === story && bookView.book === story.book) return;
    bookView?.controller.abort();
    const controller = new AbortController();
    const view = bookView = { story, book: story.book, controller };
    part('flashbacks').textContent = 'Opening the flashbacks…';
    void readFlashbackBook(view.book, AbortSignal.any([controller.signal, AbortSignal.timeout(7000)])).then(entries => {
        if (bookView !== view || trackerStory() !== story) return;
        const list = entries.map(row => {
            const details = make('details', undefined, 'chlo-tracker-box');
            details.append(make('summary', row.title));
            if (row.era) details.append(make('small', row.era));
            details.append(make('p', row.text));
            return details;
        });
        part('flashbacks').replaceChildren(...list);
        if (!entries.length) part('flashbacks').textContent = 'No enabled flashbacks in this Lorebook.';
    }).catch(() => {
        if (bookView === view && trackerStory() === story) part('flashbacks').textContent = 'Couldn’t open the flashbacks.';
    });
}

function render() {
    if (!widget || widget.hidden) return;
    const session = trackerSession();
    const story = trackerStory(session);
    const available = availableTimelines(session);
    part('empty').hidden = !!story;
    part('story').hidden = !story;
    part('install').hidden = !session;
    if (shownStory !== story) {
        shownStory = story;
        bookView?.controller.abort();
        bookView = null;
        setView('timeline');
        part('status').textContent = '';
        if (story) part('setup').open = !story.automatic && !story.book;
        const form = widget.querySelector('[data-form="clock"]');
        form.reset();
    }
    if (!story) {
        part('clock').textContent = 'Choose a timeline';
        part('elapsed').textContent = '';
        part('empty-message').textContent = session ? 'Import a timeline or start from an in-story date.'
            : 'Open a chat with one character to use Story Tracker.';
        part('continue').hidden = !available.length;
        populate(field('existing'), available.map(item => [item.id, item.name]));
        return;
    }

    const state = projectStory(story);
    const { clock } = state;
    part('clock').textContent = [displayDate(clock.date), clock.time ?? clock.part].filter(Boolean).join(' · ');
    const first = state.events.find(row => row.kind !== 'plan')?.date;
    const days = first ? calendarDays(first, clock.date) : 0;
    part('elapsed').textContent = [story.name, days ? days + (days === 1 ? ' day since first event' : ' days since first event') : '',
        clock.relativeMinutes ? '+' + clock.relativeMinutes + ' min since last time cue' : ''].filter(Boolean).join(' · ');
    const present = state.cast.present.join(', ') || 'Unknown';
    const away = state.cast.known.filter(name => !state.cast.present.includes(name)).join(', ');
    part('present').textContent = 'Present: ' + present + (away ? ' · Offscreen: ' + away : '');
    if (activeView === 'timeline') renderTimeline(state);
    if (activeView === 'cast') part('cast').replaceChildren(make('p', 'Present: ' + present), make('p', 'Offscreen: ' + (away || '—')));
    if (activeView === 'bonds') renderBonds(state);
    if (activeView === 'flashbacks') renderFlashbacks(story);
    const rows = state.thoughts.map(row => make('p', row.who + (row.inferred ? ' (inferred): ' : ': ') + row.thought));
    part('thoughts').replaceChildren(...(rows.length ? rows : [make('p', 'No thoughts for this scene.')]));

    const profiles = extension_settings.connectionManager?.profiles?.filter(profile => ConnectionManagerRequestService.isProfileSupported(profile)) ?? [];
    const choices = [['', 'Use current chat connection'], ...profiles.map(profile => [profile.id, profile.name])];
    if (story.profile && !profiles.some(profile => profile.id === story.profile)) choices.push([story.profile, 'Missing tracking connection']);
    populate(field('profile'), choices, story.profile);
    const books = world_names ?? [];
    const bookChoices = [['', 'None'], ...books.map(book => [book, book])];
    if (story.book && !books.includes(story.book)) bookChoices.push([story.book, 'Missing: ' + story.book]);
    populate(field('book'), bookChoices, story.book);
    field('automatic').checked = story.automatic;
    const feedback = trackerFeedback(story);
    part('recalled').textContent = feedback.recalled.length ? 'Used in the last reply: ' + feedback.recalled.join(', ') : feedback.recallNote;
    part('status').textContent = feedback.busy ? 'Updating the timeline…' : feedback.error || feedback.note || '';
    button('update').disabled = feedback.busy;
}

function installDrag() {
    const handle = button('move');
    handle.addEventListener('pointerdown', e => {
        if (!e.isPrimary || e.button !== 0) return;
        const rect = widget.getBoundingClientRect();
        drag = { id: e.pointerId, x: e.clientX - rect.x, y: e.clientY - rect.y, moved: false };
        handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener('pointermove', e => {
        if (drag?.id !== e.pointerId) return;
        const point = position(e.clientX - drag.x, e.clientY - drag.y);
        Object.assign(drag, { moved: true, point });
    });
    const finish = e => {
        if (drag?.id !== e.pointerId) return;
        if (drag.moved) changeTrackerAppearance(drag.point);
        drag = null;
    };
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
    handle.addEventListener('keydown', e => {
        const step = e.shiftKey ? 30 : 8;
        const shift = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
        if (!shift) return;
        e.preventDefault();
        const rect = widget.getBoundingClientRect();
        changeTrackerAppearance(position(rect.x + shift[0], rect.y + shift[1]));
    });
    window.addEventListener('resize', () => {
        if (!frame) frame = requestAnimationFrame(() => { frame = null; clampPosition(); });
    });
}

function bind() {
    const appearance = trackerAppearance();
    for (const name of ['tint', 'ink', 'accent', 'spark', 'grudge', 'opacity', 'blur']) {
        if (appearance[name] !== undefined) field(name).value = appearance[name];
    }
    field('theme').checked = appearance.theme !== false;
    applyAppearance();
    part('appearance').addEventListener('input', applyAppearance);
    part('appearance').addEventListener('change', e => {
        const input = e.target;
        if (input instanceof HTMLInputElement) changeTrackerAppearance({ [input.name]: input.type === 'checkbox' ? input.checked : input.value });
    });
    installDrag();

    widget.addEventListener('click', e => {
        const target = e.target.closest('button');
        if (!target) return;
        const session = trackerSession();
        const story = trackerStory(session);
        try {
            if (target.dataset.view) { setView(target.dataset.view); render(); }
            switch (target.dataset.action) {
                case 'appearance':
                    part('appearance').hidden = !part('appearance').hidden;
                    target.setAttribute('aria-expanded', String(!part('appearance').hidden));
                    clampPosition();
                    break;
                case 'close': widget.hidden = true; break;
                case 'collapse': {
                    const folded = !widget.classList.contains('is-folded');
                    setCollapsed(folded);
                    changeTrackerAppearance({ folded });
                    break;
                }
                case 'continue': continueTimeline(session, field('existing').value); break;
                case 'update': updateStoryNow(); break;
                case 'detach': detachTimeline(session, story); break;
                case 'export':
                    if (story) download(JSON.stringify(exportTimeline(story), null, 2), 'Story-Timeline.json', 'application/json');
                    break;
            }
        } catch (error) {
            part('status').textContent = error.message;
        }
    });
    widget.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
            if (!part('appearance').hidden) button('appearance').click();
            else widget.hidden = true;
        }
    });
    field('import').addEventListener('change', async e => {
        const file = e.target.files[0];
        const session = trackerSession();
        e.target.value = '';
        if (!file) return;
        try {
            if (file.size > 2_000_000) throw new Error('The timeline file is too large.');
            addTimeline(session, JSON.parse(await file.text()));
        } catch (error) {
            part('status').textContent = error instanceof SyntaxError ? 'Choose a valid timeline JSON file.' : error.message;
        }
    });
    widget.addEventListener('change', e => {
        if (!['book', 'profile', 'automatic'].includes(e.target.name)) return;
        const session = trackerSession();
        const story = trackerStory(session);
        if (!story) return;
        updateTimelineSettings(session, story, { [e.target.name]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
    });
    widget.addEventListener('submit', e => {
        e.preventDefault();
        const data = new FormData(e.target);
        const session = trackerSession();
        const date = data.get('date');
        const time = data.get('time');
        try {
            if (e.target.dataset.form === 'new') addTimeline(session, {
                format: trackerFormat, name: data.get('title'), clock: { date }, events: [{ date, text: 'Start of tracking.' }],
            });
            if (e.target.dataset.form === 'clock') correctTimelineClock(session, trackerStory(session), { date, time });
        } catch (error) { part('status').textContent = error.message; }
    });
    trackerEvents.addEventListener('change', render);
    for (const event of [event_types.WORLDINFO_UPDATED, event_types.WORLDINFO_SETTINGS_UPDATED, event_types.CONNECTION_PROFILE_UPDATED, event_types.CONNECTION_PROFILE_CREATED, event_types.CONNECTION_PROFILE_DELETED]) {
        eventSource.on(event, () => {
            bookView?.controller.abort();
            bookView = null;
            render();
        });
    }
    eventSource.on(event_types.UI_THEME_CHANGED, applyAppearance);
}

async function mount() {
    const response = await fetch(new URL('./widget.html', import.meta.url));
    if (!response.ok) throw new Error('Couldn’t open Story Tracker.');
    widget = new DOMParser().parseFromString(await response.text(), 'text/html').getElementById('chlo-tracker');
    if (!widget) throw new Error('Couldn’t open Story Tracker.');
    const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: new URL('./style.css', import.meta.url).href });
    document.head.append(css);
    document.body.append(widget);
    bind();
}

export async function openTracker() {
    mounting ??= mount().catch(err => { mounting = undefined; throw err; });
    await mounting;
    widget.hidden = false;
    const { x, y, folded } = trackerAppearance();
    setCollapsed(!!folded);
    if (Number.isFinite(x) && Number.isFinite(y)) position(x, y);
    render();
}
