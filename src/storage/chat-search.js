import path from 'node:path';
import { getChatInfo } from './chat-summary.js';

/** A query can span messages. Only unmatched fragments survive between lines. */
export function createChatTextMatcher(fragments) {
    const missing = new Set(fragments);
    return {
        matchesLine(message) {
            const text = String(message ?? '').toLowerCase();
            for (const fragment of missing) if (text.includes(fragment)) missing.delete(fragment);
            return missing.size === 0;
        },
    };
}

/**
 * Return matches in the original file order, with at most four open scans per request.
 * Keeping only one batch avoids retaining the full last message of every chat at once.
 * @param {string[]} files Chat file paths for the current character or group
 * @param {string} query Search text, or an empty string to list histories
 * @param {boolean} withMetadata Include the header for background previews
 */
export async function* findChatSummaries(files, query, withMetadata) {
    const fragments = query ? query.trim().toLowerCase().split(/\s+/).filter(Boolean) : [];
    const batchSize = 4;
    for (let i = 0; i < files.length; i += batchSize) {
        const batch = await Promise.all(files.slice(i, i + batchSize).map(async file => {
            const name = path.parse(file).name.toLowerCase();
            const fileMatches = fragments.every(fragment => name.includes(fragment));
            const matcher = fileMatches ? null : createChatTextMatcher(fragments);
            const summary = await getChatInfo(file, {}, withMetadata, matcher);
            return summary.file_name && (fileMatches || summary.match) ? summary : null;
        }));
        for (const summary of batch) if (summary) yield summary;
    }
}
