/**
 * shortcuts.js — ZenMark 快捷键与响应式布局模块
 * 包含：键盘快捷键绑定、响应式元素显示控制
 */

window.ZM = window.ZM || {};

(function (ZM) {
    'use strict';

    // ─── 响应式显示控制 ───────────────────────────────────────────────────────

    const handleResponsive = () => {
        const sm = 640;
        const md = 768;
        const isMobile = window.innerWidth < sm;
        const isTablet = window.innerWidth >= sm && window.innerWidth < md;
        document.querySelectorAll('[data-responsive]').forEach(el => {
            const bp = el.dataset.responsive;
            if (bp === 'sm') el.style.display = isMobile ? 'none' : '';
            else if (bp === 'md') el.style.display = isMobile || isTablet ? 'none' : '';
            else if (bp === 'mobile') el.style.display = isMobile ? '' : 'none';
            else if (bp === 'desktop') el.style.display = isMobile ? 'none' : '';
        });
    };

    // ─── 键盘快捷键 ───────────────────────────────────────────────────────────

    const showShortcutHelp = () => {
        const existing = document.querySelector('[data-dialog="shortcut-help"]');
        if (existing) { existing.remove(); return; }
        const overlay = document.createElement('div');
        overlay.dataset.dialog = 'shortcut-help';
        overlay.className = 'fixed inset-0 bg-black/50 dark:bg-black/70 backdrop-blur-sm z-[75] flex items-center justify-center p-4';
        overlay.innerHTML = `
            <div class="modal-box w-full max-w-sm rounded-2xl p-6">
                <div class="flex items-center justify-between mb-5">
                    <h3 class="text-base font-semibold">快捷键</h3>
                    <button type="button" data-role="close" class="action-btn opacity-60 hover:opacity-100" aria-label="关闭快捷键帮助"><i class="fas fa-times text-sm"></i></button>
                </div>
                <div class="shortcut-help-grid text-sm">
                    <span class="shortcut-key">N</span><span>新增书签</span>
                    <span class="shortcut-key">/</span><span>聚焦搜索</span>
                    <span class="shortcut-key">E</span><span>编辑唯一筛选结果</span>
                    <span class="shortcut-key">Esc</span><span>关闭弹窗或退出选择模式</span>
                    <span class="shortcut-key">?</span><span>打开或关闭快捷键帮助</span>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        ZM.attachDialogFocusReturn?.(overlay, '[data-role="close"]');
        overlay.querySelector('[data-role="close"]')?.addEventListener('click', () => overlay.remove());
        overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    };

    const initShortcuts = (elements) => {
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                // 关闭全屏封面预览
                const lightbox = document.getElementById('coverLightbox');
                if (lightbox && !lightbox.classList.contains('hidden')) {
                    lightbox.classList.add('hidden');
                    lightbox.classList.remove('flex');
                    return;
                }
                // 关闭各类对话框
                const dialogNames = ['shortcut-help', 'jump-confirm', 'duplicate', 'delete', 'batch-tag', 'batch-category'];
                for (const name of dialogNames) {
                    const el = document.querySelector(`[data-dialog="${name}"]`);
                    if (el) { el.remove(); return; }
                }
                if (!elements.modal.classList.contains('hidden')) {
                    ZM.modal.closeModal();
                    return;
                }
                if (ZM.state.selectMode) {
                    ZM.selection.exitSelectMode();
                    return;
                }
                return;
            }

            const target = e.target instanceof Element ? e.target : document.activeElement;
            const active = document.activeElement instanceof Element ? document.activeElement : null;
            const isEditingTarget = (el) => Boolean(el?.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"]'));
            const isEditing = e.isComposing || isEditingTarget(target) || isEditingTarget(active);

            if (!isEditing) {
                if (e.key === '?' || (e.key === '/' && e.shiftKey)) {
                    e.preventDefault();
                    showShortcutHelp();
                    return;
                }
                if (e.key === 'n' || e.key === 'N') {
                    e.preventDefault();
                    ZM.modal.openModal('add');
                    return;
                }
                if (e.key === '/') {
                    e.preventDefault();
                    const desktopSearch = document.body.classList.contains('desktop-view-active')
                        ? document.getElementById('desktopSearchInput')
                        : null;
                    const targetSearch = desktopSearch || elements.searchInput;
                    targetSearch?.focus();
                    targetSearch?.select?.();
                    return;
                }
                if (e.key === 'e' || e.key === 'E') {
                    const filtered = ZM.filter.getSortedFiltered();
                    if (filtered.length === 1) {
                        e.preventDefault();
                        ZM.modal.openModal('edit', filtered[0]);
                    }
                    return;
                }
            }
        });
    };

    // ─── 公开 API ─────────────────────────────────────────────────────────────

    ZM.shortcuts = {
        initShortcuts,
        handleResponsive,
        showShortcutHelp
    };

})(window.ZM);
