import { compactPagination } from '../compact-pagination.js';
import { renderPaginationDropdown, paginationDropdownChangeHandler } from '../../utils.js';
import { accountStorage } from '../../util/AccountStorage.js';

function memberRow(source, { item: character, id }, { avatarUrl, auxField, queue, muted, draft }) {
    const row = $(source.cloneNode(true));
    row.data('id', character.avatar).attr('data-chid', id);
    row.find('.avatar img').attr('src', avatarUrl(character.avatar));
    row.find('.ch_name').text(character.name);
    const favorite = character.fav === true || character.fav === 'true';
    row.find('.ch_fav').val(String(favorite));
    row.toggleClass('is_fav', favorite);
    const extra = character.data?.[auxField];
    row.find('.character_version').text(extra || '').toggle(!!extra);
    const position = queue.get(character.avatar);
    if (position) {
        row.find('.queue_position').text(position);
        row.toggleClass('is_queued', position > 1).toggleClass('is_active', position === 1);
    }
    row.toggleClass('disabled', muted.has(character.avatar));
    if (draft) row.find('[data-action="speak"], [data-action="enable"], [data-action="disable"]').hide();
    return row[0];
}

/** Each instance keeps its own page, including when a second roster is open. */
export function renderMemberPage(pager, list, items, { storageKey, singular, plural, resetPage, showAll = false }, getContext) {
    const pageSize = showAll ? Math.max(items.length, 1) : Number(accountStorage.getItem(storageKey)) || 5;
    const currentPage = !resetPage && pager.data('pagination') ? pager.pagination('getCurrentPageNum') : 1;
    pager.pagination({
        ...compactPagination(singular, plural),
        dataSource: items,
        pageNumber: Math.min(currentPage, Math.max(Math.ceil(items.length / pageSize), 1)),
        position: 'bottom',
        showSizeChanger: !showAll,
        formatSizeChanger: renderPaginationDropdown(pageSize, [5, 10, 25, 50, 100, 200, 500, 1000]),
        pageSize,
        afterSizeSelectorChange: function (e, size) {
            accountStorage.setItem(storageKey, e.target.value);
            paginationDropdownChangeHandler(e, size);
        },
        callback(data) {
            const focused = list[0]?.contains(document.activeElement) ? document.activeElement : null;
            const focusedAvatar = focused && $(focused).closest('.group_member').data('id');
            const focusedAction = focused?.dataset.action;
            const source = document.querySelector('#group_member_template .group_member');
            const rows = document.createDocumentFragment();
            const context = getContext();
            for (const entity of data) rows.append(memberRow(source, entity, context));
            list.empty().append(rows);
            if (focusedAction) {
                list.find('.group_member').filter((_, row) => $(row).data('id') === focusedAvatar)
                    .find('[data-action]').filter((_, button) => button.dataset.action === focusedAction).first().trigger('focus');
            }
        },
    });
}

/** Update both visible copies without disturbing either pager or its keyboard focus. */
export function setVisibleMemberMuted(avatar, muted) {
    $('.rm_group_members .group_member').each((_, node) => {
        const row = $(node);
        if (row.data('id') !== avatar) return;
        const previous = document.activeElement;
        row.toggleClass('disabled', muted);
        if (node.contains(previous) && previous.dataset.action === (muted ? 'disable' : 'enable')) {
            row.find(muted ? '[data-action="enable"]' : '[data-action="disable"]').trigger('focus');
        }
    });
}
