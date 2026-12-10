import { setPreviousImpersonateInput } from '../persistentGuides/guideExports.js';

export default function clearInput() {
    const input = document.getElementById('send_textarea');
    if (!input?.value) return;
    setPreviousImpersonateInput(input.value);
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
}
