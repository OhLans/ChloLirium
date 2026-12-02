import { t } from '../i18n.js';
import { escapeHtml } from '../utils.js';

/**
 * Gives native pagination a shared footer without replacing its page state or callbacks.
 * @param {string} singular Singular item label
 * @param {string} plural Plural item label
 * @returns {object} Native pagination options
 */
export function compactPagination(singular, plural) {
    return {
        className: 'chlo-compact-pagination',
        showPrevious: false,
        showNext: false,
        showPageNumbers: false,
        showNavigator: true,
        formatNavigator(page, pages, total) {
            const count = total === 1 ? t`1 ${singular}` : t`${total} ${plural}`;
            const range = escapeHtml(t`__START__–__END__ of ${total}`).replace('__START__', '<%= rangeStart %>').replace('__END__', '<%= rangeEnd %>');
            const button = (direction, label, target) => `<button type="button" class="chlo-page-arrow" data-page-direction="${direction}" data-page="${target}" aria-label="${escapeHtml(label)}"${target < 1 || target > pages ? ' disabled' : ''}><i class="fa-solid ${direction === 'left' ? 'fa-chevron-left' : 'fa-chevron-right'}" aria-hidden="true"></i></button>`;
            const status = `<span class="chlo-page-count" role="status">${pages > 1 ? range : escapeHtml(count)}</span>`;
            if (pages <= 1) return status;
            return `${status}<div class="chlo-page-controls">${button('left', t`Previous page`, page - 1)}<span aria-label="${escapeHtml(t`Page ${page} of ${pages}`)}">${page} / ${pages}</span>${button('right', t`Next page`, page + 1)}</div>`;
        },
    };
}

globalThis.document?.addEventListener?.('click', event => {
    const arrow = event.target.closest?.('.chlo-compact-pagination .chlo-page-arrow');
    if (!arrow || arrow.disabled) return;
    const container = arrow.closest('.chlo-compact-pagination').parentElement;
    const direction = arrow.dataset.pageDirection;
    jQuery(container).pagination('go', Number(arrow.dataset.page));
    if (!arrow.isConnected) {
        const preferred = container.querySelector(`.chlo-page-arrow[data-page-direction="${direction}"]:not(:disabled)`);
        (preferred ?? container.querySelector('.chlo-page-arrow:not(:disabled)'))?.focus({ preventScroll: true });
    }
});
