import { accountStorage } from '../../util/AccountStorage.js';
import { bindTargets } from './targets.js';
import { node, button, field, row, section, settingsCard } from './controls.js';
import { routines, findRoutine, editRoutine } from './agent.js';
import { promptEvidence } from './evidence.js';
import { replayPanel } from './replay.js';

const label = value => typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? 'Default';
export function diff(card, before, patch) {
    for (const [k, after] of Object.entries(patch)) {
        const part = section(card, k, true);
        if (before && Object.hasOwn(before, k)) part.append(node('small', 'Before'), node('div', label(before[k]), 'damon-diff'));
        part.append(node('div', label(after), 'damon-diff mw-accent'));
    }
}

export function toolCard(card, p, { apply, session, read, signal, controls, guide }) {
    if (p.tool === 'guide') return card.append(button('Show me where', () => guide(p.guide)));
    if (p.tool === 'run') return card.append(button('Review routine', () => controls.start(p.name)));
    card.append(node('strong', p.title));
    if (p.tool === 'writing') {
        for (const [i, text] of p.variants.entries()) card.append(node('p', text, 'damon-diff'), button('Replace selection' + (i ? ' · ' + (i + 1) : ''), () => apply(i)));
        return;
    }
    if (p.tool === 'tracker') {
        if (Object.keys(p.patch).length) card.append(node('small', 'Starts tracking from this point. Earlier automatic updates and alternative swipe reviews become one corrected state.'));
        if (p.rules !== undefined) card.append(node('small', 'These rules go to the tracker on future reviews of this timeline, including continued chapters.'));
        diff(card, p.review.before, p.review.after);
    } else if (p.tool === 'extension') {
        const notes = {
            tracker: 'Enabling automatic tracking can start model requests.',
            memory: 'Prompt edits select a new preset and keep level overrides.',
            guided: 'Edited prompts take precedence over prompts.json. Automatic guides may use model requests.',
        };
        card.append(node('small', 'Applies across chats. ' + notes[p.extension]));
        diff(card, p.before, p.patch);
    } else if (p.diff) {
        for (const [name, before, after] of p.diff) diff(card, { [name]: before }, { [name]: after });
    } else if (p.tool === 'routine') diff(card, { steps: p.before }, p.patch);
    else diff(card, p.before, p.patch);
    if (p.tool === 'flashback') replayPanel(card, session, p, read, signal, controls.fill);
    card.append(button('Apply changes', () => apply(), true));
}

export function bindAgent(host, damon, { refresh, closePanel, busy, active }) {
    const key = 'damon-permission';
    let mode = accountStorage.getItem(key) === 'ask' ? 'ask' : 'review';
    const find = id => host.querySelector(id);
    const input = find('textarea#damon-input') || find('#mw-ask textarea');
    const strip = find('#damon-context');
    const modes = host.querySelectorAll('[data-access]');
    const access = document.getElementById('damon-mode');
    let target, queue, force, share = false, running = false;
    function fill(value) {
        if (input.value.trim() && input.value.trim() !== value) throw new Error('Finish your current question first.');
        if (host.hidden || host.querySelector('.widget').hidden) damon.open('history');
        else { damon.closeSettings(); damon.show('history'); }
        input.value = value;
        input.dispatchEvent(new Event('input'));
        input.focus();
    }
    function sync() {
        access.value = mode;
        access.disabled = busy();
        for (const b of modes) {
            b.setAttribute('aria-pressed', String(mode === b.dataset.access));
            b.disabled = busy();
        }
        strip.replaceChildren();
        const chip = (title, action) => strip.append(button(title, () => { action(); sync(); }));
        if (target) chip(target.label.slice(0, 60) + ' ×', () => { target = null; });
        if (force) chip(force + ' ×', () => { force = null; });
        if (share) chip('Share last prompt once ×', () => { share = false; });
        if (queue?.length) {
            if (!running) chip('Next · ' + queue[0].slice(0, 45), () => fill(queue[0]));
            if (!running && queue.length > 1 && !busy()) chip('Run remaining', () => {
                fill(queue[0]);
                running = true;
                input.form.requestSubmit();
            });
            chip('End routine', () => { queue = null; running = false; });
        }
        strip.hidden = !strip.children.length;
    }
    function start(name) {
        const row = findRoutine(name);
        if (!row) throw new Error('That routine changed.');
        if (row.steps.some(s => findRoutine(s))) throw new Error('Nested routines cannot run. Save the individual steps instead.');
        fill(row.steps[0]);
        running = false;
        queue = [...row.steps];
        sync();
    }
    function options(panel, session) {
        panel.replaceChildren();
        const tools = settingsCard(panel);
        const story = session.frontend ? [] : [['diagnostic', 'Investigate Memory'], ['prompt', 'Inspect prompt'], ['tracker', 'Story Tracker'],
            ['flashback', 'Flashback replay'], ['routing', 'Model assignments']];
        const override = field(tools, 'Tool for next question', 'select', force || '', [['', 'Choose automatically'], ...story,
            ['books', 'Review and edit Lorebooks'], ['preset', 'Presets'], ['appearance', 'Interface'], ['routine', 'Teach routine'],
            ['extension', 'Extension settings and prompts'], ['rules', 'Rules'], ['specialist', 'Agents']]);
        tools.append(node('small', 'A tool can send selected objects, named books, preset blocks, tracker state or chapter text to your Assistant provider. Composer text is shared only when attached.'));
        const inspection = settingsCard(panel);
        inspection.append(node('h4', 'Prompt inspection'));
        override.onchange = () => {
            force = override.value;
            if (force !== 'prompt') {
                share = false;
                const checkbox = inspection.querySelector('input[type="checkbox"]');
                if (checkbox) checkbox.checked = false;
            }
            sync();
        };
        if (session.frontend) {
            inspection.replaceChildren(node('h4', 'Extension settings'), node('small', 'Name Story Tracker, Story Memory or Guided Generations to inspect its settings and prompts. Name a saved story to read it. Open a character chat to edit it.'));
            return;
        }
        const recent = promptEvidence(session.metadata, true);
        if (recent.length) {
            const local = section(inspection, 'Last accepted prompt · local preview');
            local.append(node('small', 'Held in this tab. Only text messages are captured.'));
            local.addEventListener('toggle', () => {
                if (!local.open) return;
                for (const message of recent[0].messages) local.append(node('strong', message.role), node('p', message.text));
            }, { once: true });
            const shareBox = field(inspection, 'Share latest prompt, matching entries and preset with next inspection', 'checkbox', !!share);
            shareBox.onchange = () => { share = shareBox.checked && recent[0].messages; force = share ? 'prompt' : null; override.value = force || ''; sync(); };
        } else inspection.append(node('small', 'Generate a roleplay reply to inspect the accepted prompt in this tab.'));
        panel.append(row('Inspect last prompt', 'magnifying-glass', () => fill('Inspect the last prompt. What was injected, and why?')),
            row('Investigate memory', 'brain', () => fill('Check everything in my memory system. Give me numbered findings.')),
            row('Prepare next chapter', 'book-open', () => fill('Prepare next chapter.')));
    }
    let displayedRoutines;
    function listRoutines(panel) {
        const rows = routines();
        const signature = JSON.stringify(rows);
        if (signature === displayedRoutines) return;
        displayedRoutines = signature;
        function change(original, replacement, move) {
            editRoutine(original, replacement, move);
            queue = null;
            running = false;
            sync();
            listRoutines(panel);
        }
        panel.replaceChildren();
        settingsCard(panel).append(node('small', 'Start loads the first step into your private composer. Run remaining pauses for review. Each step may use model requests.'),
            button('Teach a routine', () => fill('Remember a routine named ')));
        function editor(part, row) {
            const name = field(part, 'Routine name', 'text', row?.name ?? '');
            name.maxLength = 80;
            const steps = field(part, 'Steps · one per line', 'textarea', row?.steps.join('\n') ?? '');
            part.append(button('Save routine', () => {
                const lines = row && steps.value === row.steps.join('\n') ? row.steps : steps.value.split('\n').map(s => s.trim()).filter(Boolean);
                const replacement = { name: name.value.trim(), steps: lines };
                if (!row || confirm('Save changes to “' + row.name + '”?')) change(row, replacement);
            }, true));
        }
        editor(section(panel, 'New routine'));
        for (const [index, row] of rows.entries()) {
            const part = section(panel, row.name);
            row.steps.forEach((s, i) => part.append(node('p', (i + 1) + '. ' + s)));
            const controls = node('div', '', 'mw-flex');
            controls.append(button('Start', () => start(row.name), true));
            if (index) controls.append(button('Move up', () => change(row, row, -1)));
            if (index < rows.length - 1) controls.append(button('Move down', () => change(row, row, 1)));
            part.append(controls);
            const edit = section(part, 'Edit routine');
            editor(edit, row);
            edit.append(button('Delete routine', () => {
                if (confirm('Delete routine “' + row.name + '”?')) change(row);
            }));
        }
    }
    find('#damon-memory').onclick = () => damon.settings('personal');
    function setMode(next) {
        if (busy()) return;
        mode = next;
        accountStorage.setItem(key, mode);
        if (active()) active().access = mode;
        refresh();
    }
    access.onchange = () => setMode(access.value);
    for (const b of modes) b.onclick = () => setMode(b.dataset.access);
    const dismiss = bindTargets(host, selected => {
        if (busy() || !closePanel()) return;
        force = null;
        share = false;
        target = selected;
        damon.open('history');
        sync();
        input.focus();
    });
    sync();
    return { sync, fill, start, options, listRoutines, mode: () => mode, context: () => ({ target, share, force, routine: !!queue?.length }),
        useReview(key, question) {
            if (busy() || queue?.length) throw new Error('Finish the current task before selecting a review.');
            target = { kind: 'review', key, label: 'Saved review only · ' + question };
            force = null;
            share = false;
            sync();
            input.focus();
        },
        advance(item) {
            if (!running || !queue?.length || item?.proposal || input.value.trim()) { running = false; sync(); return; }
            fill(queue[0]);
            input.form.requestSubmit();
        },
        pause() { running = false; share = false; sync(); },
        sent(question) {
            if (queue?.[0] === question) queue.shift();
            else running = false;
            force = null;
            target = undefined;
            share = false;
            sync();
        },
        clear() { queue = null; force = null; running = false; target = undefined; share = false; dismiss(); sync(); },
    };
}
