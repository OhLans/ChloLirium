import { eventSource, event_types } from '../../events.js';
import { getContext } from '../../extensions.js';
import { isGenerating } from '../../../script.js';
import { waitUntilCondition } from '../../utils.js';
import { automaticGuides } from './actions.js';
import { extensionName, getGuidedSettings, setGuidedRequestSignal } from './settings-state.js';

let runningGuides = false;
let groupTurnPending = false;

export async function runAutomaticGuides(type, dryRun, automatic, depth, signal) {
    if (dryRun || automatic || depth || (type && type !== 'normal') || runningGuides) return;
    const context = getContext();
    if (!context.chatId) return;
    if (context.groupId) {
        if (!groupTurnPending) return;
        groupTurnPending = false;
    }
    const settings = getGuidedSettings();
    const enabled = automaticGuides.filter(([, key]) => settings[key]);
    const trackerEnabled = context.chatMetadata[`${extensionName}_trackers`]?.enabled;
    if (!enabled.length && !trackerEnabled) return;
    const stillCurrent = () => !signal?.aborted && getContext().chatMetadata === context.chatMetadata;

    runningGuides = true;
    setGuidedRequestSignal(signal);
    try {
        for (const [, , run] of enabled) {
            if (!stillCurrent()) return;
            await run(true);
        }
        if (trackerEnabled && stillCurrent()) {
            const { checkAndExecuteTracker } = await import('./scripts/persistentGuides/trackerLogic.js');
            if (stillCurrent()) await checkAndExecuteTracker();
        }
    } catch (error) {
        console.warn('Guided Generations automatic guide failed.', error);
    } finally {
        setGuidedRequestSignal(undefined);
        runningGuides = false;
    }
}

export function initGuidedAutomation() {
    eventSource.on(event_types.GROUP_WRAPPER_STARTED, () => { groupTurnPending = true; });
    let pendingReply;
    let waiting = false;
    let reviewing = false;
    let generation = 0;

    eventSource.on(event_types.GENERATION_AFTER_COMMANDS, (type, options, dryRun) => {
        if (!dryRun && !options?.signal && (!type || type === 'normal' || type === 'swipe')) generation++;
    });
    eventSource.on(event_types.CHAT_CHANGED, () => {
        pendingReply = null;
        groupTurnPending = false;
    });
    eventSource.on(event_types.GENERATION_STOPPED, () => { pendingReply = null; generation++; });
    eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED, (index, type) => {
        if (reviewing || !getGuidedSettings().autoTriggerSeparatedThinking || (type !== 'normal' && type !== 'swipe')) return;
        const context = getContext();
        const message = context.chat[index];
        if (message && !message.is_user && !message.is_system) {
            pendingReply = { context, index, message, text: message.mes, swipe: message.swipe_id, generation };
        }
    });

    eventSource.on(event_types.GENERATION_ENDED, () => {
        if (!pendingReply || waiting || reviewing) return;

        waiting = true;
        void waitUntilCondition(() => !isGenerating(), 10000, 50).then(async () => {
            const target = pendingReply;
            pendingReply = null;
            if (!target) return;
            const context = getContext();
            if (target.generation !== generation || target.context.chatMetadata !== context.chatMetadata
                || context.chat[target.index] !== target.message || target.message.mes !== target.text
                || target.message.swipe_id !== target.swipe || !getGuidedSettings().autoTriggerSeparatedThinking) return;
            reviewing = true;
            const { default: separatedThinking } = await import('./scripts/tools/separatedThinking.js');
            await separatedThinking({ suppressAlerts: true, targetIndex: target.index });
        }).catch(error => console.warn('Guided Generations automatic review did not finish.', error))
            .finally(() => { waiting = reviewing = false; });
    });
}
