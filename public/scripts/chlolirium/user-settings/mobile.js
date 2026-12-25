import { power_user as prefs, setFollowDesktop, setPhoneChatStyle, setPhoneChatSurface } from '../../power-user.js';
import { activeStyle, activeSurface, chatSurfaceChoices, museStyle, surfaces } from '../moonlit-echoes/src/services/atelier.js';
import { bindAppearance } from './atelier-state.js';
import { mountMessageVisibility } from './message-visibility.js';
import { byId, check, element, labelInput } from './components.js';

function phoneChoice(root, title, options, onChange) {
    const row = element('label', 'atelier-row');
    const select = element('select', 'text_pole');
    labelInput(select, title);
    select.append(...options);
    select.addEventListener('change', () => onChange(select.value));
    row.append(element('span', '', title), select);
    root.append(row);
    return select;
}

function phoneStyle(root) {
    const row = element('label', 'atelier-row');
    const follow = element('input');
    follow.type = 'checkbox';
    follow.id = 'atelier-follow-desktop';
    labelInput(follow, 'Follow desktop style');
    follow.addEventListener('change', () => setFollowDesktop(follow.checked));
    row.append(element('span', '', 'Follow desktop style'), follow);
    root.append(row);

    // The native menu adds and removes Muse when crossing the phone breakpoint.
    const options = Array.from(byId('chat_display').options)
        .filter(option => Number(option.value) !== museStyle)
        .map(option => new Option(option.text, option.value));
    options.unshift(new Option('Muse', String(museStyle)));
    const style = phoneChoice(root, 'Mobile chat style', options, value => setPhoneChatStyle(Number(value)));
    const surface = phoneChoice(root, 'Mobile chat surface', surfaces.map(value =>
        new Option(value[0].toUpperCase() + value.slice(1), value)), setPhoneChatSurface);
    bindAppearance(() => {
        follow.checked = !prefs.chat_appearance?.phoneStyle;
        const current = activeStyle(prefs, true);
        style.value = String(current);
        surface.value = activeSurface(prefs, true);
        style.disabled = follow.checked;
        surface.disabled = follow.checked || !chatSurfaceChoices.includes(current);
    });
}

export function mountMobileInterface(root, fold, add) {
    root.append(element('p', 'chlo-appearance-note', 'These settings apply at widths up to 1000 px. You can edit them from any device.'));
    const general = fold(root, 'General');
    general.details.open = true;
    add(general.body, 'enableMobile-hidden_scrollbar', 'Hide scrollbars');
    const gestures = check('gestures-checkbox');
    const input = byId('gestures-checkbox');
    labelInput(input, 'Swipe gestures on mobile');
    gestures.classList.replace('checkbox_label', 'atelier-row');
    gestures.append(input);
    general.body.append(gestures);

    const chat = fold(root, 'Chat appearance');
    chat.details.open = true;
    phoneStyle(chat.body);
    add(chat.body, 'mobileSheldBlurStrength', 'Mobile chat panel blur');
    add(chat.body, 'inlineMobileMeta', 'Inline message details');

    mountMessageVisibility(fold(root, 'Message visibility').body);

    const art = fold(root, 'Artwork', 'chlo-mobile-art').body;
    art.append(element('p', 'chlo-appearance-note', 'Style and chat overrides take priority over these defaults.'));
    add(art, 'custom-EchoAvatarMobileWidth', 'Echo portrait width');
    add(art, 'custom-EchoAvatarMobileHeight', 'Echo portrait height');
    add(art, 'hideMobileEchoBackground', 'Hide Echo illustration');
    add(art, 'customRippleAvatarMobileWidth', 'Ripple avatar width');

    add(fold(root, 'Composer').body, 'increaseMobileInputSpacing', 'Extra space below input');
    const replies = fold(root, 'Quick Replies').body;
    add(replies, 'mobileQRsBarHeight', 'Maximum visible rows');
    add(replies, 'moveQRsBelowInputMobile', 'Show below input');
    for (const row of root.querySelectorAll('.checkbox-container > div')) row.classList.add('atelier-row');
}
