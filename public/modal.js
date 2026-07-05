/**
 * modal.js — ZenMark 弹窗/对话框模块
 * 包含：新增/编辑书签弹窗、标签输入管理、AI 提取、重复/删除确认对话框
 */

window.ZM = window.ZM || {};

(function (ZM) {
    'use strict';

    const PRESET_TAGS = ['AI', '前端', '后端', '设计', '灵感', '待读', '参考', '工具', '教程', '开源'];

    // 局部状态（由 init 后绑定）
    let _el = null;        // elements 引用
    let _state = null;     // 共享状态引用

    // Modal 内部私有状态
    let editingId = null;
    let modalTags = [];
    let lastExtractedUrl = '';
    let aiDebounceTimer = null;
    let aiRequestSeq = 0;
    let aiAbortController = null;
    let modalReturnFocus = null;
    let tagManageReturnFocus = null;
    let aiAnalysisScriptPromise = null;

    // ─── 工具别名（在 init 之后可用）─────────────────────────────────────────

    const normalizeText = () => ZM.normalizeText;
    const normalizeUrl = () => ZM.normalizeUrl;
    const uniqueStrings = () => ZM.uniqueStrings;
    const escapeHtml = () => ZM.escapeHtml;
    const autoFixUrl = () => ZM.autoFixUrl;
    const showToast = () => ZM.showToast;
    const requestJson = () => ZM.api.requestJson;

    const getFocusableReturnTarget = (active, containerSelector) => (
        active instanceof HTMLElement &&
        active !== document.body &&
        active !== document.documentElement &&
        !active.closest(containerSelector)
            ? active
            : null
    );

    const ensureAiAnalysisLoaded = () => {
        if (window.__zenmarkAiAnalysisLoaded) return Promise.resolve();
        if (aiAnalysisScriptPromise) return aiAnalysisScriptPromise;
        aiAnalysisScriptPromise = new Promise((resolve, reject) => {
            const existing = document.querySelector('script[data-lazy-module="ai-analysis"]');
            if (existing) {
                existing.addEventListener('load', () => resolve(), { once: true });
                existing.addEventListener('error', reject, { once: true });
                return;
            }
            const script = document.createElement('script');
            script.src = 'ai-analysis.js?v=5.0.2';
            script.dataset.lazyModule = 'ai-analysis';
            script.onload = () => {
                window.__zenmarkAiAnalysisLoaded = true;
                resolve();
            };
            script.onerror = () => reject(new Error('AI 标签分析模块加载失败'));
            document.body.appendChild(script);
        }).catch((error) => {
            aiAnalysisScriptPromise = null;
            ZM.showToast?.(error.message || 'AI 标签分析模块加载失败', 'error');
            throw error;
        });
        return aiAnalysisScriptPromise;
    };

    // ─── 提取的 meta 管理 ────────────────────────────────────────────────────

    const normalizeCoverUrl = (value) => {
        const text = ZM.normalizeText(value);
        if (!text) return '';
        if (text.startsWith('/') || text.startsWith('data:image/')) return text;
        return ZM.normalizeUrl(text);
    };

    const setExtractedMeta = (meta = {}, sourceUrl = '') => {
        lastExtractedUrl = ZM.normalizeUrl(sourceUrl);
        _el.saveBtn.dataset.ogImage = normalizeCoverUrl(meta.ogImage);
        _el.saveBtn.dataset.siteName = ZM.normalizeText(meta.siteName);
        _el.saveBtn.dataset.publishDate = ZM.normalizeText(meta.publishDate);
    };

    const clearExtractedMeta = () => {
        lastExtractedUrl = '';
        _el.saveBtn.dataset.ogImage = '';
        _el.saveBtn.dataset.siteName = '';
        _el.saveBtn.dataset.publishDate = '';
    };

    const getCurrentMeta = () => {
        const currentUrl = ZM.normalizeUrl(_el.urlInput.value);
        if (!currentUrl || currentUrl !== lastExtractedUrl) {
            return { ogImage: '', siteName: '', publishDate: '' };
        }
        return {
            ogImage: normalizeCoverUrl(_el.saveBtn.dataset.ogImage),
            siteName: ZM.normalizeText(_el.saveBtn.dataset.siteName),
            publishDate: ZM.normalizeText(_el.saveBtn.dataset.publishDate)
        };
    };

    // ─── 标签输入管理 ─────────────────────────────────────────────────────────

    const mergeSavedBookmark = (bookmark) => {
        if (!bookmark?.id || !ZM.state?.bookmarks) return false;
        const normalized = ZM.normalizeBookmark ? ZM.normalizeBookmark(bookmark) : bookmark;
        if (typeof ZM.applyBookmarkUpdates === 'function') {
            ZM.applyBookmarkUpdates(normalized, { render: false });
        }
        const index = ZM.state.bookmarks.findIndex((item) => String(item.id) === String(bookmark.id));
        if (index === -1) {
            ZM.state.bookmarks.unshift(normalized);
        } else {
            ZM.state.bookmarks[index] = ZM.normalizeBookmark
                ? ZM.normalizeBookmark({ ...ZM.state.bookmarks[index], ...bookmark })
                : { ...ZM.state.bookmarks[index], ...bookmark };
        }
        ZM.markBookmarkFacetsStale?.();
        ZM.filter?.syncFilters?.();
        ZM.filter?.renderAll?.();
        return true;
    };

    const renderTagSuggestions = () => {
        const available = PRESET_TAGS.filter((tag) => !modalTags.includes(tag));
        _el.tagSuggestions.innerHTML = available.map((tag) => (
            `<button type="button" class="tag-suggestion" data-tag="${ZM.escapeHtml(tag)}">+ ${ZM.escapeHtml(tag)}</button>`
        )).join('');
    };

    const renderModalTags = () => {
        _el.tagChips.innerHTML = modalTags.map((tag, index) => (
            `<span class="tag-chip"><span>${ZM.escapeHtml(tag)}</span><button type="button" class="remove-tag" data-idx="${index}" aria-label="删除标签">&times;</button></span>`
        )).join('');
        renderTagSuggestions();
    };

    const addModalTag = (tag) => {
        const value = ZM.normalizeText(tag);
        if (!value || modalTags.includes(value)) return;
        modalTags.push(value);
        renderModalTags();
        _el.tagInput.value = '';
    };

    const removeModalTag = (index) => {
        if (index < 0 || index >= modalTags.length) return;
        modalTags.splice(index, 1);
        renderModalTags();
    };

    // ─── AI 提取 ──────────────────────────────────────────────────────────────

    const abortAiRequest = () => {
        if (aiAbortController) { aiAbortController.abort(); aiAbortController = null; }
    };

    const setAiLoading = (loading) => {
        _el.aiBtn.disabled = loading;
        _el.aiBtn.innerHTML = loading
            ? '<i class="fas fa-spinner fa-spin"></i> 识别中'
            : '<i class="fa-solid fa-wand-magic-sparkles"></i> AI 识别';
    };

    const applyExtractedData = (data = {}, forceFill = false, sourceUrl = '') => {
        const title = ZM.normalizeText(data.title);
        const description = ZM.normalizeText(data.description);
        const category = ZM.normalizeText(data.category);
        const tags = ZM.uniqueStrings(data.tags);

        if (forceFill || !ZM.normalizeText(_el.titleInput.value)) _el.titleInput.value = title;
        if (forceFill || !ZM.normalizeText(_el.descInput.value)) _el.descInput.value = description;
        if (category && (forceFill || !ZM.normalizeText(_el.catInput.value))) _el.catInput.value = ZM.normalizeText(category);
        if (tags.length > 0 && (forceFill || modalTags.length === 0)) {
            modalTags = tags;
            renderModalTags();
        }
        setExtractedMeta({ ogImage: data.ogImage, siteName: data.siteName, publishDate: data.publishDate }, sourceUrl);
        if (data.needsReview || data.confidence === 'low') {
            ZM.showToast('AI 识别结果置信度较低，请确认后保存', 'warning');
        }
    };

    const triggerAiExtract = async (forceFill = false) => {
        const safeUrl = ZM.normalizeUrl(_el.urlInput.value);
        if (!safeUrl) {
            if (forceFill) ZM.showToast('请输入有效的 http/https 链接', 'error');
            return;
        }
        aiRequestSeq += 1;
        const requestId = aiRequestSeq;
        abortAiRequest();
        aiAbortController = new AbortController();
        setAiLoading(true);
        try {
            const result = await ZM.api.requestJson('/api/extract', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url: safeUrl }),
                signal: aiAbortController.signal
            });
            if (requestId !== aiRequestSeq) return;
            if (ZM.normalizeUrl(_el.urlInput.value) !== safeUrl) return;
            if (!result?.success) throw new Error(result?.error || 'AI 解析失败');
            applyExtractedData(result.data || {}, forceFill, safeUrl);
        } catch (error) {
            if (error.name !== 'AbortError') {
                console.error(error);
                if (forceFill) ZM.showToast(error.message || 'AI 解析异常', 'error');
            }
        } finally {
            if (requestId === aiRequestSeq) { aiAbortController = null; setAiLoading(false); }
        }
    };

    // ─── Modal 开关 ───────────────────────────────────────────────────────────

    const resetForm = () => {
        abortAiRequest();
        _el.urlInput.value = '';
        _el.titleInput.value = '';
        _el.descInput.value = '';
        _el.catInput.value = '';
        _el.tagInput.value = '';
        modalTags = [];
        clearExtractedMeta();
        renderModalTags();
    };

    const openModal = (mode = 'add', bookmark = null) => {
        const canWrite = typeof ZM.canWrite === 'function' ? ZM.canWrite() : true;
        if (!canWrite) {
            ZM.showToast?.('请先登录后再操作书签', 'warning');
            return;
        }
        if (mode === 'edit' && bookmark && (bookmark.canManage === false || bookmark.canEdit === false)) {
            ZM.showToast?.('只能编辑自己有权限的书签', 'warning');
            return;
        }
        const active = document.activeElement;
        modalReturnFocus = getFocusableReturnTarget(active, '#modal') || modalReturnFocus;
        editingId = null;
        resetForm();
        if (mode === 'edit' && bookmark) {
            editingId = bookmark.id;
            _el.urlInput.value = bookmark.url || '';
            _el.titleInput.value = bookmark.title || '';
            _el.descInput.value = bookmark.description || '';
            _el.catInput.value = ZM.normalizeText(bookmark.category || '');
            modalTags = ZM.uniqueStrings(bookmark.tags);
            renderModalTags();
            setExtractedMeta({
                ogImage: bookmark.ogImage, siteName: bookmark.siteName, publishDate: bookmark.publishDate
            }, bookmark.safeUrl || bookmark.url);
            _el.modalTitle.textContent = '编辑书签';
            _el.saveBtn.innerHTML = '保存修改';
        } else {
            _el.modalTitle.textContent = '新增书签';
            _el.saveBtn.innerHTML = '保存至书签库';
        }
        _el.modal.classList.remove('hidden');
        _el.urlInput.focus();
    };

    const closeModal = () => {
        _el.modal.classList.add('hidden');
        editingId = null;
        resetForm();
        _el.saveBtn.innerHTML = '保存至书签库';
        const target = modalReturnFocus;
        modalReturnFocus = null;
        if (target && target.isConnected) {
            requestAnimationFrame(() => target.focus({ preventScroll: true }));
        }
    };

    // ─── 重复书签对话框 ───────────────────────────────────────────────────────

    const showDuplicateDialog = (errData = {}, payload) => {
        const overlay = document.createElement('div');
        const existingTitle = ZM.normalizeText(errData.existingTitle) || '未命名';
        overlay.dataset.dialog = 'duplicate';
        overlay.className = 'fixed inset-0 bg-black/50 backdrop-blur-sm z-[75] flex items-center justify-center p-4';
        overlay.innerHTML = `
            <div class="modal-box w-full max-w-sm rounded-2xl p-6 text-center">
                <div class="mb-4"><i class="fas fa-copy text-2xl text-amber-400"></i></div>
                <h3 class="text-base font-semibold mb-2">书签已存在</h3>
                <p class="card-desc text-sm mb-1">URL 已保存为「${ZM.escapeHtml(existingTitle)}」</p>
                <p class="card-desc text-sm mb-5">是否覆盖更新？</p>
                <div class="flex gap-3">
                    <button type="button" data-role="cancel" class="secondary-btn flex-1 py-2 rounded-lg text-sm font-medium transition-colors">取消</button>
                    <button type="button" data-role="confirm" class="flex-1 py-2 rounded-lg text-sm font-medium bg-amber-500 text-white hover:bg-amber-600 transition-colors">覆盖更新</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        ZM.attachDialogFocusReturn?.(overlay, '[data-role="cancel"]');
        overlay.querySelector('[data-role="cancel"]')?.addEventListener('click', () => overlay.remove());
        overlay.querySelector('[data-role="confirm"]')?.addEventListener('click', async () => {
            const confirmBtn = overlay.querySelector('[data-role="confirm"]');
            confirmBtn.disabled = true;
            confirmBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
            try {
                await ZM.api.requestJson('/api/bookmarks', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ ...payload, forceUpdate: true })
                });
                overlay.remove();
                ZM.showToast('书签已覆盖更新');
                closeModal();
                await ZM.fetchBookmarks();
            } catch (error) {
                console.error(error);
                ZM.showToast(error.message || '更新失败', 'error');
                confirmBtn.disabled = false;
                confirmBtn.innerHTML = '覆盖更新';
            }
        });
        overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    };

    // ─── 删除确认对话框 ───────────────────────────────────────────────────────

    const showDeleteDialog = (bookmark) => {
        if (!bookmark?.id) return;
        const overlay = document.createElement('div');
        overlay.dataset.dialog = 'delete';
        overlay.className = 'fixed inset-0 bg-black/50 backdrop-blur-sm z-[70] flex items-center justify-center p-4';
        overlay.innerHTML = `
            <div class="modal-box w-full max-w-sm rounded-2xl p-6 text-center">
                <div class="mb-4"><i class="fas fa-trash-can text-2xl text-red-400"></i></div>
                <h3 class="text-base font-semibold mb-2">确认删除</h3>
                <p class="card-desc text-sm mb-5">确定要删除「${ZM.escapeHtml(bookmark.title)}」吗？此操作不可撤销。</p>
                <div class="flex gap-3">
                    <button type="button" data-role="cancel" class="secondary-btn flex-1 py-2 rounded-lg text-sm font-medium transition-colors">取消</button>
                    <button type="button" data-role="confirm" class="flex-1 py-2 rounded-lg text-sm font-medium bg-red-500 text-white hover:bg-red-600 transition-colors">删除</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        ZM.attachDialogFocusReturn?.(overlay, '[data-role="cancel"]');
        overlay.querySelector('[data-role="cancel"]')?.addEventListener('click', () => overlay.remove());
        overlay.querySelector('[data-role="confirm"]')?.addEventListener('click', async () => {
            const confirmBtn = overlay.querySelector('[data-role="confirm"]');
            confirmBtn.disabled = true;
            confirmBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
            try {
                await ZM.api.requestJson(`/api/bookmarks/${encodeURIComponent(bookmark.id)}`, { method: 'DELETE' });
                overlay.remove();
                ZM.showToast('书签已删除');
                if (ZM.removeBookmarksFromLoadedState?.(bookmark.id) === undefined) {
                    _state.bookmarks = _state.bookmarks.filter((b) => b.id !== bookmark.id);
                }
                ZM.filter.syncFilters();
                ZM.filter.renderAll();
            } catch (error) {
                console.error(error);
                ZM.showToast(error.message || '删除失败', 'error');
                confirmBtn.disabled = false;
                confirmBtn.innerHTML = '删除';
            }
        });
        overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    };

    // ─── 标签管理弹窗 ─────────────────────────────────────────────────────────

    let synonymData = {};

    const renderSynonymList = (grouped) => {
        if (!_el.synonymList) return;
        const entries = Object.entries(grouped);
        if (entries.length === 0) {
            _el.synonymList.innerHTML = '<div class="text-center py-8 opacity-40">暂无同义词规则</div>';
            return;
        }
        _el.synonymList.innerHTML = entries.map(([standard, tags]) => `
            <div class="flex items-center justify-between gap-3 py-2 border-b border-black/5 dark:border-white/5">
                <div class="flex items-center gap-2 flex-wrap flex-1">
                    <span class="font-medium text-sm">${ZM.escapeHtml(standard)}</span>
                    <span class="opacity-40 text-xs">←</span>
                    ${tags.map(tag => `<span class="cat-badge text-xs">${ZM.escapeHtml(tag)}</span>`).join('')}
                </div>
                <div class="flex gap-1">
                    ${tags.map(tag => `<button type="button" class="action-btn hover:!text-red-400 text-xs" data-action="delete-synonym" data-tag="${ZM.escapeHtml(tag)}" title="删除 ${ZM.escapeHtml(tag)}">×</button>`).join('')}
                </div>
            </div>`).join('');

        _el.synonymList.querySelectorAll('[data-action="delete-synonym"]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const tag = btn.dataset.tag;
                try {
                    const result = await ZM.api.requestJson(`/api/synonyms/${encodeURIComponent(tag)}`, { method: 'DELETE' });
                    if (result?.success) {
                        synonymData = result.synonyms;
                        const newGrouped = {};
                        for (const [t, s] of Object.entries(result.synonyms)) {
                            if (!newGrouped[s]) newGrouped[s] = [];
                            newGrouped[s].push(t);
                        }
                        renderSynonymList(newGrouped);
                        ZM.showToast(`已删除：${tag}`);
                    }
                } catch (err) {
                    ZM.showToast('删除失败', 'error');
                }
            });
        });
    };

    const openTagManageModal = async () => {
        if (!_el.tagManageModal) return;
        const active = document.activeElement;
        tagManageReturnFocus = getFocusableReturnTarget(active, '#tagManageModal') || tagManageReturnFocus;
        _el.tagManageModal.classList.remove('hidden');
        ensureAiAnalysisLoaded();
        try {
            const result = await ZM.api.requestJson('/api/synonyms');
            synonymData = result?.synonyms || result || {};
            const grouped = {};
            for (const [tag, standard] of Object.entries(synonymData)) {
                if (!grouped[standard]) grouped[standard] = [];
                grouped[standard].push(tag);
            }
            renderSynonymList(grouped);
        } catch (err) {
            if (_el.synonymList) {
                _el.synonymList.innerHTML = '<div class="text-center py-8 opacity-40">加载失败</div>';
            }
        }
    };

    const closeTagManageModal = () => {
        if (!_el.tagManageModal) return;
        _el.tagManageModal.classList.add('hidden');
        const target = tagManageReturnFocus;
        tagManageReturnFocus = null;
        if (target && target.isConnected) {
            requestAnimationFrame(() => target.focus({ preventScroll: true }));
        }
    };

    const addSynonym = async () => {
        const from = ZM.normalizeText(_el.tagFromInput?.value || '');
        const to = ZM.normalizeText(_el.tagToInput?.value || '');
        if (!from || !to) { ZM.showToast('请填写两个标签', 'error'); return; }
        if (from === to) { ZM.showToast('两个标签不能相同', 'error'); return; }
        try {
            const result = await ZM.api.requestJson('/api/synonyms', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ tag: from, standard: to })
            });
            if (result?.success) {
                synonymData = result.synonyms;
                const grouped = {};
                for (const [tag, standard] of Object.entries(result.synonyms)) {
                    if (!grouped[standard]) grouped[standard] = [];
                    grouped[standard].push(tag);
                }
                renderSynonymList(grouped);
                _el.tagFromInput.value = '';
                _el.tagToInput.value = '';
                ZM.showToast(`已添加：${from} → ${to}`);
            } else {
                ZM.showToast(result?.error || '添加失败', 'error');
            }
        } catch (error) {
            ZM.showToast('添加失败', 'error');
        }
    };

    const applySynonymsToBookmarks = async () => {
        if (!await ZM.showConfirm('确定将同义词规则应用到所有现有书签？\n\n这会按当前规则重写所有书签的标签，操作不可撤销。')) {
            return;
        }
        try {
            const result = await ZM.api.requestJson('/api/synonyms/apply', { method: 'POST' });
            if (result?.success) {
                ZM.showToast(result.message || `已合并 ${result.changedCount} 个书签的标签`);
                if (result.changedCount > 0) ZM.fetchBookmarks();
            } else {
                ZM.showToast(result?.error || '应用失败', 'error');
            }
        } catch (error) {
            ZM.showToast('应用失败', 'error');
        }
    };

    // ─── 保存书签 ─────────────────────────────────────────────────────────────

    const handleSave = async () => {
        const safeUrl = ZM.normalizeUrl(ZM.autoFixUrl(_el.urlInput.value));
        if (!safeUrl) { ZM.showToast('请输入有效的 http/https 链接', 'error'); return; }
        const title = ZM.normalizeText(_el.titleInput.value) || safeUrl;
        const description = ZM.normalizeText(_el.descInput.value);
        const rawCategory = ZM.normalizeText(_el.catInput.value);
        const category = rawCategory || '未分类';
        const preserveManualCategory = !!editingId || !!rawCategory;
        const categoryPatch = preserveManualCategory
            ? { preserveCategory: true, categorySource: 'manual' }
            : {};
        const tags = ZM.uniqueStrings(modalTags);
        const { ogImage, siteName, publishDate } = getCurrentMeta();
        const queueAi = !editingId && safeUrl !== ZM.normalizeUrl(lastExtractedUrl);

        _el.saveBtn.disabled = true;
        _el.saveBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';

        try {
            if (editingId) {
                const payload = { url: safeUrl, title, description, category, tags, ...categoryPatch };
                if (ogImage) payload.ogImage = ogImage;
                if (siteName) payload.siteName = siteName;
                if (publishDate) payload.publishDate = publishDate;
                const updatedBookmark = await ZM.api.requestJson(`/api/bookmarks/${encodeURIComponent(editingId)}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                mergeSavedBookmark(updatedBookmark || { id: editingId, ...payload });
                ZM.showToast('书签已更新');
            } else {
                const result = await ZM.api.requestJson('/api/bookmarks', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        url: safeUrl,
                        title,
                        description,
                        category,
                        tags,
                        ogImage,
                        siteName,
                        publishDate,
                        queueAi,
                        aiStatus: queueAi ? 'pending' : '',
                        ...categoryPatch
                    })
                });
                if (result?.id) {
                    ZM.showToast(queueAi ? '书签已保存，AI 将在后台识别' : '书签已保存');
                    mergeSavedBookmark(result);
                    ZM.invalidateDesktopBookmarks?.();
                    closeModal();
                    await ZM.fetchBookmarks();
                    if (ZM.theme?.currentView === 'desktop') {
                        await ZM.ensureDesktopBookmarksLoaded?.({ force: true });
                    }
                    ZM.refreshCoverQueueProgress?.();
                    return;
                }
            }
            closeModal();
        } catch (error) {
            if (error.status === 409 && error.data) {
                showDuplicateDialog(error.data, { url: safeUrl, title, description, category, tags, ogImage, siteName, publishDate, ...categoryPatch });
            } else {
                ZM.showToast(error.message || '保存失败', 'error');
            }
        } finally {
            _el.saveBtn.disabled = false;
            _el.saveBtn.innerHTML = editingId ? '保存修改' : '保存至书签库';
        }
    };

    // ─── 初始化 ───────────────────────────────────────────────────────────────

    const initModal = (elements, state) => {
        _el = elements;
        _state = state;

        // Modal open/close
        _el.openModalBtn.addEventListener('click', () => {
            modalReturnFocus = _el.openModalBtn;
            openModal('add');
        });
        _el.closeModalBtn.addEventListener('click', closeModal);
        _el.modal.addEventListener('click', (e) => { if (e.target === _el.modal) closeModal(); });

        // AI 按钮
        _el.aiBtn.addEventListener('click', () => triggerAiExtract(true));

        // URL 输入框：粘贴/输入后自动触发 AI 提取
        _el.urlInput.addEventListener('input', () => {
            const url = ZM.normalizeUrl(_el.urlInput.value);
            if (!url || url === ZM.normalizeUrl(lastExtractedUrl)) return;
            if (aiDebounceTimer) clearTimeout(aiDebounceTimer);
            aiDebounceTimer = setTimeout(() => triggerAiExtract(false), 800);
        });
        _el.urlInput.addEventListener('paste', () => {
            setTimeout(() => {
                const url = ZM.normalizeUrl(_el.urlInput.value);
                if (url) triggerAiExtract(false);
            }, 100);
        });

        // 保存按钮
        _el.saveBtn.addEventListener('click', handleSave);

        // 标签输入
        _el.tagInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ',') {
                e.preventDefault();
                const val = ZM.normalizeText(_el.tagInput.value);
                if (val) addModalTag(val);
            } else if (e.key === 'Backspace' && !_el.tagInput.value && modalTags.length > 0) {
                removeModalTag(modalTags.length - 1);
            }
        });
        _el.tagChips.addEventListener('click', (e) => {
            const btn = e.target.closest('.remove-tag');
            if (btn) removeModalTag(Number(btn.dataset.idx));
        });
        _el.tagSuggestions.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-tag]');
            if (btn) addModalTag(btn.dataset.tag);
        });
        _el.tagInputContainer.addEventListener('click', () => _el.tagInput.focus());

        // 标签管理弹窗
        if (_el.tagManageBtn) _el.tagManageBtn.addEventListener('click', () => {
            tagManageReturnFocus = _el.tagManageBtn;
            openTagManageModal();
        });
        if (_el.closeTagManage) _el.closeTagManage.addEventListener('click', closeTagManageModal);
        if (_el.tagManageModal) {
            _el.tagManageModal.addEventListener('click', (e) => {
                if (e.target === _el.tagManageModal) closeTagManageModal();
            });
        }
        if (_el.addSynonymBtn) _el.addSynonymBtn.addEventListener('click', addSynonym);
        if (_el.tagFromInput) {
            _el.tagFromInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') _el.tagToInput?.focus();
            });
        }
        if (_el.tagToInput) {
            _el.tagToInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') addSynonym();
            });
        }
        if (_el.applySynonymsBtn) _el.applySynonymsBtn.addEventListener('click', applySynonymsToBookmarks);

        renderModalTags();
    };

    // ─── 公开 API ─────────────────────────────────────────────────────────────

    ZM.modal = {
        initModal,
        openModal,
        closeModal,
        showDeleteDialog,
        showDuplicateDialog,
        get synonymData() { return synonymData; }
    };

})(window.ZM);
