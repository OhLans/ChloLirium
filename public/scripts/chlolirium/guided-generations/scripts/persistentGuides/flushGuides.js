import { callGenericPopup, POPUP_RESULT, POPUP_TYPE } from '../../../../popup.js';
import { removeScriptInjections } from '../../../../slash-commands.js';
import { getContext } from './guideExports.js';
import { guideEntries } from './entries.js';

export default async function flushGuides() {
    const { chatMetadata } = getContext();
    const entries = guideEntries(chatMetadata);
    if (!entries.length) {
        toastr.info('There are no persistent guides to flush in this chat.');
        return;
    }

    const heading = document.createElement('h3');
    heading.innerHTML = '<i class="fa-solid fa-bookmark" aria-hidden="true"></i>Remove guide';
    const label = document.createElement('label');
    label.textContent = 'Remove a persistent guide from this chat';
    const select = document.createElement('select');
    select.className = 'text_pole';
    for (const [id] of entries) select.add(new Option(id, id));
    if (entries.length > 1) select.add(new Option('All persistent guides', ''));
    label.append(select);
    const result = await callGenericPopup($([heading, label]), POPUP_TYPE.CONFIRM, '', {
        compact: true, okButton: 'Remove', cancelButton: 'Cancel', defaultResult: POPUP_RESULT.CANCELLED,
    });
    if (result !== POPUP_RESULT.AFFIRMATIVE) return;

    // Never run an unqualified /flushinjects. Only remove the guides reviewed
    // here, even if a different chat opens while the prompt is visible.
    const selected = entries.filter(([id]) => !select.value || select.value === id);
    if (chatMetadata !== getContext().chatMetadata
        || selected.some(([id, record]) => chatMetadata.script_injects?.[id] !== record)) {
        toastr.info('The chat or its guides changed. Please select the guides again.');
        return;
    }
    removeScriptInjections(selected.map(([id]) => id));
}
