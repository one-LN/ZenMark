document.addEventListener('DOMContentLoaded', () => {
    // ── 共享状态对象（模块通过 ZM.state 访问）────────────────────────────────
    const state = {
        bookmarks: [],
        currentCategory: '全部',
        selectedTags: new Set(),
        currentDomain: '',
        currentSort: 'recent',
        currentStatus: '',   // '' = 全部；'active' / 'dead' / 'unknown'
        selectMode: false,
        selectedIds: new Set(),
        filterExpanded: localStorage.getItem('zenmark-filter-expanded') === '1',
        bookmarkTotal: 0,
        pagination: {
            pageSize: 45,
            nextCursor: null,
            hasMore: true,
            loading: false,
            loadedAll: false,
            query: {},
        },
        desktopAll: {
            items: [],
            total: 0,
            loading: false,
            queryKey: '',
            promise: null,
        },
        facets: {
            categories: [],
            tags: [],
            domains: [],
            total: 0,
            loaded: false,
            loading: false,
            promise: null,
        },
        auth: {
            loaded: false,
            mode: 'open',
            authenticated: false,
            familyAuthenticated: false,
            writeRequiresAuth: true,
            readRequiresAuth: false,
            setupRequired: false,
            role: '',
        },
    };

    const byId = (id) => document.getElementById(id);
    const lazyScriptPromises = new Map();

    const loadScriptOnce = (src, key = src) => {
        if (lazyScriptPromises.has(key)) return lazyScriptPromises.get(key);
        const promise = new Promise((resolve, reject) => {
            const existing = document.querySelector(`script[data-lazy-module="${CSS.escape(key)}"]`);
            if (existing) {
                existing.addEventListener('load', resolve, { once: true });
                existing.addEventListener('error', reject, { once: true });
                return;
            }
            const script = document.createElement('script');
            script.src = src;
            script.dataset.lazyModule = key;
            script.onload = resolve;
            script.onerror = () => reject(new Error(`模块加载失败：${src}`));
            document.body.appendChild(script);
        }).catch((error) => {
            lazyScriptPromises.delete(key);
            throw error;
        });
        lazyScriptPromises.set(key, promise);
        return promise;
    };

    const initSelectionModule = () => loadScriptOnce('selection.js?v=5.1.5', 'selection')
        .then(() => {
            ZM.selection?.initSelection?.();
            ZM.render?.renderVirtualWindow?.();
        })
        .catch((error) => {
            console.warn('[Lazy Module] selection failed:', error.message);
        });

    const elements = {
        grid: byId('bookmarkGrid'),
        list: byId('bookmarkList'),
        desktop: byId('bookmarkDesktop'),
        searchInput: byId('searchInput'),
        modal: byId('modal'),
        modalTitle: byId('modalTitle'),
        urlInput: byId('urlInput'),
        titleInput: byId('titleInput'),
        descInput: byId('descInput'),
        catInput: byId('catInput'),
        aiBtn: byId('aiBtn'),
        saveBtn: byId('saveBtn'),
        empty: byId('emptyState'),
        tagFilterBar: byId('tagFilterBar'),
        importBtn: byId('importBtn'),
        importFile: byId('importFile'),
        checkLinksBtn: byId('checkLinksBtn'),
        duplicateLinksBtn: byId('duplicateLinksBtn'),
        healthCenterBtn: byId('healthCenterBtn'),
        tagInput: byId('tagInput'),
        tagChips: byId('tagChips'),
        tagSuggestions: byId('tagSuggestions'),
        tagInputContainer: byId('tagInputContainer'),
        themeSwitcher: byId('themeSwitcher'),
        openModalBtn: byId('openModal'),
        pageJumpControls: byId('pageJumpControls'),
        scrollTopBtn: byId('scrollTopBtn'),
        scrollBottomBtn: byId('scrollBottomBtn'),
        closeModalBtn: byId('closeModal'),
        viewToggle: byId('viewToggle'),
        sortBar: byId('sortBar'),
        domainFilter: byId('domainFilter'),
        batchBar: byId('batchBar'),
        selectAll: byId('selectAll'),
        selectAllText: byId('selectAllText'),
        batchDelete: byId('batchDelete'),
        batchArchive: byId('batchArchive'),
        batchStar: byId('batchStar'),
        batchTag: byId('batchTag'),
        batchRemoveTag: byId('batchRemoveTag'),
        batchCategory: byId('batchCategory'),
        batchCover: byId('batchCover'),
        batchAi: byId('batchAi'),
        exitSelect: byId('exitSelect'),
        selectedCount: byId('selectedCount'),
        emptyImport: byId('emptyImport'),
        emptyAdd: byId('emptyAdd'),
        emptySample: byId('emptySample'),
        tagManageBtn: byId('tagManageBtn'),
        tagManageModal: byId('tagManageModal'),
        closeTagManage: byId('closeTagManage'),
        tagFromInput: byId('tagFromInput'),
        tagToInput: byId('tagToInput'),
        addSynonymBtn: byId('addSynonymBtn'),
        applySynonymsBtn: byId('applySynonymsBtn'),
        synonymList: byId('synonymList'),
        // 筛选面板（可折叠）
        bookmarkCount: byId('bookmarkCount'),
        categorySelect: byId('categorySelect'),
        filterSummary: byId('filterSummary'),
        filterContent: byId('filterContent'),
        filterToggleBtn: byId('filterToggleBtn'),
        filterToggleText: byId('filterToggleText'),
        filterToggleIcon: byId('filterToggleIcon'),
        filterSummaryText: byId('filterSummaryText')
    };

    const requiredElementKeys = [
        'grid', 'list', 'desktop', 'searchInput', 'modal', 'modalTitle',
        'urlInput', 'titleInput', 'descInput', 'catInput',
        'aiBtn', 'saveBtn', 'empty', 'tagFilterBar',
        'importBtn', 'importFile', 'checkLinksBtn',
        'tagInput', 'tagChips', 'tagSuggestions', 'tagInputContainer',
        'openModalBtn', 'closeModalBtn'
    ];

    const missingKeys = requiredElementKeys.filter((key) => !elements[key]);
    if (missingKeys.length > 0) {
        console.error('缺少必要 DOM 节点:', missingKeys);
        return;
    }

    // ── 挂载共享状态到全局命名空间（供各模块访问）──────────────────────────────
    window.ZM = window.ZM || {};
    ZM.state = state;
    ZM.elements = elements;

    const canWrite = () => {
        const auth = state.auth || {};
        if (!auth.loaded) return false;
        return !auth.writeRequiresAuth || auth.familyAuthenticated || auth.authenticated;
    };

    const setPermissionHidden = (target, hidden) => {
        if (!target) return;
        target.classList.toggle('hidden', hidden);
        target.toggleAttribute('hidden', hidden);
        if ('disabled' in target) target.disabled = hidden;
    };

    const getPermissionControlledElements = () => [
        elements.openModalBtn,
        elements.importBtn,
        elements.checkLinksBtn,
        elements.tagManageBtn,
        elements.emptyImport,
        elements.emptyAdd,
        elements.emptySample,
        elements.batchDelete,
        elements.batchArchive,
        elements.batchStar,
        elements.batchTag,
        elements.batchRemoveTag,
        elements.batchCategory,
        elements.batchCover,
        elements.batchAi,
        byId('checkLinksBtnMobile'),
        byId('tagManageBtnMobile'),
        byId('importBtnMobile'),
        ...document.querySelectorAll('[data-open-whitelist]'),
        ...document.querySelectorAll('button[title="导出书签"], button[title="瀵煎嚭涔︾"]'),
    ].filter(Boolean);

    const applyPermissionUi = () => {
        const locked = !canWrite();
        getPermissionControlledElements().forEach((element) => setPermissionHidden(element, locked));
        if (elements.importFile) elements.importFile.disabled = locked;
        const importFileMobile = byId('importFileMobile');
        if (importFileMobile) importFileMobile.disabled = locked;
        document.body.classList.toggle('auth-readonly', locked);
        if (locked && state.selectMode) {
            state.selectMode = false;
            state.selectedIds.clear();
            document.body.classList.remove('select-mode-active');
        }
        if (locked) elements.batchBar?.classList.add('hidden');
        ZM.render?.renderVirtualWindow?.();
    };

    const updateAuthState = (result = {}) => {
        const family = result.family || {};
        state.auth = {
            ...state.auth,
            loaded: true,
            mode: result.mode || state.auth.mode || 'open',
            authenticated: Boolean(result.authenticated),
            familyAuthenticated: Boolean(result.familyAuthenticated || family.authenticated),
            writeRequiresAuth: result.writeRequiresAuth !== false,
            readRequiresAuth: Boolean(result.readRequiresAuth),
            setupRequired: Boolean(result.setupRequired || family.setupRequired),
            role: family.role || result.role || '',
        };
        applyPermissionUi();
        return state.auth;
    };

    const refreshAuthState = async (options = {}) => {
        try {
            const result = await ZM.api.getAuthStatus();
            updateAuthState(result || {});
        } catch (error) {
            console.warn('[Auth] Failed to load auth status:', error.message);
            state.auth = { ...state.auth, loaded: true };
            applyPermissionUi();
        }
        if (options.render !== false) ZM.filter?.renderAll?.();
        return state.auth;
    };

    ZM.canWrite = canWrite;
    ZM.applyPermissionUi = applyPermissionUi;
    ZM.refreshAuthState = refreshAuthState;

    const removeBookmarksFromLoadedState = (ids) => {
        const idList = (Array.isArray(ids) ? ids : [ids])
            .map((id) => String(id || '').trim())
            .filter(Boolean);
        if (idList.length === 0) return 0;
        const idSet = new Set(idList);
        const beforeLoaded = state.bookmarks.length;
        state.bookmarks = state.bookmarks.filter((bookmark) => !idSet.has(String(bookmark.id || '')));
        if (Array.isArray(state.desktopAll.items) && state.desktopAll.items.length > 0) {
            const beforeDesktop = state.desktopAll.items.length;
            state.desktopAll.items = state.desktopAll.items.filter((bookmark) => !idSet.has(String(bookmark.id || '')));
            const removedDesktop = beforeDesktop - state.desktopAll.items.length;
            if (removedDesktop > 0) {
                state.desktopAll.total = Math.max(state.desktopAll.items.length, (Number(state.desktopAll.total) || beforeDesktop) - removedDesktop);
            }
        }
        const removedLoaded = beforeLoaded - state.bookmarks.length;
        if (removedLoaded > 0) {
            const currentTotal = Number(state.bookmarkTotal) || beforeLoaded;
            state.bookmarkTotal = Math.max(state.bookmarks.length, currentTotal - removedLoaded);
            if (state.pagination?.loadedAll) {
                state.bookmarkTotal = state.bookmarks.length;
            }
        }
        return removedLoaded;
    };

    const SORT_MODE_STORAGE_KEY = 'zenmark-sort-mode';
    const SORT_MODE_VALUES = new Set(['recent', 'starred', 'status-active', 'status-dead', 'status-unknown']);
    const normalizeSortMode = (sort) => SORT_MODE_VALUES.has(String(sort || '')) ? String(sort) : 'recent';
    const persistSortState = (sort) => {
        const nextSort = normalizeSortMode(sort);
        try { localStorage.setItem(SORT_MODE_STORAGE_KEY, nextSort); } catch {}
        return nextSort;
    };
    const loadPersistedSortState = () => {
        let savedSort = '';
        try { savedSort = localStorage.getItem(SORT_MODE_STORAGE_KEY) || ''; } catch {}
        state.currentSort = normalizeSortMode(savedSort);
        state.currentStatus = state.currentSort.startsWith('status-')
            ? state.currentSort.replace('status-', '')
            : '';
        const sortSelect = byId('sortSelect');
        if (sortSelect) sortSelect.value = state.currentSort;
    };

    loadPersistedSortState();
    ZM.persistSortState = persistSortState;
    ZM.removeBookmarksFromLoadedState = removeBookmarksFromLoadedState;
    let bookmarkListStale = false;
    const getActiveBookmarkSource = () => (
        ZM.theme?.currentView === 'desktop' && Array.isArray(state.desktopAll.items) && state.desktopAll.items.length > 0
            ? state.desktopAll.items
            : state.bookmarks
    );
    const getActiveBookmarkTotal = () => (
        ZM.theme?.currentView === 'desktop' && Array.isArray(state.desktopAll.items) && state.desktopAll.items.length > 0
            ? (Number(state.desktopAll.total) || state.desktopAll.items.length)
            : (Number(state.bookmarkTotal) || state.bookmarks.length)
    );
    const normalizeFacetItems = (items = []) => (Array.isArray(items) ? items : [])
        .map((item) => {
            if (typeof item === 'string') return { name: item, count: 0 };
            return {
                name: String(item?.name || '').trim(),
                count: Number(item?.count) || 0,
            };
        })
        .filter((item) => item.name);
    const getBookmarkFacets = () => state.facets.loaded ? state.facets : null;
    const loadBookmarkFacets = async (options = {}) => {
        const force = options?.force === true;
        if (!force && state.facets.loaded) return state.facets;
        if (state.facets.loading) return state.facets.promise || state.facets;

        state.facets.loading = true;
        state.facets.promise = (async () => {
            try {
                const result = await ZM.api.getBookmarkFacets();
                const facets = result?.facets || result || {};
                state.facets.categories = normalizeFacetItems(facets.categories);
                state.facets.tags = normalizeFacetItems(facets.tags);
                state.facets.domains = normalizeFacetItems(facets.domains);
                state.facets.total = Number(facets.total) || state.facets.total || 0;
                state.facets.loaded = true;
                ZM.filter?.syncFilters?.();
                ZM.filter?.renderAll?.();
                return state.facets;
            } catch (error) {
                console.warn('[Bookmarks] Failed to load bookmark facets:', error.message);
                return state.facets;
            } finally {
                state.facets.loading = false;
                state.facets.promise = null;
            }
        })();
        return state.facets.promise;
    };
    const markBookmarkFacetsStale = () => {
        state.facets.loaded = false;
    };
    const findLoadedBookmark = (id) => {
        const key = String(id || '');
        return state.bookmarks.find((item) => String(item.id || '') === key) ||
            state.desktopAll.items.find((item) => String(item.id || '') === key) ||
            null;
    };
    const mergeDesktopBookmarkUpdate = (item) => {
        if (!item?.id || !Array.isArray(state.desktopAll.items) || state.desktopAll.items.length === 0) return false;
        const index = state.desktopAll.items.findIndex((bookmark) => String(bookmark.id || '') === String(item.id || ''));
        if (index === -1) return false;
        state.desktopAll.items[index] = ZM.normalizeBookmark({
            ...state.desktopAll.items[index],
            ...item
        });
        return true;
    };
    const applyBookmarkUpdates = (items = [], options = {}) => {
        const updates = (Array.isArray(items) ? items : [items])
            .map((item) => ZM.normalizeBookmark(item))
            .filter((item) => item.id);
        if (updates.length === 0) return [];
        let changed = false;
        updates.forEach((item) => {
            const loadedIndex = state.bookmarks.findIndex((bookmark) => String(bookmark.id || '') === String(item.id || ''));
            if (loadedIndex !== -1) {
                state.bookmarks[loadedIndex] = ZM.normalizeBookmark({
                    ...state.bookmarks[loadedIndex],
                    ...item
                });
                changed = true;
            }
            if (mergeDesktopBookmarkUpdate(item)) changed = true;
        });
        if (changed && options.render !== false) {
            ZM.filter.syncFilters();
            ZM.filter.renderAll();
            setTimeout(updatePageJumpControls, 0);
        }
        return updates;
    };
    ZM.getActiveBookmarkSource = getActiveBookmarkSource;
    ZM.getActiveBookmarkTotal = getActiveBookmarkTotal;
    ZM.getBookmarkFacets = getBookmarkFacets;
    ZM.loadBookmarkFacets = loadBookmarkFacets;
    ZM.markBookmarkFacetsStale = markBookmarkFacetsStale;
    ZM.findLoadedBookmark = findLoadedBookmark;
    ZM.applyBookmarkUpdates = applyBookmarkUpdates;
    ZM.invalidateDesktopBookmarks = () => {
        state.desktopAll.items = [];
        state.desktopAll.total = 0;
        state.desktopAll.loading = false;
        state.desktopAll.queryKey = '';
        state.desktopAll.promise = null;
        state.desktopAll.query = {};
    };
    ZM.markBookmarkListStale = () => {
        bookmarkListStale = true;
        state.pagination.nextCursor = null;
        state.pagination.hasMore = true;
        state.pagination.loadedAll = false;
    };

    const noTooltipControlIds = new Set(['openModal', 'scrollTopBtn', 'scrollBottomBtn']);

    const initTooltips = () => {
        if (window.matchMedia('(max-width: 639px)').matches) return;
        document.querySelectorAll('header .icon-btn[title], header .theme-btn[title]').forEach((button) => {
            if (button.closest('#mobileMoreMenu')) return;
            const label = button.getAttribute('title');
            if (!label) return;
            button.dataset.tooltip = label;
            button.setAttribute('aria-label', button.getAttribute('aria-label') || label);
            button.classList.add('has-tooltip');
            button.removeAttribute('title');
        });
    };

    const hasVisibleText = (element) => String(element?.textContent || '').replace(/\s+/g, '').length > 0;

    const isTooltipEligible = (element) => {
        if (!(element instanceof Element)) return false;
        if (window.matchMedia('(max-width: 639px)').matches) return false;
        if (noTooltipControlIds.has(element.id)) return false;
        if (element.closest('[data-dialog="family-account"]')) return false;
        if (element.closest('#mobileMoreMenu')) return false;
        if (element.closest('.desktop-search-wrap')) return false;
        if (['searchClearBtn', 'searchClearBtnMobile'].includes(element.id)) return false;
        if (element.closest('.card, .list-row')) return false;
        if (element.closest('.desktop-folder, .desktop-folder-overlay, .desktop-loose-item')) return false;
        const labelText = [
            element.getAttribute('aria-label') || '',
            element.getAttribute('data-tooltip') || '',
            element.getAttribute('title') || '',
            element.id || '',
            element.getAttribute('data-role') || ''
        ].join(' ');
        if (element.getAttribute('data-role') === 'close' || /^关闭/.test(labelText) || /\bclose/i.test(labelText)) return false;
        if (element.matches('header .icon-btn, header .theme-btn')) return true;
        return element.tagName === 'BUTTON' && !hasVisibleText(element);
    };

    const applyUnifiedTooltip = (element, label = '') => {
        if (!(element instanceof Element)) return;
        if (element.closest('[data-dialog="family-account"]')) {
            element.classList.remove('has-tooltip');
            element.removeAttribute('title');
            delete element.dataset.tooltip;
            return;
        }
        if (element.closest('#mobileMoreMenu')) return;
        const tooltip = element.getAttribute('title') || element.dataset.tooltip || label;
        if (!tooltip) return;
        if (!isTooltipEligible(element)) {
            element.classList.remove('has-tooltip');
            element.dataset.suppressedTitle = tooltip;
            element.removeAttribute('title');
            delete element.dataset.tooltip;
            return;
        }
        element.dataset.tooltip = tooltip;
        element.classList.add('has-tooltip');
        element.removeAttribute('title');
    };

    const ensureInlineTooltips = (root = document) => {
        const scope = root instanceof Element ? root : document;
        if (window.matchMedia('(max-width: 639px)').matches) {
            const tooltipNodes = [
                ...(scope.matches?.('.has-tooltip,[data-tooltip],[title]') ? [scope] : []),
                ...(scope.querySelectorAll ? [...scope.querySelectorAll('.has-tooltip,[data-tooltip],[title]')] : [])
            ];
            tooltipNodes.forEach((node) => {
                const tooltip = node.getAttribute('title') || node.dataset.tooltip || '';
                if (tooltip) node.dataset.suppressedTitle = tooltip;
                node.classList.remove('has-tooltip');
                node.removeAttribute('title');
                delete node.dataset.tooltip;
            });
            return;
        }
        const selector = [
            '[title]',
            '[data-tooltip]'
        ].join(',');
        const nodes = [
            ...(scope.matches?.(selector) ? [scope] : []),
            ...(scope.querySelectorAll ? [...scope.querySelectorAll(selector)] : [])
        ];
        nodes.forEach((node) => applyUnifiedTooltip(node, node.getAttribute('aria-label') || ''));
    };

    const initMobileMoreMenu = () => {
        const toggle = byId('mobileMoreToggle');
        const menu = byId('mobileMoreMenu');
        if (!toggle || !menu) return;
        const closeMenu = () => {
            menu.classList.add('hidden');
            toggle.setAttribute('aria-expanded', 'false');
        };
        const toggleMenu = () => {
            const nextOpen = menu.classList.contains('hidden');
            menu.classList.toggle('hidden', !nextOpen);
            toggle.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
        };
        toggle.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleMenu();
        });
        menu.addEventListener('click', (e) => {
            if (e.target.closest('button')) closeMenu();
        });
        document.addEventListener('click', (e) => {
            if (!menu.classList.contains('hidden') && !menu.contains(e.target) && e.target !== toggle) closeMenu();
        });
        window.addEventListener('resize', closeMenu);
    };

    const buttonLabelMap = {
        openModal: '新增书签',
        closeModal: '关闭弹窗',
        closeTagManage: '关闭标签管理',
        closeImportModal: '关闭导入弹窗',
        closeWhitelistModal: '关闭白名单管理',
        closeExportModal: '关闭导出弹窗',
        importClearFile: '清除已选文件',
        mobileMoreToggle: '更多操作',
        checkLinksBtn: '检测链接',
        duplicateLinksBtn: '重复链接',
        healthCenterBtn: '整理中心',
        tagManageBtn: '标签管理',
        importBtn: '导入书签',
    };

    const actionLabelMap = {
        open: '打开链接',
        copy: '复制链接',
        'check-link': '检测此链接',
        'add-whitelist': '加入白名单',
        'refresh-ai': '重新 AI 识别',
        'refresh-cover': '刷新封面',
        edit: '编辑书签',
        delete: '删除书签',
        'toggle-star': '切换收藏状态',
        'toggle-archive': '切换归档状态',
        'filter-tag': '按标签筛选',
        'filter-cat': '按分类筛选',
    };

    const inferButtonLabel = (button) => {
        if (!button) return '';
        return button.getAttribute('aria-label') ||
            button.dataset.tooltip ||
            button.getAttribute('title') ||
            buttonLabelMap[button.id] ||
            actionLabelMap[button.dataset.action] ||
            button.textContent.trim() ||
            (button.closest('#coverLightbox') ? '关闭封面预览' : '');
    };

    const ensureButtonAccessibility = (root = document) => {
        const scope = root instanceof Element ? root : document;
        const nestedButtons = scope.querySelectorAll ? [...scope.querySelectorAll('button')] : [];
        const buttons = [
            ...(scope.matches?.('button') ? [scope] : []),
            ...nestedButtons
        ];
        buttons.forEach((button) => {
            const label = inferButtonLabel(button);
            if (!label) return;
            if (!button.getAttribute('aria-label')) button.setAttribute('aria-label', label);
            applyUnifiedTooltip(button, label);
        });
    };

    const initAccessibilityObservers = () => {
        ensureButtonAccessibility(document);
        ensureInlineTooltips(document);
        let tooltipResizeTimer = 0;
        window.addEventListener('resize', () => {
            window.clearTimeout(tooltipResizeTimer);
            tooltipResizeTimer = window.setTimeout(() => ensureInlineTooltips(document), 80);
        }, { passive: true });
        const observer = new MutationObserver((mutations) => {
            mutations.forEach((mutation) => {
                if (mutation.type === 'attributes' && mutation.target instanceof Element) {
                    ensureButtonAccessibility(mutation.target);
                    ensureInlineTooltips(mutation.target);
                    return;
                }
                mutation.addedNodes.forEach((node) => {
                    if (!(node instanceof Element)) return;
                    ensureButtonAccessibility(node);
                    ensureInlineTooltips(node);
                    if (node.matches('[data-dialog]')) {
                        ZM.attachDialogFocusReturn?.(node);
                    }
                    node.querySelectorAll?.('[data-dialog]').forEach((dialog) => {
                        ZM.attachDialogFocusReturn?.(dialog);
                    });
                });
            });
        });
        observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['title', 'aria-label'] });
    };

    // ─── 全屏封面预览 ─────────────────────────────────────────────────────────

    window.openCoverLightbox = (src) => {
        const lightbox = document.getElementById('coverLightbox');
        const img = document.getElementById('lightboxImg');
        if (lightbox && img) {
            img.src = src;
            lightbox.classList.remove('hidden');
            lightbox.classList.add('flex');
        }
    };

    // ─── 后台封面队列进度 ─────────────────────────────────────────────────────

    const initCoverQueueProgress = () => {
        [
            'coverQueueProgress',
            'coverQueueDetail',
            'coverBatchQueueProgress',
            'coverBatchQueueDetail',
            'coverQueueProgressStyle'
        ].forEach((id) => document.getElementById(id)?.remove());

        {
            const lastCoverResultKeysHeadless = { missing: '', new: '', batch: '', manual: '' };
            const pendingCoverResultIdsHeadless = new Set();
            let coverResultRefreshTimerHeadless = 0;
            let coverResultRefreshInFlightHeadless = false;

            const flushCoverResultRefreshHeadless = () => {
                coverResultRefreshTimerHeadless = 0;
                if (coverResultRefreshInFlightHeadless || pendingCoverResultIdsHeadless.size === 0) return;
                const ids = [...pendingCoverResultIdsHeadless];
                pendingCoverResultIdsHeadless.clear();
                coverResultRefreshInFlightHeadless = true;
                const refresh = ZM.refreshBookmarksByIds || ZM.fetchBookmarks;
                const task = refresh === ZM.fetchBookmarks ? refresh() : refresh(ids);
                Promise.resolve(task)
                    .catch((error) => console.warn('[Cover Sync] Failed:', error.message))
                    .finally(() => {
                        coverResultRefreshInFlightHeadless = false;
                        if (pendingCoverResultIdsHeadless.size > 0) {
                            coverResultRefreshTimerHeadless = window.setTimeout(flushCoverResultRefreshHeadless, 150);
                        }
                    });
            };

            const refreshBookmarksAfterCoverResultHeadless = (sourceKey, result) => {
                const resultKey = result?.id && result?.at ? `${result.id}:${result.at}` : '';
                if (!result?.ok || !resultKey || resultKey === lastCoverResultKeysHeadless[sourceKey]) return;
                lastCoverResultKeysHeadless[sourceKey] = resultKey;
                pendingCoverResultIdsHeadless.add(String(result.id));
                if (!coverResultRefreshTimerHeadless) {
                    coverResultRefreshTimerHeadless = window.setTimeout(flushCoverResultRefreshHeadless, 250);
                }
            };

            const renderQueueHeadless = (data) => {
                const queue = data?.queue || {};
                const sources = queue.sources || {};
                refreshBookmarksAfterCoverResultHeadless('missing', (sources.missing?.progress || queue.progress || {}).lastResult);
                refreshBookmarksAfterCoverResultHeadless('new', (sources.new?.progress || {}).lastResult);
                refreshBookmarksAfterCoverResultHeadless('batch', (sources.batch?.progress || {}).lastResult);
            };

            const pollQueueHeadless = async () => {
                try {
                    renderQueueHeadless(await ZM.api.requestJson('/api/fetch-cover/queue'));
                } catch {
                    // Queue polling only keeps completed cover results in sync.
                }
            };

            pollQueueHeadless();
            setInterval(pollQueueHeadless, 3000);
            ZM.refreshCoverQueueProgress = (queueData) => {
                if (queueData?.queue) renderQueueHeadless({ success: true, queue: queueData.queue });
                else pollQueueHeadless();
            };
        }
        return;

        const existing = document.getElementById('coverQueueProgress');
        if (existing) existing.remove();
        const existingDetail = document.getElementById('coverQueueDetail');
        if (existingDetail) existingDetail.remove();
        const existingBatch = document.getElementById('coverBatchQueueProgress');
        if (existingBatch) existingBatch.remove();
        const existingBatchDetail = document.getElementById('coverBatchQueueDetail');
        if (existingBatchDetail) existingBatchDetail.remove();

        const styleId = 'coverQueueProgressStyle';
        if (!document.getElementById(styleId)) {
            const style = document.createElement('style');
            style.id = styleId;
            style.textContent = `
                #coverQueueProgress,
                #coverBatchQueueProgress {
                    position: fixed;
                    right: 32px;
                    bottom: 96px;
                    z-index: 51;
                    width: 52px;
                    height: 52px;
                    padding: 3px;
                    border-radius: 9999px;
                    background: conic-gradient(var(--cover-queue-color, var(--accent)) var(--cover-queue-deg, 0deg), rgba(0,0,0,.12) 0);
                    box-shadow: 0 4px 16px rgba(0,0,0,.16);
                    pointer-events: auto;
                    cursor: pointer;
                    transition: opacity .2s var(--ease), transform .2s var(--ease);
                }
                #coverBatchQueueProgress { right: 96px; }
                #coverQueueProgress:hover,
                #coverBatchQueueProgress:hover { transform: scale(1.06); }
                #coverQueueProgress:active,
                #coverBatchQueueProgress:active { transform: scale(.95); }
                html.dark #coverQueueProgress,
                html.dark #coverBatchQueueProgress {
                    background: conic-gradient(var(--cover-queue-color, var(--accent)) var(--cover-queue-deg, 0deg), rgba(255,255,255,.18) 0);
                    box-shadow: 0 4px 12px rgba(0,0,0,.4);
                }
                #coverQueueInner,
                #coverBatchQueueInner {
                    width: 100%;
                    height: 100%;
                    border-radius: inherit;
                    background: #2D3139;
                    color: #fff;
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    justify-content: center;
                    gap: 1px;
                    line-height: 1;
                }
                html.dark #coverQueueInner,
                html.dark #coverBatchQueueInner {
                    background: #3a3b3e;
                    color: #e0e0e0;
                }
                #coverQueueIcon,
                #coverBatchQueueIcon { font-size: 13px; color: var(--cover-queue-color, var(--accent)); }
                #coverQueuePercent,
                #coverBatchQueuePercent { font-size: 9px; font-weight: 700; letter-spacing: 0; }
                #coverQueueDetail,
                #coverBatchQueueDetail {
                    position: fixed;
                    right: 32px;
                    bottom: 160px;
                    z-index: 52;
                    width: min(360px, calc(100vw - 32px));
                    padding: 12px;
                    border-radius: 12px;
                    border: 1px solid var(--border);
                    background: color-mix(in srgb, var(--bg-card) 96%, transparent);
                    box-shadow: 0 12px 28px rgba(0,0,0,.16);
                    backdrop-filter: blur(14px);
                }
                #coverBatchQueueDetail { right: 96px; }
                #coverQueueDetailBarTrack,
                #coverBatchQueueDetailBarTrack {
                    height: 8px;
                    border-radius: 9999px;
                    overflow: hidden;
                    background: rgba(0,0,0,.1);
                }
                html.dark #coverQueueDetailBarTrack,
                html.dark #coverBatchQueueDetailBarTrack { background: rgba(255,255,255,.1); }
                #coverQueueDetailBar,
                #coverBatchQueueDetailBar {
                    height: 100%;
                    border-radius: inherit;
                    width: 0%;
                    background: var(--cover-queue-color, var(--accent));
                    transition: width .3s var(--ease);
                }
                #coverQueuePauseBtn {
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                    gap: 6px;
                    height: 32px;
                    padding: 0 10px;
                    border-radius: 9999px;
                    border: 1px solid var(--border);
                    background: rgba(0,0,0,.05);
                    font-size: 12px;
                    font-weight: 600;
                    pointer-events: auto;
                    transition: background .2s var(--ease), transform .2s var(--ease), opacity .2s var(--ease);
                }
                #coverQueuePauseBtn:hover { background: rgba(0,0,0,.08); }
                #coverQueuePauseBtn:active { transform: scale(.96); }
                #coverQueuePauseBtn:disabled { opacity: .55; cursor: wait; }
                html.dark #coverQueuePauseBtn { background: rgba(255,255,255,.08); }
                html.dark #coverQueuePauseBtn:hover { background: rgba(255,255,255,.12); }
                @media (max-width: 640px) {
                    #coverQueueProgress {
                        right: 16px;
                        bottom: 152px;
                        width: 48px;
                        height: 48px;
                    }
                    #coverBatchQueueProgress {
                        right: 76px;
                        bottom: 152px;
                        width: 48px;
                        height: 48px;
                    }
                    #coverQueueDetail {
                        right: 16px;
                        bottom: 212px;
                        width: calc(100vw - 32px);
                    }
                    #coverBatchQueueDetail {
                        right: 16px;
                        bottom: 212px;
                        width: calc(100vw - 32px);
                    }
                    #coverQueueIcon,
                    #coverBatchQueueIcon { font-size: 12px; }
                    #coverQueuePercent,
                    #coverBatchQueuePercent { font-size: 8px; }
                }
            `;
            document.head.appendChild(style);
        }

        const panel = document.createElement('div');
        panel.id = 'coverQueueProgress';
        panel.className = 'hidden';
        panel.setAttribute('role', 'status');
        panel.setAttribute('aria-live', 'polite');
        panel.setAttribute('tabindex', '0');
        panel.setAttribute('aria-expanded', 'false');
        panel.innerHTML = `
            <div id="coverQueueInner">
                <i id="coverQueueIcon" class="fas fa-image"></i>
                <div id="coverQueuePercent">0%</div>
            </div>`;
        document.body.appendChild(panel);

        const detail = document.createElement('div');
        detail.id = 'coverQueueDetail';
        detail.className = 'hidden';
        detail.innerHTML = `
            <div class="flex items-start justify-between gap-3 mb-2.5">
                <div class="min-w-0">
                    <div class="flex items-center gap-2">
                        <i id="coverQueueDetailIcon" class="fas fa-image text-xs" style="color:var(--cover-queue-color,var(--accent))"></i>
                        <div id="coverQueueDetailTitle" class="text-sm font-semibold truncate">封面刷新</div>
                    </div>
                    <div id="coverQueueDetailMessage" class="text-xs opacity-60 truncate mt-1">等待队列状态</div>
                </div>
                <button id="coverQueuePauseBtn" type="button">
                    <i id="coverQueuePauseIcon" class="fas fa-pause"></i>
                    <span id="coverQueuePauseText">暂停</span>
                </button>
            </div>
            <div class="flex items-center justify-between gap-3 mb-2">
                <div id="coverQueueDetailStats" class="text-xs opacity-50 truncate">处理 0/0 · 成功 0 · 失败 0</div>
                <div id="coverQueueDetailPercent" class="text-xs font-semibold flex-shrink-0" style="color:var(--cover-queue-color,var(--accent))">0%</div>
            </div>
            <div id="coverQueueDetailBarTrack">
                <div id="coverQueueDetailBar"></div>
            </div>`;
        document.body.appendChild(detail);

        const batchPanel = document.createElement('div');
        batchPanel.id = 'coverBatchQueueProgress';
        batchPanel.className = 'hidden';
        batchPanel.setAttribute('role', 'status');
        batchPanel.setAttribute('aria-live', 'polite');
        batchPanel.setAttribute('tabindex', '0');
        batchPanel.setAttribute('aria-expanded', 'false');
        batchPanel.innerHTML = `
            <div id="coverBatchQueueInner">
                <i id="coverBatchQueueIcon" class="fas fa-images"></i>
                <div id="coverBatchQueuePercent">0%</div>
            </div>`;
        document.body.appendChild(batchPanel);

        const batchDetail = document.createElement('div');
        batchDetail.id = 'coverBatchQueueDetail';
        batchDetail.className = 'hidden';
        batchDetail.innerHTML = `
            <div class="flex items-start justify-between gap-3 mb-2.5">
                <div class="min-w-0">
                    <div class="flex items-center gap-2">
                        <i id="coverBatchQueueDetailIcon" class="fas fa-images text-xs" style="color:var(--cover-queue-color,var(--accent))"></i>
                        <div id="coverBatchQueueDetailTitle" class="text-sm font-semibold truncate">批量刷新封面</div>
                    </div>
                    <div id="coverBatchQueueDetailMessage" class="text-xs opacity-60 truncate mt-1">等待队列状态</div>
                </div>
            </div>
            <div class="flex items-center justify-between gap-3 mb-2">
                <div id="coverBatchQueueDetailStats" class="text-xs opacity-50 truncate">处理 0/0 · 成功 0 · 失败 0</div>
                <div id="coverBatchQueueDetailPercent" class="text-xs font-semibold flex-shrink-0" style="color:var(--cover-queue-color,var(--accent))">0%</div>
            </div>
            <div id="coverBatchQueueDetailBarTrack">
                <div id="coverBatchQueueDetailBar"></div>
            </div>`;
        document.body.appendChild(batchDetail);

        const titleEl = detail.querySelector('#coverQueueDetailTitle');
        const messageEl = detail.querySelector('#coverQueueDetailMessage');
        const percentEl = panel.querySelector('#coverQueuePercent');
        const detailPercentEl = detail.querySelector('#coverQueueDetailPercent');
        const statsEl = detail.querySelector('#coverQueueDetailStats');
        const iconEl = panel.querySelector('#coverQueueIcon');
        const detailIconEl = detail.querySelector('#coverQueueDetailIcon');
        const detailBarEl = detail.querySelector('#coverQueueDetailBar');
        const pauseBtn = detail.querySelector('#coverQueuePauseBtn');
        const pauseIconEl = detail.querySelector('#coverQueuePauseIcon');
        const pauseTextEl = detail.querySelector('#coverQueuePauseText');
        let detailOpen = false;
        let batchDetailOpen = false;
        let latestQueuePaused = false;
        let latestMissingIdleAvailable = false;
        const lastCoverResultKeys = { missing: '', new: '', batch: '', manual: '' };
        let refreshingAfterCoverResult = false;
        let pendingCoverResultRefresh = false;

        const getHost = (url) => {
            try { return new URL(url).hostname; } catch { return url || ''; }
        };

        const refreshBookmarksAfterCoverResult = (sourceKey, result) => {
            const resultKey = result?.id && result?.at ? `${result.id}:${result.at}` : '';
            if (!result?.ok || !resultKey || resultKey === lastCoverResultKeys[sourceKey]) return;
            lastCoverResultKeys[sourceKey] = resultKey;
            const refresh = ZM.refreshBookmarksByIds || ZM.fetchBookmarks;
            if (refresh === ZM.fetchBookmarks) {
                if (refreshingAfterCoverResult) {
                    pendingCoverResultRefresh = true;
                    return;
                }
                refreshingAfterCoverResult = true;
                const runRefresh = () => {
                    pendingCoverResultRefresh = false;
                    refresh().finally(() => {
                        if (pendingCoverResultRefresh) {
                            runRefresh();
                            return;
                        }
                        refreshingAfterCoverResult = false;
                    });
                };
                runRefresh();
                return;
            }
            refresh([result.id]).catch((error) => console.warn('[Cover Sync] Failed:', error.message));
        };

        const setDetailOpen = (open) => {
            detailOpen = open && !panel.classList.contains('hidden');
            detail.classList.toggle('hidden', !detailOpen);
            panel.setAttribute('aria-expanded', detailOpen ? 'true' : 'false');
        };
        const setBatchDetailOpen = (open) => {
            batchDetailOpen = open && !batchPanel.classList.contains('hidden');
            batchDetail.classList.toggle('hidden', !batchDetailOpen);
            batchPanel.setAttribute('aria-expanded', batchDetailOpen ? 'true' : 'false');
        };

        const toggleDetail = () => setDetailOpen(!detailOpen);
        const toggleBatchDetail = () => setBatchDetailOpen(!batchDetailOpen);

        panel.addEventListener('click', toggleDetail);
        panel.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                toggleDetail();
            }
        });
        detail.addEventListener('click', (event) => event.stopPropagation());
        batchPanel.addEventListener('click', toggleBatchDetail);
        batchPanel.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                toggleBatchDetail();
            }
        });
        batchDetail.addEventListener('click', (event) => event.stopPropagation());

        pauseBtn.addEventListener('click', async (event) => {
            event.stopPropagation();
            pauseBtn.disabled = true;
            try {
                const endpoint = latestMissingIdleAvailable
                    ? '/api/fetch-cover/queue/missing'
                    : (latestQueuePaused ? '/api/fetch-cover/queue/resume' : '/api/fetch-cover/queue/pause');
                const data = await ZM.api.requestJson(endpoint, { method: 'POST' });
                renderQueue({ success: true, queue: data.queue, eligible: 0 });
            } catch (err) {
                ZM.showToast(err.message || '封面队列操作失败', 'error');
            } finally {
                pauseBtn.disabled = false;
            }
        });

        const renderQueue = (data) => {
            const queue = data?.queue || {};
            const progress = queue.progress || {};
            const missingStatus = queue.sources?.missing || {};
            const newStatus = queue.sources?.new || {};
            const batchStatus = queue.sources?.batch || {};
            const missingProgress = missingStatus.progress || progress;
            const newProgress = newStatus.progress || {};
            const batchProgress = batchStatus.progress || {};
            const batchActive = (batchStatus.pending || 0) > 0 || (batchStatus.running || 0) > 0 || (!!batchProgress.total && !batchProgress.finishedAt && (batchProgress.processed || 0) < batchProgress.total);
            const refreshing = (missingStatus.pending || 0) > 0 || (missingStatus.running || 0) > 0 || queue.backfill?.active || (!queue.sources && (queue.pending > 0 || queue.running > 0));
            const eligibleMissing = Math.max(0, Number(data?.eligible || queue.backfill?.totalEligible || 0));
            const missingFinished = !!missingProgress.finishedAt || (missingProgress.total > 0 && (missingProgress.processed || 0) >= missingProgress.total);
            const idleMissingAvailable = !refreshing && !queue.paused && eligibleMissing > 0 && !missingFinished;
            const active = refreshing || queue.paused;
            refreshBookmarksAfterCoverResult('missing', missingProgress.lastResult);
            refreshBookmarksAfterCoverResult('new', newProgress.lastResult);
            refreshBookmarksAfterCoverResult('batch', batchProgress.lastResult);
            if (!active) {
                panel.classList.add('hidden');
                setDetailOpen(false);
            }

            const rawPercent = missingProgress.total > 0
                ? ((missingProgress.processed || 0) / missingProgress.total) * 100
                : (missingProgress.percent || 0);
            const percent = Math.max(0, Math.min(100, rawPercent));
            const percentLabel = percent > 0 && percent < 10 ? `${percent.toFixed(1)}%` : `${Math.round(percent)}%`;
            if (active) panel.classList.remove('hidden');
            panel.style.setProperty('--cover-queue-deg', `${percent * 3.6}deg`);
            panel.style.setProperty('--cover-queue-color', queue.paused ? '#f59e0b' : 'var(--accent)');
            percentEl.textContent = percentLabel;
            detailPercentEl.textContent = percentLabel;
            detailBarEl.style.width = `${percent}%`;
            latestQueuePaused = !!queue.paused;
            latestMissingIdleAvailable = idleMissingAvailable;
            pauseIconEl.className = idleMissingAvailable ? 'fas fa-play' : (queue.paused ? 'fas fa-play' : 'fas fa-pause');
            pauseTextEl.textContent = idleMissingAvailable ? '开始' : (queue.paused ? '继续' : '暂停');
            pauseBtn.setAttribute('aria-label', idleMissingAvailable ? '开始补全封面' : (queue.paused ? '继续封面刷新' : '暂停封面刷新'));

            if (queue.paused) {
                titleEl.textContent = '封面刷新已暂停';
                iconEl.className = 'fas fa-pause';
                detailIconEl.className = 'fas fa-pause text-xs';
                messageEl.textContent = queue.pauseReason || '连续失败，等待自动恢复';
            } else if (idleMissingAvailable) {
                titleEl.textContent = '封面待补全';
                iconEl.className = 'fas fa-image';
                detailIconEl.className = 'fas fa-image text-xs';
                messageEl.textContent = `还有 ${eligibleMissing} 条待补全`;
            } else if (queue.pending > 0 || queue.running > 0) {
                titleEl.textContent = '正在补全封面';
                iconEl.className = 'fas fa-spinner fa-spin';
                detailIconEl.className = 'fas fa-spinner fa-spin text-xs';
                const currentHost = getHost(missingProgress.current?.url);
                messageEl.textContent = currentHost ? `当前：${currentHost}` : `队列中还有 ${missingStatus.pending || queue.pending || 0} 条`;
            } else {
                titleEl.textContent = '准备下一批封面';
                iconEl.className = 'fas fa-image';
                detailIconEl.className = 'fas fa-image text-xs';
                messageEl.textContent = `已扫描 ${queue.backfill?.seen || 0} 条`;
            }

            statsEl.textContent = idleMissingAvailable
                ? `待处理 ${eligibleMissing} · 点击开始补全`
                : `处理 ${missingProgress.processed || 0}/${missingProgress.total || 0} · 成功 ${missingProgress.succeeded || 0} · 失败 ${missingProgress.failed || 0} · 等待 ${missingStatus.pending || 0}`;
            const tooltip = `${titleEl.textContent}｜${messageEl.textContent}｜${statsEl.textContent}`;
            panel.title = tooltip;
            panel.setAttribute('aria-label', tooltip);
            if (detailOpen) setDetailOpen(true);

            const batchEls = {
                panel: batchPanel,
                detail: batchDetail,
                percent: batchPanel.querySelector('#coverBatchQueuePercent'),
                detailPercent: batchDetail.querySelector('#coverBatchQueueDetailPercent'),
                bar: batchDetail.querySelector('#coverBatchQueueDetailBar'),
                title: batchDetail.querySelector('#coverBatchQueueDetailTitle'),
                message: batchDetail.querySelector('#coverBatchQueueDetailMessage'),
                stats: batchDetail.querySelector('#coverBatchQueueDetailStats'),
                icon: batchPanel.querySelector('#coverBatchQueueIcon'),
                detailIcon: batchDetail.querySelector('#coverBatchQueueDetailIcon')
            };
            if (!batchActive) {
                batchPanel.classList.add('hidden');
                setBatchDetailOpen(false);
                return;
            }
            const batchRawPercent = batchProgress.total > 0
                ? ((batchProgress.processed || 0) / batchProgress.total) * 100
                : (batchProgress.percent || 0);
            const batchPercent = Math.max(0, Math.min(100, batchRawPercent));
            const batchPercentLabel = batchPercent > 0 && batchPercent < 10 ? `${batchPercent.toFixed(1)}%` : `${Math.round(batchPercent)}%`;
            batchPanel.classList.remove('hidden');
            batchPanel.style.setProperty('--cover-queue-deg', `${batchPercent * 3.6}deg`);
            batchPanel.style.setProperty('--cover-queue-color', '#8b5cf6');
            batchEls.percent.textContent = batchPercentLabel;
            batchEls.detailPercent.textContent = batchPercentLabel;
            batchEls.bar.style.width = `${batchPercent}%`;
            batchEls.title.textContent = '批量刷新封面';
            batchEls.icon.className = batchStatus.running > 0 ? 'fas fa-spinner fa-spin' : 'fas fa-images';
            batchEls.detailIcon.className = batchStatus.running > 0 ? 'fas fa-spinner fa-spin text-xs' : 'fas fa-images text-xs';
            const batchHost = getHost(batchProgress.current?.url);
            batchEls.message.textContent = batchHost ? `当前：${batchHost}` : `队列中还有 ${batchStatus.pending || 0} 条`;
            batchEls.stats.textContent = `处理 ${batchProgress.processed || 0}/${batchProgress.total || 0} · 成功 ${batchProgress.succeeded || 0} · 失败 ${batchProgress.failed || 0} · 等待 ${batchStatus.pending || 0}`;
            const batchTooltip = `${batchEls.title.textContent}｜${batchEls.message.textContent}｜${batchEls.stats.textContent}`;
            batchPanel.title = batchTooltip;
            batchPanel.setAttribute('aria-label', batchTooltip);
            if (batchDetailOpen) setBatchDetailOpen(true);
        };

        const pollQueue = async () => {
            try {
                const data = await ZM.api.requestJson('/api/fetch-cover/queue');
                renderQueue(data);
            } catch (err) {
                // 队列状态不影响主应用，不弹 toast。
            }
        };

        pollQueue();
        setInterval(pollQueue, 3000);
        ZM.refreshCoverQueueProgress = (queueData) => {
            if (queueData?.queue) renderQueue({ success: true, queue: queueData.queue });
            else pollQueue();
        };
    };

    const initFloatingTaskProgress = () => {
        document.getElementById('floatingTaskProgressStyle')?.remove();
        document.querySelectorAll('.floating-task-progress, .floating-task-detail').forEach((el) => el.remove());
        ZM.updateFloatingTaskProgress = () => {};
        return;

        const styleId = 'floatingTaskProgressStyle';
        if (!document.getElementById(styleId)) {
            const style = document.createElement('style');
            style.id = styleId;
            style.textContent = `
                .floating-task-progress {
                    position: fixed;
                    right: var(--task-right, 160px);
                    bottom: 96px;
                    z-index: 51;
                    width: 52px;
                    height: 52px;
                    padding: 3px;
                    border-radius: 9999px;
                    background: conic-gradient(var(--task-color, var(--accent)) var(--task-deg, 0deg), rgba(0,0,0,.12) 0);
                    box-shadow: 0 4px 16px rgba(0,0,0,.16);
                    pointer-events: auto;
                    cursor: pointer;
                    transition: opacity .2s var(--ease), transform .2s var(--ease);
                }
                .floating-task-progress:hover { transform: scale(1.06); }
                .floating-task-progress:active { transform: scale(.95); }
                html.dark .floating-task-progress {
                    background: conic-gradient(var(--task-color, var(--accent)) var(--task-deg, 0deg), rgba(255,255,255,.18) 0);
                    box-shadow: 0 4px 12px rgba(0,0,0,.4);
                }
                .floating-task-inner {
                    width: 100%;
                    height: 100%;
                    border-radius: inherit;
                    background: #2D3139;
                    color: #fff;
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    justify-content: center;
                    gap: 1px;
                    line-height: 1;
                }
                html.dark .floating-task-inner {
                    background: #3a3b3e;
                    color: #e0e0e0;
                }
                .floating-task-icon { font-size: 13px; color: var(--task-color, var(--accent)); }
                .floating-task-percent { font-size: 9px; font-weight: 700; letter-spacing: 0; }
                .floating-task-detail {
                    position: fixed;
                    right: var(--task-right, 160px);
                    bottom: 160px;
                    z-index: 52;
                    width: min(360px, calc(100vw - 32px));
                    padding: 12px;
                    border-radius: 12px;
                    border: 1px solid var(--border);
                    background: color-mix(in srgb, var(--bg-card) 96%, transparent);
                    box-shadow: 0 12px 28px rgba(0,0,0,.16);
                    backdrop-filter: blur(14px);
                }
                .floating-task-bar-track {
                    height: 8px;
                    border-radius: 9999px;
                    overflow: hidden;
                    background: rgba(0,0,0,.1);
                }
                html.dark .floating-task-bar-track { background: rgba(255,255,255,.1); }
                .floating-task-bar {
                    height: 100%;
                    border-radius: inherit;
                    width: 0%;
                    background: var(--task-color, var(--accent));
                    transition: width .3s var(--ease);
                }
                @media (max-width: 640px) {
                    .floating-task-progress {
                        right: var(--task-mobile-right, 136px);
                        bottom: 152px;
                        width: 48px;
                        height: 48px;
                    }
                    .floating-task-detail {
                        right: 16px;
                        bottom: 212px;
                        width: calc(100vw - 32px);
                    }
                    .floating-task-icon { font-size: 12px; }
                    .floating-task-percent { font-size: 8px; }
                }
            `;
            document.head.appendChild(style);
        }

        const tasks = new Map();
        const taskConfig = {
            import: { label: '导入书签', icon: 'fas fa-file-import', color: '#10b981', right: '160px', mobileRight: '136px' },
            export: { label: '导出书签', icon: 'fas fa-file-export', color: '#f59e0b', right: '224px', mobileRight: '196px' }
        };

        const ensureTask = (id) => {
            if (tasks.has(id)) return tasks.get(id);
            const config = taskConfig[id] || { label: '任务进度', icon: 'fas fa-spinner', color: 'var(--accent)', right: '160px', mobileRight: '136px' };
            document.getElementById(`${id}TaskProgress`)?.remove();
            document.getElementById(`${id}TaskDetail`)?.remove();

            const panel = document.createElement('div');
            panel.id = `${id}TaskProgress`;
            panel.className = 'floating-task-progress hidden';
            panel.style.setProperty('--task-color', config.color);
            panel.style.setProperty('--task-right', config.right);
            panel.style.setProperty('--task-mobile-right', config.mobileRight);
            panel.setAttribute('role', 'status');
            panel.setAttribute('aria-live', 'polite');
            panel.setAttribute('tabindex', '0');
            panel.setAttribute('aria-expanded', 'false');
            panel.innerHTML = `
                <div class="floating-task-inner">
                    <i class="floating-task-icon ${config.icon}"></i>
                    <div class="floating-task-percent">0%</div>
                </div>`;
            document.body.appendChild(panel);

            const detail = document.createElement('div');
            detail.id = `${id}TaskDetail`;
            detail.className = 'floating-task-detail hidden';
            detail.style.setProperty('--task-color', config.color);
            detail.style.setProperty('--task-right', config.right);
            detail.innerHTML = `
                <div class="flex items-start justify-between gap-3 mb-2.5">
                    <div class="min-w-0">
                        <div class="flex items-center gap-2">
                            <i class="floating-task-detail-icon ${config.icon} text-xs" style="color:var(--task-color,var(--accent))"></i>
                            <div class="floating-task-title text-sm font-semibold truncate">${config.label}</div>
                        </div>
                        <div class="floating-task-message text-xs opacity-60 truncate mt-1">等待开始</div>
                    </div>
                </div>
                <div class="flex items-center justify-between gap-3 mb-2">
                    <div class="floating-task-stats text-xs opacity-50 truncate">处理 0/0</div>
                    <div class="floating-task-detail-percent text-xs font-semibold flex-shrink-0" style="color:var(--task-color,var(--accent))">0%</div>
                </div>
                <div class="floating-task-bar-track">
                    <div class="floating-task-bar"></div>
                </div>`;
            document.body.appendChild(detail);

            let open = false;
            const setOpen = (value) => {
                open = value && !panel.classList.contains('hidden');
                detail.classList.toggle('hidden', !open);
                panel.setAttribute('aria-expanded', open ? 'true' : 'false');
            };
            const toggle = () => setOpen(!open);
            panel.addEventListener('click', toggle);
            panel.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    toggle();
                }
            });
            detail.addEventListener('click', (event) => event.stopPropagation());

            const task = { panel, detail, setOpen, hideTimer: null };
            tasks.set(id, task);
            return task;
        };

        ZM.updateFloatingTaskProgress = (id, data = {}) => {
            const task = ensureTask(id);
            if (task.hideTimer) {
                clearTimeout(task.hideTimer);
                task.hideTimer = null;
            }
            const percent = Math.max(0, Math.min(100, Number(data.percent || 0)));
            const label = percent > 0 && percent < 10 ? `${percent.toFixed(1)}%` : `${Math.round(percent)}%`;
            task.panel.classList.remove('hidden');
            task.panel.style.setProperty('--task-deg', `${percent * 3.6}deg`);
            task.panel.querySelector('.floating-task-percent').textContent = label;
            task.detail.querySelector('.floating-task-detail-percent').textContent = label;
            task.detail.querySelector('.floating-task-bar').style.width = `${percent}%`;
            task.detail.querySelector('.floating-task-title').textContent = data.title || taskConfig[id]?.label || '任务进度';
            task.detail.querySelector('.floating-task-message').textContent = data.message || '';
            task.detail.querySelector('.floating-task-stats').textContent = data.stats || '';
            const tooltip = `${data.title || taskConfig[id]?.label || '任务进度'}｜${data.message || ''}｜${data.stats || ''}`;
            task.panel.title = tooltip;
            task.panel.setAttribute('aria-label', tooltip);
            if (data.done) {
                task.hideTimer = setTimeout(() => {
                    task.panel.classList.add('hidden');
                    task.setOpen(false);
                }, data.hideAfter ?? 2400);
            }
        };
    };

    // ─── 乐观更新 ─────────────────────────────────────────────────────────────

    const optimisticUpdate = async (id, fields) => {
        const idx = state.bookmarks.findIndex((b) => b.id === id);
        if (idx === -1) return;
        const original = { ...state.bookmarks[idx] };
        state.bookmarks[idx] = ZM.normalizeBookmark({ ...state.bookmarks[idx], ...fields });
        mergeDesktopBookmarkUpdate({ id, ...fields });
        ZM.filter.syncFilters();
        ZM.filter.renderAll();
        try {
            const data = await ZM.api.requestJson(`/api/bookmarks/${encodeURIComponent(id)}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(fields)
            });
            if (data && typeof data === 'object') {
                state.bookmarks[idx] = ZM.normalizeBookmark({ ...state.bookmarks[idx], ...data });
                mergeDesktopBookmarkUpdate(data);
                ZM.filter.syncFilters();
                ZM.filter.renderAll();
            }
        } catch (error) {
            console.error(error);
            state.bookmarks[idx] = original;
            ZM.filter.syncFilters();
            ZM.filter.renderAll();
            ZM.showToast(error.message || '操作失败', 'error');
        }
    };

    // ─── 加载书签 ─────────────────────────────────────────────────────────────

    const mergeBookmarkPages = (current, incoming) => {
        const map = new Map(current.map((item) => [item.id, item]));
        incoming.forEach((item) => {
            if (!item.id) return;
            map.set(item.id, item);
        });
        return [...map.values()];
    };

    const loadStarredBookmarksForPinning = async () => {
        const pinned = [];
        let cursor = 0;
        let hasMore = true;
        let guard = 0;
        try {
            while (hasMore && guard < 20) {
                guard += 1;
                const data = await ZM.api.fetchBookmarkList({ limit: 200, cursor, starred: true, sort: 'starred' });
                const list = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
                pinned.push(...list.map((item) => ZM.normalizeBookmark(item)));
                if (Array.isArray(data)) break;
                const pagination = data?.pagination || {};
                hasMore = Boolean(pagination.hasMore);
                cursor = pagination.nextCursor;
                if (cursor === null || cursor === undefined) hasMore = false;
            }
        } catch (error) {
            console.warn('[Bookmarks] Failed to preload starred bookmarks:', error.message);
        }
        if (pinned.length > 0) {
            state.bookmarks = mergeBookmarkPages(state.bookmarks, pinned);
        }
    };

    const getBookmarkQueryParams = (options = {}) => {
        const includeViewFilters = options.includeViewFilters !== false;
        const includeSort = options.includeSort !== false;
        const params = {
            q: ZM.normalizeText(elements.searchInput?.value || '')
        };
        const sort = ZM.normalizeText(state.currentSort || 'recent');
        if (includeSort) {
            if (sort.startsWith('status-')) {
                params.status = sort.replace('status-', '');
            } else if (sort === 'starred') {
                params.sort = 'starred';
            } else {
                params.sort = 'recent';
            }
        }
        if (includeViewFilters && state.currentCategory && state.currentCategory !== '全部') {
            params.category = state.currentCategory;
        }
        if (includeViewFilters && state.selectedTags.size === 1) {
            params.tag = [...state.selectedTags][0];
        } else if (includeViewFilters && state.selectedTags.size > 1) {
            params.tags = [...state.selectedTags].join(',');
        }
        if (includeViewFilters && state.currentDomain) {
            params.domain = state.currentDomain;
        }
        return params;
    };

    const getBookmarkQueryKey = (params = {}) => JSON.stringify(Object.keys(params || {})
        .sort()
        .map((key) => [key, params[key] ?? '']));

    const loadBookmarkPage = async ({ reset = false } = {}) => {
        if (state.pagination.loading) return;
        if (!reset && !state.pagination.hasMore) return;

        state.pagination.loading = true;
        if (reset) {
            state.pagination.nextCursor = null;
            state.pagination.hasMore = true;
            state.pagination.loadedAll = false;
            state.pagination.query = getBookmarkQueryParams();
        }

        try {
            const data = await ZM.api.fetchBookmarkList({
                limit: state.pagination.pageSize,
                cursor: reset ? 0 : state.pagination.nextCursor,
                ...(state.pagination.query || {})
            });
            const list = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
            const normalized = list.map((item) => ZM.normalizeBookmark(item));
            state.bookmarks = reset ? normalized : mergeBookmarkPages(state.bookmarks, normalized);

            const pagination = data?.pagination || {};
            state.pagination.nextCursor = pagination.nextCursor ?? null;
            state.pagination.hasMore = Boolean(pagination.hasMore);
            state.pagination.loadedAll = !state.pagination.hasMore;
            state.bookmarkTotal = Number(pagination.total) || state.bookmarks.length;
            if (reset) await loadStarredBookmarksForPinning();
        } catch (error) {
            console.error(error);
            if (reset) {
                state.bookmarks = [];
                state.bookmarkTotal = 0;
            }
            ZM.showToast(error.message || '加载书签失败', 'error');
        } finally {
            state.pagination.loading = false;
        }
        ZM.filter.syncFilters();
        ZM.filter.renderAll();
        setTimeout(updatePageJumpControls, 0);
        setTimeout(maybeLoadMoreBookmarks, 0);
        if (reset && ZM.theme?.currentView === 'desktop') {
            setTimeout(() => ensureDesktopBookmarksLoaded(), 0);
        }
        scheduleAiStatusSync();
    };

    const fetchBookmarks = async () => {
        await loadBookmarkPage({ reset: true });
    };

    const getBookmarkListFromResponse = (data) => {
        if (Array.isArray(data)) return data;
        if (Array.isArray(data?.items)) return data.items;
        if (Array.isArray(data?.data)) return data.data;
        return [];
    };

    const mergeLoadedBookmarkUpdates = (items = []) => {
        let changed = false;
        items.forEach((item) => {
            if (!item?.id) return;
            const index = state.bookmarks.findIndex((bookmark) => String(bookmark.id) === String(item.id));
            if (index === -1) return;
            state.bookmarks[index] = ZM.normalizeBookmark({
                ...state.bookmarks[index],
                ...item
            });
            changed = true;
        });
        return changed;
    };

    const refreshBookmarksByIds = async (ids = []) => {
        const targetIds = [...new Set((Array.isArray(ids) ? ids : [ids])
            .map((id) => String(id || '').trim())
            .filter(Boolean))];
        if (targetIds.length === 0) return [];

        const data = await ZM.api.fetchBookmarkList({
            ids: targetIds,
            limit: Math.min(200, Math.max(targetIds.length, 1))
        });
        const list = getBookmarkListFromResponse(data).map((item) => ZM.normalizeBookmark(item));
        if (mergeLoadedBookmarkUpdates(list)) {
            ZM.filter.syncFilters();
            ZM.filter.renderAll();
            setTimeout(updatePageJumpControls, 0);
        }
        return list;
    };

    ZM.refreshBookmarksByIds = refreshBookmarksByIds;

    const loadMoreBookmarks = async () => {
        await loadBookmarkPage({ reset: false });
    };

    const fetchAllBookmarks = async (params = {}) => {
        const all = [];
        let cursor = 0;
        let hasMore = true;
        let guard = 0;

        while (hasMore && guard < 1000) {
            guard += 1;
            const data = await ZM.api.fetchBookmarkList({ limit: 200, cursor, ...(params || {}) });
            const list = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
            all.push(...list);

            if (Array.isArray(data)) break;
            const pagination = data?.pagination || {};
            hasMore = Boolean(pagination.hasMore);
            cursor = pagination.nextCursor;
            if (!hasMore || cursor === null || cursor === undefined) break;
        }

        return all.map((item) => ZM.normalizeBookmark(item));
    };

    const ensureDesktopBookmarksLoaded = async (options = {}) => {
        if (ZM.theme?.currentView !== 'desktop') return [];
        const force = options?.force === true;
        const query = getBookmarkQueryParams({ includeViewFilters: false, includeSort: false });
        const queryKey = getBookmarkQueryKey(query);
        if (!force && state.desktopAll.items.length > 0 && state.desktopAll.queryKey === queryKey) {
            if (ZM.theme?.currentView === 'desktop') {
                ZM.filter?.updateBookmarkCount?.();
                ZM.filter?.updateFilterSummary?.();
            }
            return state.desktopAll.items;
        }
        if (state.desktopAll.loading && state.desktopAll.queryKey === queryKey) {
            return state.desktopAll.promise || [];
        }

        state.desktopAll.loading = true;
        state.desktopAll.queryKey = queryKey;
        state.desktopAll.promise = (async () => {
            try {
                const all = await fetchAllBookmarks(query);
                state.desktopAll.items = all;
                state.desktopAll.total = all.length;
                state.desktopAll.queryKey = queryKey;
                state.desktopAll.query = query;
                if (ZM.theme?.currentView !== 'desktop') return all;
                if (getBookmarkQueryKey(getBookmarkQueryParams({ includeViewFilters: false, includeSort: false })) !== queryKey) return all;
                ZM.filter.syncFilters();
                ZM.filter.renderAll();
                setTimeout(updatePageJumpControls, 0);
                scheduleAiStatusSync();
                return all;
            } catch (error) {
                console.warn('[Desktop] Failed to load all bookmarks:', error);
                return getActiveBookmarkSource();
            } finally {
                state.desktopAll.loading = false;
                state.desktopAll.promise = null;
            }
        })();
        return state.desktopAll.promise;
    };
    const AI_STATUS_SYNC_INTERVAL_MS = 4000;
    let aiStatusSyncTimer = 0;
    let aiStatusSyncInFlight = false;
    const aiStatusTrackedIds = new Map();

    const isAiStatusActive = (status) => {
        const value = String(status || '').toLowerCase();
        return value === 'pending' || value === 'running';
    };

    const getAiStatusSyncTargetIds = () => {
        const ids = new Set(aiStatusTrackedIds.keys());
        state.bookmarks.forEach((bookmark) => {
            if (bookmark.id && isAiStatusActive(bookmark.aiStatus)) {
                ids.add(String(bookmark.id));
            }
        });
        return [...ids];
    };

    const stopAiStatusSync = () => {
        if (!aiStatusSyncTimer) return;
        window.clearInterval(aiStatusSyncTimer);
        aiStatusSyncTimer = 0;
    };

    const mergeAiStatusUpdates = (items = []) => {
        let changed = false;
        items.forEach((item) => {
            if (!item?.id) return;
            const index = state.bookmarks.findIndex((bookmark) => String(bookmark.id) === String(item.id));
            if (index === -1) return;
            state.bookmarks[index] = ZM.normalizeBookmark({
                ...state.bookmarks[index],
                ...item
            });
            mergeDesktopBookmarkUpdate(item);
            changed = true;
        });
        return changed;
    };

    const syncAiStatusBookmarks = async () => {
        if (aiStatusSyncInFlight) return;
        const targetIds = getAiStatusSyncTargetIds();
        if (targetIds.length === 0) {
            stopAiStatusSync();
            return;
        }

        aiStatusSyncInFlight = true;
        try {
            const data = await ZM.api.fetchBookmarkList({
                ids: targetIds,
                limit: Math.min(200, Math.max(targetIds.length, 1))
            });
            const list = Array.isArray(data)
                ? data
                : Array.isArray(data?.items)
                    ? data.items
                    : Array.isArray(data?.data)
                        ? data.data
                        : [];

            if (mergeAiStatusUpdates(list)) {
                ZM.filter.syncFilters();
                ZM.filter.renderAll();
                setTimeout(updatePageJumpControls, 0);
            }

            const byId = new Map(list.map((item) => [String(item.id || ''), item]));
            aiStatusTrackedIds.forEach((meta, id) => {
                const item = byId.get(String(id));
                if (!item) return;
                const itemTaskId = String(item.aiTaskId || '');
                const expectedTaskId = String(meta.taskId || '');
                const status = String(item.aiStatus || '').toLowerCase();
                const sameTask = !expectedTaskId || itemTaskId === expectedTaskId;
                if (sameTask && !isAiStatusActive(status)) {
                    aiStatusTrackedIds.delete(id);
                    return;
                }
                const age = Date.now() - Number(meta.startedAt || 0);
                if (age > 5 * 60 * 1000) aiStatusTrackedIds.delete(id);
            });
        } catch (error) {
            console.warn('[AI Status Sync] Failed:', error.message);
        } finally {
            aiStatusSyncInFlight = false;
            if (getAiStatusSyncTargetIds().length === 0) stopAiStatusSync();
        }
    };

    const scheduleAiStatusSync = (options = {}) => {
        const explicitIds = Array.isArray(options.ids)
            ? options.ids
            : options.id
                ? [options.id]
                : [];
        explicitIds.map((id) => String(id || '').trim()).filter(Boolean).forEach((id) => {
            aiStatusTrackedIds.set(id, {
                taskId: String(options.taskId || ''),
                startedAt: Date.now()
            });
        });

        const targetIds = getAiStatusSyncTargetIds();
        if (targetIds.length === 0) {
            stopAiStatusSync();
            return;
        }
        if (!aiStatusSyncTimer) {
            aiStatusSyncTimer = window.setInterval(syncAiStatusBookmarks, AI_STATUS_SYNC_INTERVAL_MS);
        }
        if (options.immediate) syncAiStatusBookmarks();
    };

    ZM.scheduleAiStatusSync = scheduleAiStatusSync;

    let loadMoreFrame = 0;
    const maybeLoadMoreBookmarks = () => {
        if (loadMoreFrame) return;
        loadMoreFrame = requestAnimationFrame(() => {
            loadMoreFrame = 0;
            if (state.pagination.loading || !state.pagination.hasMore) return;
            if (ZM.theme?.currentView === 'desktop') return;
            const threshold = Math.max(900, window.innerHeight * 1.2);
            const scrollBottom = window.scrollY + window.innerHeight;
            const docHeight = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
            if (docHeight <= window.innerHeight + 32) return;
            if (scrollBottom >= docHeight - threshold) {
                loadMoreBookmarks();
            }
        });
    };

    let jumpBottomRunning = false;
    let jumpScrollToken = 0;

    const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    const waitForPaint = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

    const waitForPaginationIdle = async () => {
        let guard = 0;
        while (state.pagination.loading && guard < 80) {
            guard += 1;
            await delay(50);
        }
    };

    const pickImageFile = () => new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.className = 'hidden';
        document.body.appendChild(input);
        input.addEventListener('change', () => {
            const file = input.files?.[0] || null;
            input.remove();
            resolve(file);
        }, { once: true });
        input.click();
    });

    const pickCoverFile = pickImageFile;
    const pickIconFile = pickImageFile;

    const appendCoverCacheBust = (url, version) => {
        const value = ZM.normalizeText(url);
        if (!value || value.startsWith('data:')) return value;
        const token = encodeURIComponent(String(version || Date.now()));
        return `${value}${value.includes('?') ? '&' : '?'}v=${token}`;
    };

    const withCoverCacheBust = (bookmark, version) => {
        const token = version || Date.now();
        return {
            ...bookmark,
            ogImage: appendCoverCacheBust(bookmark?.ogImage, token),
            ogImageFull: appendCoverCacheBust(bookmark?.ogImageFull, token),
            ogImageThumb: appendCoverCacheBust(bookmark?.ogImageThumb, token)
        };
    };

    const withIconCacheBust = (bookmark, version) => {
        const token = version || Date.now();
        return {
            ...bookmark,
            favicon: appendCoverCacheBust(bookmark?.favicon, token)
        };
    };

    const getPageBottom = () => Math.max(
        0,
        Math.max(document.documentElement.scrollHeight, document.body.scrollHeight) - window.innerHeight
    );

    const updatePageJumpControls = () => {
        if (!elements.pageJumpControls || !elements.scrollTopBtn || !elements.scrollBottomBtn) return;
        const bottom = getPageBottom();
        const y = Math.ceil(window.scrollY);
        const hasScrollableContent = bottom > 16 || state.pagination.hasMore;
        const isAtTop = y <= 8;
        const isAtBottom = !state.pagination.hasMore && y >= bottom - 8;
        const hideJumpControls = !hasScrollableContent || isAtTop || isAtBottom;

        elements.pageJumpControls.classList.toggle('hidden', hideJumpControls);
        elements.scrollTopBtn.classList.toggle('hidden', hideJumpControls);
        elements.scrollBottomBtn.classList.toggle('hidden', hideJumpControls);
        elements.scrollTopBtn.disabled = hideJumpControls;
        elements.scrollBottomBtn.disabled = jumpBottomRunning || hideJumpControls;
    };

    const scrollToPageTop = () => {
        jumpScrollToken += 1;
        jumpBottomRunning = false;
        elements.scrollBottomBtn?.classList.remove('is-loading');
        window.scrollTo({ top: 0, behavior: 'auto' });
        requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'auto' }));
        setTimeout(updatePageJumpControls, 80);
    };

    const scrollToPageBottom = async () => {
        if (jumpBottomRunning) return;
        jumpBottomRunning = true;
        const runToken = ++jumpScrollToken;
        elements.scrollBottomBtn?.classList.add('is-loading');
        updatePageJumpControls();

        try {
            let guard = 0;
            let stableBottomPasses = 0;
            while (guard < 160 && runToken === jumpScrollToken) {
                guard += 1;
                const beforeBottom = getPageBottom();
                window.scrollTo({ top: beforeBottom, behavior: 'auto' });
                await waitForPaint();
                ZM.render?.renderVirtualWindow?.();
                await waitForPaint();
                await waitForPaginationIdle();

                if (runToken !== jumpScrollToken) break;
                if (state.pagination.hasMore) {
                    stableBottomPasses = 0;
                    await loadMoreBookmarks();
                    await waitForPaginationIdle();
                    await waitForPaint();
                    continue;
                }

                const afterBottom = getPageBottom();
                window.scrollTo({ top: afterBottom, behavior: 'auto' });
                stableBottomPasses = Math.abs(afterBottom - beforeBottom) <= 2 ? stableBottomPasses + 1 : 0;
                if (stableBottomPasses >= 2) break;
            }
            if (runToken === jumpScrollToken) {
                window.scrollTo({ top: getPageBottom(), behavior: 'auto' });
            }
            if (runToken === jumpScrollToken && state.pagination.hasMore) {
                ZM.showToast('已到达当前已加载内容底部，继续向下会加载更多', 'info');
            }
        } finally {
            if (runToken === jumpScrollToken) {
                jumpBottomRunning = false;
                elements.scrollBottomBtn?.classList.remove('is-loading');
                setTimeout(updatePageJumpControls, 220);
            }
        }
    };

    const initPageJumpControls = () => {
        if (!elements.pageJumpControls || !elements.scrollTopBtn || !elements.scrollBottomBtn) return;
        elements.scrollTopBtn.addEventListener('click', scrollToPageTop);
        elements.scrollBottomBtn.addEventListener('click', scrollToPageBottom);
        window.addEventListener('scroll', updatePageJumpControls, { passive: true });
        document.addEventListener('scroll', updatePageJumpControls, { passive: true, capture: true });
        window.addEventListener('resize', updatePageJumpControls);
        window.setInterval(updatePageJumpControls, 500);
        updatePageJumpControls();
    };

    // 暴露 fetchBookmarks 给其他模块使用
    ZM.fetchBookmarks = fetchBookmarks;
    ZM.loadMoreBookmarks = loadMoreBookmarks;
    ZM.fetchAllBookmarks = fetchAllBookmarks;
    ZM.ensureDesktopBookmarksLoaded = ensureDesktopBookmarksLoaded;
    ZM.onViewChanged = (view) => {
        if (view === 'desktop') {
            ensureDesktopBookmarksLoaded();
            return;
        }
        if (bookmarkListStale) {
            bookmarkListStale = false;
            fetchBookmarks();
            return;
        }
        ZM.filter?.updateBookmarkCount?.();
        ZM.filter?.updateFilterSummary?.();
        setTimeout(updatePageJumpControls, 0);
    };
    ZM.searchBookmarks = fetchBookmarks;

    // ─── 卡片动作处理 ─────────────────────────────────────────────────────────

    const uploadBookmarkIcon = async (id, triggerEl = null) => {
        const bookmark = findLoadedBookmark(id);
        if (!bookmark) {
            ZM.showToast('书签不存在或已失效', 'error');
            return;
        }
        try {
            const file = await pickIconFile();
            if (!file) return;
            if (triggerEl) triggerEl.disabled = true;
            ZM.showToast('正在上传图标...', 'info');
            const result = await ZM.api.uploadIcon(id, file);
            if (!result?.success || !result.bookmark) {
                throw new Error(result?.error || '上传图标失败');
            }
            const updatedIdx = state.bookmarks.findIndex((item) => item.id === id);
            const freshBookmark = withIconCacheBust(result.bookmark, result.iconVersion || result.bookmark.updatedAt);
            if (updatedIdx !== -1) {
                state.bookmarks[updatedIdx] = ZM.normalizeBookmark({
                    ...state.bookmarks[updatedIdx],
                    ...freshBookmark
                });
            }
            mergeDesktopBookmarkUpdate(freshBookmark);
            ZM.filter.syncFilters();
            ZM.filter.renderAll();
            ZM.showToast(result.clientFallback ? '图标已上传（刷新服务后会使用后端压缩存储）' : '图标已上传', 'success');
        } catch (err) {
            console.error('[upload-icon] Error:', err);
            ZM.showToast(err.message || '上传图标失败', 'error');
        } finally {
            if (triggerEl) triggerEl.disabled = false;
        }
    };

    ZM.uploadBookmarkIcon = uploadBookmarkIcon;

    const handleCardClick = async (el) => {
        const action = el.dataset.action;
        const id = el.dataset.id || '';
        const bookmark = findLoadedBookmark(id);

        if (action === 'open') {
            const url = el.dataset.url || '';
            const title = el.dataset.title || '';
            if (url) ZM.showJumpConfirm(url, title);
            return;
        }
        if (action === 'copy') {
            const url = el.dataset.url || '';
            if (url && navigator.clipboard) {
                navigator.clipboard.writeText(url)
                    .then(() => ZM.showToast('链接已复制'))
                    .catch(() => ZM.showToast('复制失败', 'error'));
            }
            return;
        }
        if (action === 'filter-cat') {
            ZM.filter.doFilterByCategory(el.dataset.cat || '');
            return;
        }
        if (action === 'filter-tag') {
            ZM.filter.doFilterByTag(el.dataset.tag || '');
            return;
        }

        if (!bookmark) {
            ZM.showToast('书签不存在或已失效，已刷新', 'error');
            await fetchBookmarks();
            return;
        }

        const writeActions = new Set(['add-whitelist', 'check-link', 'toggle-star', 'toggle-archive']);
        if (writeActions.has(action) && !canWrite()) {
            ZM.showToast('请先登录后再操作', 'warning');
            return;
        }

        const manageActions = new Set(['edit', 'refresh-ai', 'refresh-cover', 'upload-cover', 'upload-icon']);
        if (manageActions.has(action) && (!canWrite() || bookmark.canManage === false)) {
            ZM.showToast('只能编辑自己添加的书签，或由管理员处理', 'warning');
            return;
        }
        if (action === 'delete' && (!canWrite() || bookmark.canDelete === false)) {
            ZM.showToast('只能删除自己添加的书签，或由管理员处理', 'warning');
            return;
        }

        if (action === 'edit') {
            ZM.modal.openModal('edit', bookmark);
        } else if (action === 'delete') {
            ZM.modal.showDeleteDialog(bookmark);
        } else if (action === 'add-whitelist') {
            const domain = el.dataset.domain || ZM.getHostname(bookmark.safeUrl || bookmark.url || '');
            if (!domain) {
                ZM.showToast('无法获取域名', 'error');
                return;
            }
            try {
                el.disabled = true;
                await ZM.api.addToWhitelist(domain);
                const checkedAt = new Date().toISOString();
                const updated = {
                    ...bookmark,
                    status: 'active',
                    statusCode: 0,
                    lastChecked: checkedAt,
                    updatedAt: checkedAt
                };
                applyBookmarkUpdates(updated);
                ZM.showToast(`已将 ${domain} 加入白名单`, 'success');
            } catch (err) {
                ZM.showToast(err.message || '添加白名单失败', 'error');
            } finally {
                el.disabled = false;
            }
        } else if (action === 'toggle-star') {
            await optimisticUpdate(id, { starred: !bookmark.starred });
        } else if (action === 'toggle-archive') {
            await optimisticUpdate(id, { archived: !bookmark.archived });
            ZM.showToast(bookmark.archived ? '已取消归档' : '已归档');
        } else if (action === 'refresh-ai') {
            try {
                el.disabled = true;
                const result = await ZM.api.enqueueAiRecognition([id], true);
                const updatedIdx = state.bookmarks.findIndex((b) => b.id === id);
                if (updatedIdx !== -1) {
                    state.bookmarks[updatedIdx] = ZM.normalizeBookmark({
                        ...state.bookmarks[updatedIdx],
                        aiStatus: 'pending',
                        aiTaskId: result?.task?.id || '',
                        aiError: '',
                        aiUpdatedAt: new Date().toISOString(),
                    });
                }
                ZM.filter.renderAll();
                scheduleAiStatusSync({ ids: [id], taskId: result?.task?.id || '', immediate: true });
                ZM.showToast('已加入后台 AI 识别队列', 'success');
            } catch (err) {
                ZM.showToast(err.message || '加入 AI 队列失败', 'error');
            } finally {
                el.disabled = false;
            }
        } else if (action === 'upload-icon') {
            await uploadBookmarkIcon(id, el);
        } else if (action === 'upload-cover') {
            try {
                const file = await pickCoverFile();
                if (!file) return;
                el.disabled = true;
                ZM.showToast('正在上传封面...', 'info');
                const result = await ZM.api.uploadCover(id, file);
                if (!result?.success || !result.bookmark) {
                    throw new Error(result?.error || '上传封面失败');
                }
                const updatedIdx = state.bookmarks.findIndex((b) => b.id === id);
                if (updatedIdx !== -1) {
                    const freshBookmark = withCoverCacheBust(result.bookmark, result.coverVersion || result.bookmark.updatedAt);
                    state.bookmarks[updatedIdx] = ZM.normalizeBookmark({
                        ...state.bookmarks[updatedIdx],
                        ...freshBookmark
                    });
                }
                ZM.filter.syncFilters();
                ZM.filter.renderAll();
                ZM.showToast('封面已上传', 'success');
            } catch (err) {
                console.error('[upload-cover] Error:', err);
                ZM.showToast(err.message || '上传封面失败', 'error');
            } finally {
                el.disabled = false;
            }
        } else if (action === 'refresh-cover') {
            try {
                const renderedItem = el.closest('.card, .list-row') ||
                    document.querySelector(`.card[data-bookmark-id="${CSS.escape(id)}"], .list-row[data-bookmark-id="${CSS.escape(id)}"]`);
                ZM.showToast('正在刷新封面...', 'info');
                const result = await ZM.api.requestJson('/api/fetch-cover', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ id, url: bookmark.safeUrl || bookmark.url, force: true })
                });
                if (result?.success && result.ogImage) {
                    const updatedIdx = state.bookmarks.findIndex(b => b.id === id);
                    const freshResult = withCoverCacheBust(result, result.coverVersion || Date.now());
                    if (updatedIdx !== -1) {
                        state.bookmarks[updatedIdx] = ZM.normalizeBookmark({ ...state.bookmarks[updatedIdx], ...freshResult });
                    }
                    const coverEl = renderedItem?.querySelector('.card-cover');
                    const placeholderEl = renderedItem?.querySelector('[data-cover-id]');
                    const targetEl = coverEl || placeholderEl;
                    if (targetEl) {
                        const updated = state.bookmarks[updatedIdx] || ZM.normalizeBookmark(result);
                        const cardImage = updated.ogImageThumb || updated.ogImage;
                        const fullImage = updated.ogImageFull || updated.ogImage;
                        const isBase64 = cardImage.startsWith('data:');
                        const imageUrl = isBase64 ? cardImage : ZM.escapeHtml(cardImage);
                        const fullUrl = ZM.escapeHtml(fullImage || cardImage);
                        targetEl.innerHTML = `
                            <img src="${imageUrl}" alt="${ZM.escapeHtml(updated.title || '书签')} 封面" loading="lazy"
                                class="w-full h-full object-cover cursor-pointer"
                                data-image-url="${imageUrl}"
                                data-full-image-url="${fullUrl}"
                                onclick="cancelCoverHover('${id}'); openCoverLightbox(this.dataset.fullImageUrl || this.src)"
                                onerror="this.style.opacity='0.3'; this.src='data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 100 100%22%3E%3Crect fill=%22%23ccc%22 width=%22100%22 height=%22100%22/%3E%3Ctext x=%2250%22 y=%2255%22 text-anchor=%22middle%22 fill=%22%23999%22 font-size=%2212%22%3E加载失败%3C/text%3E%3C/svg%3E'">`;
                        if (placeholderEl && !coverEl) {
                            placeholderEl.classList.add('card-cover');
                            placeholderEl.removeAttribute('data-cover-id');
                        }
                    } else {
                        ZM.render.renderVirtualWindow?.();
                    }
                    ZM.showToast('封面已更新', 'success');
                } else {
                    ZM.showToast('封面获取失败', 'error');
                }
            } catch (err) {
                console.error('[refresh-cover] Error:', err);
                ZM.showToast('刷新封面失败', 'error');
            }
        } else if (action === 'check-link') {
            // 单条链接检测
            try {
                // 更新状态圆点为加载中
                const card = document.querySelector(`.card[data-bookmark-id="${CSS.escape(id)}"]`);
                const dot = card ? card.querySelector('.status-dot') : null;
                if (dot) {
                    dot.className = 'status-dot status-unknown';
                    dot.title = '检测中...';
                }
                const result = await ZM.api.checkSingleLink(id);
                if (result?.success) {
                    const idx = state.bookmarks.findIndex(b => b.id === id);
                    if (idx !== -1) {
                        state.bookmarks[idx] = ZM.normalizeBookmark({
                            ...state.bookmarks[idx],
                            status: result.status,
                            statusCode: result.statusCode,
                            lastChecked: result.lastChecked
                        });
                    }
                    // 更新状态圆点
                    if (dot) {
                        const statusClass = result.status === 'active' ? 'status-active' : result.status === 'dead' ? 'status-dead' : 'status-unknown';
                        const statusBaseTitle = result.status === 'active' ? '链接正常' : result.status === 'dead' ? '链接失效' : '状态未知';
                        dot.className = `status-dot ${statusClass}`;
                        dot.title = result.lastChecked ? `${statusBaseTitle} · 上次检测: ${ZM.relativeTime(result.lastChecked)}` : statusBaseTitle;
                    }
                    const statusMsg = result.status === 'active' ? '链接正常' : result.status === 'dead' ? '链接失效' : '状态未知';
                    ZM.filter.syncFilters();
                    ZM.filter.renderAll();
                    ZM.showToast(`检测完成：${statusMsg}`, result.status === 'dead' ? 'warning' : 'success');
                }
            } catch (err) {
                ZM.showToast(err.message || '检测失败', 'error');
                // 恢复圆点
                const card = document.querySelector(`.card[data-bookmark-id="${CSS.escape(id)}"], .list-row[data-bookmark-id="${CSS.escape(id)}"]`);
                const dot = card ? card.querySelector('.status-dot') : null;
                if (dot) {
                    const statusClass = bookmark.status === 'active' ? 'status-active' : bookmark.status === 'dead' ? 'status-dead' : 'status-unknown';
                    dot.className = `status-dot ${statusClass}`;
                }
            }
        }
    };

    // 点击事件委托（grid + list）
    const onGridListClick = (e) => {
        const anchor = e.target.closest('a[data-action]');
        if (anchor) e.preventDefault();
        if (state.selectMode) {
            ZM.selection.handleSelectModeClick(e);
            return;
        }
        const el = e.target.closest('[data-action]');
        if (el) handleCardClick(el);
    };

    elements.grid.addEventListener('click', onGridListClick);
    if (elements.list) elements.list.addEventListener('click', onGridListClick);
    if (elements.desktop) elements.desktop.addEventListener('click', onGridListClick);

    // ─── 导入弹窗 ─────────────────────────────────────────────────────────────

    const showImportDialog = () => {
        if (!canWrite()) {
            ZM.showToast('请先登录后再导入书签', 'warning');
            return;
        }
        const existing = document.querySelector('[data-dialog="import"]');
        if (existing) existing.remove();

        const overlay = document.createElement('div');
        overlay.dataset.dialog = 'import';
        overlay.className = 'fixed inset-0 bg-black/50 dark:bg-black/70 backdrop-blur-sm z-[70] flex items-center justify-center p-4';

        overlay.innerHTML = `
            <div class="modal-box w-full max-w-lg rounded-2xl p-7">
                <div class="flex justify-between items-center mb-5">
                    <h2 class="text-lg font-semibold tracking-tight">导入书签</h2>
                    <button id="closeImportModal" class="action-btn opacity-60 hover:opacity-100"><i class="fas fa-times text-sm"></i></button>
                </div>
                <div id="importDropZone"
                     class="border-2 border-dashed rounded-xl flex flex-col items-center justify-center gap-3 cursor-pointer transition-all mb-4"
                     style="height:150px; border-color: rgba(128,128,128,0.3);">
                    <i class="fas fa-cloud-upload-alt text-3xl opacity-30" id="importDropIcon"></i>
                    <div class="text-center">
                        <p class="text-sm opacity-60" id="importDropText">将文件拖拽到此处</p>
                        <p class="text-xs opacity-40 mt-1">支持 JSON、HTML、CSV 格式</p>
                    </div>
                    <input type="file" id="importFileInDialog" accept=".json,.html,.htm,.csv" class="hidden">
                </div>
                <div class="flex justify-center mb-5">
                    <button id="importSelectFileBtn" class="secondary-btn px-5 py-2 rounded-xl text-sm font-medium flex items-center gap-2">
                        <i class="fas fa-folder-open text-xs"></i> 选择文件
                    </button>
                </div>
                <div id="importSelectedFile" class="hidden mb-4 px-3 py-2.5 rounded-xl text-sm flex items-center gap-2"
                     style="background: rgba(77,163,255,0.08); border: 1px solid rgba(77,163,255,0.2);">
                    <i class="fas fa-file text-xs" style="color:var(--accent)"></i>
                    <span id="importSelectedFileName" class="truncate flex-1 opacity-70"></span>
                    <button id="importClearFile" class="opacity-40 hover:opacity-80 flex-shrink-0"><i class="fas fa-times text-xs"></i></button>
                </div>
                <label class="flex items-start gap-2.5 mb-5 text-sm cursor-pointer select-none">
                    <input type="checkbox" id="importAiToggle" checked class="mt-0.5" style="accent-color:var(--accent)">
                    <span class="min-w-0">
                        <span class="block font-medium">导入时 AI 识别</span>
                        <span class="block text-xs opacity-50 mt-0.5">自动补全标题、描述、分类和标签；导入大量书签时会更慢。</span>
                    </span>
                </label>
                <div id="importProgressPanel" class="hidden mb-5 rounded-xl border border-black/5 dark:border-white/10 p-3.5"
                     style="background: rgba(77,163,255,0.06);">
                    <div class="flex items-center justify-between gap-3 mb-2">
                        <div class="min-w-0">
                            <div id="importProgressPhase" class="text-sm font-medium truncate">准备导入</div>
                            <div id="importProgressMessage" class="text-xs opacity-50 truncate mt-0.5">等待开始</div>
                        </div>
                        <div id="importProgressPercent" class="text-sm font-semibold flex-shrink-0" style="color:var(--accent)">0%</div>
                    </div>
                    <div class="h-2 rounded-full overflow-hidden bg-black/10 dark:bg-white/10 mb-2.5">
                        <div id="importProgressFill" class="h-full rounded-full transition-all duration-300" style="width:0%; background:var(--accent);"></div>
                    </div>
                    <div id="importProgressStats" class="text-xs opacity-50">处理 0/0 · 导入 0 · 跳过 0</div>
                </div>
                <div class="flex justify-end gap-2">
                    <button id="importCancelBtn" class="secondary-btn px-5">取消</button>
                    <button id="importPauseBtn" class="secondary-btn px-5 hidden" type="button">
                        <i class="fas fa-pause text-xs mr-1.5"></i>暂停
                    </button>
                    <button id="importConfirmBtn" class="primary-btn px-5" disabled style="opacity:0.4;cursor:not-allowed;">导入</button>
                </div>
            </div>`;

        document.body.appendChild(overlay);

        let importJobId = '';
        let importPollTimer = null;
        let importing = false;
        let importFinished = false;
        let selectedFile = null;

        const closeModal = () => {
            if (importPollTimer) {
                clearInterval(importPollTimer);
                importPollTimer = null;
            }
            if (importing && !importFinished) {
                ZM.showToast('导入仍在进行，可先暂停后等待完成', 'info');
                return;
            }
            overlay.remove();
        };
        overlay.querySelector('#closeImportModal').addEventListener('click', closeModal);
        overlay.querySelector('#importCancelBtn').addEventListener('click', closeModal);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });
        overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

        const dropZone = overlay.querySelector('#importDropZone');
        const fileInput = overlay.querySelector('#importFileInDialog');
        const selectedFileBar = overlay.querySelector('#importSelectedFile');
        const selectedFileName = overlay.querySelector('#importSelectedFileName');
        const confirmBtn = overlay.querySelector('#importConfirmBtn');
        const importAiToggle = overlay.querySelector('#importAiToggle');
        const pauseBtn = overlay.querySelector('#importPauseBtn');
        const cancelBtn = overlay.querySelector('#importCancelBtn');
        const progressPanel = overlay.querySelector('#importProgressPanel');
        const progressPhase = overlay.querySelector('#importProgressPhase');
        const progressMessage = overlay.querySelector('#importProgressMessage');
        const progressPercent = overlay.querySelector('#importProgressPercent');
        const progressFill = overlay.querySelector('#importProgressFill');
        const progressStats = overlay.querySelector('#importProgressStats');
        const isDark = document.documentElement.classList.contains('dark');

        const setFile = (file) => {
            if (!file) return;
            selectedFile = file;
            selectedFileName.textContent = file.name;
            selectedFileBar.classList.remove('hidden');
            confirmBtn.disabled = false;
            confirmBtn.style.opacity = '1';
            confirmBtn.style.cursor = '';
            // 拖拽区域显示文件名
            overlay.querySelector('#importDropText').textContent = '文件已选择，点击"导入"开始上传';
            dropZone.style.borderColor = 'rgba(77,163,255,0.6)';
            overlay.querySelector('#importDropIcon').style.color = 'var(--accent)';
        };

        const clearFile = () => {
            selectedFile = null;
            fileInput.value = '';
            selectedFileBar.classList.add('hidden');
            confirmBtn.disabled = true;
            confirmBtn.style.opacity = '0.4';
            confirmBtn.style.cursor = 'not-allowed';
            overlay.querySelector('#importDropText').textContent = '将文件拖拽到此处';
            dropZone.style.borderColor = isDark ? 'rgba(255,255,255,0.15)' : 'rgba(128,128,128,0.3)';
            overlay.querySelector('#importDropIcon').style.color = '';
        };

        const setImportControlsLocked = (locked) => {
            dropZone.style.pointerEvents = locked ? 'none' : '';
            dropZone.style.opacity = locked ? '0.55' : '';
            fileInput.disabled = locked;
            importAiToggle.disabled = locked;
            overlay.querySelector('#importSelectFileBtn').disabled = locked;
            overlay.querySelector('#importClearFile').disabled = locked;
        };

        const renderImportProgress = (job) => {
            if (!job) return;
            const percent = Math.max(0, Math.min(100, Number(job.progress || 0)));
            progressPanel.classList.remove('hidden');
            progressPhase.textContent = job.phase || '导入中';
            progressMessage.textContent = job.message || '';
            progressPercent.textContent = `${Math.round(percent)}%`;
            progressFill.style.width = `${percent}%`;
            progressStats.textContent = `处理 ${job.processed || 0}/${job.total || 0} · 导入 ${job.imported || 0} · 跳过 ${job.skipped || 0} · AI ${job.aiAnalyzed || 0}/${job.aiFailed || 0}`;
            ZM.updateFloatingTaskProgress?.('import', {
                title: ['paused', 'pausing'].includes(job.state) ? '导入已暂停' : job.state === 'done' ? '导入完成' : job.state === 'failed' ? '导入失败' : '正在导入书签',
                message: job.message || job.phase || '',
                stats: progressStats.textContent,
                percent,
                done: ['done', 'failed'].includes(job.state)
            });

            if (['paused', 'pausing'].includes(job.state)) {
                pauseBtn.innerHTML = '<i class="fas fa-play text-xs mr-1.5"></i>继续';
                pauseBtn.disabled = job.state === 'pausing';
            } else {
                pauseBtn.innerHTML = '<i class="fas fa-pause text-xs mr-1.5"></i>暂停';
                pauseBtn.disabled = !['running', 'queued'].includes(job.state);
            }

            if (job.state === 'done') {
                importing = false;
                importFinished = true;
                pauseBtn.classList.add('hidden');
                confirmBtn.classList.add('hidden');
                cancelBtn.textContent = '完成';
                progressFill.style.width = '100%';
            } else if (job.state === 'failed') {
                importing = false;
                importFinished = true;
                pauseBtn.classList.add('hidden');
                confirmBtn.disabled = false;
                confirmBtn.classList.remove('hidden');
                confirmBtn.innerHTML = '重新导入';
                cancelBtn.textContent = '关闭';
            }
        };

        const fetchImportJob = async () => {
            if (!importJobId) return null;
            const result = await ZM.api.requestJson(`/api/import/jobs/${encodeURIComponent(importJobId)}`);
            const job = result?.job;
            renderImportProgress(job);
            if (job && ['done', 'failed'].includes(job.state)) {
                if (importPollTimer) {
                    clearInterval(importPollTimer);
                    importPollTimer = null;
                }
                if (job.state === 'done') {
                    const aiText = job.aiAnalyzed ? `，AI 识别 ${job.aiAnalyzed} 条` : '';
                    ZM.showToast(`已导入 ${job.imported} 条书签，跳过 ${job.skipped} 条${aiText}`);
                    await fetchBookmarks();
                } else {
                    ZM.showToast(job.error || '导入失败', 'error');
                }
            }
            return job;
        };

        const startImportPolling = () => {
            if (importPollTimer) clearInterval(importPollTimer);
            importPollTimer = setInterval(() => {
                fetchImportJob().catch((err) => {
                    console.error('[Import Job Poll]', err);
                    ZM.showToast(err.message || '获取导入进度失败', 'error');
                    if (importPollTimer) {
                        clearInterval(importPollTimer);
                        importPollTimer = null;
                    }
                });
            }, 800);
        };

        overlay.querySelector('#importClearFile').addEventListener('click', (e) => {
            e.stopPropagation();
            clearFile();
        });

        // 点击拖拽区域触发文件选择
        dropZone.addEventListener('click', () => fileInput.click());
        overlay.querySelector('#importSelectFileBtn').addEventListener('click', () => fileInput.click());

        fileInput.addEventListener('change', (e) => {
            const file = e.target.files?.[0];
            if (file) setFile(file);
        });

        // 拖拽事件
        dropZone.addEventListener('dragover', (e) => {
            e.preventDefault();
            dropZone.style.borderColor = 'rgba(77,163,255,0.7)';
            dropZone.style.background = isDark ? 'rgba(77,163,255,0.08)' : 'rgba(77,163,255,0.05)';
        });
        dropZone.addEventListener('dragleave', (e) => {
            if (dropZone.contains(e.relatedTarget)) return;
            dropZone.style.background = '';
            if (!selectedFile) dropZone.style.borderColor = isDark ? 'rgba(255,255,255,0.15)' : 'rgba(128,128,128,0.3)';
        });
        dropZone.addEventListener('drop', (e) => {
            e.preventDefault();
            dropZone.style.background = '';
            const file = e.dataTransfer?.files?.[0];
            if (file) setFile(file);
        });

        // 确认导入
        confirmBtn.addEventListener('click', async () => {
            if (!selectedFile) return;
            importFinished = false;
            importing = true;
            importJobId = '';
            confirmBtn.disabled = true;
            confirmBtn.innerHTML = importAiToggle?.checked
                ? '<i class="fas fa-spinner fa-spin text-xs mr-1.5"></i>创建任务中...'
                : '<i class="fas fa-spinner fa-spin text-xs mr-1.5"></i>创建任务中...';
            pauseBtn.classList.remove('hidden');
            pauseBtn.disabled = true;
            setImportControlsLocked(true);
            progressPanel.classList.remove('hidden');
            progressPhase.textContent = '上传文件';
            progressMessage.textContent = '正在创建导入任务';
            progressPercent.textContent = '0%';
            progressFill.style.width = '0%';
            progressStats.textContent = '处理 0/0 · 导入 0 · 跳过 0 · AI 0/0';
            ZM.updateFloatingTaskProgress?.('import', {
                title: '正在导入书签',
                message: '正在创建导入任务',
                stats: '处理 0/0 · 导入 0 · 跳过 0 · AI 0/0',
                percent: 0
            });
            const formData = new FormData();
            formData.append('file', selectedFile);
            formData.append('ai', importAiToggle?.checked ? '1' : '0');
            try {
                const result = await ZM.api.requestJson('/api/import/jobs', { method: 'POST', body: formData });
                const job = result?.job;
                if (!job?.id) throw new Error('创建导入任务失败');
                importJobId = job.id;
                renderImportProgress(job);
                confirmBtn.classList.add('hidden');
                startImportPolling();
                await fetchImportJob();
            } catch (err) {
                ZM.showToast(err.message || '导入失败', 'error');
                importing = false;
                importFinished = true;
                setImportControlsLocked(false);
                pauseBtn.classList.add('hidden');
                confirmBtn.disabled = false;
                confirmBtn.innerHTML = '导入';
            }
        });

        pauseBtn.addEventListener('click', async () => {
            if (!importJobId) return;
            pauseBtn.disabled = true;
            try {
                const isPaused = pauseBtn.textContent.includes('继续');
                const endpoint = isPaused ? 'resume' : 'pause';
                const result = await ZM.api.requestJson(`/api/import/jobs/${encodeURIComponent(importJobId)}/${endpoint}`, { method: 'POST' });
                renderImportProgress(result?.job);
            } catch (err) {
                ZM.showToast(err.message || '操作失败', 'error');
                pauseBtn.disabled = false;
            }
        });

        // 深色模式适配初始边框
        if (isDark) dropZone.style.borderColor = 'rgba(255,255,255,0.15)';
    };

    elements.importBtn.addEventListener('click', showImportDialog);

    // ─── 检测链接 ─────────────────────────────────────────────────────────────

    // 显示白名单管理弹窗
    const showWhitelistDialog = async () => {
        if (!canWrite()) {
            ZM.showToast('请先登录后再管理白名单', 'warning');
            return;
        }
        const existing = document.querySelector('[data-dialog="whitelist"]');
        if (existing) existing.remove();

        // 完全复用 tagManageModal 的 DOM 结构和类名，确保样式一致
        const overlay = document.createElement('div');
        overlay.dataset.dialog = 'whitelist';
        // 与 #tagManageModal 使用相同的类名
        overlay.className = 'fixed inset-0 bg-black/50 dark:bg-black/70 backdrop-blur-sm z-[70] flex items-center justify-center p-4';

        overlay.innerHTML = `
            <div class="modal-box w-full max-w-lg rounded-2xl p-7 max-h-[80vh] flex flex-col">
                <div class="flex justify-between items-center mb-4">
                    <h2 class="text-lg font-semibold tracking-tight">白名单管理</h2>
                    <button id="closeWhitelistModal" class="action-btn opacity-60 hover:opacity-100"><i class="fas fa-times text-sm"></i></button>
                </div>
                <p class="text-xs opacity-50 mb-4">白名单内的域名在检测链接时直接标记为「正常」，不发送网络请求。</p>
                <div class="flex gap-2 mb-4">
                    <input type="text" id="whitelistInput" placeholder="输入域名，如 example.com" class="input-field flex-1 text-sm">
                    <button type="button" id="whitelistAddBtn" class="primary-btn px-4 rounded-xl text-sm">添加</button>
                </div>
                <div id="whitelistItems" class="flex-1 overflow-y-auto space-y-1 text-sm">
                    <div class="text-center py-8 opacity-40"><i class="fas fa-spinner fa-spin mr-1"></i>加载中...</div>
                </div>
            </div>`;

        document.body.appendChild(overlay);

        // 关闭事件
        overlay.querySelector('#closeWhitelistModal').addEventListener('click', () => overlay.remove());
        overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
        overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') overlay.remove(); });

        // 渲染白名单列表
        const renderList = async () => {
            const listEl = overlay.querySelector('#whitelistItems');
            if (!listEl) return;
            try {
                const result = await ZM.api.getWhitelist();
                const list = result?.whitelist || [];
                if (list.length === 0) {
                    listEl.innerHTML = `
                        <div class="text-center py-10 opacity-40">
                            <i class="fas fa-shield-alt text-3xl mb-3 block opacity-20"></i>
                            <p class="text-sm">暂无白名单域名</p>
                            <p class="text-xs mt-1">检测链接时点击 <i class="fas fa-shield-alt"></i> 可快速添加</p>
                        </div>`;
                } else {
                    listEl.innerHTML = list.map(domain => `
                        <div class="flex items-center justify-between px-3 py-2.5 rounded-xl border border-black/5 dark:border-white/5"
                             style="background: rgba(0,0,0,0.02)" data-whitelist-domain="${ZM.escapeHtml(domain)}">
                            <div class="flex items-center gap-2.5 min-w-0">
                                <i class="fas fa-shield-alt text-xs opacity-40 flex-shrink-0" style="color:var(--accent)"></i>
                                <span class="text-sm font-mono truncate">${ZM.escapeHtml(domain)}</span>
                            </div>
                            <button type="button" data-remove-domain="${ZM.escapeHtml(domain)}"
                                    class="action-btn hover:!text-red-400 flex-shrink-0 ml-2" title="移除">
                                <i class="fas fa-trash-can text-xs"></i>
                            </button>
                        </div>`).join('');
                    listEl.querySelectorAll('[data-remove-domain]').forEach(btn => {
                        btn.addEventListener('click', async () => {
                            const d = btn.dataset.removeDomain;
                            try {
                                await ZM.api.removeFromWhitelist(d);
                                ZM.showToast(`已移除 ${d}`);
                                await renderList();
                            } catch (err) {
                                ZM.showToast(err.message || '移除失败', 'error');
                            }
                        });
                    });
                }
            } catch (err) {
                listEl.innerHTML = '<div class="text-center py-4 opacity-40 text-sm">加载失败</div>';
            }
        };

        // 添加域名
        const input = overlay.querySelector('#whitelistInput');
        const addBtn = overlay.querySelector('#whitelistAddBtn');
        const doAdd = async () => {
            const domain = input.value.trim();
            if (!domain) return;
            addBtn.disabled = true;
            try {
                const result = await ZM.api.addToWhitelist(domain);
                ZM.showToast(result?.message || `已添加 ${domain}`);
                input.value = '';
                await renderList();
            } catch (err) {
                ZM.showToast(err.message || '添加失败', 'error');
            } finally {
                addBtn.disabled = false;
                input.focus();
            }
        };
        addBtn.addEventListener('click', doAdd);
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') doAdd(); });

        await renderList();
        input.focus();
    };

    // 显示失效链接弹窗（带可点击 URL + 加入白名单按钮）
    const showDeadLinksDialog = (deadLinks) => {
        const existing = document.querySelector('[data-dialog="dead-links"]');
        if (existing) existing.remove();

        const overlay = document.createElement('div');
        overlay.dataset.dialog = 'dead-links';
        overlay.className = 'dead-links-dialog fixed inset-0 bg-black/50 backdrop-blur-sm z-[90] flex items-center justify-center p-4';

        // 用 data 属性存 id，动态绑定（避免 innerHTML 中的 JS 注入）
        const listHtml = deadLinks.map((link, i) => {
            const canDeleteItem = canWrite() && link.canDelete !== false;
            const actionsHtml = canWrite() ? `
                    <button type="button" class="whitelist-btn dead-link-icon-btn opacity-50 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10"
                            data-domain="${ZM.escapeHtml((() => { try { return new URL(link.url).hostname; } catch { return ''; } })())}"
                            data-dead-index="${i}"
                            title="将此域名加入白名单，下次不再检测">
                        <i class="fas fa-shield-alt text-[11px]"></i>
                    </button>
                    ${canDeleteItem ? `<button type="button" class="delete-dead-link-btn dead-link-icon-btn opacity-50 hover:opacity-100 hover:bg-red-500/10 hover:!text-red-500"
                            data-id="${ZM.escapeHtml(link.id || '')}"
                            data-dead-index="${i}"
                            title="删除这个失效书签">
                        <i class="fas fa-trash-can text-[11px]"></i>
                    </button>` : ''}` : '';
            return `
            <div class="dead-link-row py-3 border-b last:border-b-0 border-black/5 dark:border-white/5" data-dead-index="${i}" data-dead-id="${ZM.escapeHtml(link.id || '')}">
                <span class="status-dot status-dead mt-1.5 flex-shrink-0"></span>
                <div class="min-w-0 flex-1">
                    <div class="text-sm font-medium truncate">${ZM.escapeHtml(link.title || '未命名')}</div>
                    <a href="${ZM.escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer"
                       class="text-xs opacity-40 hover:opacity-80 truncate block font-mono hover:underline"
                       style="color:var(--accent)" title="在新标签页打开验证">${ZM.escapeHtml(link.url)}</a>
                </div>
                ${actionsHtml ? `<div class="dead-link-actions">${actionsHtml}</div>` : ''}
            </div>`;
        }).join('');

        overlay.innerHTML = `
            <div class="modal-box dead-links-box rounded-2xl p-6 flex flex-col">
                <div class="flex items-start sm:items-center gap-3 mb-4 flex-shrink-0">
                    <div class="w-10 h-10 rounded-full bg-red-100 dark:bg-red-900/30 flex items-center justify-center flex-shrink-0">
                        <i class="fas fa-link-slash text-red-500 text-base"></i>
                    </div>
                    <div class="min-w-0">
                        <h3 class="text-base font-semibold">发现 <span id="deadLinkCount">${deadLinks.length}</span> 个失效链接</h3>
                        <p class="text-xs opacity-50">点击 URL 可在新标签页验证，右侧按钮可加入白名单或删除单条</p>
                    </div>
                </div>
                <div id="deadLinkList" class="dead-links-list overflow-y-auto mb-5 rounded-lg bg-black/[0.02] dark:bg-white/[0.02] px-3 py-1">
                    ${listHtml}
                </div>
                <div class="dead-links-actions flex gap-3 pt-1 flex-shrink-0">
                    <button data-role="cancel" class="secondary-btn flex-1 py-2.5 rounded-xl text-sm font-medium transition-colors">关闭</button>
                    ${canWrite() ? `<button data-role="delete" class="flex-1 py-2.5 rounded-xl text-sm font-medium transition-colors flex items-center justify-center gap-1.5" style="background:#ef4444;color:#fff">
                        <i class="fas fa-trash-can text-xs mr-1.5"></i>删除全部失效链接
                    </button>` : ''}
                </div>
            </div>`;

        document.body.appendChild(overlay);

        overlay.querySelector('[data-role="cancel"]').addEventListener('click', () => overlay.remove());
        overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });

        // 白名单按钮
        const listEl = overlay.querySelector('#deadLinkList');
        const updateDeadLinkCount = (emptyMessage = '所有失效链接已处理') => {
            const remaining = listEl.querySelectorAll('.dead-link-row[data-dead-index]').length;
            const countEl = overlay.querySelector('#deadLinkCount');
            if (countEl) countEl.textContent = remaining;
            if (remaining === 0) {
                overlay.remove();
                ZM.showToast(emptyMessage);
            }
            return remaining;
        };

        listEl.querySelectorAll('.whitelist-btn').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const domain = btn.dataset.domain;
                const idx = parseInt(btn.dataset.deadIndex, 10);
                if (!domain) { ZM.showToast('无法获取域名', 'error'); return; }
                btn.disabled = true;
                try {
                    await ZM.api.addToWhitelist(domain);
                    ZM.showToast(`已将 ${domain} 加入白名单`);
                    // 从列表中移除该条
                    const row = listEl.querySelector(`.dead-link-row[data-dead-index="${idx}"]`);
                    if (row) row.remove();
                    updateDeadLinkCount();
                } catch (err) {
                    ZM.showToast(err.message || '添加白名单失败', 'error');
                    btn.disabled = false;
                }
            });
        });

        listEl.querySelectorAll('.delete-dead-link-btn').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const id = btn.dataset.id;
                const idx = parseInt(btn.dataset.deadIndex, 10);
                if (!id) { ZM.showToast('无法获取书签 ID', 'error'); return; }
                btn.disabled = true;
                btn.innerHTML = '<i class="fas fa-spinner fa-spin text-[11px]"></i>';
                try {
                    await ZM.api.deleteBookmark(id);
                    const row = listEl.querySelector(`.dead-link-row[data-dead-index="${idx}"]`);
                    if (row) row.remove();
                    removeBookmarksFromLoadedState(id);
                    ZM.filter.syncFilters();
                    ZM.filter.renderAll();
                    const remaining = updateDeadLinkCount('失效链接已清空');
                    if (remaining > 0) ZM.showToast('已删除这个失效书签', 'success');
                } catch (err) {
                    ZM.showToast(err.message || '删除失败', 'error');
                    btn.disabled = false;
                    btn.innerHTML = '<i class="fas fa-trash-can text-[11px]"></i>';
                }
            });
        });

        overlay.querySelector('[data-role="delete"]')?.addEventListener('click', async () => {
            if (!canWrite()) {
                ZM.showToast('请先登录后再删除失效链接', 'warning');
                return;
            }
            const deleteBtn = overlay.querySelector('[data-role="delete"]');
            deleteBtn.disabled = true;
            deleteBtn.innerHTML = '<i class="fas fa-spinner fa-spin text-xs mr-1.5"></i>删除中...';
            try {
                const result = await ZM.api.deleteDeadLinks();
                overlay.remove();
                ZM.showToast(result?.message || `已删除失效链接`, 'success');
                await fetchBookmarks();
            } catch (err) {
                ZM.showToast(err.message || '删除失败', 'error');
                deleteBtn.disabled = false;
                deleteBtn.innerHTML = '<i class="fas fa-trash-can text-xs mr-1.5"></i>删除全部失效链接';
            }
        });
    };

    // 显示重复链接弹窗（只读扫描，手动处理单条）
    const showDuplicateLinksDialog = (groups) => {
        const existing = document.querySelector('[data-dialog="duplicates"]');
        if (existing) existing.remove();

        const overlay = document.createElement('div');
        overlay.dataset.dialog = 'duplicates';
        overlay.className = 'duplicates-dialog fixed inset-0 bg-black/50 backdrop-blur-sm z-[90] flex items-center justify-center p-4';

        const groupHtml = groups.map((group, groupIndex) => {
            const rows = group.bookmarks.map((bookmark, itemIndex) => {
                const id = ZM.escapeHtml(bookmark.id || '');
                const safeUrl = ZM.normalizeUrl(bookmark.url || '');
                const title = ZM.escapeHtml(bookmark.title || '未命名');
                const url = ZM.escapeHtml(bookmark.url || '');
                const canManageItem = canWrite() && bookmark.canManage !== false && bookmark.canEdit !== false;
                const canDeleteItem = canWrite() && bookmark.canDelete !== false;
                const meta = [
                    bookmark.category || '未分类',
                    bookmark.createdAt ? ZM.relativeTime(bookmark.createdAt) : ''
                ].filter(Boolean).join(' · ');
                return `
                    <div class="duplicate-row py-2.5 border-b last:border-b-0 border-black/5 dark:border-white/5" data-duplicate-id="${id}">
                        <span class="text-[11px] opacity-30 font-mono w-5 flex-shrink-0 mt-0.5">${itemIndex + 1}</span>
                        <div class="min-w-0 flex-1">
                            <div class="text-sm font-medium truncate">${title}</div>
                            <a href="${ZM.escapeHtml(safeUrl || bookmark.url || '')}" target="_blank" rel="noopener noreferrer"
                               class="text-xs opacity-40 hover:opacity-80 truncate block font-mono hover:underline"
                               style="color:var(--accent)">${url}</a>
                            <div class="text-[11px] opacity-35 truncate">${ZM.escapeHtml(meta)}</div>
                        </div>
                        <div class="duplicate-actions">
                            <button type="button" class="dead-link-icon-btn opacity-50 hover:opacity-100"
                                    data-action="open" data-url="${ZM.escapeHtml(safeUrl || bookmark.url || '')}" data-title="${title}"
                                    title="打开链接"><i class="fas fa-arrow-up-right-from-square text-[11px]"></i></button>
                            ${canManageItem ? `<button type="button" class="dead-link-icon-btn opacity-50 hover:opacity-100"
                                    data-action="edit" data-id="${id}" title="编辑书签"><i class="fas fa-pen text-[11px]"></i></button>` : ''}
                            ${canDeleteItem ? `<button type="button" class="dead-link-icon-btn opacity-50 hover:opacity-100 hover:bg-red-500/10 hover:!text-red-500"
                                    data-action="delete" data-id="${id}" title="删除这个重复书签"><i class="fas fa-trash-can text-[11px]"></i></button>` : ''}
                        </div>
                    </div>`;
            }).join('');
            return `
                <section class="rounded-xl bg-black/[0.02] dark:bg-white/[0.02] p-3" data-duplicate-group="${groupIndex}">
                    <div class="flex items-center justify-between gap-3 mb-2">
                        <div class="min-w-0">
                            <div class="text-xs font-semibold opacity-70">重复组 ${groupIndex + 1} · ${group.count} 条</div>
                            <div class="text-[11px] opacity-35 truncate font-mono">${ZM.escapeHtml(group.normalizedUrl || '')}</div>
                        </div>
                    </div>
                    <div>${rows}</div>
                </section>`;
        }).join('');

        overlay.innerHTML = `
            <div class="modal-box duplicates-box rounded-2xl p-6 flex flex-col">
                <div class="flex items-start sm:items-center gap-3 mb-4 flex-shrink-0">
                    <div class="w-10 h-10 rounded-full bg-amber-100 dark:bg-amber-900/30 flex items-center justify-center flex-shrink-0">
                        <i class="fas fa-copy text-amber-500 text-base"></i>
                    </div>
                    <div class="min-w-0">
                        <h3 class="text-base font-semibold">发现 ${groups.length} 组重复链接</h3>
                        <p class="text-xs opacity-50">按规范化 URL 分组；请逐条打开、编辑或删除，不会自动合并。</p>
                    </div>
                </div>
                <div id="duplicateList" class="duplicates-list overflow-y-auto mb-5 space-y-3">
                    ${groupHtml}
                </div>
                <div class="flex gap-3 pt-1 flex-shrink-0">
                    <button data-role="close" class="secondary-btn flex-1 py-2.5 rounded-xl text-sm font-medium transition-colors">关闭</button>
                </div>
            </div>`;

        document.body.appendChild(overlay);
        overlay.querySelector('[data-role="close"]').addEventListener('click', () => overlay.remove());
        overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });

        overlay.querySelector('#duplicateList').addEventListener('click', async (e) => {
            const btn = e.target.closest('[data-action]');
            if (!btn) return;
            const action = btn.dataset.action;
            const id = btn.dataset.id || '';
            const bookmark = state.bookmarks.find((item) => item.id === id);

            if (action === 'open') {
                const url = btn.dataset.url || '';
                if (url) ZM.showJumpConfirm(url, btn.dataset.title || '');
                return;
            }

            if (!bookmark) {
                ZM.showToast('书签不存在或已刷新', 'error');
                await fetchBookmarks();
                return;
            }

            if (action === 'edit') {
                if (!canWrite() || bookmark.canManage === false || bookmark.canEdit === false) {
                    ZM.showToast('请先登录，或只编辑自己有权限的书签', 'warning');
                    return;
                }
                overlay.remove();
                ZM.modal.openModal('edit', bookmark);
                return;
            }

            if (action === 'delete') {
                if (!canWrite() || bookmark.canDelete === false) {
                    ZM.showToast('请先登录，或只删除自己有权限的书签', 'warning');
                    return;
                }
                if (!await ZM.showConfirm(`确定删除「${bookmark.title}」吗？此操作不可撤销。`)) return;
                btn.disabled = true;
                btn.innerHTML = '<i class="fas fa-spinner fa-spin text-[11px]"></i>';
                try {
                    await ZM.api.deleteBookmark(id);
                    removeBookmarksFromLoadedState(id);
                    ZM.filter.syncFilters();
                    ZM.filter.renderAll();
                    const row = overlay.querySelector(`.duplicate-row[data-duplicate-id="${CSS.escape(id)}"]`);
                    const group = row?.closest('[data-duplicate-group]');
                    row?.remove();
                    if (group && group.querySelectorAll('.duplicate-row').length <= 1) group.remove();
                    if (overlay.querySelectorAll('[data-duplicate-group]').length === 0) overlay.remove();
                    ZM.showToast('已删除重复书签');
                } catch (err) {
                    btn.disabled = false;
                    btn.innerHTML = '<i class="fas fa-trash-can text-[11px]"></i>';
                    ZM.showToast(err.message || '删除失败', 'error');
                }
            }
        });
    };

    const handleDuplicateLinksClick = async (trigger) => {
        if (trigger) trigger.disabled = true;
        try {
            const result = await ZM.api.getDuplicateLinks();
            const groups = Array.isArray(result?.groups) ? result.groups : [];
            if (groups.length === 0) {
                ZM.showToast('没有发现重复链接', 'success');
                return;
            }
            showDuplicateLinksDialog(groups);
        } catch (err) {
            ZM.showToast(err.message || '重复链接检测失败', 'error');
        } finally {
            if (trigger) trigger.disabled = false;
        }
    };

    const loadDesktopBackgroundLibrary = async () => {
        try {
            const result = await ZM.api.getBackgrounds?.();
            if (result?.success) ZM.render.setDesktopBackgroundLibrary?.(result);
            return result;
        } catch (error) {
            console.warn('[Backgrounds] Load failed:', error.message);
            return null;
        }
    };

    const getBackgroundPreviewStyle = (item = {}) => {
        if (item.type === 'uploaded' && item.url) {
            return 'background-image:linear-gradient(180deg,rgba(4,9,18,.10),rgba(4,9,18,.30)),url(' + ZM.escapeHtml(item.url) + ');background-size:cover;background-position:center;';
        }
        const cssId = item.cssId || String(item.id || '').replace(/^preset:/, '');
        const presets = {
            mountain: 'background:linear-gradient(180deg,#07172a 0%,#10223a 46%,#07111f 100%);',
            aurora: 'background:radial-gradient(circle at 18% 18%,rgba(124,240,214,.45),transparent 28%),linear-gradient(180deg,#081726 0%,#102f35 46%,#07131c 100%);',
            dawn: 'background:radial-gradient(circle at 50% 15%,rgba(255,214,162,.40),transparent 28%),linear-gradient(180deg,#233348 0%,#7d8fa1 52%,#182230 100%);',
            graphite: 'background:radial-gradient(circle at 24% 20%,rgba(148,163,184,.22),transparent 25%),linear-gradient(180deg,#0b0d12 0%,#1b2430 48%,#07080b 100%);'
        };
        return presets[cssId] || presets.mountain;
    };

    const pickDesktopBackgroundFile = () => new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.addEventListener('change', () => {
            const file = input.files?.[0] || null;
            input.remove();
            resolve(file);
        }, { once: true });
        document.body.appendChild(input);
        input.click();
    });

    const showDesktopBackgroundDialog = async (trigger) => {
        if (!canWrite()) {
            ZM.showToast('请先登录后再管理背景', 'warning');
            return;
        }
        document.querySelector('[data-dialog="desktop-backgrounds"]')?.remove();
        if (trigger) trigger.disabled = true;
        try {
            const result = await ZM.api.getBackgrounds();
            ZM.render.setDesktopBackgroundLibrary?.(result);
            const items = Array.isArray(result?.items) ? result.items : [];
            const active = String(result?.active || 'preset:mountain');
            const cardHtml = items.map((item) => {
                const id = ZM.escapeHtml(item.id || '');
                const label = ZM.escapeHtml(item.label || '背景图片');
                const isActive = String(item.id) === active;
                const canDelete = item.type === 'uploaded';
                return [
                    '<div class="background-card ' + (isActive ? 'active' : '') + '" data-background-id="' + id + '">',
                    '<button type="button" class="background-preview" data-background-action="select" data-background-id="' + id + '" style="' + getBackgroundPreviewStyle(item) + '" aria-label="使用' + label + '">' + (isActive ? '<span class="background-active-mark"><i class="fas fa-check"></i></span>' : '') + '</button>',
                    '<div class="background-meta"><div class="background-name" title="' + label + '">' + label + '</div><div class="background-type">' + (item.type === 'uploaded' ? '已上传' : '预设') + '</div></div>',
                    '<div class="background-actions">',
                    '<button type="button" class="secondary-btn px-2 py-1 rounded-lg text-[11px]" data-background-action="select" data-background-id="' + id + '" ' + (isActive ? 'disabled' : '') + '>' + (isActive ? '使用中' : '使用') + '</button>',
                    canDelete ? '<button type="button" class="secondary-btn px-2 py-1 rounded-lg text-[11px] text-red-500" data-background-action="delete" data-background-id="' + id + '">删除</button>' : '',
                    '</div></div>'
                ].join('');
            }).join('');
            const overlay = document.createElement('div');
            overlay.dataset.dialog = 'desktop-backgrounds';
            overlay.className = 'fixed inset-0 bg-black/50 dark:bg-black/70 backdrop-blur-sm z-[75] flex items-center justify-center p-4';
            overlay.innerHTML = [
                '<div class="modal-box w-full max-w-2xl rounded-2xl p-7 max-h-[84vh] flex flex-col">',
                '<div class="flex justify-between items-center gap-3 mb-4 flex-shrink-0"><div><h2 class="text-lg font-semibold tracking-tight">背景图片</h2><p class="text-xs opacity-50 mt-1">上传图片会保存到后端背景库，可在这里选择或删除。</p></div><button type="button" data-role="close" class="action-btn opacity-60 hover:opacity-100" aria-label="关闭背景图片"><i class="fas fa-times text-sm"></i></button></div>',
                '<div class="flex items-center justify-between gap-3 mb-4 flex-shrink-0"><button type="button" data-background-action="upload" class="primary-btn px-4 py-2 rounded-xl text-sm font-semibold flex items-center gap-2"><i class="fas fa-upload text-xs"></i>上传背景图</button><span class="text-xs opacity-45">删除已上传图片会同步删除后端文件</span></div>',
                '<div class="background-grid overflow-y-auto pr-1">' + cardHtml + '</div>',
                '</div>'
            ].join('');
            document.body.appendChild(overlay);
            overlay.querySelector('[data-role="close"]')?.addEventListener('click', () => overlay.remove());
            overlay.addEventListener('click', (event) => { if (event.target === overlay) overlay.remove(); });
            overlay.addEventListener('click', async (event) => {
                const btn = event.target.closest('[data-background-action]');
                if (!btn) return;
                const action = btn.dataset.backgroundAction;
                const id = btn.dataset.backgroundId || '';
                btn.disabled = true;
                try {
                    if (action === 'upload') {
                        const file = await pickDesktopBackgroundFile();
                        if (!file) return;
                        const uploaded = await ZM.api.uploadBackground(file);
                        ZM.render.setDesktopBackgroundLibrary?.(uploaded);
                        ZM.showToast('背景图片已上传', 'success');
                        overlay.remove();
                        showDesktopBackgroundDialog();
                        return;
                    }
                    if (action === 'select' && id) {
                        const selected = await ZM.api.setActiveBackground(id);
                        ZM.render.setDesktopBackgroundLibrary?.(selected);
                        ZM.showToast('背景图片已切换', 'success');
                        overlay.remove();
                        showDesktopBackgroundDialog();
                        return;
                    }
                    if (action === 'delete' && id) {
                        if (!await ZM.showConfirm('确定删除这张背景图片吗？后端文件也会一起删除。')) return;
                        const deleted = await ZM.api.deleteBackground(id);
                        ZM.render.setDesktopBackgroundLibrary?.(deleted);
                        ZM.showToast('背景图片已删除', 'success');
                        overlay.remove();
                        showDesktopBackgroundDialog();
                    }
                } catch (error) {
                    ZM.showToast(error.message || '背景图片操作失败', 'error');
                } finally {
                    btn.disabled = false;
                }
            });
        } catch (error) {
            ZM.showToast(error.message || '背景图库加载失败', 'error');
        } finally {
            if (trigger) trigger.disabled = false;
        }
    };

    ZM.showDesktopBackgroundDialog = showDesktopBackgroundDialog;

    const familyRoleLabel = (role = '') => ({
        owner: '所有者',
        admin: '管理员',
        member: '成员',
        viewer: '只读',
        guest: '未登录'
    }[String(role || '').toLowerCase()] || role || '成员');

    const familyInviteStatusLabel = (invite = {}) => {
        const status = String(invite.status || 'active').toLowerCase();
        const expired = invite.expiresAt && new Date(invite.expiresAt).getTime() <= Date.now();
        if (status === 'used' || Number(invite.uses) >= 1) return '已使用';
        if (status === 'revoked') return '已失效';
        if (status === 'expired' || expired) return '已过期';
        return '可用一次';
    };

    const isFamilyAdmin = (status = {}) => ['owner', 'admin'].includes(String(status.role || '').toLowerCase());
    const isFamilyOwner = (status = {}) => !!status?.member?.id && status.member.id === status.ownerMemberId;

    const maskFamilyEmail = (value = '') => {
        const email = String(value || '').trim();
        const atIndex = email.indexOf('@');
        if (atIndex <= 0) return email || '邮箱';
        const name = email.slice(0, atIndex);
        const domain = email.slice(atIndex);
        return `${name.slice(0, 1)}***${domain}`;
    };

    const resetFamilyScopedBookmarkState = async () => {
        await refreshAuthState({ render: false });
        state.desktopAll.items = [];
        state.desktopAll.total = 0;
        state.desktopAll.queryKey = '';
        state.desktopAll.promise = null;
        markBookmarkFacetsStale();
        await fetchBookmarks();
        await loadBookmarkFacets({ force: true });
    };

    const familyIconMarkup = (family = {}, extraClass = '') => {
        const iconUrl = String(family.iconUrl || '').trim();
        if (iconUrl) {
            return `<img class="family-profile-icon-img ${extraClass}" src="${ZM.escapeHtml(iconUrl)}" alt="">`;
        }
        const initial = ZM.escapeHtml(String(family.name || 'Z').trim().slice(0, 1).toUpperCase() || 'Z');
        return `<span class="family-profile-icon-fallback ${extraClass}">${initial}</span>`;
    };

    const loadFamilyDialogData = async () => {
        const status = await ZM.api.getAccountStatus();
        let members = [];
        let invites = [];
        if (status?.authenticated) {
            try {
                const result = await ZM.api.getFamilyMembers();
                members = Array.isArray(result?.members) ? result.members : [];
            } catch {}
            if (isFamilyAdmin(status)) {
                try {
                    const result = await ZM.api.getFamilyInvites();
                    invites = Array.isArray(result?.invites) ? result.invites : [];
                } catch {}
            }
        }
        return { status, members, invites };
    };

    const showFamilyAccountDialog = async (trigger) => {
        const existing = document.querySelector('[data-dialog="family-account"]');
        if (existing) existing.remove();
        if (trigger) trigger.disabled = true;
        try {
            const { status, members, invites } = await loadFamilyDialogData();
            const family = status?.family || {};
            const member = status?.member || {};
            const admin = isFamilyAdmin(status);
            const owner = isFamilyOwner(status);
            const setupRequired = status?.setupRequired === true;
            const roleLabel = familyRoleLabel(status?.role);
            const familyName = ZM.escapeHtml(family.name || 'ZenMark Family');
            const memberRows = members.length > 0 ? members.map((item) => `
                <div class="family-member-row">
                    <span class="family-member-avatar">${ZM.escapeHtml(String(item.username || '?').slice(0, 1).toUpperCase())}</span>
                    <span class="family-member-main">
                        <span class="family-member-name">${ZM.escapeHtml(item.username || '成员')}</span>
                        <span class="family-member-meta">${ZM.escapeHtml(item.email || '')}</span>
                    </span>
                    <span class="family-role-pill">${ZM.escapeHtml(familyRoleLabel(item.role))}</span>
                    ${owner ? `<span class="family-member-actions">
                        <button type="button" class="family-icon-btn" data-family-member-action="rename" data-member-id="${ZM.escapeHtml(item.id)}" data-member-username="${ZM.escapeHtml(item.username || '')}" aria-label="修改用户名"><i class="fas fa-pen"></i></button>
                        ${item.id !== status.ownerMemberId ? `<button type="button" class="family-icon-btn" data-family-member-action="role" data-member-id="${ZM.escapeHtml(item.id)}" data-member-role="${ZM.escapeHtml(item.role || 'member')}" aria-label="调整角色"><i class="fas fa-shield-alt"></i></button>
                        <button type="button" class="family-icon-btn" data-family-member-action="transfer" data-member-id="${ZM.escapeHtml(item.id)}" data-member-username="${ZM.escapeHtml(item.username || '')}" aria-label="转移所有权"><i class="fas fa-arrow-right"></i></button>
                        <button type="button" class="family-icon-btn danger" data-family-member-action="remove" data-member-id="${ZM.escapeHtml(item.id)}" data-member-username="${ZM.escapeHtml(item.username || '')}" aria-label="移除成员"><i class="fas fa-minus"></i></button>` : ''}
                    </span>` : ''}
                </div>`).join('') : '<div class="family-empty-row">暂无成员</div>';
            const inviteRows = invites.length > 0 ? invites.slice(0, 5).map((item) => `
                <div class="family-member-row">
                    <span class="family-member-avatar"><i class="fas fa-link text-[11px]"></i></span>
                    <span class="family-member-main">
                        <span class="family-member-name">${ZM.escapeHtml(familyRoleLabel(item.role))} 邀请</span>
                        <span class="family-member-meta">${ZM.escapeHtml(familyInviteStatusLabel(item))} · ${item.createdAt ? ZM.escapeHtml(ZM.relativeTime(item.createdAt)) : '刚刚'}</span>
                    </span>
                    <span class="family-member-actions">
                        <span class="family-role-pill">${item.expiresAt ? ZM.escapeHtml(ZM.relativeTime(item.expiresAt)) : '长期'}</span>
                        ${String(item.status || 'active').toLowerCase() === 'active' && Number(item.uses) < 1 ? `<button type="button" class="family-icon-btn danger" data-family-invite-action="revoke" data-invite-id="${ZM.escapeHtml(item.id)}" aria-label="撤销邀请码"><i class="fas fa-minus"></i></button>` : ''}
                    </span>
                </div>`).join('') : '<div class="family-empty-row">暂无可用邀请码</div>';
            const profileSection = `
                <section class="family-profile-card">
                    <div class="family-profile-icon-wrap">
                        <button type="button" class="family-profile-icon" data-family-upload-icon ${admin ? '' : 'disabled'} aria-label="上传家庭图标">
                            ${familyIconMarkup(family)}
                            ${admin ? '<span class="family-profile-icon-action"><i class="fas fa-cloud-upload-alt"></i></span>' : ''}
                        </button>
                        <input type="file" class="hidden" data-family-icon-input accept="image/*">
                    </div>
                    <div class="family-profile-main">
                        <form data-family-form="profile" class="family-profile-form">
                            <label class="family-field-label">家庭标题</label>
                            <div class="family-inline-form">
                                <input class="input-field" name="name" value="${familyName}" ${admin ? '' : 'disabled'} maxlength="80" autocomplete="off">
                                ${admin ? '<button type="submit" class="primary-btn family-inline-btn"><i class="fas fa-check text-[11px]"></i><span>保存</span></button>' : ''}
                            </div>
                        </form>
                        <div class="family-profile-meta">
                            <span>${status?.authenticated ? `当前：${ZM.escapeHtml(member.username || '成员')}` : '未登录'}</span>
                            <span>${ZM.escapeHtml(roleLabel)}</span>
                            <span>${ZM.escapeHtml(status?.library?.name || '共享书签库')}</span>
                        </div>
                    </div>
                </section>`;
            const setupHtml = `
                <form data-family-form="setup" class="family-section family-auth-grid">
                    <div class="family-section-title">创建家庭空间</div>
                    <label class="family-auth-field"><span>家庭标题</span><input class="input-field" name="familyName" placeholder="Family name" value="${familyName}" autocomplete="organization"></label>
                    <label class="family-auth-field"><span>登录用户名</span><input class="input-field" name="username" placeholder="Username" autocomplete="username"></label>
                    <label class="family-auth-field"><span>邮箱</span><input class="input-field" name="email" placeholder="Email" type="email" autocomplete="email"></label>
                    <div class="family-verify-row">
                        <label class="family-auth-field"><span>邮箱验证码</span><input class="input-field" name="emailCode" placeholder="Code" inputmode="numeric" autocomplete="one-time-code"></label>
                        <button type="button" class="secondary-btn family-code-btn" data-family-email-code="setup">发送验证码</button>
                    </div>
                    <label class="family-auth-field"><span>密码</span><input class="input-field" name="password" placeholder="Password" type="password" autocomplete="new-password"></label>
                    <button type="submit" class="primary-btn family-wide-btn">创建并登录</button>
                </form>`;
            const loginHtml = `
                <div class="family-auth-columns">
                    <form data-family-form="login" class="family-section family-auth-grid">
                        <div class="family-section-title">登录家庭空间</div>
                        <label class="family-auth-field"><span>用户名/邮箱</span><input class="input-field" name="username" placeholder="Email or username" autocomplete="username"></label>
                        <label class="family-auth-field"><span>密码</span><input class="input-field" name="password" placeholder="Password" type="password" autocomplete="current-password"></label>
                        <button type="submit" class="primary-btn family-wide-btn">登录</button>
                    </form>
                    <form data-family-form="join" class="family-section family-auth-grid">
                        <div class="family-section-title">邀请码加入</div>
                        <label class="family-auth-field"><span>邀请码</span><input class="input-field" name="code" placeholder="Invite code" autocomplete="one-time-code"></label>
                        <label class="family-auth-field"><span>登录用户名</span><input class="input-field" name="username" placeholder="Username" autocomplete="username"></label>
                        <label class="family-auth-field"><span>邮箱</span><input class="input-field" name="email" placeholder="Email" type="email" autocomplete="email"></label>
                        <div class="family-verify-row">
                            <label class="family-auth-field"><span>邮箱验证码</span><input class="input-field" name="emailCode" placeholder="Code" inputmode="numeric" autocomplete="one-time-code"></label>
                            <button type="button" class="secondary-btn family-code-btn" data-family-email-code="join">发送验证码</button>
                        </div>
                        <label class="family-auth-field"><span>密码</span><input class="input-field" name="password" placeholder="Password" type="password" autocomplete="new-password"></label>
                        <button type="submit" class="secondary-btn family-wide-btn">加入</button>
                    </form>
                </div>`;
            const manageHtml = `
                <div class="family-content-grid">
                    <section class="family-section">
                        <div class="family-section-title">成员</div>
                        <div class="family-list">${memberRows}</div>
                    </section>
                    <section class="family-section">
                        <div class="family-section-title with-actions">
                            <span>邀请</span>
                            ${admin ? '<button type="button" class="secondary-btn family-small-btn" data-family-action="create-invite"><i class="fas fa-plus text-[10px]"></i>生成</button>' : ''}
                        </div>
                        <div class="family-new-code hidden" data-family-new-code></div>
                        <div class="family-list">${admin ? inviteRows : '<div class="family-empty-row">管理员可生成邀请码</div>'}</div>
                    </section>
                </div>
                <div class="family-footer-actions">
                    <button type="button" class="secondary-btn family-wide-btn" data-family-action="logout">退出登录</button>
                </div>`;

            const overlay = document.createElement('div');
            overlay.dataset.dialog = 'family-account';
            overlay.className = 'fixed inset-0 bg-black/50 dark:bg-black/70 backdrop-blur-sm z-[72] flex items-center justify-center p-4 family-account-overlay';
            overlay.innerHTML = `
                <div class="modal-box family-account-box w-full max-w-2xl rounded-2xl p-7 max-h-[84vh] flex flex-col">
                    <div class="health-center-header family-account-header">
                        <div class="min-w-0">
                            <h2 class="health-center-title"><span><i class="fas fa-layer-group"></i></span>家庭共享</h2>
                            <p class="health-center-subtitle">多人共享同一套书签库，成员登录后看到各自权限下的内容。</p>
                        </div>
                        <div class="health-center-actions">
                            <button type="button" data-role="close" class="action-btn opacity-60 hover:opacity-100" aria-label="关闭家庭共享"><i class="fas fa-times text-sm"></i></button>
                        </div>
                    </div>
                    <div class="health-center-scroll family-account-scroll overflow-y-auto flex-1 space-y-4 pr-1">
                        ${setupRequired ? '' : profileSection}
                        ${setupRequired ? setupHtml : status?.authenticated ? manageHtml : loginHtml}
                    </div>
                </div>`;
            document.body.appendChild(overlay);

            const close = () => overlay.remove();
            const reload = async () => {
                overlay.remove();
                await showFamilyAccountDialog();
            };
            overlay.querySelector('[data-role="close"]')?.addEventListener('click', close);
            overlay.addEventListener('click', (event) => { if (event.target === overlay) close(); });
            overlay.querySelector('[data-family-upload-icon]')?.addEventListener('click', () => {
                if (!admin) return;
                overlay.querySelector('[data-family-icon-input]')?.click();
            });
            overlay.querySelector('[data-family-icon-input]')?.addEventListener('change', async (event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (!file) return;
                try {
                    ZM.showToast('正在上传家庭图标...', 'info');
                    await ZM.api.uploadFamilyIcon(file);
                    ZM.showToast('家庭图标已更新', 'success');
                    await reload();
                } catch (error) {
                    ZM.showToast(error.message || '上传家庭图标失败', 'error');
                }
            });
            overlay.addEventListener('submit', async (event) => {
                const form = event.target.closest('[data-family-form]');
                if (!form || !overlay.contains(form)) return;
                event.preventDefault();
                const action = form.dataset.familyForm;
                const button = form.querySelector('button[type="submit"]');
                const originalHtml = button?.innerHTML || '';
                if (button) {
                    button.disabled = true;
                    button.innerHTML = '<i class="fas fa-spinner fa-spin text-[11px]"></i>';
                }
                const data = Object.fromEntries(new FormData(form).entries());
                try {
                    if (action === 'profile') {
                        await ZM.api.updateFamilyProfile({ name: data.name });
                        ZM.showToast('家庭标题已更新', 'success');
                        await reload();
                        return;
                    }
                    if (action === 'setup') {
                        await ZM.api.setupFamilyAccount(data);
                        ZM.showToast('家庭空间已创建', 'success');
                        await resetFamilyScopedBookmarkState();
                        await reload();
                        return;
                    }
                    if (action === 'login') {
                        await ZM.api.loginFamilyAccount(data);
                        ZM.showToast('已登录家庭空间', 'success');
                        await resetFamilyScopedBookmarkState();
                        await reload();
                        return;
                    }
                    if (action === 'join') {
                        await ZM.api.joinFamilyAccount(data);
                        ZM.showToast('已加入家庭空间', 'success');
                        await resetFamilyScopedBookmarkState();
                        await reload();
                    }
                } catch (error) {
                    ZM.showToast(error.message || '家庭账户操作失败', 'error');
                } finally {
                    if (button && document.body.contains(button)) {
                        button.disabled = false;
                        button.innerHTML = originalHtml;
                    }
                }
            });
            overlay.addEventListener('click', async (event) => {
                const codeBtn = event.target.closest('[data-family-email-code]');
                if (codeBtn && overlay.contains(codeBtn)) {
                    const form = codeBtn.closest('[data-family-form]');
                    const emailInput = form?.querySelector('input[name="email"]');
                    const codeInput = form?.querySelector('input[name="emailCode"]');
                    const email = String(emailInput?.value || '').trim();
                    if (!email) {
                        ZM.showToast('请先填写邮箱', 'warning');
                        emailInput?.focus();
                        return;
                    }
                    codeBtn.disabled = true;
                    const originalText = codeBtn.textContent;
                    codeBtn.innerHTML = '<i class="fas fa-spinner fa-spin text-[11px]"></i>';
                    try {
                        const result = await ZM.api.requestFamilyEmailCode({
                            email,
                            purpose: codeBtn.dataset.familyEmailCode || 'signup'
                        });
                        if (result?.devCode && codeInput) {
                            codeInput.value = result.devCode;
                            ZM.showToast(`本地验证码：${result.devCode}`, 'info');
                        } else {
                            ZM.showToast(`验证码已发送到 ${maskFamilyEmail(result?.email || email)}`, 'success');
                        }
                    } catch (error) {
                        ZM.showToast(error.message || '验证码发送失败', 'error');
                    } finally {
                        codeBtn.disabled = false;
                        codeBtn.textContent = originalText || '发送验证码';
                    }
                    return;
                }
                const memberBtn = event.target.closest('[data-family-member-action]');
                if (memberBtn && overlay.contains(memberBtn)) {
                    const memberId = memberBtn.dataset.memberId || '';
                    const action = memberBtn.dataset.familyMemberAction || '';
                    const username = memberBtn.dataset.memberUsername || '';
                    if (!memberId) return;
                    memberBtn.disabled = true;
                    try {
                        if (action === 'rename') {
                            const nextUsername = window.prompt?.('新的登录用户名', username);
                            if (nextUsername === null || nextUsername === undefined) return;
                            const cleanUsername = String(nextUsername || '').trim();
                            if (!cleanUsername) {
                                ZM.showToast('用户名不能为空', 'warning');
                                return;
                            }
                            await ZM.api.updateFamilyMember(memberId, { username: cleanUsername });
                            ZM.showToast('成员用户名已更新', 'success');
                            await reload();
                            return;
                        }
                        if (action === 'role') {
                            const currentRole = String(memberBtn.dataset.memberRole || 'member').toLowerCase();
                            const nextRole = currentRole === 'admin' ? 'member' : 'admin';
                            if (!window.confirm?.(`确定将该成员设为${familyRoleLabel(nextRole)}？`)) return;
                            await ZM.api.updateFamilyMember(memberId, { role: nextRole });
                            ZM.showToast('成员角色已更新', 'success');
                            await reload();
                            return;
                        }
                        if (action === 'transfer') {
                            if (!window.confirm?.(`确定把所有权转移给 ${username || '该成员'}？转移后你将变为管理员。`)) return;
                            await ZM.api.transferFamilyOwner(memberId);
                            ZM.showToast('所有权已转移', 'success');
                            await reload();
                            return;
                        }
                        if (action === 'remove') {
                            if (!window.confirm?.(`确定移除成员 ${username || ''}？该成员将无法继续登录，但已创建书签会保留归属记录。`)) return;
                            await ZM.api.removeFamilyMember(memberId);
                            ZM.showToast('成员已移除', 'success');
                            await reload();
                        }
                    } catch (error) {
                        ZM.showToast(error.message || '成员操作失败', 'error');
                    } finally {
                        if (document.body.contains(memberBtn)) memberBtn.disabled = false;
                    }
                    return;
                }
                const inviteBtn = event.target.closest('[data-family-invite-action]');
                if (inviteBtn && overlay.contains(inviteBtn)) {
                    const inviteId = inviteBtn.dataset.inviteId || '';
                    const action = inviteBtn.dataset.familyInviteAction || '';
                    if (!inviteId || action !== 'revoke') return;
                    if (!window.confirm?.('确定撤销这个邀请码？撤销后它将无法再加入家庭空间。')) return;
                    inviteBtn.disabled = true;
                    try {
                        await ZM.api.revokeFamilyInvite(inviteId);
                        ZM.showToast('邀请码已撤销', 'success');
                        await reload();
                    } catch (error) {
                        const message = error.status === 401
                            ? '请先登录后再撤销邀请码'
                            : (error.status === 404 ? '邀请码已失效或不存在，已刷新列表' : (error.message || '邀请码撤销失败'));
                        ZM.showToast(message, 'error');
                        if (error.status === 404) await reload();
                    } finally {
                        if (document.body.contains(inviteBtn)) inviteBtn.disabled = false;
                    }
                    return;
                }
                const actionBtn = event.target.closest('[data-family-action]');
                if (!actionBtn || !overlay.contains(actionBtn)) return;
                const action = actionBtn.dataset.familyAction;
                actionBtn.disabled = true;
                try {
                    if (action === 'create-invite') {
                        const result = await ZM.api.createFamilyInvite({ role: 'member', maxUses: 1, expiresInDays: 14 });
                        const code = String(result?.code || '').trim();
                        const codeBox = overlay.querySelector('[data-family-new-code]');
                        if (codeBox) {
                            codeBox.textContent = code ? `邀请码：${code}` : '邀请码已生成';
                            codeBox.classList.remove('hidden');
                        }
                        if (code && navigator.clipboard?.writeText) {
                            navigator.clipboard.writeText(code).catch(() => {});
                        }
                        ZM.showToast(code ? '邀请码已生成并复制' : '邀请码已生成', 'success');
                        window.setTimeout(() => {
                            if (document.body.contains(overlay)) reload();
                        }, 900);
                        return;
                    }
                    if (action === 'logout') {
                        await ZM.api.logoutFamilyAccount();
                        ZM.showToast('已退出家庭空间', 'info');
                        await resetFamilyScopedBookmarkState();
                        await reload();
                    }
                } catch (error) {
                    ZM.showToast(error.message || '家庭账户操作失败', 'error');
                } finally {
                    actionBtn.disabled = false;
                }
            });
        } catch (error) {
            ZM.showToast(error.message || '家庭共享加载失败', 'error');
        } finally {
            if (trigger) trigger.disabled = false;
        }
    };

    const applyHealthQuery = async (query, overlay) => {
        const searchText = ZM.normalizeText(query);
        if (!searchText) return;
        if (elements.searchInput) elements.searchInput.value = searchText;
        const mobileSearch = byId('searchInputMobile');
        if (mobileSearch) mobileSearch.value = searchText;
        ZM.syncSearchClearButtons?.();
        state.currentCategory = '全部';
        state.selectedTags.clear();
        state.currentDomain = '';
        state.currentSort = 'recent';
        state.currentStatus = '';
        overlay?.remove();
        await fetchBookmarks();
        ZM.showToast(`已筛选：${searchText}`, 'info');
    };

    const showHealthCenterDialog = async (trigger) => {
        const existing = document.querySelector('[data-dialog="health-center"]');
        if (existing) existing.remove();
        if (trigger) trigger.disabled = true;
        try {
            const result = await ZM.api.getBookmarkHealth();
            let taskResult = null;
            let aiQueueResult = null;
            try {
                taskResult = await ZM.api.getTasks({ limit: 5 });
            } catch {}
            try {
                aiQueueResult = await ZM.api.getAiQueueStatus();
            } catch {}
            const stats = result?.stats || {};
            const suggestions = Array.isArray(result?.suggestions) ? result.suggestions : [];
            const logs = (ZM.getOperationLog?.() || []).slice(0, 3);
            const tasks = Array.isArray(taskResult?.tasks) ? taskResult.tasks : [];
            const writeHealthTools = new Set(['import', 'export', 'check-links', 'whitelist', 'tags', 'cover-missing', 'backgrounds']);
            const toolHtml = [
                ['import', '导入书签', 'fa-file-import'],
                ['export', '导出书签', 'fa-file-export'],
                ['check-links', '检测链接', 'fa-heartbeat'],
                ['whitelist', '白名单管理', 'fa-shield-alt'],
                ['tags', '标签管理', 'fa-tags'],
                ['cover-missing', '补全封面', 'fa-image'],
                ['backgrounds', '背景图片', 'fa-images'],
                ['family', '家庭共享', 'fa-layer-group']
            ].filter(([id]) => canWrite() || !writeHealthTools.has(id)).map(([id, label, icon]) => `
                <button type="button" class="health-tool-btn" data-health-tool="${id}" aria-label="${ZM.escapeHtml(label)}">
                    <span class="health-tool-icon"><i class="fas ${icon}"></i></span>
                    <span class="health-tool-label">${label}</span>
                    <i class="fas fa-chevron-right health-tool-arrow"></i>
                </button>`).join('');
            const renderStatCards = (statsData = {}) => {
                const actionableStats = statsData.actionable || {};
                const count = (key) => actionableStats[key] ?? statsData[key] ?? 0;
                return [
                    ['total', '总数', statsData.total || 0, 'fa-bookmark'],
                    ['failedFetch', '抓取失败', count('failedFetch'), 'fa-triangle-exclamation'],
                    ['needsReview', '待确认', count('needsReview'), 'fa-triangle-exclamation'],
                    ['aiFailure', 'AI失败', count('aiFailure'), 'fa-wand-magic-sparkles'],
                    ['dead', '失效', count('dead'), 'fa-link-slash'],
                    ['unknownLinks', '未知', count('unknownLinks'), 'fa-link'],
                    ['unchecked', '未检测', count('unchecked'), 'fa-stethoscope']
                ].map(([key, label, value, icon]) => {
                    const numericValue = Number(value) || 0;
                    const tone = key === 'total' ? 'is-total' : numericValue > 0 ? 'is-attention' : 'is-clear';
                    return `
                <div class="health-stat-card ${tone}" data-health-stat="${key}">
                    <div class="health-stat-label"><span class="health-stat-icon"><i class="fas ${icon}"></i></span>${label}</div>
                    <div class="health-stat-value">${numericValue}</div>
                </div>`;
                }).join('');
            };
            const statCards = renderStatCards(stats);

            const renderSuggestions = (suggestionItems = []) => suggestionItems.length > 0
                ? suggestionItems.map((item) => {
                    const actions = Array.isArray(item.actions) && item.actions.length > 0
                        ? item.actions
                        : [{ label: '筛选处理', query: item.query || '', action: item.action || '' }];
                    const actionHtml = actions.map((action) => {
                        const label = ZM.escapeHtml(action.label || (action.action ? '执行处理' : '筛选处理'));
                        const attr = action.action
                            ? `data-health-action="${ZM.escapeHtml(action.action)}"`
                            : `data-health-query="${ZM.escapeHtml(action.query || '')}"`;
                        const tone = action.action ? 'style="border-color:var(--accent);color:var(--accent)"' : '';
                        return `<button type="button" ${attr} ${tone} class="secondary-btn px-3 py-1.5 rounded-lg text-xs">${label}</button>`;
                    }).join('');
                    const primaryAction = Array.isArray(item.actions) && item.actions.length > 0
                        ? item.actions[0]
                        : { query: item.query || '', action: item.action || '' };
                    const actionAttr = primaryAction?.action
                        ? `data-health-action="${ZM.escapeHtml(primaryAction.action)}"`
                        : `data-health-query="${ZM.escapeHtml(primaryAction?.query || item.query || '')}"`;
                    const actionLabel = ZM.escapeHtml(primaryAction?.label || item.title || '整理建议');
                    const count = Number(item.count) || 0;
                    return `
                        <div class="health-suggestion" ${actionAttr} role="button" tabindex="0" aria-label="${actionLabel}">
                            <div class="health-suggestion-icon">
                                <i class="fas fa-bolt text-xs"></i>
                            </div>
                            <div class="min-w-0 flex-1">
                                <div class="flex items-center justify-between gap-3">
                                    <div class="text-sm font-semibold truncate">${ZM.escapeHtml(item.title)}</div>
                                    <span class="health-suggestion-count">${count}</span>
                                </div>
                                <p class="text-xs opacity-60 mt-1 leading-relaxed">${ZM.escapeHtml(item.description || '')}</p>
                                ${item.solution ? `<p class="text-xs opacity-70 mt-2 leading-relaxed">${ZM.escapeHtml(item.solution)}</p>` : ''}
                            </div>
                        </div>`;
                }).join('')
                : '<div class="health-empty"><i class="fas fa-circle-check"></i><span>当前没有需要优先处理的整理建议</span></div>';
            const suggestionHtml = renderSuggestions(suggestions);

            const renderOperationLogs = (logItems = []) => logItems.length > 0
                ? logItems.map((entry) => `
                    <div class="health-log-row">
                        <span class="health-log-title"><i class="fas fa-clock-rotate-left"></i>${ZM.escapeHtml(entry.title || '操作完成')}</span>
                        <span class="health-log-time">${ZM.escapeHtml(ZM.relativeTime(entry.createdAt))}</span>
                    </div>`).join('')
                : '<div class="health-empty is-compact">暂无批量操作日志</div>';
            const logHtml = renderOperationLogs(logs);

            const formatTaskState = (state = '') => ({
                queued: '待处理',
                running: '运行中',
                pausing: '暂停中',
                done: '已完成',
                success: '已完成',
                failed: '已失败',
                failure: '已失败',
                cancelled: '已取消'
            }[String(state || '').toLowerCase()] || state || '未知');
            const renderTaskHistory = (taskItems = []) => taskItems.length > 0
                ? taskItems.map((task) => {
                    const normalizedState = String(task.state || '').toLowerCase();
                    const progress = Math.max(0, Math.min(100, Number(task.progress) || 0));
                    const stateClass = ['running', 'pausing', 'queued'].includes(normalizedState)
                        ? 'is-running'
                        : ['failed', 'failure'].includes(normalizedState)
                            ? 'is-failed'
                            : ['done', 'success'].includes(normalizedState)
                                ? 'is-done'
                                : 'is-muted';
                    return `
                    <div class="health-task-row ${stateClass}">
                        <div class="health-task-main">
                            <span class="health-task-dot"></span>
                            <span class="health-task-title" title="${ZM.escapeHtml(task.message || task.phase || '')}">${ZM.escapeHtml(task.title || task.type || '后台任务')}</span>
                        </div>
                        <div class="health-task-meta">
                            <span class="health-state-pill">${ZM.escapeHtml(formatTaskState(task.state))}</span>
                            <span class="health-task-percent">${progress}%</span>
                        </div>
                        <div class="health-task-progress"><span style="width:${progress}%"></span></div>
                    </div>`;
                }).join('')
                : '<div class="health-empty is-compact">暂无后台任务历史</div>';
            const renderTaskControls = (queue = {}) => {
                if (!canWrite()) return '';
                const pending = Number(queue.pending) || 0;
                const running = Number(queue.running) || 0;
                const paused = queue.paused === true;
                if (paused && pending > 0) {
                    return `<button type="button" data-health-task-action="resume-ai" class="secondary-btn health-task-control" title="继续处理暂停中的 AI 后台任务">
                        <i class="fas fa-play text-[10px] mr-1"></i>启动待处理
                    </button>`;
                }
                if (!paused && (pending > 0 || running > 0)) {
                    return `<button type="button" data-health-task-action="pause-ai" class="secondary-btn health-task-control" title="暂停 AI 后台任务">
                        <i class="fas fa-pause text-[10px] mr-1"></i>暂停 AI
                    </button>`;
                }
                return '';
            };
            const taskHtml = renderTaskHistory(tasks);
            const taskControlsHtml = renderTaskControls(aiQueueResult?.queue || {});

            const overlay = document.createElement('div');
            overlay.dataset.dialog = 'health-center';
            overlay.className = 'fixed inset-0 bg-black/50 dark:bg-black/70 backdrop-blur-sm z-[70] flex items-center justify-center p-4 health-center-overlay';
            overlay.innerHTML = `
                <div class="modal-box health-center-box w-full max-w-2xl rounded-2xl p-7 max-h-[82vh] flex flex-col">
                    <div class="health-center-header">
                        <div class="min-w-0">
                            <h2 class="health-center-title"><span><i class="fas fa-chart-pie"></i></span>整理中心</h2>
                            <p class="health-center-subtitle">聚合待确认、失效、缺失封面和抓取失败等整理入口。</p>
                        </div>
                        <div class="health-center-actions">
                            <button type="button" data-role="close" class="action-btn opacity-60 hover:opacity-100" aria-label="关闭整理中心"><i class="fas fa-times text-sm"></i></button>
                        </div>
                    </div>
                    <div class="health-center-scroll overflow-y-auto flex-1 space-y-4 pr-1">
                        <section class="health-section">
                            <div class="health-section-title"><span>工具</span></div>
                            <div class="health-tool-grid">${toolHtml}</div>
                        </section>
                        <section class="health-section">
                            <div class="health-section-title"><span>健康概览</span></div>
                            <div class="health-stat-grid" data-health-stat-grid>${statCards}</div>
                        </section>
                        <section class="health-section">
                            <div class="health-section-title"><span>整理建议</span></div>
                            <div class="space-y-3" data-health-suggestion-list>${suggestionHtml}</div>
                        </section>
                        <section class="health-panel">
                            <div class="health-section-title"><span>最近批量操作</span></div>
                            <div data-health-log-list>${logHtml}</div>
                        </section>
                        <section class="health-panel">
                            <div class="health-section-title with-actions">
                                <span>最近后台任务</span>
                                <div class="flex items-center gap-2 flex-shrink-0">
                                    <span data-health-task-controls>${taskControlsHtml}</span>
                                    <span data-health-task-updated class="health-updated-time">刚刚</span>
                                </div>
                            </div>
                            <div data-health-task-list>${taskHtml}</div>
                        </section>
                    </div>
                </div>`;
            document.body.appendChild(overlay);
            let healthTaskPollTimer = null;
            const refreshHealthTasks = async () => {
                if (!document.body.contains(overlay)) return;
                const taskListEl = overlay.querySelector('[data-health-task-list]');
                if (!taskListEl) return;
                try {
                    const [latestHealth, latest, latestAiQueue] = await Promise.all([
                        ZM.api.getBookmarkHealth().catch(() => null),
                        ZM.api.getTasks({ limit: 5 }),
                        ZM.api.getAiQueueStatus().catch(() => null)
                    ]);
                    const statGridEl = overlay.querySelector('[data-health-stat-grid]');
                    if (statGridEl && latestHealth?.stats) statGridEl.innerHTML = renderStatCards(latestHealth.stats);
                    const suggestionListEl = overlay.querySelector('[data-health-suggestion-list]');
                    if (suggestionListEl && Array.isArray(latestHealth?.suggestions)) {
                        suggestionListEl.innerHTML = renderSuggestions(latestHealth.suggestions);
                    }
                    const logListEl = overlay.querySelector('[data-health-log-list]');
                    if (logListEl) logListEl.innerHTML = renderOperationLogs((ZM.getOperationLog?.() || []).slice(0, 3));
                    taskListEl.innerHTML = renderTaskHistory(Array.isArray(latest?.tasks) ? latest.tasks : []);
                    const controlsEl = overlay.querySelector('[data-health-task-controls]');
                    if (controlsEl) controlsEl.innerHTML = renderTaskControls(latestAiQueue?.queue || {});
                    const updatedEl = overlay.querySelector('[data-health-task-updated]');
                    if (updatedEl) updatedEl.textContent = new Date().toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit'
                    });
                } catch (err) {
                    const updatedEl = overlay.querySelector('[data-health-task-updated]');
                    if (updatedEl) updatedEl.textContent = '更新失败';
                }
            };
            const originalOverlayRemove = overlay.remove.bind(overlay);
            overlay.remove = () => {
                if (healthTaskPollTimer) {
                    window.clearInterval(healthTaskPollTimer);
                    healthTaskPollTimer = null;
                }
                originalOverlayRemove();
            };
            healthTaskPollTimer = window.setInterval(refreshHealthTasks, 4000);
            overlay.querySelector('[data-role="close"]')?.addEventListener('click', () => overlay.remove());
            overlay.addEventListener('click', (event) => { if (event.target === overlay) overlay.remove(); });
            overlay.addEventListener('keydown', (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                const suggestionBtn = event.target.closest('.health-suggestion[data-health-query], .health-suggestion[data-health-action]');
                if (!suggestionBtn || !overlay.contains(suggestionBtn)) return;
                event.preventDefault();
                suggestionBtn.click();
            });
            overlay.addEventListener('click', async (event) => {
                const toolBtn = event.target.closest('[data-health-tool]');
                const queryBtn = event.target.closest('[data-health-query]');
                const actionBtn = event.target.closest('[data-health-action]');
                const taskActionBtn = event.target.closest('[data-health-task-action]');
                if (taskActionBtn) {
                    if (!canWrite()) {
                        ZM.showToast('请先登录后再操作后台任务', 'warning');
                        return;
                    }
                    const taskAction = taskActionBtn.dataset.healthTaskAction;
                    taskActionBtn.disabled = true;
                    try {
                        if (taskAction === 'resume-ai') {
                            const status = await ZM.api.getAiQueueStatus().catch(() => null);
                            const pending = Number(status?.queue?.pending || 0);
                            const confirmed = await ZM.showConfirm(`确定启动待处理 AI 后台任务吗？\n\n当前待处理 ${pending} 个任务，会调用已配置的 AI API。`);
                            if (!confirmed) return;
                            const data = await ZM.api.resumeAiQueue();
                            const nextPending = Number(data?.queue?.pending || 0);
                            const nextRunning = Number(data?.queue?.running || 0);
                            ZM.showToast(nextRunning > 0 || nextPending > 0 ? 'AI 后台任务已启动' : '暂无可启动的 AI 后台任务', nextRunning > 0 || nextPending > 0 ? 'success' : 'info');
                            await refreshHealthTasks();
                            return;
                        }
                        if (taskAction === 'pause-ai') {
                            await ZM.api.pauseAiQueue();
                            ZM.showToast('AI 后台任务已暂停', 'info');
                            await refreshHealthTasks();
                            return;
                        }
                    } catch (err) {
                        ZM.showToast(err.message || '后台任务操作失败', 'error');
                    } finally {
                        taskActionBtn.disabled = false;
                    }
                    return;
                }
                if (toolBtn) {
                    const tool = toolBtn.dataset.healthTool;
                    if (tool === 'cover-missing') {
                        toolBtn.disabled = true;
                        try {
                            const data = await ZM.api.requestJson('/api/fetch-cover/queue/missing', { method: 'POST' });
                            ZM.refreshCoverQueueProgress?.(data);
                            await refreshHealthTasks();
                            ZM.showToast(data?.message || '已加入封面补全队列', 'success');
                        } catch (err) {
                            ZM.showToast(err.message || '加入封面队列失败', 'error');
                        } finally {
                            toolBtn.disabled = false;
                        }
                        return;
                    }
                    overlay.remove();
                    if (tool === 'import') showImportDialog();
                    else if (tool === 'export') showExportDialog();
                    else if (tool === 'check-links') elements.checkLinksBtn?.click();
                    else if (tool === 'whitelist') await showWhitelistDialog();
                    else if (tool === 'tags') elements.tagManageBtn?.click();
                    else if (tool === 'backgrounds') showDesktopBackgroundDialog(toolBtn);
                    else if (tool === 'family') await showFamilyAccountDialog(toolBtn);
                    return;
                }
                if (queryBtn) {
                    await applyHealthQuery(queryBtn.dataset.healthQuery || '', overlay);
                    return;
                }
                if (actionBtn) {
                    const action = actionBtn.dataset.healthAction;
                    actionBtn.disabled = true;
                    try {
                        if (action === 'queue-failed-fetch-ai') {
                            const data = await ZM.api.queueFailedFetchAi?.();
                            const matched = Number(data?.matched || data?.task?.total || 0);
                            await fetchBookmarks();
                            ZM.showToast(matched > 0 ? `已将 ${matched} 个抓取失败书签加入 AI 识别队列` : '暂无抓取失败书签需要重新识别', matched > 0 ? 'success' : 'info');
                            return;
                        }
                        if (action === 'duplicates') {
                            overlay.remove();
                            await handleDuplicateLinksClick(elements.duplicateLinksBtn || actionBtn);
                        }
                    } catch (err) {
                        ZM.showToast(err.message || '整理建议处理失败', 'error');
                    } finally {
                        actionBtn.disabled = false;
                    }
                }
            });
        } catch (err) {
            ZM.showToast(err.message || '整理中心加载失败', 'error');
        } finally {
            if (trigger) trigger.disabled = false;
        }
    };

    if (elements.duplicateLinksBtn) {
        elements.duplicateLinksBtn.addEventListener('click', () => handleDuplicateLinksClick(elements.duplicateLinksBtn));
    }

    if (elements.healthCenterBtn) {
        elements.healthCenterBtn.addEventListener('click', () => showHealthCenterDialog(elements.healthCenterBtn));
    }

    if (elements.checkLinksBtn) {
        elements.checkLinksBtn.addEventListener('click', () => {
            if (elements.checkLinksBtn.dataset.checking === '1') {
                ZM.showToast('链接检测已在后台进行', 'info');
                return;
            }
            elements.checkLinksBtn.dataset.checking = '1';
            ZM.showToast('已开始检测链接，进度可在整理中心查看', 'success');

            // 创建进度提示浮层
            const progressToast = document.createElement('div');
            progressToast.id = 'checkLinksProgress';
            progressToast.className = 'hidden';
            progressToast.hidden = true;
            progressToast.innerHTML = '<i class="fas fa-spinner fa-spin text-xs"></i><span id="checkLinksProgressText">正在检测链接...</span>';
            document.body.appendChild(progressToast);

            const progressText = document.getElementById('checkLinksProgressText');

            const es = new EventSource('/api/check-links');

            es.onmessage = (e) => {
                try {
                    const data = JSON.parse(e.data);
                    if (progressText && data.current !== undefined) {
                        progressText.textContent = `检测中 ${data.current}/${data.total}：${data.status === 'dead' ? '❌' : data.status === 'active' ? '✓' : '?'} ${(data.title || data.url || '').substring(0, 20)}`;
                    }
                } catch {}
            };

            es.addEventListener('done', async (e) => {
                es.close();
                progressToast.remove();
                delete elements.checkLinksBtn.dataset.checking;
                elements.checkLinksBtn.innerHTML = '<i class="fas fa-heartbeat text-xs"></i>';

                try {
                    const result = JSON.parse(e.data);
                    await fetchBookmarks();

                    if (result.hasDead && result.deadLinks?.length > 0) {
                        showDeadLinksDialog(result.deadLinks);
                    } else {
                        const total = result.total || 0;
                        ZM.showToast(`链接检测完成：共 ${total} 条，全部正常`, 'success');
                    }
                } catch (err) {
                    console.error('[CheckLinks done parse]', err);
                }
            });

            es.addEventListener('check-error', (e) => {
                // 服务端发送 event: check-error 时触发
                es.close();
                progressToast.remove();
                delete elements.checkLinksBtn.dataset.checking;
                elements.checkLinksBtn.innerHTML = '<i class="fas fa-heartbeat text-xs"></i>';
                ZM.showToast('检测过程中发生错误', 'error');
            });

            // SSE 网络层错误（连接断开重连时，readyState=CONNECTING；
            // done/error 事件后 es.close() 使 readyState=CLOSED，不重复处理）
            es.onerror = () => {
                if (es.readyState === EventSource.CLOSED) return;
                es.close();
                progressToast.remove();
                delete elements.checkLinksBtn.dataset.checking;
                elements.checkLinksBtn.innerHTML = '<i class="fas fa-heartbeat text-xs"></i>';
                ZM.showToast('检测连接失败', 'error');
            };
        });
    }

    // ─── 导出书签 ─────────────────────────────────────────────────────────────

    const showExportDialog = () => {
        if (!canWrite()) {
            ZM.showToast('请先登录后再导出书签', 'warning');
            return;
        }
        const existing = document.querySelector('[data-dialog="export"]');
        if (existing) existing.remove();

        const dateStr = new Date().toISOString().slice(0, 10);
        const overlay = document.createElement('div');
        overlay.dataset.dialog = 'export';
        overlay.className = 'fixed inset-0 bg-black/50 dark:bg-black/70 backdrop-blur-sm z-[70] flex items-center justify-center p-4';

        overlay.innerHTML = `
            <div class="modal-box w-full max-w-lg rounded-2xl p-7">
                <div class="flex justify-between items-center mb-5">
                    <h2 class="text-lg font-semibold tracking-tight">导出书签</h2>
                    <button id="closeExportModal" class="action-btn opacity-60 hover:opacity-100"><i class="fas fa-times text-sm"></i></button>
                </div>
                <div class="mb-4">
                    <label class="block text-sm font-medium opacity-70 mb-1.5">文件名</label>
                    <input type="text" id="exportFilename" value="zenmark-export-${dateStr}" class="input-field w-full text-sm">
                </div>
                <div class="mb-6">
                    <label class="block text-sm font-medium opacity-70 mb-2.5">导出格式</label>
                    <div class="flex gap-2" id="exportFormatGroup">
                        <label data-format="json" class="export-fmt-btn flex-1 flex items-center justify-center gap-2 cursor-pointer rounded-xl border py-2.5 text-sm font-medium transition-all">
                            <input type="radio" name="exportFormat" value="json" checked class="sr-only">
                            <i class="fas fa-code text-xs"></i> JSON
                        </label>
                        <label data-format="html" class="export-fmt-btn flex-1 flex items-center justify-center gap-2 cursor-pointer rounded-xl border py-2.5 text-sm font-medium transition-all">
                            <input type="radio" name="exportFormat" value="html" class="sr-only">
                            <i class="fas fa-globe text-xs"></i> HTML
                        </label>
                        <label data-format="csv" class="export-fmt-btn flex-1 flex items-center justify-center gap-2 cursor-pointer rounded-xl border py-2.5 text-sm font-medium transition-all">
                            <input type="radio" name="exportFormat" value="csv" class="sr-only">
                            <i class="fas fa-table text-xs"></i> CSV
                        </label>
                    </div>
                </div>
                <div class="flex justify-end gap-2">
                    <button id="exportCancelBtn" class="secondary-btn px-5">取消</button>
                    <button id="exportConfirmBtn" class="primary-btn px-5">导出</button>
                </div>
            </div>`;

        document.body.appendChild(overlay);

        const closeModal = () => overlay.remove();
        overlay.querySelector('#closeExportModal').addEventListener('click', closeModal);
        overlay.querySelector('#exportCancelBtn').addEventListener('click', closeModal);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });

        // 格式按钮切换高亮
        const isDark = document.documentElement.classList.contains('dark');
        const activeStyle = isDark
            ? 'background:rgba(96,165,250,0.15);border-color:rgba(96,165,250,0.6);color:#60a5fa;'
            : 'background:rgba(59,130,246,0.12);border-color:rgba(59,130,246,0.5);color:#2563eb;';
        const inactiveStyle = isDark
            ? 'border-color:rgba(255,255,255,0.1);background:transparent;color:inherit;'
            : 'border-color:rgba(128,128,128,0.2);background:transparent;color:inherit;';
        // 初始化样式
        overlay.querySelectorAll('.export-fmt-btn').forEach(label => {
            const radio = label.querySelector('input[type="radio"]');
            label.style.cssText = radio.checked ? activeStyle : inactiveStyle;
            label.addEventListener('click', () => {
                overlay.querySelectorAll('.export-fmt-btn').forEach(l => l.style.cssText = inactiveStyle);
                label.style.cssText = activeStyle;
            });
        });

        overlay.querySelector('#exportConfirmBtn').addEventListener('click', async () => {
            const exportBtn = overlay.querySelector('#exportConfirmBtn');
            const format = overlay.querySelector('input[name="exportFormat"]:checked').value;
            const rawName = overlay.querySelector('#exportFilename').value.trim() || `zenmark-export-${dateStr}`;

            try {
                exportBtn.disabled = true;
                exportBtn.innerHTML = '<i class="fas fa-spinner fa-spin text-xs mr-1.5"></i>导出中...';
                ZM.updateFloatingTaskProgress?.('export', {
                    title: '正在导出书签',
                    message: '正在读取书签数据',
                    stats: `格式 ${format.toUpperCase()}`,
                    percent: 8
                });
                const list = await fetchAllBookmarks();
                ZM.updateFloatingTaskProgress?.('export', {
                    title: '正在导出书签',
                    message: `正在生成 ${format.toUpperCase()} 文件`,
                    stats: `共 ${list.length} 条书签`,
                    percent: 45
                });

                let content, mimeType, ext;

                if (format === 'json') {
                    content = JSON.stringify(list, null, 2);
                    mimeType = 'application/json';
                    ext = '.json';
                } else if (format === 'html') {
                    // 按 tag 分组
                    const tagged = {};
                    const untagged = [];
                    list.forEach(b => {
                        const tags = Array.isArray(b.tags) && b.tags.length ? b.tags : null;
                        if (tags) {
                            // 只归入第一个 tag 分组，避免多 tag 书签重复出现
                            const primaryTag = tags[0];
                            if (!tagged[primaryTag]) tagged[primaryTag] = [];
                            tagged[primaryTag].push(b);
                        } else {
                            untagged.push(b);
                        }
                    });

                    const escAttr = s => String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;');
                    const escText = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                    const bookmarkEntry = b => `        <DT><A HREF="${escAttr(b.url)}"${b.createdAt ? ` ADD_DATE="${Math.floor(new Date(b.createdAt).getTime() / 1000)}"` : ''}>${escText(b.title || b.url)}</A>`;

                    let body = '';
                    Object.keys(tagged).sort().forEach(tag => {
                        body += `    <DT><H3>${escText(tag)}</H3>\n    <DL><p>\n`;
                        tagged[tag].forEach(b => { body += bookmarkEntry(b) + '\n'; });
                        body += `    </DL><p>\n`;
                    });
                    untagged.forEach(b => { body += bookmarkEntry(b) + '\n'; });

                    content = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file.
     It will be read and overwritten.
     DO NOT EDIT! -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
${body}</DL><p>`;
                    mimeType = 'text/html';
                    ext = '.html';
                } else {
                    // CSV
                    const csvEscape = val => {
                        const s = String(val ?? '');
                        return (s.includes(',') || s.includes('"') || s.includes('\n'))
                            ? `"${s.replace(/"/g, '""')}"` : s;
                    };
                    const rows = [['title', 'url', 'description', 'tags', 'createdAt']];
                    list.forEach(b => {
                        rows.push([
                            csvEscape(b.title || ''),
                            csvEscape(b.url || ''),
                            csvEscape(b.description || ''),
                            csvEscape(Array.isArray(b.tags) ? b.tags.join(';') : (b.tags || '')),
                            csvEscape(b.createdAt || '')
                        ]);
                    });
                    content = rows.map(r => r.join(',')).join('\r\n');
                    content = '\uFEFF' + content; // UTF-8 BOM for Excel compatibility
                    mimeType = 'text/csv;charset=utf-8';
                    ext = '.csv';
                }

                const filename = rawName.endsWith(ext) ? rawName : rawName + ext;
                ZM.updateFloatingTaskProgress?.('export', {
                    title: '正在导出书签',
                    message: filename,
                    stats: `共 ${list.length} 条书签`,
                    percent: 82
                });
                const blob = new Blob([content], { type: mimeType });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = filename;
                a.click();
                URL.revokeObjectURL(url);
                ZM.updateFloatingTaskProgress?.('export', {
                    title: '导出完成',
                    message: filename,
                    stats: `共 ${list.length} 条书签`,
                    percent: 100,
                    done: true
                });
                ZM.showToast('已导出书签');
                closeModal();
            } catch (err) {
                ZM.updateFloatingTaskProgress?.('export', {
                    title: '导出失败',
                    message: err.message || '导出失败',
                    stats: '',
                    percent: 100,
                    done: true
                });
                ZM.showToast('导出失败', 'error');
                exportBtn.disabled = false;
                exportBtn.innerHTML = '导出';
            }
        });
    };

    document.querySelectorAll('button[title="导出书签"]').forEach(btn => {
        btn.addEventListener('click', showExportDialog);
    });

    // ─── 空白页按钮 ───────────────────────────────────────────────────────────

    if (elements.emptyImport) elements.emptyImport.addEventListener('click', showImportDialog);
    if (elements.emptyAdd) elements.emptyAdd.addEventListener('click', () => ZM.modal.openModal('add'));
    if (elements.emptySample) {
        elements.emptySample.addEventListener('click', async () => {
            elements.emptySample.disabled = true;
            elements.emptySample.innerHTML = '<i class="fas fa-spinner fa-spin text-xs"></i> 加载..';
            try {
                const data = await ZM.api.requestJson('/api/sample-data', { method: 'POST' });
                if (data?.success) {
                    ZM.showToast(`已加载 ${data.count} 条示例书签`);
                    await fetchBookmarks();
                } else {
                    ZM.showToast(data?.message || '已有书签数据', 'info');
                }
            } catch (error) {
                console.error(error);
                ZM.showToast(error.message || '加载失败', 'error');
            } finally {
                elements.emptySample.disabled = false;
                elements.emptySample.innerHTML = '<i class="fas fa-magic text-xs"></i> 加载示例数据体验';
            }
        });
    }

    // ─── 调试工具（控制台） ───────────────────────────────────────────────────

    window._zen = {
        get bookmarks() { return state.bookmarks; },
        get selectedIds() { return state.selectedIds; },
        get selectMode() { return state.selectMode; },
        async testBatchDelete(ids) {
            const r = await fetch('/api/bookmarks/batch-delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, action: 'delete' }) });
            return await r.json();
        },
        async testDelete(id) {
            const r = await fetch('/api/bookmarks/' + encodeURIComponent(id), { method: 'DELETE' });
            const j = await r.json().catch(() => ({}));
            return j;
        }
    };

    // 供 ai-analysis.js 使用的全局函数
    window.showToast = ZM.showToast;
    window.showConfirm = ZM.showConfirm;
    window.escapeHtml = ZM.escapeHtml;
    window.requestJson = ZM.api.requestJson;
    window.synonymData = ZM.modal.synonymData;

    // 白名单管理按钮（绑定所有带 data-open-whitelist 属性的按钮）
    document.querySelectorAll('[data-open-whitelist]').forEach(btn => {
        btn.addEventListener('click', () => showWhitelistDialog());
    });

    // ─── 初始化 ───────────────────────────────────────────────────────────────

    ZM.shortcuts.handleResponsive();
    window.addEventListener('resize', ZM.shortcuts.handleResponsive);

    ZM.drag.enableDragScroll(elements.tagFilterBar);
    ZM.drag.enableDragScroll(elements.domainFilter);
    ZM.drag.enableDragScroll(elements.categorySelect);

    initTooltips();
    initMobileMoreMenu();
    initAccessibilityObservers();
    ZM.theme.initTheme();
    ZM.theme.initView(elements.grid, elements.list, elements.desktop);
    loadDesktopBackgroundLibrary();

    ZM.modal.initModal(elements, state);
    ZM.shortcuts.initShortcuts(elements);

    ZM.filter.initFilters();
    setTimeout(initSelectionModule, 0);
    initCoverQueueProgress();
    initFloatingTaskProgress();
    initPageJumpControls();
    window.addEventListener('scroll', maybeLoadMoreBookmarks, { passive: true });

    // 手机端导航栏按钮（重复 ID 问题，使用独立 ID 转发事件）
    const checkLinksBtnMobile = byId('checkLinksBtnMobile');
    if (checkLinksBtnMobile && elements.checkLinksBtn) {
        checkLinksBtnMobile.addEventListener('click', () => elements.checkLinksBtn.click());
    }
    const healthCenterBtnMobile = byId('healthCenterBtnMobile');
    if (healthCenterBtnMobile) {
        healthCenterBtnMobile.addEventListener('click', () => showHealthCenterDialog(healthCenterBtnMobile));
    }
    const tagManageBtnMobile = byId('tagManageBtnMobile');
    if (tagManageBtnMobile && elements.tagManageBtn) {
        tagManageBtnMobile.addEventListener('click', () => elements.tagManageBtn.click());
    }
    const importBtnMobile = byId('importBtnMobile');
    if (importBtnMobile) {
        importBtnMobile.addEventListener('click', showImportDialog);
    }
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('/sw.js').catch((err) => {
            console.warn('[PWA] Service worker registration failed:', err);
        });
    }
    applyPermissionUi();
    refreshAuthState({ render: false }).finally(() => {
        fetchBookmarks();
        loadBookmarkFacets().catch((error) => {
            console.warn('[Bookmarks] Initial facets load failed:', error.message);
        });
    });
});
