import { callGenericPopup, POPUP_TYPE } from '../../../../popup.js';
import { getContext } from './guideExports.js';
import { guideEntries, isActiveGuide } from './entries.js';

const positions = ['After prompt', 'In chat', 'Before prompt'];
const roles = ['System', 'User', 'Assistant'];

export default async function showGuides() {
    const content = document.createElement('div');
    content.className = 'chlo-gg-guide-list';
    for (const [id, guide] of guideEntries(getContext().chatMetadata)) {
        const heading = document.createElement('h4');
        const text = document.createElement('p');
        const details = document.createElement('small');
        heading.textContent = id;
        details.textContent = [
            isActiveGuide(guide) ? positions[guide.position] : 'Inactive',
            'Depth ' + guide.depth,
            roles[guide.role] ?? 'System',
            guide.scan ? 'Scan on' : 'Scan off',
        ].join(' · ');
        text.textContent = guide.value;
        content.append(heading, details, text);
    }
    if (!content.childElementCount) {
        toastr.info('There are no persistent guides in this chat.');
        return;
    }
    await callGenericPopup(content, POPUP_TYPE.TEXT, '', { leftAlign: true });
}
