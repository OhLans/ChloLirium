import { saveSettingsDebounced } from '../../../script.js';
import { oai_settings, openai_settings, openai_setting_names, saveChatCompletionPromptPreset } from '../../openai.js';
import { Popup, POPUP_TYPE, POPUP_RESULT } from '../../popup.js';
import { createThumbnail, getBase64Async } from '../../utils.js';
import { t } from '../../i18n.js';
import { presetCover } from './presentation.js';

function coverAction(text, iconClass) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'menu_button menu_button_icon';
    const icon = document.createElement('i');
    icon.className = `fa-solid ${iconClass}`;
    icon.setAttribute('aria-hidden', 'true');
    button.append(icon, text);
    return button;
}

/** Covers belong to preset files, so rename, save-as, export and backups carry
 * them along. Changing a cover never selects an inactive preset. */
export async function editPresetCover(name) {
    const stored = openai_settings[openai_setting_names[name]];
    if (!stored) return;
    const form = document.createElement('div');
    form.className = 'chlo-preset-cover-dialog';
    const heading = document.createElement('h3');
    heading.id = 'chlo-preset-image-title';
    heading.textContent = t`Preset image`;
    const caption = document.createElement('p');
    caption.className = 'chlo-preset-cover-name';
    caption.textContent = name;
    const preview = document.createElement('div');
    preview.className = 'chlo-preset-cover-preview';
    const empty = document.createElement('div');
    empty.className = 'chlo-preset-cover-empty';
    const emptyIcon = document.createElement('i');
    emptyIcon.className = 'fa-solid fa-image';
    emptyIcon.setAttribute('aria-hidden', 'true');
    empty.append(emptyIcon, t`No image selected`);
    const image = document.createElement('img');
    image.alt = t`Preset cover`;
    image.referrerPolicy = 'no-referrer';
    const current = presetCover(stored);
    preview.append(empty, image);
    const actions = document.createElement('div');
    actions.className = 'chlo-preset-cover-actions';
    const choose = coverAction(t`Choose image`, 'fa-image');
    const remove = coverAction(t`Remove image`, 'fa-trash');
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp,image/gif';
    input.setAttribute('aria-label', t`Choose preset image`);
    input.hidden = true;
    choose.addEventListener('click', () => input.click());
    const status = document.createElement('small');
    status.setAttribute('role', 'status');
    let cover = current, pending = Promise.resolve(), valid = true, request = 0;
    function renderCover() {
        if (cover) image.src = cover;
        else image.removeAttribute('src');
        image.hidden = !cover;
        empty.hidden = Boolean(cover);
        remove.disabled = !cover;
    }
    image.addEventListener('error', () => {
        image.hidden = true;
        empty.hidden = false;
    });
    renderCover();
    input.addEventListener('change', () => {
        const file = input.files[0];
        if (!file) return;
        input.value = '';
        const version = ++request;
        valid = false;
        if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type) || file.size > 10 * 1024 * 1024) {
            status.textContent = t`Choose a PNG, JPEG, WebP or GIF under 10 MB.`;
            return;
        }
        status.textContent = t`Preparing image…`;
        pending = (async () => {
            try {
                const thumbnail = await createThumbnail(await getBase64Async(file), 384, 384, 'image/jpeg');
                if (version !== request) return;
                cover = thumbnail;
                renderCover();
                status.textContent = '';
                valid = true;
            } catch { if (version === request) status.textContent = t`Could not read this image. Choose another file.`; }
        })();
    });
    remove.addEventListener('click', async () => {
        await pending;
        cover = '';
        renderCover();
        valid = true;
        status.textContent = '';
    });
    actions.append(choose, remove, input);
    form.append(heading, caption, preview, actions, status);
    const popup = new Popup(form, POPUP_TYPE.CONFIRM, null, {
        okButton: t`Save image`, cancelButton: t`Cancel`,
        allowVerticalScrolling: true,
        onClosing: async popup => {
            if (popup.result !== POPUP_RESULT.AFFIRMATIVE) return true;
            await pending;
            return valid;
        },
    });
    popup.dlg.classList.add('chlo-preset-image-popup');
    popup.dlg.setAttribute('aria-labelledby', heading.id);
    const result = await popup.show();
    await pending;
    if (!result || !valid) return;
    const selected = oai_settings.preset_settings_openai === name;
    const source = selected ? oai_settings : openai_settings[openai_setting_names[name]];
    if (!source) return;
    const metadata = { ...source.chlo_preset, cover };
    await saveChatCompletionPromptPreset(name, { ...source, chlo_preset: metadata });
    if (oai_settings.preset_settings_openai === name) {
        oai_settings.chlo_preset = metadata;
        saveSettingsDebounced();
    }
}
