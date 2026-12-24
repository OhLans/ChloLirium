import { readView } from '../../../view.js';
import { accountStorage } from '../../../../util/AccountStorage.js';
import { syncPortraitSources } from './cards.js';

const shapes = ['circle', 'rectangle', 'square'];
const phone = matchMedia('(max-width: 1000px)');
const shapePreference = () => phone.matches ? 'CharacterDrawer_PhoneShape' : 'CharacterDrawer_AvatarShape';
const phoneGrid = 'CharacterDrawer_PhoneGrid';

export function applyCharacterGrid(desktopGrid) {
    const grid = phone.matches ? accountStorage.getItem(phoneGrid) !== 'false' : desktopGrid;
    document.body.classList.toggle('charListGrid', grid);
}

export function toggleCharacterGrid(settings) {
    if (phone.matches) accountStorage.setItem(phoneGrid, String(!document.body.classList.contains('charListGrid')));
    else settings.charListGrid = !settings.charListGrid;
    applyCharacterGrid(settings.charListGrid);
}

export async function mountCharacterToolbar() {
    const host = document.getElementById('character-library-toolbar-host');
    if (host) host.replaceWith(await readView(new URL('./toolbar.html', import.meta.url)));
}

export function syncGridButton(grid) {
    document.getElementById('charListGridToggle').setAttribute('aria-pressed', String(grid));
}

export function bindCharacterToolbar(signal) {
    const toolbar = document.getElementById('rcp-list-toolbar');
    const panel = document.getElementById('right-nav-panel');
    const picker = toolbar.querySelector('#rcp-avatar-shapes');
    const create = toolbar.querySelector('#rcp-create-menu');
    const summary = create.querySelector('summary');

    function applyShape(value) {
        const shape = shapes.includes(value) ? value : 'circle';
        if (panel.dataset.cardShape !== shape) {
            panel.dataset.cardShape = shape;
            syncPortraitSources(document.getElementById('rm_print_characters_block').children);
        }
        for (const button of picker.querySelectorAll('button')) {
            button.setAttribute('aria-pressed', String(button.dataset.shape === shape));
        }
    }

    const refreshShape = () => applyShape(accountStorage.getItem(shapePreference()));
    phone.addEventListener('change', refreshShape, { signal });
    refreshShape();
    syncGridButton(document.body.classList.contains('charListGrid'));

    picker.addEventListener('click', event => {
        const shape = event.target.closest('button')?.dataset.shape;
        if (!shapes.includes(shape)) return;
        accountStorage.setItem(shapePreference(), shape);
        applyShape(shape);
    }, { signal });
    toolbar.querySelector('#rcp-list-close').addEventListener('click', () => {
        document.querySelector('#rightNavHolder > .drawer-toggle')?.click();
    }, { signal });

    create.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.isComposing || !create.open) return;
        event.preventDefault();
        event.stopPropagation();
        create.open = false;
        summary.focus({ preventScroll: true });
    }, { signal });
    toolbar.querySelector('#rcp-create-actions').addEventListener('click', event => {
        // Extension actions may use their own markup inside #rm_buttons_container.
        if (event.target === event.currentTarget) return;
        const restoreFocus = create.contains(document.activeElement);
        create.open = false;
        if (restoreFocus && summary.getClientRects().length) summary.focus({ preventScroll: true });
    }, { signal });
}
