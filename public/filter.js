/**
 * filter.js — ZenMark 筛选/搜索模块
 * 包含：分类筛选、标签筛选、域名筛选、排序、搜索、筛选面板折叠
 */

window.ZM = window.ZM || {};

(function (ZM) {
    'use strict';

    const getState = () => ZM.state;
    const getElements = () => ZM.elements;
    const setHeaderSearchValue = (value = '') => {
        const els = getElements();
        if (els?.searchInput && els.searchInput.value !== value) els.searchInput.value = value;
        const mobileSearch = document.getElementById('searchInputMobile');
        if (mobileSearch && mobileSearch.value !== value) mobileSearch.value = value;
    };
    const syncDesktopSearchInput = (value = getElements()?.searchInput?.value || '', options = {}) => {
        const desktopInput = document.getElementById('desktopSearchInput');
        if (!desktopInput) return;
        const nextValue = value || '';
        const normalized = ZM.normalizeText(nextValue);
        const clearButton = document.querySelector('[data-desktop-search-clear]');
        const shouldDispatch = options.dispatch !== false;
        if (desktopInput.value !== nextValue) {
            desktopInput.value = nextValue;
            if (shouldDispatch) desktopInput.dispatchEvent(new Event('input', { bubbles: true }));
        } else {
            document.body.classList.toggle('desktop-search-has-query', normalized.length > 0);
        }
        if (clearButton) {
            clearButton.hidden = normalized.length === 0;
        }
    };
    const getBookmarkSource = () => ZM.getActiveBookmarkSource?.() || getState().bookmarks;
    const getBookmarkTotal = () => ZM.getActiveBookmarkTotal?.() || getBookmarkSource().length;
    const ALL_CATEGORY = '\u5168\u90e8';
    const isDesktopView = () => ZM.theme?.currentView === 'desktop';
    const getFacetNames = (key) => {
        const facets = ZM.getBookmarkFacets?.();
        const list = facets?.[key];
        if (!Array.isArray(list) || list.length === 0) return null;
        return list
            .map((item) => typeof item === 'string' ? item : item?.name)
            .map((item) => String(item || '').trim())
            .filter(Boolean);
    };
    const ALLOWED_SORTS = new Set(['recent', 'starred', 'status-active', 'status-dead', 'status-unknown']);
    const normalizeSort = (sort) => ALLOWED_SORTS.has(sort) ? sort : 'recent';
    const SORT_OPTIONS = [
        { value: 'recent', label: '最近添加' },
        { value: 'starred', label: '收藏优先' },
        { value: 'status-active', label: '链接正常' },
        { value: 'status-dead', label: '链接失效' },
        { value: 'status-unknown', label: '状态未知' }
    ];
    const SORT_OPTION_MAP = new Map(SORT_OPTIONS.map((option) => [option.value, option]));
    const getBookmarkCreatedTime = (bookmark = {}) => new Date(bookmark.createdAt || 0).getTime() || 0;
    const getBookmarkManualOrder = (bookmark = {}) => {
        const value = Number(bookmark.manualOrder);
        return Number.isFinite(value) ? value : null;
    };
    const compareBookmarkManualOrder = (a, b) => {
        if (String(a?.category || '') !== String(b?.category || '')) return 0;
        const aOrder = getBookmarkManualOrder(a);
        const bOrder = getBookmarkManualOrder(b);
        if (aOrder === null && bOrder === null) return 0;
        if (aOrder === null) return 1;
        if (bOrder === null) return -1;
        return aOrder - bOrder;
    };
    const compareBookmarkRecent = (a, b) => {
        const manualDiff = compareBookmarkManualOrder(a, b);
        if (manualDiff !== 0) return manualDiff;
        const timeDiff = getBookmarkCreatedTime(b) - getBookmarkCreatedTime(a);
        if (timeDiff !== 0) return timeDiff;
        return String(a.title || a.url || '').localeCompare(String(b.title || b.url || ''), 'zh-CN');
    };
    const compareBookmarkFallback = (a, b) => {
        const timeDiff = getBookmarkCreatedTime(b) - getBookmarkCreatedTime(a);
        if (timeDiff !== 0) return timeDiff;
        return String(a.title || a.url || '').localeCompare(String(b.title || b.url || ''), 'zh-CN');
    };

    // ─── 数据聚合 ─────────────────────────────────────────────────────────────

    const getCategories = () => {
        const categorySet = new Set([ALL_CATEGORY]);
        const facetCategories = getFacetNames('categories');
        if (facetCategories) facetCategories.forEach((category) => categorySet.add(category));
        else getBookmarkSource().forEach((b) => { if (b.category) categorySet.add(b.category); });
        return [...categorySet];
    };

    const getAllTags = () => {
        const tagSet = new Set();
        const facetTags = getFacetNames('tags');
        if (facetTags) facetTags.forEach((tag) => tagSet.add(tag));
        else getBookmarkSource().forEach((b) => b.tags.forEach((tag) => tagSet.add(tag)));
        return [...tagSet];
    };

    const getAllDomains = () => {
        const domainSet = new Set();
        const facetDomains = getFacetNames('domains');
        if (facetDomains) {
            facetDomains.forEach((domain) => domainSet.add(domain));
            return [...domainSet].sort((a, b) => a.localeCompare(b));
        }
        getBookmarkSource().forEach((b) => {
            const host = ZM.getHostname(b.url);
            if (host) domainSet.add(host);
        });
        return [...domainSet].sort((a, b) => a.localeCompare(b));
    };

    const syncFilters = () => {
        const state = getState();
        const categorySet = new Set(getCategories());
        if (!categorySet.has(state.currentCategory)) state.currentCategory = '全部';
        const availableTags = new Set(getAllTags());
        state.selectedTags = new Set([...state.selectedTags].filter((tag) => availableTags.has(tag)));
    };

    const parseAdvancedBool = (value) => {
        const text = String(value || '').toLowerCase();
        if (['1', 'true', 'yes', '是'].includes(text)) return true;
        if (['0', 'false', 'no', '否'].includes(text)) return false;
        return null;
    };

    const parseSearchQuery = (value) => {
        const tokens = String(value || '').match(/"[^"]+"|\S+/g) || [];
        const advanced = {
            text: [],
            tags: [],
            domains: [],
            categories: [],
            sites: [],
            status: '',
            read: null,
            unread: null,
            starred: null,
            archived: null,
            needsReview: null,
            coverQuality: '',
            aiStatus: '',
            fetchStatus: '',
            checked: null,
            unchecked: null,
            notText: [],
            notStatuses: [],
            notFetchStatuses: [],
            notCoverQualities: [],
            notAiStatuses: []
        };

        tokens.forEach((token) => {
            let raw = token.replace(/^"|"$/g, '').trim();
            if (!raw) return;
            const negated = raw.startsWith('-') || raw.startsWith('!');
            if (negated) raw = raw.slice(1).trim();
            if (!raw) return;
            const match = raw.match(/^([a-zA-Z]+):(.*)$/);
            if (!match) {
                if (negated) advanced.notText.push(raw);
                else advanced.text.push(raw);
                return;
            }

            const key = match[1].toLowerCase();
            const valuePart = match[2].trim().replace(/^"|"$/g, '');
            if (!valuePart) return;
            if (key === 'tag') {
                if (negated) advanced.notText.push(valuePart);
                else advanced.tags.push(valuePart);
            }
            else if (key === 'domain') advanced.domains.push(valuePart);
            else if (key === 'category' || key === 'cat') advanced.categories.push(valuePart);
            else if (key === 'site') advanced.sites.push(valuePart);
            else if (key === 'status') {
                if (negated) advanced.notStatuses.push(valuePart.toLowerCase());
                else advanced.status = valuePart.toLowerCase();
            }
            else if (key === 'fetch' || key === 'fetchstatus') {
                if (negated) advanced.notFetchStatuses.push(valuePart.toLowerCase());
                else advanced.fetchStatus = valuePart.toLowerCase();
            }
            else if (key === 'read') advanced.read = parseAdvancedBool(valuePart);
            else if (key === 'unread') advanced.unread = parseAdvancedBool(valuePart);
            else if (key === 'starred' || key === 'star') advanced.starred = parseAdvancedBool(valuePart);
            else if (key === 'archived' || key === 'archive') advanced.archived = parseAdvancedBool(valuePart);
            else if (key === 'review' || key === 'needsreview') advanced.needsReview = parseAdvancedBool(valuePart);
            else if (key === 'cover' || key === 'coverquality') {
                if (negated) advanced.notCoverQualities.push(valuePart.toLowerCase());
                else advanced.coverQuality = valuePart.toLowerCase();
            }
            else if (key === 'ai' || key === 'aistatus') {
                if (negated) advanced.notAiStatuses.push(valuePart.toLowerCase());
                else advanced.aiStatus = valuePart.toLowerCase();
            }
            else if (key === 'checked' || key === 'lastchecked') advanced.checked = parseAdvancedBool(valuePart);
            else if (key === 'unchecked') advanced.unchecked = parseAdvancedBool(valuePart);
            else advanced.text.push(raw);
        });

        return advanced;
    };

    const includesLower = (value, query) => ZM.toLower(value).includes(ZM.toLower(query));
    const matchesBool = (actual, expected) => expected === null || actual === expected;
    const matchesBookmarkStatus = (bookmark, status) => {
        const value = ZM.toLower(status);
        if (!value) return true;
        const bookmarkStatus = ZM.toLower(bookmark.status);
        const fetchStatus = ZM.toLower(bookmark.fetchStatus);
        if (value === 'failed') {
            return bookmarkStatus === value || fetchStatus === 'failed' || fetchStatus === 'blocked';
        }
        return bookmarkStatus === value;
    };
    const matchesFetchStatus = (bookmark, status) => {
        const value = ZM.toLower(status);
        if (!value) return true;
        const fetchStatus = ZM.toLower(bookmark.fetchStatus);
        if (value === 'failed') return fetchStatus === 'failed' || fetchStatus === 'blocked';
        return fetchStatus === value;
    };
    const isMissingCover = (bookmark) => !bookmark.ogImage && !bookmark.ogImageThumb && !bookmark.ogImageFull;
    const matchesCoverQuality = (bookmark, quality) => {
        const value = ZM.toLower(quality);
        if (!value) return true;
        if (['missing', 'none', 'empty'].includes(value)) return isMissingCover(bookmark);
        return ZM.toLower(bookmark.coverQuality) === value;
    };

    // ─── 筛选 + 排序 ──────────────────────────────────────────────────────────

    const getSortedFiltered = () => {
        const state = getState();
        state.currentSort = normalizeSort(state.currentSort);
        const advancedQuery = parseSearchQuery(getElements().searchInput.value);
        const desktopView = isDesktopView();
        const effectiveCategory = desktopView ? ALL_CATEGORY : state.currentCategory;
        const effectiveTags = desktopView ? new Set() : state.selectedTags;
        const effectiveDomain = desktopView ? '' : state.currentDomain;
        const effectiveSort = desktopView ? 'recent' : state.currentSort;
        const effectiveStatusFilter = desktopView ? '' : state.currentStatus;

        let filtered = getBookmarkSource().filter((bookmark) => {
            const textFields = [
                bookmark.title, bookmark.category, bookmark.description,
                bookmark.siteName, bookmark.url, ZM.getHostname(bookmark.url)
            ];
            const textMatch = advancedQuery.text.length === 0 || advancedQuery.text.every((query) => (
                textFields.some((field) => includesLower(field, query)) ||
                bookmark.tags.some((tag) => includesLower(tag, query))
            ));
            const notTextMatch = advancedQuery.notText.length === 0 || advancedQuery.notText.every((query) => (
                !textFields.some((field) => includesLower(field, query)) &&
                !bookmark.tags.some((tag) => includesLower(tag, query))
            ));
            const advancedTagMatch = advancedQuery.tags.length === 0 ||
                advancedQuery.tags.every((query) => bookmark.tags.some((tag) => includesLower(tag, query)));
            const advancedDomainMatch = advancedQuery.domains.length === 0 ||
                advancedQuery.domains.every((query) => includesLower(ZM.getHostname(bookmark.url), query));
            const advancedCategoryMatch = advancedQuery.categories.length === 0 ||
                advancedQuery.categories.every((query) => includesLower(bookmark.category, query));
            const advancedSiteMatch = advancedQuery.sites.length === 0 ||
                advancedQuery.sites.every((query) => includesLower(bookmark.siteName, query));

            const categoryMatch = effectiveCategory === ALL_CATEGORY || bookmark.category === effectiveCategory;
            const tagMatch = effectiveTags.size === 0 || bookmark.tags.some((tag) => effectiveTags.has(tag));
            const domainMatch = !effectiveDomain || ZM.getHostname(bookmark.url) === effectiveDomain;

            // 状态筛选：currentStatus 由 currentSort 以 'status-' 开头时派生，或直接设置
            // currentSort 为 'status-active'/'status-dead'/'status-unknown' 时按状态过滤
            let statusMatch = true;
            const effectiveStatus = !desktopView && effectiveSort.startsWith('status-')
                ? effectiveSort.replace('status-', '')
                : effectiveStatusFilter;
            if (effectiveStatus) {
                if (effectiveStatus === 'active' || effectiveStatus === 'dead') {
                    statusMatch = bookmark.status === effectiveStatus && !!bookmark.lastChecked;
                } else if (effectiveStatus === 'unknown') {
                    statusMatch = bookmark.status === 'unknown' && !!bookmark.lastChecked;
                }
            }
            if (advancedQuery.status) {
                statusMatch = statusMatch && matchesBookmarkStatus(bookmark, advancedQuery.status);
            }
            const statusExcludeMatch = advancedQuery.notStatuses.every((status) => !matchesBookmarkStatus(bookmark, status));
            const fetchStatusMatch = matchesFetchStatus(bookmark, advancedQuery.fetchStatus);
            const fetchStatusExcludeMatch = advancedQuery.notFetchStatuses.every((status) => !matchesFetchStatus(bookmark, status));

            const readMatch = matchesBool(bookmark.read, advancedQuery.read);
            const unreadMatch = advancedQuery.unread === null || bookmark.read === !advancedQuery.unread;
            const starredMatch = matchesBool(bookmark.starred, advancedQuery.starred);
            const archivedMatch = matchesBool(bookmark.archived, advancedQuery.archived);
            const reviewMatch = matchesBool(bookmark.needsReview === true, advancedQuery.needsReview);
            const coverQualityMatch = matchesCoverQuality(bookmark, advancedQuery.coverQuality);
            const coverQualityExcludeMatch = advancedQuery.notCoverQualities.every((quality) => !matchesCoverQuality(bookmark, quality));
            const aiStatusMatch = !advancedQuery.aiStatus ||
                ZM.toLower(bookmark.aiStatus) === advancedQuery.aiStatus;
            const aiStatusExcludeMatch = advancedQuery.notAiStatuses.every((status) => ZM.toLower(bookmark.aiStatus) !== status);
            const checkedMatch = matchesBool(!!bookmark.lastChecked, advancedQuery.checked);
            const uncheckedMatch = advancedQuery.unchecked === null || !!bookmark.lastChecked === !advancedQuery.unchecked;

            return textMatch && notTextMatch && advancedTagMatch && advancedDomainMatch && advancedCategoryMatch &&
                advancedSiteMatch && categoryMatch && tagMatch && domainMatch && statusMatch && statusExcludeMatch &&
                fetchStatusMatch && fetchStatusExcludeMatch && readMatch && unreadMatch && starredMatch &&
                archivedMatch && reviewMatch && coverQualityMatch && coverQualityExcludeMatch && aiStatusMatch &&
                aiStatusExcludeMatch && checkedMatch && uncheckedMatch;
        });

        const categoryScoped = effectiveCategory !== ALL_CATEGORY || advancedQuery.categories.length > 0;
        filtered = [...filtered].sort((a, b) => {
            if ((effectiveSort === 'starred' || categoryScoped) && Boolean(a.starred) !== Boolean(b.starred)) {
                return a.starred ? -1 : 1;
            }
            const manualDiff = compareBookmarkManualOrder(a, b);
            if (manualDiff !== 0) return manualDiff;
            return compareBookmarkFallback(a, b);
        });

        return filtered;
    };

    // ─── 渲染：分类/标签/域名筛选栏 ──────────────────────────────────────────

    const renderCategorySelect = () => {
        const els = getElements();
        if (!els.categorySelect) return;
        const categories = getCategories();
        const state = getState();
        els.categorySelect.innerHTML = categories.map((cat) => (
            `<button type="button" class="tag-filter-chip category-filter-chip ${state.currentCategory === cat ? 'selected' : ''}" data-action="filter-cat-bar" data-cat="${ZM.escapeHtml(cat)}">${ZM.escapeHtml(cat)}</button>`
        )).join('');
    };

    const renderTagFilter = () => {
        const els = getElements();
        const state = getState();
        const sortedTags = getAllTags().sort((a, b) => a.localeCompare(b, 'zh-CN'));
        if (sortedTags.length === 0) { els.tagFilterBar.innerHTML = ''; return; }
        const clearBtn = state.selectedTags.size > 0
            ? '<button type="button" class="tag-filter-chip tag-clear-chip selected" data-action="clear-tags" style="font-size:10px;">✕ 清除</button>'
            : '';
        els.tagFilterBar.innerHTML = clearBtn + sortedTags.map((tag) => (
            `<button type="button" class="tag-filter-chip ${state.selectedTags.has(tag) ? 'selected' : ''}" data-action="filter-tag-bar" data-tag="${ZM.escapeHtml(tag)}">${ZM.escapeHtml(tag)}</button>`
        )).join('');
    };

    const renderDomainFilter = () => {
        const els = getElements();
        if (!els.domainFilter) return;
        const domains = getAllDomains();
        const state = getState();
        if (domains.length === 0) { els.domainFilter.innerHTML = ''; return; }
        els.domainFilter.innerHTML = '<button type="button" class="tag-filter-chip ' + (state.currentDomain === '' ? 'selected' : '') + '" data-action="filter-domain-bar" data-domain="">全部域名</button>' +
            domains.map((d) => `<button type="button" class="tag-filter-chip ${state.currentDomain === d ? 'selected' : ''}" data-action="filter-domain-bar" data-domain="${ZM.escapeHtml(d)}">${ZM.escapeHtml(d)}</button>`).join('');
    };

    const renderSortBar = () => {
        const els = getElements();
        const state = getState();
        state.currentSort = normalizeSort(state.currentSort);
        if (els.sortBar) {
            els.sortBar.querySelectorAll('[data-sort]').forEach((btn) => {
                btn.classList.toggle('selected', btn.dataset.sort === state.currentSort);
            });
        }
        const sortSelect = document.getElementById('sortSelect');
        if (sortSelect) sortSelect.value = state.currentSort;
        const sortLabel = document.getElementById('sortSelectLabel');
        const sortButton = document.getElementById('sortSelectButton');
        const selectedOption = SORT_OPTION_MAP.get(state.currentSort) || SORT_OPTIONS[0];
        if (sortLabel) sortLabel.textContent = selectedOption.label;
        if (sortButton) sortButton.title = `排序/状态筛选：${selectedOption.label}`;
        document.querySelectorAll('[data-sort-value]').forEach((btn) => {
            const active = btn.dataset.sortValue === state.currentSort;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-selected', active ? 'true' : 'false');
        });
    };

    // ─── 书签计数 & 筛选摘要 ──────────────────────────────────────────────────

    const updateBookmarkCount = () => {
        const els = getElements();
        const state = getState();
        const source = getBookmarkSource();
        const total = getBookmarkTotal();
        const filtered = getSortedFiltered().length;
        if (els.bookmarkCount) {
            els.bookmarkCount.textContent = `${filtered}/${total}`;
            els.bookmarkCount.title = source.length < total
                ? `已加载 ${source.length} 条，共 ${total} 条`
                : `共 ${total} 条`;
        }
    };

    const updateFilterSummary = () => {
        const els = getElements();
        if (!els.filterSummaryText) return;
        const state = getState();
        const parts = [];
        if (state.currentCategory !== '全部') parts.push(`分类: ${state.currentCategory}`);
        state.currentSort = normalizeSort(state.currentSort);
        const sortLabels = { recent: '最近', starred: '收藏', 'status-active': '链接正常', 'status-dead': '链接失效', 'status-unknown': '状态未知' };
        if (state.currentSort !== 'recent') parts.push(`筛选: ${sortLabels[state.currentSort] || state.currentSort}`);
        if (state.selectedTags.size > 0) {
            const tagList = [...state.selectedTags].slice(0, 3).join(', ');
            const more = state.selectedTags.size > 3 ? ` 等${state.selectedTags.size}个` : '';
            parts.push(`标签: ${tagList}${more}`);
        }
        if (state.currentDomain) parts.push(`域名: ${state.currentDomain}`);
        const query = ZM.normalizeText(els.searchInput?.value);
        if (query) parts.push(`搜索: "${query}"`);
        els.filterSummaryText.textContent = parts.length > 0 ? parts.join(' · ') : '全部书签';
    };

    const refreshFilteredResults = () => {
        if (ZM.theme?.currentView === 'desktop') {
            ZM.render.render();
            updateBookmarkCount();
            updateFilterSummary();
            return;
        }
        if (typeof ZM.searchBookmarks === 'function') {
            ZM.searchBookmarks();
            return;
        }
        ZM.render.render();
        updateBookmarkCount();
        updateFilterSummary();
    };

    // ─── 快捷筛选动作 ─────────────────────────────────────────────────────────

    const doFilterByCategory = (category) => {
        const state = getState();
        const target = category || '未分类';
        // toggle：再次点击已选分类则回到"全部"
        state.currentCategory = state.currentCategory === target ? '全部' : target;
        state.selectedTags.clear();
        renderCategorySelect();
        renderTagFilter();
        refreshFilteredResults();
        if (state.currentCategory !== '全部') {
            ZM.showToast(`已切换到「${state.currentCategory}」分类`);
        }
    };

    const doFilterByTag = (tag) => {
        const tagName = ZM.normalizeText(tag);
        if (!tagName) return;
        const state = getState();
        state.selectedTags.clear();
        state.selectedTags.add(tagName);
        state.currentCategory = '全部';
        renderCategorySelect();
        renderTagFilter();
        refreshFilteredResults();
    };

    // ─── 筛选面板折叠 ──────────────────────────────────────────────────────────

    let filterExpanded = localStorage.getItem('zenmark-filter-expanded') === '1';
    let filterExpandedAtScrollY = window.scrollY || 0;
    let filterAutoCollapseReadyAt = 0;

    const syncFilterPanelState = () => {
        const els = getElements();
        if (els.filterContent) els.filterContent.classList.toggle('hidden', !filterExpanded);
        if (els.filterToggleText) els.filterToggleText.textContent = filterExpanded ? '收起筛选' : '展开筛选';
        if (els.filterToggleIcon) els.filterToggleIcon.style.transform = filterExpanded ? 'rotate(180deg)' : 'rotate(0deg)';
        if (els.filterToggleBtn) els.filterToggleBtn.setAttribute('aria-expanded', filterExpanded ? 'true' : 'false');
    };

    const suspendFilterAutoCollapse = (duration = 500) => {
        filterAutoCollapseReadyAt = performance.now() + duration;
        filterExpandedAtScrollY = window.scrollY || 0;
    };

    const toggleFilterPanel = (forceState) => {
        const els = getElements();
        const expanded = typeof forceState === 'boolean' ? forceState : !filterExpanded;
        filterExpanded = expanded;
        if (expanded) {
            filterExpandedAtScrollY = window.scrollY || 0;
            filterAutoCollapseReadyAt = performance.now() + 350;
        }
        localStorage.setItem('zenmark-filter-expanded', expanded ? '1' : '0');
        if (els.filterContent) els.filterContent.classList.toggle('hidden', !expanded);
        if (els.filterToggleText) els.filterToggleText.textContent = expanded ? '收起筛选' : '展开筛选';
        if (els.filterToggleIcon) els.filterToggleIcon.style.transform = expanded ? 'rotate(180deg)' : 'rotate(0deg)';
        syncFilterPanelState();
    };

    // ─── 初始化事件 ───────────────────────────────────────────────────────────

    const initFilters = () => {
        const els = getElements();
        const state = getState();

        // 初始化折叠状态
        if (!filterExpanded) {
            if (els.filterContent) els.filterContent.classList.add('hidden');
        } else {
            if (els.filterContent) els.filterContent.classList.remove('hidden');
            if (els.filterToggleText) els.filterToggleText.textContent = '收起筛选';
            if (els.filterToggleIcon) els.filterToggleIcon.style.transform = 'rotate(180deg)';
        }

        // 点击摘要行切换筛选面板
        if (els.filterSummary) {
            els.filterSummary.addEventListener('click', (e) => {
                if (e.target.closest('#bookmarkCount')) return;
                toggleFilterPanel();
            });
        }

        let lastWindowScrollY = window.scrollY || 0;
        let filterScrollTicking = false;
        let filterTouchStartY = null;
        const collapseFilterForScroll = () => {
            if (!filterExpanded) return;
            toggleFilterPanel(false);
            lastWindowScrollY = window.scrollY || 0;
        };

        window.addEventListener('wheel', (e) => {
            const isVerticalWheel = Math.abs(e.deltaY) > Math.max(8, Math.abs(e.deltaX));
            if (isVerticalWheel) collapseFilterForScroll();
        }, { passive: true });

        window.addEventListener('touchstart', (e) => {
            filterTouchStartY = e.touches?.[0]?.clientY ?? null;
        }, { passive: true });

        window.addEventListener('touchmove', (e) => {
            if (filterTouchStartY == null) return;
            const currentTouchY = e.touches?.[0]?.clientY ?? filterTouchStartY;
            if (Math.abs(currentTouchY - filterTouchStartY) > 20) {
                collapseFilterForScroll();
            }
        }, { passive: true });

        window.addEventListener('keydown', (e) => {
            if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(e.key)) {
                collapseFilterForScroll();
            }
        });

        window.addEventListener('scroll', () => {
            if (filterScrollTicking) return;
            filterScrollTicking = true;
            requestAnimationFrame(() => {
                const currentY = window.scrollY || 0;
                if (filterExpanded && performance.now() < filterAutoCollapseReadyAt) {
                    filterExpandedAtScrollY = currentY;
                    lastWindowScrollY = currentY;
                    filterScrollTicking = false;
                    return;
                }
                const isVerticalScroll = Math.abs(currentY - lastWindowScrollY) > 4;
                const movedAfterExpand = Math.abs(currentY - filterExpandedAtScrollY) > 32;
                if (filterExpanded && isVerticalScroll && movedAfterExpand) {
                    toggleFilterPanel(false);
                }
                lastWindowScrollY = currentY;
                filterScrollTicking = false;
            });
        }, { passive: true });

        [els.grid, els.list].forEach((container) => {
            if (!container) return;
            container.addEventListener('scroll', () => {
                if (window.matchMedia('(max-width: 639px)').matches) collapseFilterForScroll();
            }, { passive: true });
        });

        // 分类标签栏点击
        if (els.categorySelect) {
            els.categorySelect.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-action="filter-cat-bar"]');
                if (!btn) return;
                const clicked = btn.dataset.cat || '全部';
                // toggle：再次点击已选分类则回到"全部"
                state.currentCategory = state.currentCategory === clicked ? '全部' : clicked;
                renderCategorySelect();
                refreshFilteredResults();
            });
        }

        // 标签筛选栏点击
        els.tagFilterBar.addEventListener('click', (e) => {
            const clearBtn = e.target.closest('[data-action="clear-tags"]');
            if (clearBtn) {
                state.selectedTags.clear();
                renderTagFilter();
                refreshFilteredResults();
                return;
            }
            const tagBtn = e.target.closest('[data-action="filter-tag-bar"]');
            if (!tagBtn) return;
            const tag = tagBtn.dataset.tag || '';
            if (!tag) return;
            if (state.selectedTags.has(tag)) state.selectedTags.delete(tag);
            else state.selectedTags.add(tag);
            renderTagFilter();
            refreshFilteredResults();
        });

        // 域名标签栏点击
        if (els.domainFilter) {
            els.domainFilter.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-action="filter-domain-bar"]');
                if (!btn) return;
                state.currentDomain = btn.dataset.domain || '';
                renderDomainFilter();
                refreshFilteredResults();
            });
        }

        // 标签/域名 Tab 切换
        const filterTabTags = document.getElementById('filterTabTags');
        const filterTabDomains = document.getElementById('filterTabDomains');
        if (filterTabTags && filterTabDomains && els.tagFilterBar && els.domainFilter) {
            filterTabTags.addEventListener('click', () => {
                filterTabTags.classList.add('active');
                filterTabDomains.classList.remove('active');
                els.tagFilterBar.classList.remove('hidden');
                els.domainFilter.classList.add('hidden');
            });
            filterTabDomains.addEventListener('click', () => {
                filterTabDomains.classList.add('active');
                filterTabTags.classList.remove('active');
                els.domainFilter.classList.remove('hidden');
                els.tagFilterBar.classList.add('hidden');
            });
        }

        const refreshAfterSortChange = () => {
            if (typeof ZM.searchBookmarks === 'function') {
                ZM.searchBookmarks();
                return;
            }
            ZM.render.render();
            updateBookmarkCount();
            updateFilterSummary();
        };

        // 排序下拉（含状态筛选选项）
        const sortSelect = document.getElementById('sortSelect');
        const sortSelectWrap = document.querySelector('.sort-select-wrap');
        const sortSelectButton = document.getElementById('sortSelectButton');
        const sortSelectMenu = document.getElementById('sortSelectMenu');
        const closeSortMenu = () => {
            if (!sortSelectButton || !sortSelectMenu) return;
            sortSelectButton.setAttribute('aria-expanded', 'false');
            sortSelectMenu.classList.add('hidden');
        };
        const openSortMenu = () => {
            if (!sortSelectButton || !sortSelectMenu) return;
            renderSortBar();
            sortSelectButton.setAttribute('aria-expanded', 'true');
            sortSelectMenu.classList.remove('hidden');
            const active = sortSelectMenu.querySelector('.sort-option.active') || sortSelectMenu.querySelector('.sort-option');
            active?.focus?.({ preventScroll: true });
        };
        const toggleSortMenu = () => {
            if (!sortSelectButton || !sortSelectMenu) return;
            if (sortSelectMenu.classList.contains('hidden')) openSortMenu();
            else closeSortMenu();
        };
        if (sortSelect) {
            state.currentSort = normalizeSort(state.currentSort);
            sortSelect.value = state.currentSort;
            sortSelect.addEventListener('change', () => {
                const val = normalizeSort(sortSelect.value || 'recent');
                if (val.startsWith('status-')) {
                    // 状态筛选模式：currentSort 保留该值，状态由它派生
                    state.currentSort = val;
                    state.currentStatus = val.replace('status-', '');
                } else {
                    // 普通排序：切换排序并清除可能遗留的状态筛选
                    state.currentSort = val;
                    state.currentStatus = '';
                }
                state.currentSort = ZM.persistSortState?.(state.currentSort) || state.currentSort;
                renderSortBar();
                refreshAfterSortChange();
            });
        }
        if (sortSelectButton && sortSelectMenu && sortSelect) {
            sortSelectButton.addEventListener('click', (event) => {
                event.stopPropagation();
                toggleSortMenu();
            });
            sortSelectButton.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
                    event.preventDefault();
                    openSortMenu();
                }
            });
            sortSelectMenu.addEventListener('click', (event) => {
                const option = event.target.closest('[data-sort-value]');
                if (!option) return;
                const val = normalizeSort(option.dataset.sortValue || 'recent');
                sortSelect.value = val;
                sortSelect.dispatchEvent(new Event('change', { bubbles: true }));
                closeSortMenu();
                sortSelectButton.focus({ preventScroll: true });
            });
            sortSelectMenu.addEventListener('keydown', (event) => {
                const options = [...sortSelectMenu.querySelectorAll('.sort-option')];
                const currentIndex = options.indexOf(document.activeElement);
                if (event.key === 'Escape') {
                    event.preventDefault();
                    closeSortMenu();
                    sortSelectButton.focus({ preventScroll: true });
                } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    const delta = event.key === 'ArrowDown' ? 1 : -1;
                    const nextIndex = currentIndex < 0
                        ? 0
                        : (currentIndex + delta + options.length) % options.length;
                    options[nextIndex]?.focus?.({ preventScroll: true });
                } else if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    document.activeElement?.click?.();
                }
            });
            document.addEventListener('click', (event) => {
                if (sortSelectWrap?.contains(event.target)) return;
                closeSortMenu();
            });
            document.addEventListener('keydown', (event) => {
                if (event.key === 'Escape') closeSortMenu();
            });
        }

        // 隐藏的 sortBar（兼容）
        if (els.sortBar) {
            els.sortBar.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-sort]');
                if (!btn) return;
                state.currentSort = normalizeSort(btn.dataset.sort || 'recent');
                if (!state.currentSort.startsWith('status-')) state.currentStatus = '';
                state.currentSort = ZM.persistSortState?.(state.currentSort) || state.currentSort;
                renderSortBar();
                refreshAfterSortChange();
            });
        }

        // 搜索
        const SEARCH_DEBOUNCE = 300;
        let searchDebounceTimer = null;
        const mobileSearch = document.getElementById('searchInputMobile');
        const searchClearBtn = document.getElementById('searchClearBtn');
        const mobileSearchClearBtn = document.getElementById('searchClearBtnMobile');
        const syncHeaderDesktopSearchState = (editing = null) => {
            const hasQuery = ZM.normalizeText(els.searchInput?.value || '').length > 0;
            document.body.classList.toggle('desktop-header-search-has-query', hasQuery);
            if (editing !== null) {
                document.body.classList.toggle('desktop-header-search-editing', Boolean(editing));
            }
        };
        const refreshSearchResults = () => {
            syncHeaderDesktopSearchState();
            syncDesktopSearchInput();
            if (ZM.theme?.currentView === 'desktop') {
                const query = ZM.normalizeText(els.searchInput.value);
                ZM.render.render();
                updateBookmarkCount();
                updateFilterSummary();
                if (!query && typeof ZM.ensureDesktopBookmarksLoaded === 'function') {
                    ZM.ensureDesktopBookmarksLoaded({ force: true }).catch((error) => {
                        console.warn('[Desktop] Failed to reload all bookmarks after clearing search:', error);
                    });
                }
                return;
            }
            if (typeof ZM.searchBookmarks === 'function') {
                ZM.searchBookmarks();
                return;
            }
            ZM.render.render();
            updateBookmarkCount();
            updateFilterSummary();
        };
        const syncSearchClearButtons = () => {
            const hasValue = ZM.normalizeText(els.searchInput.value).length > 0;
            [searchClearBtn, mobileSearchClearBtn].forEach((btn) => {
                if (!btn) return;
                btn.classList.toggle('hidden', !hasValue);
                btn.classList.toggle('flex', hasValue);
                btn.disabled = !hasValue;
                btn.setAttribute('aria-hidden', hasValue ? 'false' : 'true');
            });
        };
        const queueSearchRefresh = () => {
            syncSearchClearButtons();
            syncHeaderDesktopSearchState();
            syncDesktopSearchInput();
            hideSearchHistory();
            if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
            searchDebounceTimer = setTimeout(() => {
                refreshSearchResults();
            }, SEARCH_DEBOUNCE);
        };
        const clearSearch = (focusTarget) => {
            els.searchInput.value = '';
            if (mobileSearch) mobileSearch.value = '';
            syncSearchClearButtons();
            syncHeaderDesktopSearchState(false);
            syncDesktopSearchInput('');
            hideSearchHistory();
            if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
            refreshSearchResults();
            focusTarget?.focus?.();
        };
        ZM.syncSearchClearButtons = syncSearchClearButtons;
        els.searchInput.addEventListener('input', () => {
            if (mobileSearch) mobileSearch.value = els.searchInput.value;
            queueSearchRefresh();
        });
        els.searchInput.parentElement?.addEventListener('pointerdown', () => {
            syncHeaderDesktopSearchState(true);
        }, true);
        els.searchInput.parentElement?.addEventListener('mousedown', () => {
            syncHeaderDesktopSearchState(true);
        }, true);
        els.searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                const query = ZM.normalizeText(els.searchInput.value);
                if (query) ZM.addSearchHistory(query);
                hideSearchHistory();
            }
        });

        // 搜索历史
        els.searchInput.addEventListener('focus', () => {
            syncHeaderDesktopSearchState(true);
            if (!ZM.normalizeText(els.searchInput.value)) renderSearchHistory(els.searchInput);
        });
        els.searchInput.addEventListener('blur', () => {
            setTimeout(() => {
                hideSearchHistory();
                syncHeaderDesktopSearchState(false);
            }, 200);
        });

        searchClearBtn?.addEventListener('click', () => clearSearch(els.searchInput));
        mobileSearchClearBtn?.addEventListener('click', () => clearSearch(mobileSearch || els.searchInput));

        // 手机端搜索框（独立 ID，值双向同步到桌面端 searchInput）
        if (mobileSearch) {
            mobileSearch.addEventListener('input', () => {
                els.searchInput.value = mobileSearch.value;
                queueSearchRefresh();
            });
            mobileSearch.parentElement?.addEventListener('pointerdown', () => {
                syncHeaderDesktopSearchState(true);
            }, true);
            mobileSearch.parentElement?.addEventListener('mousedown', () => {
                syncHeaderDesktopSearchState(true);
            }, true);
            mobileSearch.addEventListener('focus', () => {
                syncHeaderDesktopSearchState(true);
                if (!ZM.normalizeText(mobileSearch.value)) renderSearchHistory(mobileSearch);
            });
            mobileSearch.addEventListener('blur', () => {
                setTimeout(() => {
                    hideSearchHistory();
                    syncHeaderDesktopSearchState(false);
                }, 200);
            });
            mobileSearch.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    const query = ZM.normalizeText(mobileSearch.value);
                    if (query) ZM.addSearchHistory(query);
                    mobileSearch.blur();
                }
            });
        }
        syncHeaderDesktopSearchState(false);
        syncSearchClearButtons();
    };

    // ─── 搜索历史下拉 ─────────────────────────────────────────────────────────

    let searchHistoryVisible = false;

    const renderSearchHistory = (targetInput = null) => {
        const history = ZM.getSearchHistory();
        if (history.length === 0) {
            hideSearchHistory();
            return;
        }
        const els = getElements();
        const input = targetInput || els.searchInput;
        if (!input) return;
        let dropdown = document.getElementById('searchHistoryDropdown');
        if (!dropdown) {
            dropdown = document.createElement('div');
            dropdown.id = 'searchHistoryDropdown';
        }
        dropdown.className = 'search-history-dropdown';
        const parent = input.id === 'desktopSearchInput'
            ? input.closest('.desktop-search')
            : (input.closest('.header-search-wrap') || input.parentElement);
        if (parent && dropdown.parentElement !== parent) {
            parent.style.position = 'relative';
            parent.appendChild(dropdown);
        }
        dropdown.innerHTML = `
            <div class="search-history-head">
                <span>搜索历史</span>
                <button type="button" data-action="clear-history">清除</button>
            </div>
            <div class="search-history-list">
                ${history.map(h => `<button type="button" class="search-history-item" data-action="use-history" data-query="${ZM.escapeHtml(h)}"><i class="fas fa-search"></i><span>${ZM.escapeHtml(h)}</span></button>`).join('')}
            </div>`;
        dropdown.querySelector('[data-action="clear-history"]')?.addEventListener('click', () => {
            ZM.clearSearchHistory();
            hideSearchHistory();
        });
        dropdown.querySelectorAll('[data-action="use-history"]').forEach(el => {
            el.addEventListener('click', () => {
                const query = el.dataset.query || '';
                setHeaderSearchValue(query);
                ZM.syncSearchClearButtons?.();
                syncDesktopSearchInput(query, { dispatch: input.id !== 'desktopSearchInput' });
                document.body.classList.toggle('desktop-header-search-has-query', ZM.normalizeText(query).length > 0);
                hideSearchHistory();
                if (typeof ZM.searchBookmarks === 'function') ZM.searchBookmarks();
                else {
                    ZM.render.render();
                    updateBookmarkCount();
                    updateFilterSummary();
                }
            });
        });
        dropdown.style.display = 'block';
        searchHistoryVisible = true;
    };

    const hideSearchHistory = () => {
        const dropdown = document.getElementById('searchHistoryDropdown');
        if (dropdown) dropdown.style.display = 'none';
        searchHistoryVisible = false;
    };

    ZM.renderSearchHistory = renderSearchHistory;
    ZM.hideSearchHistory = hideSearchHistory;
    ZM.syncDesktopSearchInput = syncDesktopSearchInput;
    ZM.syncHeaderSearchValue = setHeaderSearchValue;

    // ─── 全量渲染（分类 + 标签 + 域名 + 排序 + 书签列表）────────────────────

    const renderAll = () => {
        renderCategorySelect();
        renderTagFilter();
        renderDomainFilter();
        renderSortBar();
        ZM.render.render();
        updateBookmarkCount();
        updateFilterSummary();
    };

    // ─── 导出 ─────────────────────────────────────────────────────────────────

    ZM.filter = {
        getCategories,
        getAllTags,
        getAllDomains,
        syncFilters,
        getSortedFiltered,
        renderCategorySelect,
        renderTagFilter,
        renderDomainFilter,
        renderSortBar,
        updateBookmarkCount,
        updateFilterSummary,
        syncFilterPanelState,
        suspendFilterAutoCollapse,
        doFilterByCategory,
        doFilterByTag,
        toggleFilterPanel,
        initFilters,
        renderAll,
    };

})(window.ZM);
