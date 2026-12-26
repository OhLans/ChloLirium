import { reasoningLevels } from '../../../shared/story-memory.js';
import { field, node, section, settingsCard } from './controls.js';

// Derive this view from the private log, including exchanges predating
// detailed usage. Opening it does not read any story or contact a model.
export function showStatistics(panel, session) {
    const history = session?.assistant?.thread;
    const previous = panel.querySelector('select')?.value;
    panel.replaceChildren();
    if (!history?.length) {
        panel.append(node('small', history ? 'No exchanges yet.' : 'Loading the conversation…'));
        return;
    }
    const choices = history.map((row, i) => [String(i), '#' + (i + 1) + ' · ' + (row.choice || row.question).slice(0, 76)]).reverse();
    const selected = previous && history[previous] ? previous : choices[0][0];
    const select = field(panel, 'Exchange', 'select', selected, choices);
    const body = settingsCard(panel);
    select.onchange = () => {
        body.replaceChildren();
        const item = history[select.value];
        body.append(node('strong', item.choice || item.question));
        const receipt = item.receipt;
        const provider = receipt?.provider === 'openrouter' ? 'OpenRouter' : receipt?.provider;
        const label = receipt?.model || (receipt?.requested && 'Requested ' + receipt.requested);
        const origin = [provider, label, reasoningLevels.get(receipt?.effort)].filter(Boolean).join(' · ');
        body.append(node('small', origin || 'Model not recorded'));
        if (item.location) body.append(node('small', item.location.replace(/\.jsonl$/, '')));
        if (receipt?.consulted?.length) body.append(node('small', 'Sources · ' + receipt.consulted.join(' · ')));
        const usage = item.receipt?.usage;
        if (usage) {
            const info = section(body, usage.requests + (usage.requests === 1 ? ' request' : ' requests') + ' · ' +
                (usage.estimated ? '≈' : '') + usage.tokens.toLocaleString() + ' tokens', true);
            info.append(node('small', 'Context per request · ' + (item.receipt.context ?? 'Auto').toLocaleString() +
                (item.receipt.fallback ? ' (fallback)' : '')), node('small', 'Task budget · ' +
                (usage.limit ? usage.limit.toLocaleString() : 'Unlimited')));
            const { split } = usage;
            if (split) {
                const approx = split.estimated ? '≈' : '';
                info.append(node('small', 'Input · ' + approx + split.input.toLocaleString()
                    + '  /  Output · ' + approx + split.output.toLocaleString()));
                const breakdown = section(info, 'Estimated input by source');
                for (const [label, tokens] of Object.entries(split.shares)) {
                    breakdown.append(node('small', label + ' · ≈' + tokens.toLocaleString()));
                }
                breakdown.append(node('small', 'Estimates use the size of each part of the request. Output includes reasoning when counted by the provider.'));
            }
            const scope = item.receipt.awareness;
            if (scope) {
                if (scope.retrieval) info.append(node('small', 'Source selection · ' + scope.retrieval));
                info.append(node('small', 'Private exchanges · ' + scope.exchangesIncluded + ' included, ' + scope.retainedExchanges + ' retained'));
                if (scope.since) {
                    const change = section(info, 'Since the previous request');
                    const { changed, entered, left, baseline, rulesChanged, connectionChanged } = scope.since;
                    if (baseline) change.append(node('small', baseline));
                    const describe = value => String(value ?? 'None');
                    const label = key => key[0].toUpperCase() + key.slice(1).replace(/[A-Z]/g, s => ' ' + s.toLowerCase());
                    for (const [key, [before, now]] of Object.entries(changed ?? {})) {
                        change.append(node('small', label(key) + ' · ' + describe(before) + ' → ' + describe(now)));
                    }
                    if (connectionChanged && !baseline) change.append(node('small', 'Damon connection changed'));
                    if (rulesChanged) change.append(node('small', 'Voice or private rules changed'));
                    if (changed && !Object.keys(changed).length && !rulesChanged && !connectionChanged) change.append(node('small', 'No observed screen or setting changes'));
                    if (entered?.length) change.append(node('small', 'Entered context · #' + entered.join(', #')));
                    if (left?.length) change.append(node('small', 'Left context · #' + left.join(', #')));
                }
                if (scope.historyPositions && scope.retainedExchanges) {
                    const positions = numbers => numbers.map(n => '#' + n).join(', ');
                    const trace = section(info, 'Conversation selection');
                    trace.append(node('small', 'Numbered from the oldest exchange in the private log when you asked. Each number covers one question and answer.'));
                    for (const change of scope.viewChanges ?? []) trace.append(node('small', change.view + ' from #' + change.from));
                    trace.append(node('small', 'Included · ' + (positions(scope.historyPositions) || 'None')));
                    const reasons = { scoped: 'Earlier memory setting', connection: 'Earlier connection filter',
                        review: 'Earlier review filter', topic: 'Earlier topic filter', window: 'Earlier history limit', budget: 'Context limit' };
                    for (const [reason, numbers] of Object.entries(scope.historyOmissions ?? {})) {
                        trace.append(node('small', (reasons[reason] ?? reason) + ' · ' + positions(numbers)));
                    }
                }
                if (item.receipt.matches?.length) info.append(node('small', 'Search matches · ' + item.receipt.matches.join(' · ')));
                info.append(node('small', 'Linked chapters · ' + scope.linkedChapters + ' available. ' + scope.excerpts
                    + ' excerpts and ' + scope.recentMessages + ' recent messages included.'));
            }
            if (item.parts && !item.readings?.length) info.append(node('small', 'Read in ' + item.parts + ' parts.'));
        } else {
            body.append(node('small', item.localReply ? 'Local reply · No model request' : 'No token usage recorded for this exchange.'));
        }
    };
    select.onchange();
}
