import editIntrosPopup from './editIntrosPopup.js';

export default async function editIntros() {
    await editIntrosPopup.init();
    editIntrosPopup.open();
}
