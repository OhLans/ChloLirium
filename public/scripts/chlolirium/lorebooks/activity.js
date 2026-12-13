import { chat, eventSource, event_types, getCurrentChatId, saveSettingsDebounced } from '../../../script.js';
import { extension_settings } from '../../extensions.js';
import { t } from '../../i18n.js';
import { SlashCommand } from '../../slash-commands/SlashCommand.js';
import { SlashCommandParser } from '../../slash-commands/SlashCommandParser.js';
import { world_info_position } from '../../world-info.js';

import { activationFor } from '../memory/evidence.js';

let pending;
let latest;
let registered = false;
let syncView = () => {};

/** Separate foreground replies from prompt previews and background generations. */
export function beginLoreCapture(type, dryRun) {
    if (dryRun || type === 'quiet' || type === 'impersonate') return null;
    pending = { chatId: getCurrentChatId(), entries: null };
    return pending;
}

export function recordLoreScan(capture, entries) {
    if (!capture || capture !== pending || capture.chatId !== getCurrentChatId()) return;
    try {
        capture.reasons = entries.map(activationFor);
        capture.entries = structuredClone(entries);
    } catch (error) {
        // Third-party lore providers can attach non-cloneable properties.
        // Keep the text and insertion details without interrupting generation.
        capture.entries = entries.map(({ world, uid, comment, content, key, constant, vectorized, position, depth, order, outletName }) =>
            ({ world, uid, comment, content, key, constant, vectorized, position, depth, order, outletName }));
        console.debug('Copied the display fields of lorebook activity entries.', error);
    }
}

export function registerLoreActivityCommand() {
    if (registered) return;
    registered = true;
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'wi-triggered',
        callback: () => JSON.stringify((pending?.chatId === getCurrentChatId() && pending?.entries) || latest?.entries || []),
        returns: 'a JSON list of the lorebook entries selected by the latest generation',
        helpString: 'Get the lorebook entries selected for the most recent reply in this chat.',
    }));
    eventSource.makeFirst(event_types.MESSAGE_RECEIVED, (id, type) => {
        if (type === 'first_message' || !chat[id] || chat[id].is_user || chat[id].is_system
            || !pending?.entries || pending.chatId !== getCurrentChatId()) return;
        latest = { entries: pending.entries };
        pending = null;
        syncView();
    });
    eventSource.on(event_types.GENERATION_STOPPED, () => { pending = null; });
    eventSource.on(event_types.CHAT_CHANGED, () => {
        pending = null;
        latest = null;
        syncView();
    });
}

function make(tag, label, cls) {
    const node = document.createElement(tag);
    if (label) node.textContent = label;
    if (cls) node.className = cls;
    return node;
}

function entryName(entry) {
    return entry.comment || (Array.isArray(entry.key) ? entry.key.join(', ') : entry.key) || t`Untitled entry`;
}

function entryPosition(entry) {
    switch (entry.position) {
        case world_info_position.before: return t`Before character definitions`;
        case world_info_position.after: return t`After character definitions`;
        case world_info_position.ANTop: return t`Before Author's Note`;
        case world_info_position.ANBottom: return t`After Author's Note`;
        case world_info_position.atDepth: return t`Chat depth ${entry.depth ?? 0}`;
        case world_info_position.EMTop: return t`Before examples`;
        case world_info_position.EMBottom: return t`After examples`;
        case world_info_position.outlet: return entry.outletName ? t`Outlet: ${entry.outletName}` : t`Outlet`;
        default: return '';
    }
}

export function initLoreActivity() {
    if (document.getElementById('chlo-lore-activity')) return;
    const trigger = make('button', '', 'stwii--trigger chlo-lore-trigger');
    trigger.type = 'button';
    const label = t`Lorebook activity`;
    trigger.title = label;
    trigger.setAttribute('aria-label', label);
    trigger.setAttribute('aria-controls', 'chlo-lore-activity');
    trigger.setAttribute('aria-expanded', 'false');
    const glyph = make('i', '', 'fa-solid fa-book-atlas');
    glyph.setAttribute('aria-hidden', 'true');
    trigger.append(glyph);

    const panel = make('dialog');
    panel.id = 'chlo-lore-activity';
    const header = make('header', '', 'chlo-settings-header');
    const heading = make('h3', label);
    heading.id = 'chlo-lore-activity-title';
    panel.setAttribute('aria-labelledby', heading.id);
    const close = make('button', '', 'chlo-settings-button');
    close.type = 'button';
    close.setAttribute('aria-label', t`Close lorebook activity`);
    const closeGlyph = make('i', '', 'fa-solid fa-xmark');
    closeGlyph.setAttribute('aria-hidden', 'true');
    close.append(closeGlyph);
    close.addEventListener('click', () => panel.close());
    header.append(heading, close);

    const options = make('details', '', 'chlo-lore-display-options');
    options.append(make('summary', t`Display options`));
    const fields = [
        ['group', t`Group by lorebook`],
        ['order', t`Sort by insertion position`],
        ['mes', t`Show insertion details`],
    ];
    const prefs = () => extension_settings.worldInfoInfo ?? {};
    for (const [key, name] of fields) {
        const row = make('label', name);
        const input = make('input');
        input.type = 'checkbox';
        input.checked = prefs()[key] !== false;
        input.addEventListener('change', () => {
            extension_settings.worldInfoInfo = { ...prefs(), [key]: input.checked };
            saveSettingsDebounced();
            syncView();
        });
        row.prepend(input);
        options.append(row);
    }

    const list = make('div', '', 'chlo-settings-scroll');
    panel.append(header, options, list);
    const composer = document.getElementById('form_sheld');
    (composer ?? document.body).append(trigger);
    document.body.append(panel);

    syncView = () => {
        const entries = latest?.entries ?? [];
        trigger.dataset.stwiiBadgeCount = String(entries.length);
        trigger.title = entries.length ? t`${entries.length} active lorebook entries` : label;
        if (!panel.open) return;
        list.replaceChildren();
        if (!entries.length) {
            list.append(make('p', latest ? t`No lorebook entries activated for the last reply.` : t`Generate a reply to see which lorebook entries activate.`));
            return;
        }
        const groups = new Map();
        const settings = prefs();
        const sorted = entries.slice().sort((a, b) => {
            if (settings.order !== false) {
                const position = (a.position ?? 0) - (b.position ?? 0);
                const depth = a.position === world_info_position.atDepth ? (b.depth ?? 0) - (a.depth ?? 0) : 0;
                const order = (b.order ?? 0) - (a.order ?? 0);
                if (position || depth || order) return position || depth || order;
            }
            return entryName(a).localeCompare(entryName(b));
        });
        for (const entry of sorted) {
            const group = settings.group === false ? '' : (entry.world || t`Lorebook entries`);
            if (!groups.has(group)) groups.set(group, []);
            groups.get(group).push(entry);
        }
        for (const [group, rows] of groups) {
            if (group) list.append(make('h4', group));
            for (const entry of rows) {
                const row = make('details', '', 'chlo-lore-activity-entry');
                const summary = make('summary', entryName(entry));
                const details = [];
                if (!group && entry.world) details.push(entry.world);
                if (settings.mes !== false) {
                    if (entry.constant) details.push(t`Always active`);
                    else if (entry.vectorized) details.push(t`Vector matched`);
                    const position = entryPosition(entry);
                    if (position) details.push(position);
                    if (entry.order != null) details.push(t`Order ${entry.order}`);
                }
                if (details.length) summary.append(make('small', details.join(' · ')));
                row.append(summary, make('div', entry.content || t`No entry text.`, 'chlo-lore-activity-preview'));
                list.append(row);
            }
        }
    };

    trigger.addEventListener('click', () => {
        if (panel.open) panel.close();
        else {
            if (window.matchMedia('(max-width: 1000px)').matches) panel.showModal();
            else panel.show();
            trigger.setAttribute('aria-expanded', 'true');
            syncView();
        }
    });
    panel.addEventListener('close', () => { trigger.setAttribute('aria-expanded', 'false'); });
    document.addEventListener('pointerdown', event => {
        if (panel.open && !panel.matches(':modal') && !panel.contains(event.target) && !trigger.contains(event.target)) panel.close();
    });
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !panel.open || panel.matches(':modal')
            || (!panel.contains(event.target) && !trigger.contains(event.target))) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        panel.close();
        trigger.focus();
    }, true);
    syncView();
}
