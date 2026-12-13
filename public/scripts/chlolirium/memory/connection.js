import { extension_settings } from '../../extensions.js';
import { ConnectionManagerRequestService } from '../../extensions/shared.js';
import { field, node } from './controls.js';

function choices() {
    const profiles = extension_settings.connectionManager?.profiles ?? [];
    return [['', 'Current chat connection'], ...profiles
        .filter(profile => ConnectionManagerRequestService.isProfileSupported(profile))
        .map(({ id, name, model }) => [id, model && model !== name ? name + ' · ' + model : name])];
}

export function summaryModelName(metadata) {
    const id = metadata?.chloMemory?.profile ?? extension_settings.chloMemoryBooks?.writer ?? '';
    return choices().find(([value]) => value === id)?.[1] ?? 'Unavailable connection';
}

// An absent profile preserves older task-specific routes. An empty ID explicitly
// selects the current chat connection, even if a task used a different profile.
export function memoryModelField(parent, settings, group = false) {
    const { writer = '', consolidator, reviewer } = extension_settings.chloMemoryBooks ?? {};
    const routes = new Set([writer, consolidator || writer, reviewer || writer]);
    if (!group) {
        routes.add(settings.assistant);
        routes.add(settings.flashProfile);
    }
    const mixed = settings.profile == null && routes.size > 1;
    const options = choices();
    if (mixed) options.unshift(['legacy', 'Keep existing connections']);
    const select = field(parent, 'Memory model', 'select', settings.profile ?? (mixed ? 'legacy' : writer), options);
    const hint = node('small');
    function describe() {
        hint.textContent = mixed && select.value === 'legacy'
            ? 'Your tasks use different connections. Choose a model to set a shared default.'
            : group ? 'Used for summaries, consolidation and reviews in this group chat.'
                : 'Default for summaries, consolidation, reviews, flashbacks and the Assistant in this chat and its next chapters. Assistant model can override it for one chat.';
    }
    select.onchange = describe;
    describe();
    parent.append(hint);
    return () => mixed && select.value === 'legacy' ? undefined : select.value;
}
