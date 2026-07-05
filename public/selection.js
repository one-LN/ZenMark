/**
 * selection.js — ZenMark 批量选择模块
 *
 * 功能：
 *  - 长按书签卡片（500ms+）进入选择模式（移动端 & 桌面端均支持）
 *  - 选择模式下点击卡片切换选中/取消
 *  - 批量操作（删除/归档/收藏/打标签/刷新封面/AI分析）完成后自动退出选择模式
 *  - 全选/取消全选当前可见书签
 *  - 点击空白区域或按 Esc 退出选择模式（弹窗打开期间不退出）
 *  - 不影响正常点击和拖拽滚动
 */

window.ZM = window.ZM || {};

(function (ZM) {
    'use strict';

    const LONG_PRESS_DURATION = 500; // 长按触发阈值（毫秒）
    let selectVisibleIdsCache = null;

    // 从共享状态读取（由 app.js 注入）
    const getState = () => ZM.state;
    const getElements = () => ZM.elements;
    const canWrite = () => typeof ZM.canWrite === 'function' ? ZM.canWrite() : true;
    const getSelectVisibleIds = () => {
        if (!selectVisibleIdsCache) {
            selectVisibleIdsCache = ZM.filter.getSortedFiltered().map((b) => b.id);
        }
        return selectVisibleIdsCache;
    };
    const needsSelectionButtonIds = [
        'batchDelete',
        'batchArchive',
        'batchStar',
        'batchTag',
        'batchRemoveTag',
        'batchCategory',
        'batchCover',
        'batchAi',
    ];

    const getBookmarksByIds = (ids) => {
        const bookmarks = ZM.state?.bookmarks || [];
        return ids.map((id) => bookmarks.find((bookmark) => bookmark.id === id)).filter(Boolean);
    };

    const getSelectedPreview = (ids, limit = 3) => {
        const titles = getBookmarksByIds(ids).slice(0, limit).map((bookmark) => bookmark.title || bookmark.url || '未命名');
        const more = ids.length > titles.length ? `\n等 ${ids.length} 个书签` : '';
        return titles.length > 0 ? `\n${titles.map((title) => `- ${title}`).join('\n')}${more}` : '';
    };

    const mergeUpdatedBookmark = (bookmark) => {
        if (!bookmark?.id || !ZM.state?.bookmarks) return false;
        const index = ZM.state.bookmarks.findIndex((item) => String(item.id) === String(bookmark.id));
        if (index === -1) return false;
        ZM.state.bookmarks[index] = ZM.normalizeBookmark
            ? ZM.normalizeBookmark({ ...ZM.state.bookmarks[index], ...bookmark })
            : { ...ZM.state.bookmarks[index], ...bookmark };
        return true;
    };

    const confirmHighImpactOperation = (title, ids, detail) => {
        const preview = getSelectedPreview(ids);
        const suffix = detail ? `\n\n${detail}` : '';
        return ZM.showConfirm(`${title} ${ids.length} 个书签？${preview}${suffix}\n\n操作完成后会写入本地操作日志。`);
    };

    const recordBatchOperation = (title, ids, detail = {}) => {
        ZM.recordOperation?.(title, {
            count: ids.length,
            preview: getBookmarksByIds(ids).slice(0, 5).map((bookmark) => ({
                id: bookmark.id,
                title: bookmark.title,
                url: bookmark.url
            })),
            ...detail
        });
    };

    // ─── 选择模式状态 ─────────────────────────────────────────────────────────

    const updateBatchBar = () => {
        const { selectMode, selectedIds } = getState();
        const els = getElements();
        const { batchBar, selectedCount, selectAll, selectAllText } = els;
        if (!batchBar || !selectedCount) return;

        const count = selectedIds.size;
        if (selectMode && count === 0) {
            exitSelectMode();
            return;
        }
        selectedCount.textContent = `已选择 ${count} 项`;

        // 更新全选按钮文字（判断当前可见项是否全部已选）
        if (selectAll && selectAllText) {
            const allVisible = getSelectVisibleIds();
            const allSelected = allVisible.length > 0 && allVisible.every((id) => selectedIds.has(id));
            selectAllText.textContent = allSelected ? '取消全选' : '全选';
            selectAll.classList.toggle('primary-btn', allSelected);
            selectAll.classList.toggle('secondary-btn', !allSelected);
            selectAll.disabled = allVisible.length === 0;
        }

        needsSelectionButtonIds.forEach((id) => {
            const button = els[id];
            if (button) button.disabled = count === 0;
        });

        batchBar.classList.toggle('hidden', !selectMode);
    };

    const setItemSelected = (element, selected) => {
        if (!element) return;
        element.classList.toggle('ring-2', selected);
        element.classList.toggle('ring-blue-400', selected);
        const checkbox = element.querySelector('.card-checkbox');
        if (checkbox) checkbox.checked = selected;
    };

    const syncRenderedSelection = (id, selected) => {
        if (!id) return;
        const escapedId = CSS.escape(id);
        document.querySelectorAll(`.card[data-bookmark-id="${escapedId}"], .list-row[data-bookmark-id="${escapedId}"]`)
            .forEach((element) => setItemSelected(element, selected));
    };

    const enterSelectMode = (initialId = '') => {
        if (!canWrite()) return;
        const state = getState();
        state.selectMode = true;
        state.selectedIds.clear();
        if (initialId) state.selectedIds.add(initialId);
        document.body.classList.add('select-mode-active');
        selectVisibleIdsCache = null;
        ZM.render.render();
        updateBatchBar();
        ZM.showToast('长按进入选择模式，点击卡片进行选择', 'info');
    };

    const exitSelectMode = () => {
        const state = getState();
        state.selectMode = false;
        state.selectedIds.clear();
        selectVisibleIdsCache = null;
        document.body.classList.remove('select-mode-active');
        const { batchBar } = getElements();
        batchBar?.classList.add('hidden');
        ZM.render.render();
    };

    const exitSelectModeIfEmpty = () => {
        const state = getState();
        if (state.selectMode && state.selectedIds.size === 0) {
            exitSelectMode();
            return true;
        }
        return false;
    };

    // ─── 长按标签删除 ─────────────────────────────────────────────────────────

    const showTagDeleteConfirm = (bookmarkId, tag) => {
        const bookmark = (ZM.state?.bookmarks || []).find((item) => String(item.id || '') === String(bookmarkId || ''));
        if (!canWrite() || bookmark?.canManage === false || bookmark?.canEdit === false) return;
        const overlay = document.createElement('div');
        overlay.dataset.dialog = 'tag-delete';
        overlay.className = 'fixed inset-0 bg-black/50 backdrop-blur-sm z-[70] flex items-center justify-center p-4';
        overlay.innerHTML = `
            <div class="modal-box w-full max-w-sm rounded-2xl p-6">
                <h3 class="text-base font-semibold mb-2">删除标签</h3>
                <p class="text-sm opacity-70 mb-5">确定从该书签移除标签「<strong>${ZM.escapeHtml(tag)}</strong>」?</p>
                <div class="flex gap-3">
                    <button type="button" data-role="cancel" class="secondary-btn flex-1 py-2 rounded-lg text-sm font-medium">取消</button>
                    <button type="button" data-role="confirm" class="primary-btn flex-1 py-2 rounded-lg text-sm font-medium" style="background:var(--color-danger,#ef4444);">删除</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);

        const close = (e) => { e.stopPropagation(); overlay.remove(); };

        overlay.querySelector('[data-role="cancel"]').addEventListener('click', close);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) close(e); });

        overlay.querySelector('[data-role="confirm"]').addEventListener('click', async (e) => {
            e.stopPropagation();
            const confirmBtn = overlay.querySelector('[data-role="confirm"]');
            confirmBtn.disabled = true;
            confirmBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
            try {
                const bookmark = (ZM.state?.bookmarks || []).find((b) => b.id === bookmarkId);
                if (!bookmark) throw new Error('书签不存在');
                const newTags = (bookmark.tags || []).filter((t) => t !== tag);
                await ZM.api.updateBookmark(bookmarkId, { tags: newTags });
                overlay.remove();
                ZM.showToast(`已移除标签「${tag}」`);
                await ZM.fetchBookmarks();
            } catch (err) {
                ZM.showToast(err.message || '删除标签失败', 'error');
                confirmBtn.disabled = false;
                confirmBtn.innerHTML = '删除';
            }
        });
    };

    // ─── 长按检测 ─────────────────────────────────────────────────────────────

    const bindLongPress = (container) => {
        if (!container || container._longPressAttached) return;
        container._longPressAttached = true;

        let pressTimer = null;
        let pressStartX = 0;
        let pressStartY = 0;
        let pressMoved = false;
        let longPressJustFired = false;

        const MOVE_THRESHOLD = 8;

        const startPress = (e) => {
            if (!canWrite()) return;
            // 长按标签 chip → 触发删除标签，不进入卡片选择模式
            const tagChip = e.target.closest('.card-tag');
            if (tagChip) {
                const tag = tagChip.dataset.tag;
                const bookmarkId = tagChip.dataset.bookmarkId;
                if (!tag || !bookmarkId) return;

                const touch = e.touches ? e.touches[0] : e;
                pressStartX = touch.clientX;
                pressStartY = touch.clientY;
                pressMoved = false;

                pressTimer = setTimeout(() => {
                    if (!pressMoved) {
                        longPressJustFired = true;
                        if (navigator.vibrate) navigator.vibrate(40);
                        showTagDeleteConfirm(bookmarkId, tag);
                    }
                    pressTimer = null;
                }, LONG_PRESS_DURATION);
                return;
            }

            const card = e.target.closest('.card, .list-row');
            if (!card) return;
            if (getState().selectMode) return;

            const touch = e.touches ? e.touches[0] : e;
            pressStartX = touch.clientX;
            pressStartY = touch.clientY;
            pressMoved = false;

            pressTimer = setTimeout(() => {
                if (!pressMoved) {
                    longPressJustFired = true;
                    if (navigator.vibrate) navigator.vibrate(40);
                    const id = card.dataset.bookmarkId || card.querySelector('.card-checkbox')?.dataset.id;
                    enterSelectMode(id);
                    if (id) {
                        syncRenderedSelection(id, true);
                    }
                }
                pressTimer = null;
            }, LONG_PRESS_DURATION);
        };

        const cancelPress = () => {
            if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
        };

        const movePress = (e) => {
            if (!pressTimer) return;
            const touch = e.touches ? e.touches[0] : e;
            const dx = Math.abs(touch.clientX - pressStartX);
            const dy = Math.abs(touch.clientY - pressStartY);
            if (dx > MOVE_THRESHOLD || dy > MOVE_THRESHOLD) {
                pressMoved = true;
                cancelPress();
            }
        };

        container.addEventListener('mousedown', startPress);
        container.addEventListener('mouseup', cancelPress);
        container.addEventListener('mouseleave', cancelPress);
        container.addEventListener('mousemove', movePress);

        container.addEventListener('touchstart', startPress, { passive: true });
        container.addEventListener('touchend', cancelPress, { passive: true });
        container.addEventListener('touchcancel', cancelPress, { passive: true });
        container.addEventListener('touchmove', movePress, { passive: true });

        container.addEventListener('click', (e) => {
            if (longPressJustFired) {
                longPressJustFired = false;
                e.preventDefault();
                e.stopPropagation();
            }
        }, true);

        container.addEventListener('contextmenu', (e) => {
            if (pressTimer || getState().selectMode) e.preventDefault();
        });
    };

    // ─── 选择模式点击处理 ─────────────────────────────────────────────────────

    const handleSelectModeClick = (e) => {
        if (!getState().selectMode) return false;

        const card = e.target.closest('.card, .list-row');
        if (card) {
            const checkbox = card.querySelector('.card-checkbox');
            const id = checkbox?.dataset.id || card.dataset.bookmarkId;
            if (!id) return true;
            const { selectedIds } = getState();
            const selected = !selectedIds.has(id);
            if (selected) selectedIds.add(id);
            else selectedIds.delete(id);
            if (exitSelectModeIfEmpty()) return true;
            updateBatchBar();
            syncRenderedSelection(id, selected);
        }
        return true;
    };

    // ─── 弹窗打开状态追踪（防止退出选择模式）────────────────────────────────

    // 检查当前是否有对话框弹窗处于打开状态
    const isAnyDialogOpen = () => {
        return !!(
            document.querySelector('[data-dialog]') ||
            !document.getElementById('modal')?.classList.contains('hidden') ||
            !document.getElementById('tagManageModal')?.classList.contains('hidden')
        );
    };

    // ─── 批量操作弹窗 ─────────────────────────────────────────────────────────

    const showBatchTagDialog = () => {
        const overlay = document.createElement('div');
        overlay.dataset.dialog = 'batch-tag';
        overlay.className = 'fixed inset-0 bg-black/50 backdrop-blur-sm z-[70] flex items-center justify-center p-4';
        overlay.innerHTML = `
            <div class="modal-box w-full max-w-sm rounded-2xl p-6">
                <h3 class="text-base font-semibold mb-4">批量添加标签</h3>
                <input type="text" id="batchTagInput" class="input-field mb-4" placeholder="输入标签，多个用逗号分隔">
                <div class="flex gap-3">
                    <button type="button" data-role="cancel" class="secondary-btn flex-1 py-2 rounded-lg text-sm font-medium">取消</button>
                    <button type="button" data-role="confirm" class="primary-btn flex-1 py-2 rounded-lg text-sm font-medium">确认</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        const input = overlay.querySelector('#batchTagInput');
        input?.focus();
        overlay.querySelector('[data-role="cancel"]')?.addEventListener('click', (e) => { e.stopPropagation(); overlay.remove(); });
        overlay.querySelector('[data-role="confirm"]')?.addEventListener('click', async (e) => {
            e.stopPropagation();
            const rawTags = (input?.value || '').split(',').map((t) => t.trim()).filter(Boolean);
            if (rawTags.length === 0) { overlay.remove(); return; }
            const confirmBtn = overlay.querySelector('[data-role="confirm"]');
            confirmBtn.disabled = true;
            confirmBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
            try {
                const result = await ZM.api.batchDelete([...getState().selectedIds], 'tag', { tags: rawTags });
                const updated = Number(result?.updated ?? 0);
                overlay.remove();
                ZM.showToast(`已为 ${updated} 个书签添加标签`);
                recordBatchOperation('批量添加标签', [...getState().selectedIds], { tags: rawTags, updated });
                exitSelectMode();
                await ZM.fetchBookmarks();
            } catch (error) {
                ZM.showToast(error.message || '批量打标签失败', 'error');
                confirmBtn.disabled = false;
                confirmBtn.innerHTML = '确认';
            }
        });
        overlay.addEventListener('click', (e) => { if (e.target === overlay) { e.stopPropagation(); overlay.remove(); } });
    };

    // ─── 批量更改分类弹窗 ──────────────────────────────────────────────────────

    const showBatchCategoryDialog = () => {
        const categories = [...new Set(
            (ZM.state?.bookmarks || []).map((b) => b.category).filter(Boolean)
        )].sort((a, b) => a.localeCompare(b, 'zh-CN'));

        const categoryOptions = categories.map((cat) =>
            `<button type="button" class="tag-filter-chip category-filter-chip" data-cat="${ZM.escapeHtml(cat)}" style="cursor:pointer;">${ZM.escapeHtml(cat)}</button>`
        ).join('');

        const overlay = document.createElement('div');
        overlay.dataset.dialog = 'batch-category';
        overlay.className = 'fixed inset-0 bg-black/50 backdrop-blur-sm z-[70] flex items-center justify-center p-4';
        overlay.innerHTML = `
            <div class="modal-box w-full max-w-sm rounded-2xl p-6">
                <h3 class="text-base font-semibold mb-4">更改分类</h3>
                ${categories.length > 0 ? `
                    <p class="text-xs opacity-50 mb-2">点击选择已有分类</p>
                    <div class="flex flex-wrap gap-1.5 mb-4" id="batchCatOptions">${categoryOptions}</div>
                ` : ''}
                <input type="text" id="batchCatInput" class="input-field mb-4" placeholder="输入分类名称（留空则设为「未分类」）">
                <div class="flex gap-3">
                    <button type="button" data-role="cancel" class="secondary-btn flex-1 py-2 rounded-lg text-sm font-medium">取消</button>
                    <button type="button" data-role="confirm" class="primary-btn flex-1 py-2 rounded-lg text-sm font-medium">确认更改</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);

        const input = overlay.querySelector('#batchCatInput');
        input?.focus();

        overlay.querySelector('#batchCatOptions')?.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-cat]');
            if (!btn) return;
            overlay.querySelectorAll('#batchCatOptions [data-cat]').forEach((b) => b.classList.remove('selected'));
            btn.classList.add('selected');
            if (input) input.value = btn.dataset.cat || '';
        });

        overlay.querySelector('[data-role="cancel"]')?.addEventListener('click', (e) => { e.stopPropagation(); overlay.remove(); });

        overlay.querySelector('[data-role="confirm"]')?.addEventListener('click', async (e) => {
            e.stopPropagation();
            const newCategory = (input?.value || '').trim() || '未分类';
            const ids = [...getState().selectedIds];
            if (ids.length === 0) { overlay.remove(); return; }

            const confirmBtn = overlay.querySelector('[data-role="confirm"]');
            confirmBtn.disabled = true;
            confirmBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';

            let successCount = 0;
            let failCount = 0;

            await Promise.all(ids.map(async (id) => {
                try {
                    const updatedBookmark = await ZM.api.updateBookmark(id, {
                        category: newCategory,
                        preserveCategory: true,
                        categorySource: 'manual'
                    });
                    const bms = ZM.state?.bookmarks;
                    if (!mergeUpdatedBookmark(updatedBookmark || { id, category: newCategory }) && bms) {
                        const idx = bms.findIndex((b) => b.id === id);
                        if (idx !== -1) bms[idx] = { ...bms[idx], category: newCategory };
                    }
                    successCount++;
                } catch (err) {
                    console.error('[batchCategory] 更新失败:', id, err);
                    failCount++;
                }
            }));

            overlay.remove();

            if (failCount > 0) {
                ZM.showToast(`已更改 ${successCount} 条书签的分类，${failCount} 条失败`, successCount > 0 ? 'info' : 'error');
            } else {
                ZM.showToast(`已更改 ${successCount} 条书签的分类`);
            }

            recordBatchOperation('批量更改分类', ids, { category: newCategory, successCount, failCount });
            exitSelectMode();
            ZM.filter.syncFilters();
            ZM.filter.renderAll();
        });

        overlay.addEventListener('click', (e) => { if (e.target === overlay) { e.stopPropagation(); overlay.remove(); } });
    };

    // ─── 批量删除标签弹窗 ─────────────────────────────────────────────────────

    const showBatchRemoveTagDialog = () => {
        const ids = [...getState().selectedIds];
        if (ids.length === 0) { ZM.showToast('请先选择书签', 'error'); return; }

        // 收集选中书签中所有出现过的标签（去重排序）
        const bookmarks = ZM.state?.bookmarks || [];
        const tagSet = new Set();
        ids.forEach((id) => {
            const bm = bookmarks.find((b) => b.id === id);
            if (bm?.tags) bm.tags.forEach((t) => tagSet.add(t));
        });
        const allTags = [...tagSet].sort((a, b) => a.localeCompare(b, 'zh-CN'));

        if (allTags.length === 0) {
            ZM.showToast('选中书签没有任何标签', 'info');
            return;
        }

        const tagChipsHtml = allTags.map((tag) =>
            `<button type="button" class="tag-filter-chip" data-removetag="${ZM.escapeHtml(tag)}">${ZM.escapeHtml(tag)}</button>`
        ).join('');

        const overlay = document.createElement('div');
        overlay.dataset.dialog = 'batch-remove-tag';
        overlay.className = 'fixed inset-0 bg-black/50 backdrop-blur-sm z-[70] flex items-center justify-center p-4';
        overlay.innerHTML = `
            <div class="modal-box w-full max-w-sm rounded-2xl p-6">
                <h3 class="text-base font-semibold mb-1">批量删除标签</h3>
                <p class="text-xs opacity-50 mb-3">点击选择要从选中书签中移除的标签（可多选）</p>
                <div class="flex flex-wrap gap-1.5 mb-4" id="removeTagOptions">${tagChipsHtml}</div>
                <div class="flex gap-3">
                    <button type="button" data-role="cancel" class="secondary-btn flex-1 py-2 rounded-lg text-sm font-medium">取消</button>
                    <button type="button" data-role="confirm" class="flex-1 py-2 rounded-lg text-sm font-medium bg-red-500 text-white hover:bg-red-600 transition-colors">删除所选标签</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);

        // 已选标签集合
        const selectedTags = new Set();

        overlay.querySelector('#removeTagOptions')?.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-removetag]');
            if (!btn) return;
            const tag = btn.dataset.removetag;
            if (selectedTags.has(tag)) {
                selectedTags.delete(tag);
                btn.classList.remove('selected');
                btn.style.background = '';
                btn.style.color = '';
            } else {
                selectedTags.add(tag);
                btn.classList.add('selected');
                btn.style.background = '#ef4444';
                btn.style.color = '#fff';
            }
        });

        overlay.querySelector('[data-role="cancel"]')?.addEventListener('click', (e) => { e.stopPropagation(); overlay.remove(); });

        overlay.querySelector('[data-role="confirm"]')?.addEventListener('click', async (e) => {
            e.stopPropagation();
            if (selectedTags.size === 0) { ZM.showToast('请先选择要删除的标签', 'error'); return; }

            const confirmBtn = overlay.querySelector('[data-role="confirm"]');
            confirmBtn.disabled = true;
            confirmBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';

            let successCount = 0;
            let failCount = 0;
            const tagsToRemove = [...selectedTags];

            for (const id of ids) {
                const bm = bookmarks.find((b) => b.id === id);
                if (!bm) continue;
                const newTags = (bm.tags || []).filter((t) => !tagsToRemove.includes(t));
                if (newTags.length === (bm.tags || []).length) continue; // 该书签无需修改
                try {
                    await ZM.api.updateBookmark(id, { tags: newTags });
                    const bms = ZM.state?.bookmarks;
                    if (bms) {
                        const idx = bms.findIndex((b) => b.id === id);
                        if (idx !== -1) bms[idx] = { ...bms[idx], tags: newTags };
                    }
                    successCount++;
                } catch (err) {
                    console.error('[batchRemoveTag] 更新失败:', id, err);
                    failCount++;
                }
            }

            overlay.remove();

            if (failCount > 0) {
                ZM.showToast(`已从 ${successCount} 个书签中移除标签，${failCount} 个失败`, successCount > 0 ? 'info' : 'error');
            } else {
                ZM.showToast(`已从 ${successCount} 个书签中移除标签`);
            }

            ZM.filter.syncFilters();
            ZM.filter.renderAll();
            recordBatchOperation('批量删除标签', ids, { tags: tagsToRemove, successCount, failCount });
            updateBatchBar();
        });

        overlay.addEventListener('click', (e) => { if (e.target === overlay) { e.stopPropagation(); overlay.remove(); } });
    };

    // ─── 批量收藏/取消收藏 ────────────────────────────────────────────────────

    const handleBatchStar = async () => {
        const ids = [...getState().selectedIds];
        if (ids.length === 0) { ZM.showToast('请先选择书签', 'error'); return; }

        // 判断大部分是否已收藏：超过一半已收藏则执行取消收藏，否则执行收藏
        const bookmarks = ZM.state?.bookmarks || [];
        const selectedBms = ids.map((id) => bookmarks.find((b) => b.id === id)).filter(Boolean);
        const starredCount = selectedBms.filter((b) => b.starred).length;
        const shouldStar = starredCount < ids.length / 2; // 少于一半已收藏 → 全部收藏

        const btn = getElements().batchStar;
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin text-xs mr-1"></i>处理中...'; }

        let successCount = 0;
        let failCount = 0;

        // 逐个更新（串行）
        for (const id of ids) {
            try {
                await ZM.api.updateBookmark(id, { starred: shouldStar });
                // 同步内存
                const bms = ZM.state?.bookmarks;
                if (bms) {
                    const idx = bms.findIndex((b) => b.id === id);
                    if (idx !== -1) bms[idx] = { ...bms[idx], starred: shouldStar };
                }
                successCount++;
            } catch (err) {
                console.error('[batchStar] 更新失败:', id, err);
                failCount++;
            }
        }

        const action = shouldStar ? '收藏' : '取消收藏';
        if (failCount > 0) {
            ZM.showToast(`已${action} ${successCount} 个书签，${failCount} 个失败`, successCount > 0 ? 'info' : 'error');
        } else {
            ZM.showToast(`已${action} ${successCount} 个书签`);
        }

        recordBatchOperation(`批量${action}`, ids, { successCount, failCount });
        // 刷新显示，保持选择模式
        ZM.filter.syncFilters();
        ZM.filter.renderAll();
        updateBatchBar();

        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="fas fa-star text-xs mr-1"></i>批量收藏';
        }
    };

    // ─── 批量刷新封面 ────────────────────────────────────────────────────────

    const handleBatchCover = async () => {
        const ids = [...getState().selectedIds];
        if (ids.length === 0) { ZM.showToast('请先选择要刷新封面的书签', 'error'); return; }
        if (!await confirmHighImpactOperation('刷新封面', ids, '任务会进入后台队列，不会立即覆盖原书签内容。')) return;

        const btn = getElements().batchCover;
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<i class="fas fa-spinner fa-spin text-xs mr-1"></i>入队中...';
        }

        try {
            const result = await ZM.api.batchRefreshCovers(ids, true);
            const queued = Number(result?.queued || 0);
            const matched = Number(result?.matched || 0);
            if (queued > 0) {
                ZM.showToast(`已加入 ${queued} 个封面刷新任务`, 'success');
            } else if (matched > 0) {
                ZM.showToast('选中书签已在封面刷新队列中', 'info');
            } else {
                ZM.showToast('未找到可刷新的选中书签', 'error');
            }
            if (typeof ZM.refreshCoverQueueProgress === 'function') {
                ZM.refreshCoverQueueProgress(result);
            }
            recordBatchOperation('批量刷新封面', ids, { queued, matched });
            exitSelectMode();
        } catch (err) {
            ZM.showToast(err.message || '批量刷新封面失败', 'error');
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = '<i class="fas fa-image text-xs mr-1"></i>刷新封面';
            }
        }
    };

    // ─── 批量 AI 重新分析 ─────────────────────────────────────────────────────

    const isUsefulAiText = (value) => {
        const text = ZM.normalizeText(value);
        if (!text) return false;
        return ![
            '解析失败',
            '网站已屏蔽自动抓取',
            '未命名页面',
            '暂无描述',
        ].includes(text) && !text.includes('无法访问该链接') && !text.includes('启用了反爬保护');
    };

    const buildAiUpdates = (data) => {
        const updates = {};
        if (isUsefulAiText(data.title)) updates.title = ZM.normalizeText(data.title);
        if (isUsefulAiText(data.description)) updates.description = ZM.normalizeText(data.description);
        if (data.category) updates.category = ZM.normalizeText(data.category);
        if (Array.isArray(data.tags) && data.tags.length > 0) {
            updates.tags = ZM.uniqueStrings(data.tags);
        }
        if (data.ogImage) updates.ogImage = ZM.normalizeText(data.ogImage);
        if (data.siteName) updates.siteName = ZM.normalizeText(data.siteName);
        if (data.publishDate) updates.publishDate = ZM.normalizeText(data.publishDate);
        return updates;
    };

    const handleBatchAi = async () => {
        const ids = [...getState().selectedIds];
        if (ids.length === 0) { ZM.showToast('请先选择书签', 'error'); return; }
        if (!await confirmHighImpactOperation('批量 AI 分析', ids, 'AI 分析可能会覆盖标题、描述、分类和标签，请确认当前选择范围。')) return;

        const btn = getElements().batchAi;
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<i class="fas fa-spinner fa-spin text-xs mr-1"></i>AI分析中...';
        }

        try {
            const result = await ZM.api.enqueueAiRecognition(ids, true);
            const taskId = result?.task?.id || '';
            const idSet = new Set(ids.map(String));
            const bookmarks = ZM.state?.bookmarks || [];
            bookmarks.forEach((bookmark, index) => {
                if (!idSet.has(String(bookmark.id))) return;
                bookmarks[index] = ZM.normalizeBookmark({
                    ...bookmark,
                    aiStatus: 'pending',
                    aiTaskId: taskId,
                    aiError: '',
                    aiUpdatedAt: new Date().toISOString()
                });
            });

            ZM.showToast(`已将 ${ids.length} 个书签加入后台 AI 队列`, 'success');
            recordBatchOperation('批量 AI 入队', ids, { taskId, queued: ids.length });
            ZM.filter.syncFilters();
            ZM.filter.renderAll();
            ZM.scheduleAiStatusSync?.({ ids, taskId, immediate: true });
            updateBatchBar();
        } catch (err) {
            console.error('[batchAi] 入队失败:', err);
            ZM.showToast(err.message || 'AI 入队失败', 'error');
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles text-xs mr-1"></i>AI分析';
            }
        }
    };

    // ─── 初始化 ───────────────────────────────────────────────────────────────

    const initSelection = () => {
        const els = getElements();

        // 退出选择按钮
        if (els.exitSelect) {
            els.exitSelect.addEventListener('click', exitSelectMode);
        }

        // 全选按钮（Toggle：全选/取消全选）
        if (els.selectAll) {
            els.selectAll.addEventListener('click', () => {
                const allVisible = getSelectVisibleIds();
                const { selectedIds } = getState();
                const allSelected = allVisible.length > 0 && allVisible.every((id) => selectedIds.has(id));
                if (allSelected) {
                    // 取消全选
                    allVisible.forEach((id) => selectedIds.delete(id));
                } else {
                    // 全选可见项
                    allVisible.forEach((id) => selectedIds.add(id));
                }
                if (exitSelectModeIfEmpty()) return;
                updateBatchBar();
                document.querySelectorAll('.card[data-bookmark-id], .list-row[data-bookmark-id]')
                    .forEach((element) => setItemSelected(element, !allSelected));
            });
        }

        // 批量删除
        if (els.batchDelete) {
            els.batchDelete.addEventListener('click', async () => {
                const count = getState().selectedIds.size;
                if (count === 0) { ZM.showToast('请先选择要删除的书签', 'error'); return; }
                const ids = [...getState().selectedIds];
                if (!await confirmHighImpactOperation('删除', ids, '此操作会移除书签数据，当前版本不提供自动撤销。')) return;
                try {
                    const result = await ZM.api.batchDelete(ids, 'delete');
                    const deleted = Number(result?.deleted ?? count);
                    const notFound = Array.isArray(result?.notFound) ? result.notFound.length : 0;
                    if (notFound > 0) {
                        ZM.showToast(`已删除 ${deleted} 个，${notFound} 个书签不存在`, deleted > 0 ? 'info' : 'error');
                    } else {
                        ZM.showToast(`已删除 ${deleted} 个书签`);
                    }
                    recordBatchOperation('批量删除书签', ids, { deleted, notFound });
                    exitSelectMode();
                    await ZM.fetchBookmarks();
                } catch (error) {
                    ZM.showToast(error.message || '批量删除失败', 'error');
                }
            });
        }

        // 批量归档（toggle：大部分未归档→全归档，大部分已归档→全取消归档）
        if (els.batchArchive) {
            els.batchArchive.addEventListener('click', async () => {
                const ids = [...getState().selectedIds];
                if (ids.length === 0) { ZM.showToast('请先选择要归档的书签', 'error'); return; }

                const bookmarks = ZM.state?.bookmarks || [];
                const selectedBms = ids.map((id) => bookmarks.find((b) => b.id === id)).filter(Boolean);
                const archivedCount = selectedBms.filter((b) => b.archived).length;
                const shouldArchive = archivedCount < ids.length / 2;

                const action = shouldArchive ? '归档' : '取消归档';
                if (!await ZM.showConfirm(`确定${action}选中的 ${ids.length} 个书签？${getSelectedPreview(ids)}\n\n操作完成后会写入本地操作日志。`)) return;

                const btn = els.batchArchive;
                if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin text-xs mr-1"></i>处理中...'; }

                let successCount = 0;
                let failCount = 0;

                for (const id of ids) {
                    try {
                        await ZM.api.updateBookmark(id, { archived: shouldArchive });
                        const bms = ZM.state?.bookmarks;
                        if (bms) {
                            const idx = bms.findIndex((b) => b.id === id);
                            if (idx !== -1) bms[idx] = { ...bms[idx], archived: shouldArchive };
                        }
                        successCount++;
                    } catch (err) {
                        console.error('[batchArchive] 更新失败:', id, err);
                        failCount++;
                    }
                }

                if (failCount > 0) {
                    ZM.showToast(`已${action} ${successCount} 个书签，${failCount} 个失败`, successCount > 0 ? 'info' : 'error');
                } else {
                    ZM.showToast(`已${action} ${successCount} 个书签`);
                }

                recordBatchOperation(`批量${action}`, ids, { successCount, failCount });
                exitSelectMode();
                await ZM.fetchBookmarks();

                if (btn) {
                    btn.disabled = false;
                    btn.innerHTML = '<i class="fas fa-archive text-xs mr-1"></i>批量归档';
                }
            });
        }

        // 批量收藏
        if (els.batchStar) {
            els.batchStar.addEventListener('click', handleBatchStar);
        }

        // 批量打标签
        if (els.batchTag) {
            els.batchTag.addEventListener('click', () => {
                if (getState().selectedIds.size === 0) { ZM.showToast('请先选择要打标签的书签', 'error'); return; }
                showBatchTagDialog();
            });
        }

        // 批量删除标签
        if (els.batchRemoveTag) {
            els.batchRemoveTag.addEventListener('click', () => {
                if (getState().selectedIds.size === 0) { ZM.showToast('请先选择书签', 'error'); return; }
                showBatchRemoveTagDialog();
            });
        }

        // 批量更改分类
        if (els.batchCategory) {
            els.batchCategory.addEventListener('click', () => {
                if (getState().selectedIds.size === 0) { ZM.showToast('请先选择要更改分类的书签', 'error'); return; }
                showBatchCategoryDialog();
            });
        }

        // 批量刷新封面
        if (els.batchCover) {
            els.batchCover.addEventListener('click', handleBatchCover);
        }

        // 批量 AI 分析
        if (els.batchAi) {
            els.batchAi.addEventListener('click', handleBatchAi);
        }

        // 点击空白区域（非卡片区域）退出选择模式
        // 修复：弹窗打开期间不退出选择模式
        document.addEventListener('click', (e) => {
            if (!getState().selectMode) return;
            // 弹窗/对话框内的点击不退出
            if (isAnyDialogOpen()) return;
            // 批量操作栏内的点击不退出
            if (e.target.closest('#batchBar')) return;
            // 卡片内的点击由 handleSelectModeClick 处理
            if (e.target.closest('.card, .list-row')) return;
            // 书签网格/列表容器之外的点击退出
            if (!e.target.closest('#bookmarkGrid') && !e.target.closest('#bookmarkList')) {
                exitSelectMode();
            }
        });
    };

    // ─── 导出 ─────────────────────────────────────────────────────────────────

    ZM.selection = {
        enterSelectMode,
        exitSelectMode,
        updateBatchBar,
        handleSelectModeClick,
        bindLongPress,
        initSelection,
        showBatchTagDialog,
        showBatchCategoryDialog,
    };

})(window.ZM);
