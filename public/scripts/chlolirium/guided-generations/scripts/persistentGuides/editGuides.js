import { getContext } from './guideExports.js';
import { editableGuides } from './entries.js';
import editGuidesPopup from './editGuidesPopup.js';

export default async function editGuides() {
    const guides = editableGuides(getContext().chatMetadata);
    if (!Object.keys(guides).length) {
        toastr.info('There are no persistent guides to edit in this chat.');
        return;
    }
    await editGuidesPopup.init();
    editGuidesPopup.open(guides);
}
