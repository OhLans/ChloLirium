import { getContext } from './guideExports.js';
import { editableGuides } from './entries.js';
import editGuidesPopup from './editGuidesPopup.js';

export default async function customGuide() {
    // A new chat has no script_injects until the first guide is created.
    await editGuidesPopup.init();
    editGuidesPopup.open(editableGuides(getContext().chatMetadata, true), true);
}
