import { setAttribute } from '../../core/runtime.js';

const portraitSources = new WeakMap();
const prepared = new WeakSet();

export function createCharacterCard(source, item, id, portrait, { assistantAvatar, showAvatarUrl, auxField }) {
    // Read the live template once per page; extensions can still customize it between refreshes.
    const card = source.cloneNode(true);
    card.id = `CharID${id}`;
    card.dataset.chid = id;
    const image = card.querySelector('img');
    if (image) {
        image.alt = item.name;
        image.src = portrait;
    }
    card.querySelector('.avatar')?.setAttribute('title', `[Character] ${item.name}\nFile: ${item.avatar}`);
    const name = card.querySelector('.ch_name');
    if (name) {
        name.textContent = item.name;
        name.title = `[Character] ${item.name}`;
    }
    const url = showAvatarUrl && card.querySelector('.ch_avatar_url');
    if (url) url.textContent = item.avatar;
    const fav = card.querySelector('.ch_fav');
    if (fav) fav.value = item.fav ?? '';
    const icon = card.querySelector('.ch_fav_icon');
    if (icon) icon.style.display = 'none';
    card.classList.toggle('is_fav', Boolean(item.fav));
    if (item.avatar !== assistantAvatar) card.querySelector('.ch_assistant')?.remove();

    for (const [selector, value] of [
        ['.ch_description', item.data?.creator_notes],
        ['.character_version', item.data?.[auxField]],
    ]) {
        const node = card.querySelector(selector);
        if (!node) continue;
        if (value) node.textContent = value;
        else node.style.display = 'none';
    }
    decorateCharacterCards([card]);
    return card;
}

function needsOriginalPortrait() {
    const shape = document.getElementById('right-nav-panel')?.dataset.cardShape;
    return shape === 'rectangle' || (shape === 'square' && document.body.classList.contains('charListGrid'));
}

function trackPortrait(img) {
    const thumbnail = img.getAttribute('src');
    if (!thumbnail?.startsWith('/thumbnail?')) return null;
    const params = new URLSearchParams(thumbnail.slice('/thumbnail?'.length));
    const filename = params.get('file');
    if (params.get('type') !== 'avatar' || !filename) return null;

    const sources = { thumbnail, original: `/characters/${encodeURIComponent(filename)}`, failed: false };
    portraitSources.set(img, sources);
    img.addEventListener('error', () => {
        if (img.getAttribute('src') !== sources.original) return;
        sources.failed = true;
        img.src = sources.thumbnail;
    });
    return sources;
}

export function syncPortraitSources(cards, useOriginal = needsOriginalPortrait()) {
    for (const card of cards) {
        if (!card.matches?.('.rcp-character-card')) continue;
        for (const img of card.querySelectorAll(':scope > .avatar img')) {
            const sources = portraitSources.get(img) ?? (useOriginal ? trackPortrait(img) : null);
            if (sources) setAttribute(img, 'src', useOriginal && !sources.failed ? sources.original : sources.thumbnail);
        }
    }
}

function suppressNativeCharacterTooltip(card) {
    if (!card) return;

    // SillyTavern puts a native browser tooltip like
    // "[Character] Name / File: avatar.png" on character avatars.
    // It is informational only, so keep the value in data-* and remove the
    // title attribute to prevent the intrusive browser tooltip.
    const targets = [
        card.querySelector(':scope > .avatar'),
        card.querySelector(':scope > .avatar img'),
    ].filter(Boolean);

    for (const node of targets) {
        if (!node.hasAttribute('title')) continue;
        node.dataset.rcpNativeTitle = node.getAttribute('title') || '';
        node.removeAttribute('title');
    }
}

export function decorateCharacterCards(cards) {
    for (const card of cards) {
        if (prepared.has(card) || !card.matches?.('.character_select, .group_select, .bogus_folder_select')) continue;
        prepared.add(card);
        if (!card.classList.contains('rcp-character-card')) card.classList.add('rcp-character-card');
        suppressNativeCharacterTooltip(card);
        syncPortraitSources([card]);
    }
}
