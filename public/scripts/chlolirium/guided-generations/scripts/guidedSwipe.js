import { SWIPE_DIRECTION } from '../../../constants.js';
import { getContext, setPreviousImpersonateInput, getPromptValue, fillPromptTemplate } from './persistentGuides/guideExports.js';
import { getGuidedSettings } from '../settings-state.js';
import { runLiteralScript } from './utils/literalScript.js';

/** Generate a fresh alternative using the native swipe flow. */
export async function generateNewSwipe() {
    const context = getContext();
    const message = context.chat.at(-1);
    if (!message || message.is_user || message.is_system) {
        toastr.info('Guided Swipe needs an assistant message at the end of the chat.');
        return false;
    }
    const before = message.swipes?.length ?? 1;
    await context.swipe.to(null, SWIPE_DIRECTION.RIGHT, {
        message,
        forceSwipeId: before,
        forceGeneration: true,
    });
    return getContext().chat.at(-1) === message && (message.swipes?.length ?? 1) > before;
}

export async function guidedSwipe() {
    const context = getContext();
    const input = document.getElementById('send_textarea');
    const original = input.value;
    const settings = getGuidedSettings();
    setPreviousImpersonateInput(original);
    const template = await getPromptValue('promptGuidedSwipe', '', { settings });
    const prompt = context.substituteParams(fillPromptTemplate(template, { input: original })).trim();
    let injection;
    try {
        if (prompt) {
            const depth = Math.max(0, Number(settings.depthPromptGuidedSwipe) || 0);
            const role = ['system', 'assistant', 'user'].includes(settings.injectionEndRole) ? settings.injectionEndRole : 'system';
            await runLiteralScript(context, `/inject id=instruct position=chat ephemeral=true scan=true depth=${depth} role=${role} {{gg-prompt}}`, { prompt });
            injection = context.chatMetadata.script_injects?.instruct;
        }
        await generateNewSwipe();
    } finally {
        if (getContext().chatMetadata === context.chatMetadata) {
            if (injection && context.chatMetadata.script_injects?.instruct === injection) {
                await context.executeSlashCommandsWithOptions('/flushinject instruct');
            }
            if (!input.value) {
                input.value = original;
                input.dispatchEvent(new Event('input', { bubbles: true }));
            }
        }
    }
}
