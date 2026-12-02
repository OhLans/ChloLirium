import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { sync as writeFileAtomicSync } from 'write-file-atomic';

// Only the persisted bytes determine a revision. Calculated transcript sizes and dates cannot invalidate it.
const revisionOf = text => '"' + createHash('sha256').update(text).digest('base64url') + '"';

export function readGroupDefinition(file, includeRevision = false) {
    const text = fs.readFileSync(file, 'utf8');
    return { group: JSON.parse(text), revision: includeRevision ? revisionOf(text) : null };
}

/** The create route may write a new definition; edits must use replaceGroupDefinition. */
export function writeGroupDefinition(file, group) {
    const text = JSON.stringify(group, null, 4);
    writeFileAtomicSync(file, text);
    return text;
}

/** Check and replace in the same server turn. A late save cannot create a deleted group. */
export function replaceGroupDefinition(file, group, { acceptedRevisions, includeRevision }) {
    if (!fs.existsSync(file)) return { state: 'missing' };
    if (acceptedRevisions) {
        const previous = fs.readFileSync(file, 'utf8');
        const revision = revisionOf(previous);
        if (!acceptedRevisions.includes(revision)) {
            return { state: 'changed', group: JSON.parse(previous), revision };
        }
    }
    const saved = writeGroupDefinition(file, group);
    return { state: 'saved', revision: includeRevision ? revisionOf(saved) : null };
}
