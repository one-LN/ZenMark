/**
 * render.js �?ZenMark 书签卡片渲染模块
 * 包含：卡片渲染��列表行渲染、封面处理��主渲染函数
 */

window.ZM = window.ZM || {};

(function (ZM) {
    'use strict';

    const getState = () => ZM.state;
    const getElements = () => ZM.elements;

    const virtualState = {
        items: [],
        view: 'grid',
        start: -1,
        end: -1,
        top: -1,
        bottom: -1,
        estimatedGridRowHeight: 430,
        estimatedListRowHeight: 64,
        gridColumns: 1,
        gridRowHeights: [],
        listItemHeights: [],
        scrollAttached: false,
        frame: 0,
        signature: '',
        itemsSignature: '',
        renderKey: '',
        desktopRenderSignature: '',
        mobileRenderedCount: 0,
        mobileInitialCount: 36,
        mobileBatchSize: 18,
    };

    const virtualScrollContainers = new WeakSet();
    const cardSelectionGuardContainers = new WeakSet();
    const FIRST_SCREEN_EAGER_COVERS = 6;

    const getCurrentView = () => ZM.theme?.currentView || localStorage.getItem('zenmark-view') || 'grid';

    const DESKTOP_BACKGROUNDS = [
        { id: 'preset:mountain', type: 'preset', label: '星野山脊', cssId: 'mountain' },
        { id: 'preset:aurora', type: 'preset', label: '极光湖面', cssId: 'aurora' },
        { id: 'preset:dawn', type: 'preset', label: '晨雾书房', cssId: 'dawn' },
        { id: 'preset:graphite', type: 'preset', label: '石墨深空', cssId: 'graphite' }
    ];

    let desktopBackgroundLibrary = {
        active: DESKTOP_BACKGROUNDS[0].id,
        items: [...DESKTOP_BACKGROUNDS]
    };

    const normalizeDesktopBackgroundItem = (item = {}) => ({
        id: String(item.id || '').trim(),
        type: item.type === 'uploaded' ? 'uploaded' : 'preset',
        label: String(item.label || '背景图片').trim() || '背景图片',
        cssId: String(item.cssId || '').trim(),
        url: String(item.url || '').trim(),
        createdAt: String(item.createdAt || '')
    });

    const setDesktopBackgroundLibrary = (data = {}) => {
        const incoming = Array.isArray(data.items) ? data.items : [];
        const byId = new Map();
        [...DESKTOP_BACKGROUNDS, ...incoming].map(normalizeDesktopBackgroundItem).forEach((item) => {
            if (item.id) byId.set(item.id, item);
        });
        const items = [...byId.values()];
        const active = String(data.active || desktopBackgroundLibrary.active || DESKTOP_BACKGROUNDS[0].id);
        desktopBackgroundLibrary = {
            active: byId.has(active) ? active : DESKTOP_BACKGROUNDS[0].id,
            items
        };
        applyDesktopBackground(desktopBackgroundLibrary.active);
        return desktopBackgroundLibrary;
    };

    const getDesktopBackgroundItems = () => desktopBackgroundLibrary.items || DESKTOP_BACKGROUNDS;

    const getDesktopBackground = (id = '') => {
        const target = String(id || desktopBackgroundLibrary.active || DESKTOP_BACKGROUNDS[0].id);
        return getDesktopBackgroundItems().find((item) => item.id === target) || DESKTOP_BACKGROUNDS[0];
    };

    const applyDesktopBackground = (id = '') => {
        const next = getDesktopBackground(id);
        desktopBackgroundLibrary.active = next.id;
        if (next.type === 'uploaded' && next.url) {
            document.body.dataset.desktopBackground = 'custom';
            document.body.style.setProperty('--desktop-background-image', `url(${next.url})`);
            return next;
        }
        document.body.dataset.desktopBackground = next.cssId || next.id.replace(/^preset:/, '') || 'mountain';
        document.body.style.removeProperty('--desktop-background-image');
        return next;
    };

    const cycleDesktopBackground = () => {
        const items = getDesktopBackgroundItems();
        const index = items.findIndex((item) => item.id === desktopBackgroundLibrary.active);
        return applyDesktopBackground(items[(index + 1) % items.length]?.id || DESKTOP_BACKGROUNDS[0].id);
    };
    const getRenderSignature = (view) => {
        const state = getState();
        const query = getElements().searchInput?.value || '';
        const tags = [...state.selectedTags].sort().join(',');
        return [
            view,
            query,
            state.currentCategory,
            state.currentDomain,
            state.currentSort,
            state.currentStatus,
            tags,
        ].join('|');
    };

    const getRenderKey = () => {
        const state = getState();
        return [
            virtualState.view,
            virtualState.items.length,
            state.selectMode ? 'select' : 'normal',
            state.selectedIds.size,
        ].join('|');
    };

    const getItemsSignature = (items) => {
        if (!items.length) return '0';
        return items.map((item) => [
            item?.id || '',
            item?.title || '',
            item?.category || '',
            (item?.tags || []).join(','),
            item?.favicon || '',
            item?.ogImageThumb || item?.ogImage || '',
            item?.manualOrder ?? '',
            item?.starred ? '1' : '0',
            item?.updatedAt || ''
        ].map((value) => String(value ?? '').replace(/[|:]/g, ' ')).join(':')).join('|');
    };

    const scheduleVirtualRender = () => {
        if (virtualState.frame) return;
        virtualState.frame = requestAnimationFrame(() => {
            virtualState.frame = 0;
            renderVirtualWindow();
        });
    };
    const getElementTarget = (target) => target?.closest ? target : target?.parentElement || null;

    const isEditableTextTarget = (target) => getElementTarget(target)?.closest?.('input,textarea,select,[contenteditable="true"],[role="textbox"]');

    const clearTextSelection = () => {
        const selection = window.getSelection?.();
        if (selection && !selection.isCollapsed) selection.removeAllRanges();
    };

    const attachCardSelectionGuard = () => {
        const grid = getElements().grid;
        if (!grid || cardSelectionGuardContainers.has(grid)) return;
        cardSelectionGuardContainers.add(grid);
        const shouldSuppress = (event) => {
            const target = getElementTarget(event.target);
            return Boolean(target?.closest?.('#bookmarkGrid .card')) && !isEditableTextTarget(target);
        };
        grid.addEventListener('selectstart', (event) => {
            if (!shouldSuppress(event)) return;
            event.preventDefault();
        }, true);
        grid.addEventListener('dblclick', (event) => {
            if (!shouldSuppress(event)) return;
            event.preventDefault();
            clearTextSelection();
        }, true);
        grid.addEventListener('touchend', (event) => {
            if (!shouldSuppress(event)) return;
            window.setTimeout(clearTextSelection, 0);
        }, { capture: true, passive: true });
    };

    const attachVirtualContainerListeners = () => {
        const els = getElements();
        attachCardSelectionGuard();
        [els.grid, els.list, els.desktop].forEach((container) => {
            if (!container || virtualScrollContainers.has(container)) return;
            virtualScrollContainers.add(container);
            container.addEventListener('scroll', scheduleVirtualRender, { passive: true });
        });
    };

    const ensureVirtualListeners = () => {
        attachVirtualContainerListeners();
        if (virtualState.scrollAttached) return;
        virtualState.scrollAttached = true;
        window.addEventListener('scroll', scheduleVirtualRender, { passive: true });
        window.addEventListener('resize', () => {
            virtualState.start = -1;
            virtualState.end = -1;
            scheduleVirtualRender();
        });
    };

    const getGridColumnCount = () => {
        const grid = getElements().grid;
        if (!grid) return 1;
        const template = window.getComputedStyle(grid).gridTemplateColumns;
        if (template && template !== 'none') {
            const count = template.split(' ').filter(Boolean).length;
            if (count > 0) return count;
        }
        if (window.innerWidth >= 1024) return 3;
        if (window.innerWidth >= 640) return 2;
        return 1;
    };

    const getNumericStyle = (element, prop, fallback) => {
        const value = parseFloat(window.getComputedStyle(element)[prop]);
        return Number.isFinite(value) ? value : fallback;
    };

    const usesMobileProgressiveRender = () => window.matchMedia('(max-width: 639px)').matches;

    const usesInternalScroll = () => false;

    const resetMeasurements = () => {
        virtualState.gridRowHeights = [];
        virtualState.listItemHeights = [];
        virtualState.gridColumns = getGridColumnCount();
    };

    const getGridRowHeight = (row) => virtualState.gridRowHeights[row] || virtualState.estimatedGridRowHeight;
    const getListItemHeight = (index) => virtualState.listItemHeights[index] || virtualState.estimatedListRowHeight;

    const sumRange = (getter, start, end) => {
        let total = 0;
        for (let i = start; i < end; i++) total += getter(i);
        return total;
    };

    const findStartIndex = (count, getter, offset) => {
        let acc = 0;
        for (let i = 0; i < count; i++) {
            const size = getter(i);
            if (acc + size > offset) return i;
            acc += size;
        }
        return Math.max(0, count - 1);
    };

    const measureRenderedWindow = (container, view, columns) => {
        requestAnimationFrame(() => {
            if (virtualState.view !== view || !container.isConnected) return;
            const internalScroll = usesInternalScroll(container);
            const currentScroll = internalScroll ? container.scrollTop : window.scrollY;
            let changedAbove = 0;
            let changed = false;

            if (view === 'grid') {
                const cards = [...container.querySelectorAll('.card[data-virtual-index]')];
                if (cards.length === 0) return;
                const gap = getNumericStyle(container, 'rowGap', 16);

                const rowMaxHeights = new Map();
                cards.forEach((card) => {
                    const index = Number(card.dataset.virtualIndex);
                    if (!Number.isFinite(index)) return;
                    const row = Math.floor(index / columns);
                    const height = Math.ceil(card.getBoundingClientRect().height + gap);
                    rowMaxHeights.set(row, Math.max(rowMaxHeights.get(row) || 0, height));
                });

                rowMaxHeights.forEach((height, row) => {
                    const nextHeight = Math.max(220, height);
                    const previousHeight = getGridRowHeight(row);
                    const delta = nextHeight - previousHeight;
                    if (Math.abs(delta) <= 1) return;
                    virtualState.gridRowHeights[row] = nextHeight;
                    changed = true;
                    if (row * columns < virtualState.start) changedAbove += delta;
                });

                if (changed) {
                    if (changedAbove !== 0) {
                        if (internalScroll) container.scrollTop = currentScroll + changedAbove;
                        else window.scrollTo(0, currentScroll + changedAbove);
                    }
                    virtualState.start = -1;
                    virtualState.renderKey = '';
                    scheduleVirtualRender();
                }
                return;
            }

            const rows = [...container.querySelectorAll('.list-row[data-virtual-index]')];
            if (rows.length === 0) return;
            const gap = getNumericStyle(container, 'rowGap', 8);

            rows.forEach((row) => {
                const index = Number(row.dataset.virtualIndex);
                if (!Number.isFinite(index)) return;
                const nextHeight = Math.max(48, Math.ceil(row.getBoundingClientRect().height + gap));
                const previousHeight = getListItemHeight(index);
                const delta = nextHeight - previousHeight;
                if (Math.abs(delta) <= 1) return;
                virtualState.listItemHeights[index] = nextHeight;
                changed = true;
                if (index < virtualState.start) changedAbove += delta;
            });

            if (changed) {
                if (changedAbove !== 0) {
                    if (internalScroll) container.scrollTop = currentScroll + changedAbove;
                    else window.scrollTo(0, currentScroll + changedAbove);
                }
                virtualState.start = -1;
                virtualState.renderKey = '';
                scheduleVirtualRender();
            }
        });
    };

    const shouldLoadMoreMobileItems = () => (
        window.scrollY + window.innerHeight >=
        document.documentElement.scrollHeight - Math.max(900, window.innerHeight * 1.5)
    );

    const renderMobileProgressiveWindow = (container, items, view) => {
        let nextCount = virtualState.mobileRenderedCount;
        if (nextCount <= 0) {
            nextCount = Math.min(items.length, virtualState.mobileInitialCount);
        } else if (nextCount < items.length && shouldLoadMoreMobileItems()) {
            nextCount = Math.min(items.length, nextCount + virtualState.mobileBatchSize);
        }

        const renderKey = `${getRenderKey()}|mobile|${nextCount}|${getItemsSignature(items)}`;
        if (virtualState.renderKey === renderKey) return;

        virtualState.renderKey = renderKey;
        virtualState.mobileRenderedCount = nextCount;
        virtualState.start = 0;
        virtualState.end = nextCount;
        virtualState.top = 0;
        virtualState.bottom = 0;

        const visibleItems = items.slice(0, nextCount);
        container.innerHTML = view === 'list'
            ? visibleItems.map((item, index) => renderListRow(item, index)).join('')
            : visibleItems.map((item, index) => renderCard(item, index)).join('');

        if (ZM.selection) {
            ZM.selection.bindLongPress(container);
        }
        observeLazyCoverImages(container);
    };

    const renderVirtualWindow = () => {
        const els = getElements();
        const items = virtualState.items;
        const view = virtualState.view;
        if (view === 'desktop') return;
        const container = view === 'list' ? els.list : els.grid;
        if (!container || items.length === 0) return;

        if (usesMobileProgressiveRender()) {
            renderMobileProgressiveWindow(container, items, view);
            return;
        }

        const internalScroll = usesInternalScroll(container);
        const containerTop = container.getBoundingClientRect().top + window.scrollY;
        const viewportTop = internalScroll
            ? container.scrollTop
            : Math.max(0, window.scrollY - containerTop);
        const viewportHeight = internalScroll ? container.clientHeight : window.innerHeight;
        const viewportBottom = viewportTop + viewportHeight;
        const overscan = Math.max(viewportHeight, 900);

        let start = 0;
        let end = items.length;
        let top = 0;
        let bottom = 0;
        let columns = 1;

        if (view === 'grid') {
            columns = getGridColumnCount();
            if (columns !== virtualState.gridColumns) {
                virtualState.gridColumns = columns;
                virtualState.gridRowHeights = [];
            }
            const rowCount = Math.ceil(items.length / columns);
            const startRow = findStartIndex(rowCount, getGridRowHeight, Math.max(0, viewportTop - overscan));
            let endRow = startRow;
            let acc = sumRange(getGridRowHeight, 0, startRow);
            while (endRow < rowCount && acc < viewportBottom + overscan) {
                acc += getGridRowHeight(endRow);
                endRow++;
            }
            endRow = Math.min(rowCount, Math.max(startRow + 1, endRow));
            start = startRow * columns;
            end = Math.min(items.length, endRow * columns);
            top = sumRange(getGridRowHeight, 0, startRow);
            bottom = sumRange(getGridRowHeight, endRow, rowCount);
        } else {
            start = findStartIndex(items.length, getListItemHeight, Math.max(0, viewportTop - overscan));
            end = start;
            let acc = sumRange(getListItemHeight, 0, start);
            while (end < items.length && acc < viewportBottom + overscan) {
                acc += getListItemHeight(end);
                end++;
            }
            end = Math.min(items.length, Math.max(start + 1, end));
            top = sumRange(getListItemHeight, 0, start);
            bottom = sumRange(getListItemHeight, end, items.length);
        }

        if (
            virtualState.renderKey === getRenderKey() &&
            start === virtualState.start &&
            end === virtualState.end &&
            top === virtualState.top &&
            bottom === virtualState.bottom
        ) {
            return;
        }

        virtualState.renderKey = getRenderKey();
        virtualState.start = start;
        virtualState.end = end;
        virtualState.top = top;
        virtualState.bottom = bottom;

        const visibleItems = items.slice(start, end);
        const topSpacer = top > 0 ? `<div class="virtual-spacer col-span-full" style="height:${top}px"></div>` : '';
        const bottomSpacer = bottom > 0 ? `<div class="virtual-spacer col-span-full" style="height:${bottom}px"></div>` : '';
        const bodyHtml = view === 'list'
            ? visibleItems.map((item, offset) => renderListRow(item, start + offset)).join('')
            : visibleItems.map((item, offset) => renderCard(item, start + offset)).join('');

        container.innerHTML = topSpacer + bodyHtml + bottomSpacer;

        if (ZM.selection) {
            ZM.selection.bindLongPress(container);
        }
        observeLazyCoverImages(container);
        measureRenderedWindow(container, view, columns);
    };

    // ┢�┢�┢� 封面相关 ┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�

    const pendingCoverFill = new Set();
    const loadedCoverUrls = new Set();
    let coverFillScheduled = false;
    let coverFillRunning = false;
    let coverImageObserver = null;

    const AUTO_COVER_FILL_ON_RENDER = false;
    const COVER_FILL_DELAY = 2000;
    const COVER_BATCH_INTERVAL = 1000;
    const AUTO_COVER_DELAY = 1000;

    const normalizeCoverUrlKey = (url = '') => String(url || '').replace(/&amp;/g, '&').trim();

    const rememberLoadedCoverUrl = (url) => {
        const key = normalizeCoverUrlKey(url);
        if (key) loadedCoverUrls.add(key);
    };

    const hasLoadedCoverUrl = (url) => loadedCoverUrls.has(normalizeCoverUrlKey(url));

    const markCoverLoaded = (img) => {
        const cover = img?.closest?.('.card-cover');
        if (!cover) return;
        [
            img.dataset.imageUrl,
            img.dataset.lazySrc,
            img.currentSrc,
            img.src,
        ].forEach(rememberLoadedCoverUrl);
        cover.classList.remove('cover-loading');
        cover.classList.add('cover-loaded');
    };

    const loadLazyCoverImage = (img) => {
        const src = img.dataset.lazySrc;
        if (!src) return;
        img.src = src;
        img.dataset.imageUrl = src;
        delete img.dataset.lazySrc;
        if (hasLoadedCoverUrl(src) || img.complete) markCoverLoaded(img);
    };

    const getCoverImageObserver = () => {
        if (!('IntersectionObserver' in window)) return null;
        if (!coverImageObserver) {
            coverImageObserver = new IntersectionObserver((entries) => {
                entries.forEach((entry) => {
                    if (!entry.isIntersecting) return;
                    const img = entry.target;
                    coverImageObserver.unobserve(img);
                    loadLazyCoverImage(img);
                });
            }, {
                root: null,
                rootMargin: '420px 0px',
                threshold: 0.01
            });
        }
        return coverImageObserver;
    };

    const observeLazyCoverImages = (container = document) => {
        const lazyImages = container.querySelectorAll('img[data-lazy-src]');
        const observer = getCoverImageObserver();
        lazyImages.forEach((img) => {
            if (hasLoadedCoverUrl(img.dataset.lazySrc)) loadLazyCoverImage(img);
            else if (observer) observer.observe(img);
            else loadLazyCoverImage(img);
        });
        container.querySelectorAll('.card-cover img[src]').forEach((img) => {
            if (img.complete) markCoverLoaded(img);
        });
    };

    document.addEventListener('load', (e) => {
        if (e.target?.matches?.('.card-cover img')) {
            markCoverLoaded(e.target);
        }
    }, true);

    const getCoverUrls = (bookmark = {}) => ({
        full: bookmark.ogImageFull || bookmark.ogImage || '',
        card: bookmark.ogImageThumb || bookmark.ogImage || ''
    });

    const canWriteBookmarkState = () => {
        if (typeof ZM.canWrite === 'function') return ZM.canWrite();
        const auth = ZM.state?.auth || {};
        if (auth.loaded === false) return false;
        return !auth.writeRequiresAuth || auth.familyAuthenticated || auth.authenticated;
    };
    const canManageBookmark = (bookmark = {}) => canWriteBookmarkState() && bookmark.canManage !== false && bookmark.canEdit !== false;
    const canDeleteBookmark = (bookmark = {}) => canWriteBookmarkState() && bookmark.canDelete !== false;
    const canUploadCover = (bookmark = {}) => Boolean(bookmark.id) && canManageBookmark(bookmark);

    const getBookmarkWhitelistDomain = (bookmark = {}) => ZM.getHostname(bookmark.safeUrl || bookmark.url || '');

    const shouldShowWhitelistAction = (bookmark = {}) => Boolean(
        bookmark.id &&
        bookmark.status === 'unknown' &&
        bookmark.lastChecked &&
        getBookmarkWhitelistDomain(bookmark)
    );

    const renderWhitelistActionButton = (bookmark = {}, className = '', iconClass = 'text-[11px]') => {
        if (!canWriteBookmarkState() || !shouldShowWhitelistAction(bookmark)) return '';
        const domain = getBookmarkWhitelistDomain(bookmark);
        const classAttr = className ? ` class="${className}"` : '';
        return `<button type="button"${classAttr} data-action="add-whitelist" data-id="${ZM.escapeHtml(bookmark.id)}" data-domain="${ZM.escapeHtml(domain)}" title="加入白名单"><i class="fas fa-shield-alt ${iconClass}"></i></button>`;
    };

    const getCoverQualityBadge = () => '';

    const shouldEagerLoadCover = (virtualIndex) => {
        const index = Number(virtualIndex);
        return Number.isFinite(index) && index >= 0 && index < FIRST_SCREEN_EAGER_COVERS;
    };

    const getCoverImageAttrs = (bookmark, imageUrl, fullUrl, options = {}) => {
        const eager = Boolean(options.eager);
        const loaded = Boolean(options.loaded);
        const id = ZM.escapeHtml(bookmark.id || '');
        const title = ZM.escapeHtml(bookmark.title || '\u672a\u547d\u540d');
        const common = `alt="${title} 封面" class="cover-lazy-image w-full h-full object-cover cursor-pointer" data-full-image-url="${fullUrl}" decoding="async" onclick="cancelCoverHover('${id}'); openCoverLightbox(this.dataset.fullImageUrl || this.dataset.imageUrl || this.src)"`;
        if (eager || loaded) {
            const priorityAttrs = eager ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"';
            return `src="${imageUrl}" data-image-url="${imageUrl}" ${priorityAttrs} ${common}`;
        }
        return `data-lazy-src="${imageUrl}" loading="lazy" ${common}`;
    };

    const flushCoverFill = async () => {
        if (!AUTO_COVER_FILL_ON_RENDER) return;
        if (coverFillRunning) return;
        if (pendingCoverFill.size === 0) return;

        coverFillRunning = true;
        coverFillScheduled = false;
        const ids = [...pendingCoverFill];
        pendingCoverFill.clear();

        const batchSize = 2;
        for (let i = 0; i < ids.length; i += batchSize) {
            const batch = ids.slice(i, i + batchSize);
            await Promise.allSettled(batch.map(async (id) => {
                const bookmark = getState().bookmarks.find(b => b.id === id);
                if (!bookmark || !bookmark.safeUrl) return;
                const needsFetch = !bookmark.ogImage ||
                    (bookmark.ogImage && bookmark.ogImage.includes('hqapi.com'));
                if (!needsFetch) return;
                try {
                    const result = await ZM.api.fetchCover(id, bookmark.safeUrl);
                    if (result?.success && result.ogImage) {
                        const idx = getState().bookmarks.findIndex(b => b.id === id);
                        if (idx !== -1) {
                            getState().bookmarks[idx] = ZM.normalizeBookmark({ ...getState().bookmarks[idx], ...result });
                        }
                        const coverEl = document.querySelector(`[data-cover-id="${CSS.escape(id)}"]`);
                        if (coverEl) {
                            const updatedBookmark = getState().bookmarks[idx] || bookmark;
                            const urls = getCoverUrls(updatedBookmark);
                            const imageUrl = ZM.escapeHtml(urls.card);
                            const fullUrl = ZM.escapeHtml(urls.full || urls.card);
                            const uniqueId = 'cover-' + Math.random().toString(36).substr(2, 9);
                            const coverLoaded = hasLoadedCoverUrl(urls.card);
                            const coverStateClass = coverLoaded ? 'cover-loaded' : 'cover-loading';
                            const imgAttrs = getCoverImageAttrs(updatedBookmark, imageUrl, fullUrl, { loaded: coverLoaded });
                            coverEl.innerHTML = `
                                <div class="card-cover ${coverStateClass} rounded-lg overflow-hidden bg-black/5 dark:bg-white/5 relative aspect-video" data-cover-url="${fullUrl}" id="${uniqueId}">
                                    ${getCoverQualityBadge(updatedBookmark)}
                                    <img ${imgAttrs}>
                                </div>`;
                            observeLazyCoverImages(coverEl);
                        }
                    }
                } catch (err) {
                    console.log(`[CoverFill] Failed for ${bookmark.title?.substring(0, 30)}:`, err?.message);
                }
            }));
            if (i + batchSize < ids.length) await new Promise(r => setTimeout(r, COVER_BATCH_INTERVAL));
        }
        coverFillRunning = false;
    };

    const scheduleCoverFill = (id) => {
        if (!AUTO_COVER_FILL_ON_RENDER) return;
        pendingCoverFill.add(id);
        if (!coverFillScheduled) {
            coverFillScheduled = true;
            setTimeout(flushCoverFill, COVER_FILL_DELAY);
        }
    };

    const fetchCoverForNewBookmark = async (id, url) => {
        if (!url) return;
        await new Promise(r => setTimeout(r, AUTO_COVER_DELAY));
        try {
            const result = await ZM.api.fetchCover(id, url);
            if (result?.success && result.ogImage) {
                const idx = getState().bookmarks.findIndex(b => b.id === id);
                if (idx !== -1) {
                    getState().bookmarks[idx] = ZM.normalizeBookmark({ ...getState().bookmarks[idx], ...result });
                }
                const coverEl = document.querySelector(`[data-cover-id="${CSS.escape(id)}"]`);
                if (coverEl) {
                    const uniqueId = 'cover-' + Math.random().toString(36).substr(2, 9);
                    const updatedBookmark = getState().bookmarks[idx] || { id };
                    const urls = getCoverUrls(updatedBookmark);
                    const imageUrl = ZM.escapeHtml(urls.card);
                    const fullUrl = ZM.escapeHtml(urls.full || urls.card);
                    const coverLoaded = hasLoadedCoverUrl(urls.card);
                    const coverStateClass = coverLoaded ? 'cover-loaded' : 'cover-loading';
                    const imgAttrs = getCoverImageAttrs(updatedBookmark, imageUrl, fullUrl, { loaded: coverLoaded });
                    coverEl.outerHTML = `
                        <div class="card-cover ${coverStateClass} rounded-lg overflow-hidden bg-black/5 dark:bg-white/5 relative aspect-video" data-cover-url="${fullUrl}" id="${uniqueId}">
                            ${getCoverQualityBadge(updatedBookmark)}
                            <img ${imgAttrs}>
                        </div>`;
                    const newCoverEl = document.getElementById(uniqueId);
                    if (newCoverEl) observeLazyCoverImages(newCoverEl);
                }
            }
        } catch (err) {
            console.log(`[Auto Cover] 书签 ${id} 封面抓取失败:`, err?.message);
        }
    };

    // ┢�┢�┢� 封面悬停全屏预览 ┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�

    const coverHoverTimeouts = new Map();

    const handleCoverHover = (e, isEnter) => {
        const card = e.target.closest('.card');
        if (!card) return;
        const id = card.dataset.bookmarkId;
        const img = card.querySelector('.card-cover img[data-image-url]');
        if (!img) return;
        const imgSrc = img.dataset.imageUrl;
        if (isEnter) {
            const timeout = setTimeout(() => {
                window.openCoverLightbox(imgSrc);
                coverHoverTimeouts.delete(id);
            }, 3000);
            coverHoverTimeouts.set(id, timeout);
        } else {
            const timeout = coverHoverTimeouts.get(id);
            if (timeout) { clearTimeout(timeout); coverHoverTimeouts.delete(id); }
            const lightbox = document.getElementById('coverLightbox');
            if (lightbox && !lightbox.classList.contains('hidden')) {
                lightbox.classList.add('hidden');
                lightbox.classList.remove('flex');
            }
        }
    };

    window.cancelCoverHover = (id) => {
        const timeout = coverHoverTimeouts.get(id);
        if (timeout) { clearTimeout(timeout); coverHoverTimeouts.delete(id); }
    };

    // ┢�┢�┢� 卡片渲染 ┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�

    // 封面占位渐变背景色（基于标题首字母哈希）
    const getCoverGradient = (str) => {
        const hash = str.split('').reduce((a, c) => a + c.charCodeAt(0), 0);
        const hues = [200, 260, 320, 30, 160, 220, 280, 340, 50, 180];
        const h1 = hues[hash % hues.length];
        const h2 = (h1 + 30) % 360;
        return `linear-gradient(135deg, hsl(${h1}, 70%, 55%), hsl(${h2}, 65%, 45%))`;
    };

    const getDomainFallbackHtml = (bookmark = {}) => {
        const host = ZM.getHostname(bookmark.safeUrl || bookmark.url || '');
        const letter = (host || bookmark.title || '?').charAt(0).toUpperCase();
        const favicon = bookmark.favicon || ZM.getFavicon(bookmark.safeUrl || bookmark.url || '');
        const faviconHtml = favicon
            ? `<img src="${ZM.escapeHtml(favicon)}" alt="" onerror="this.nextElementSibling.classList.remove('hidden'); this.remove();"><span class="cover-domain-letter hidden">${ZM.escapeHtml(letter)}</span>`
            : `<span class="cover-domain-letter">${ZM.escapeHtml(letter)}</span>`;
        return `<div class="cover-fallback-domain">${faviconHtml}${host ? `<span class="cover-domain-host">${ZM.escapeHtml(host)}</span>` : ''}</div>`;
    };

    const showCoverFallback = (img) => {
        const cover = img?.closest?.('.card-cover');
        if (!cover) return;
        const id = cover.closest('.card')?.dataset.bookmarkId || '';
        const bookmark = getState().bookmarks.find((item) => item.id === id) || {};
        cover.innerHTML = getDomainFallbackHtml(bookmark);
    };

    document.addEventListener('error', (e) => {
        if (e.target?.matches?.('.card-cover img')) {
            showCoverFallback(e.target);
        }
    }, true);

    const renderCard = (bookmark, virtualIndex = '') => {
        const { selectMode, selectedIds } = getState();
        const favicon = bookmark.favicon || ZM.getFavicon(bookmark.safeUrl || bookmark.url);
        const faviconHtml = favicon
            ? `<img src="${ZM.escapeHtml(favicon)}" alt="" class="w-4 h-4 rounded-sm object-cover" onerror="this.style.display='none'">`
            : '';

        const coverLetter = (bookmark.title || '?').charAt(0).toUpperCase();
        const coverGradient = getCoverGradient(bookmark.title || '');

        let coverHtml;
        if (bookmark.ogImage) {
            const urls = getCoverUrls(bookmark);
            const isBase64 = urls.card.startsWith('data:');
            const imageUrl = isBase64 ? urls.card : ZM.escapeHtml(urls.card);
            const fullUrl = ZM.escapeHtml(urls.full || urls.card);
            const uniqueId = 'cover-' + Math.random().toString(36).substr(2, 9);
            const coverLoaded = hasLoadedCoverUrl(urls.card);
            const coverStateClass = coverLoaded ? 'cover-loaded' : 'cover-loading';
            const imgAttrs = getCoverImageAttrs(bookmark, imageUrl, fullUrl, {
                eager: shouldEagerLoadCover(virtualIndex),
                loaded: coverLoaded,
            });
            coverHtml = `<div class="card-cover ${coverStateClass} mb-3 rounded-lg overflow-hidden bg-black/5 dark:bg-white/5 relative aspect-video" data-cover-url="${fullUrl}" id="${uniqueId}">
                   ${getCoverQualityBadge(bookmark)}
                   <img ${imgAttrs}>
               </div>`;
        } else if (bookmark.safeUrl) {
            scheduleCoverFill(bookmark.id);
            coverHtml = `<div class="mb-3 rounded-lg overflow-hidden cover-fallback aspect-video" data-cover-id="${ZM.escapeHtml(bookmark.id)}" style="background: ${coverGradient}">
                   ${getDomainFallbackHtml(bookmark)}
               </div>`;
        } else {
            coverHtml = `<div class="mb-3 rounded-lg overflow-hidden bg-black/5 dark:bg-white/5 flex items-center justify-center aspect-video">
                   <i class="fas fa-bookmark text-4xl opacity-20"></i>
               </div>`;
        }

        const siteInfo = bookmark.siteName
            ? `<span class="opacity-30 mx-1">·</span><span class="opacity-40">${ZM.escapeHtml(bookmark.siteName)}</span>`
            : '';

        const tagsHtml = bookmark.tags.length > 0
            ? `<div class="card-tags">${bookmark.tags.map((tag) =>
                `<span class="card-tag card-tag-clickable"
                   data-action="filter-tag"
                   data-tag="${ZM.escapeHtml(tag)}"
                   data-bookmark-id="${ZM.escapeHtml(bookmark.id)}"
                   title="点击按「${ZM.escapeHtml(tag)}」筛选，长按删除">${ZM.escapeHtml(tag)}</span>`
              ).join('')}</div>`
            : '';

        const statusClass = bookmark.status === 'active' ? 'status-active' : bookmark.status === 'dead' ? 'status-dead' : 'status-unknown';
        const statusBaseTitle = bookmark.status === 'active' ? '\u94fe\u63a5\u6b63\u5e38' : bookmark.status === 'dead' ? '\u94fe\u63a5\u5931\u6548' : (bookmark.lastChecked ? '\u72b6\u6001\u672a\u77e5' : '\u672a\u68c0\u6d4b');
        const statusTitle = bookmark.lastChecked
            ? `${statusBaseTitle} · 上次检测 ${ZM.relativeTime(bookmark.lastChecked)}`
            : statusBaseTitle;

        const titleHtml = bookmark.safeUrl
            ? `<a href="javascript:void(0)" data-action="open" data-id="${ZM.escapeHtml(bookmark.id)}" data-url="${ZM.escapeHtml(bookmark.safeUrl)}" data-title="${ZM.escapeHtml(bookmark.title)}" class="hover:underline cursor-pointer">${ZM.escapeHtml(bookmark.title)}</a>`
            : `<span class="opacity-80" title="URL 无效，无法打开">${ZM.escapeHtml(bookmark.title)}</span>`;

        const arrowHtml = bookmark.safeUrl
            ? `<button type="button" data-action="open" data-id="${ZM.escapeHtml(bookmark.id)}" data-url="${ZM.escapeHtml(bookmark.safeUrl)}" data-title="${ZM.escapeHtml(bookmark.title)}" class="card-arrow" title="打开链接"><i class="fas fa-arrow-right"></i></button>`
            : `<span class="card-arrow opacity-30 cursor-not-allowed" title="URL 无效"><i class="fas fa-arrow-right"></i></span>`;

        const starredBadge = bookmark.starred ? `<span class="status-icon text-amber-400" title="\u5df2\u6536\u85cf">\u2605</span>` : '';
        const archivedBadge = bookmark.archived ? `<span class="status-icon text-slate-400 text-[10px]" title="\u5df2\u5f52\u6863">\u5f52\u6863</span>` : '';
        const reviewBadge = bookmark.needsReview || bookmark.confidence === 'low'
            ? `<span class="status-icon text-amber-500 text-[10px]" title="AI 识别结果置信度较低，需要确认">待确认</span>`
            : '';
        const aiStatusBadge = bookmark.aiStatus === 'pending' || bookmark.aiStatus === 'running'
            ? `<span class="status-icon text-blue-500 text-[10px]" title="AI 后台识别中">AI中</span>`
            : bookmark.aiStatus === 'failure'
                ? `<span class="status-icon text-red-500 text-[10px]" title="${ZM.escapeHtml(bookmark.aiError || 'AI 识别失败')}">AI失败</span>`
                : '';

        const categoryName = ZM.escapeHtml(bookmark.category || '\u672a\u5206\u7c7b');
        const catBadgeHtml = `<span class="cat-badge cat-badge-btn"
            data-action="filter-cat"
            data-cat="${categoryName}"
            title="\u70b9\u51fb\u5207\u6362\u5230\u300c${categoryName}\u300d">${categoryName}</span>`;

        const canWriteItem = canWriteBookmarkState();
        const canManageItem = canManageBookmark(bookmark);
        const canDeleteItem = canDeleteBookmark(bookmark);
        const checkboxHtml = selectMode && canWriteItem
            ? `<input type="checkbox" class="select-checkbox card-checkbox absolute top-3 left-3 z-10" data-id="${ZM.escapeHtml(bookmark.id)}" ${selectedIds.has(bookmark.id) ? 'checked' : ''}>`
            : '';

        const quickActionsHtml = bookmark.id ? `
            <div class="quick-actions">
                ${bookmark.safeUrl ? `<button type="button" data-action="open" data-id="${ZM.escapeHtml(bookmark.id)}" data-url="${ZM.escapeHtml(bookmark.safeUrl)}" data-title="${ZM.escapeHtml(bookmark.title)}" title="打开链接"><i class="fas fa-arrow-up-right-from-square text-[11px]"></i></button>` : ''}
                <button type="button" data-action="copy" data-id="${ZM.escapeHtml(bookmark.id)}" data-url="${ZM.escapeHtml(bookmark.safeUrl || bookmark.url)}" title="复制链接"><i class="fas fa-copy text-[11px]"></i></button>
                ${canManageItem ? `<button type="button" data-action="check-link" data-id="${ZM.escapeHtml(bookmark.id)}" title="检测此链接"><i class="fas fa-stethoscope text-[11px]"></i></button>` : ''}
                ${renderWhitelistActionButton(bookmark)}
                ${canManageItem ? `<button type="button" data-action="refresh-ai" data-id="${ZM.escapeHtml(bookmark.id)}" title="重新 AI 识别"><i class="fa-solid fa-wand-magic-sparkles text-[11px]"></i></button>` : ''}
                ${canManageItem ? `<button type="button" data-action="refresh-cover" data-id="${ZM.escapeHtml(bookmark.id)}" title="刷新封面"><i class="fas fa-image text-[11px]"></i></button>` : ''}
                ${canUploadCover(bookmark) ? `<button type="button" data-action="upload-cover" data-id="${ZM.escapeHtml(bookmark.id)}" title="上传封面"><i class="fas fa-cloud-upload-alt text-[11px]"></i></button>` : ''}
                ${canManageItem ? `<button type="button" data-action="edit" data-id="${ZM.escapeHtml(bookmark.id)}" title="编辑"><i class="fas fa-pen text-[11px]"></i></button>` : ''}
                ${canWriteItem ? `<button type="button" data-action="toggle-star" data-id="${ZM.escapeHtml(bookmark.id)}" title="${bookmark.starred ? '取消收藏' : '收藏'}" style="${bookmark.starred ? 'color:#f59e0b' : ''}"><i class="fas fa-star text-[11px]"></i></button>` : ''}
                ${canWriteItem ? `<button type="button" data-action="toggle-archive" data-id="${ZM.escapeHtml(bookmark.id)}" title="${bookmark.archived ? '取消归档' : '归档'}" style="${bookmark.archived ? 'color:#94a3b8' : ''}"><i class="fas fa-archive text-[11px]"></i></button>` : ''}
                ${canDeleteItem ? `<button type="button" data-action="delete" data-id="${ZM.escapeHtml(bookmark.id)}" title="删除" class="hover:!text-red-400"><i class="fas fa-trash-can text-[11px]"></i></button>` : ''}
            </div>` : '';

        // 选择模式样式提示
        const selectRingClass = selectMode && selectedIds.has(bookmark.id) ? 'ring-2 ring-blue-400' : '';

        return `
            <div class="card group relative ${selectRingClass}" data-bookmark-id="${ZM.escapeHtml(bookmark.id)}" data-virtual-index="${ZM.escapeHtml(virtualIndex)}">
                ${checkboxHtml}
                ${coverHtml}
                <div class="flex items-start justify-between mb-3">
                    <div class="flex items-center gap-2 flex-wrap">
                        <span class="status-dot ${statusClass}" title="${statusTitle}"></span>
                        ${catBadgeHtml}
                        ${starredBadge}${archivedBadge}${reviewBadge}${aiStatusBadge}
                    </div>
                </div>
                ${quickActionsHtml}
                <h3 class="card-title">${titleHtml}</h3>
                <p class="card-desc">${ZM.escapeHtml(bookmark.description || '暂无详细描述')}</p>
                ${tagsHtml}
                <div class="card-footer">
                    <span class="flex items-center gap-1.5 truncate max-w-[240px] text-[11px]">${faviconHtml}<span class="opacity-50">${ZM.escapeHtml(ZM.getHostname(bookmark.url))}</span>${siteInfo}<span class="opacity-30 mx-1">·</span><span class="opacity-35">${ZM.escapeHtml(ZM.relativeTime(bookmark.createdAt))}</span></span>
                    ${arrowHtml}
                </div>
            </div>`;
    };

    // ┢�┢�┢� 列表行渲�?┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�

    const renderListRow = (bookmark, virtualIndex = '') => {
        const isMobile = window.innerWidth < 640;
        const { selectMode, selectedIds } = getState();

        const favicon = bookmark.favicon || ZM.getFavicon(bookmark.safeUrl || bookmark.url);
        const faviconHtml = favicon
            ? `<img src="${ZM.escapeHtml(favicon)}" alt="" class="w-5 h-5 rounded flex-shrink-0 object-cover" onerror="this.style.display='none'">`
            : '<div class="w-5 h-5 rounded bg-black/10 dark:bg-white/10 flex-shrink-0"></div>';

        const canWriteItem = canWriteBookmarkState();
        const canManageItem = canManageBookmark(bookmark);
        const canDeleteItem = canDeleteBookmark(bookmark);
        const checkboxHtml = selectMode && canWriteItem
            ? `<input type="checkbox" class="select-checkbox card-checkbox flex-shrink-0" data-id="${ZM.escapeHtml(bookmark.id)}" ${selectedIds.has(bookmark.id) ? 'checked' : ''}>`
            : '';

        const titleLink = bookmark.safeUrl
            ? `<a href="javascript:void(0)" data-action="open" data-id="${ZM.escapeHtml(bookmark.id)}" data-url="${ZM.escapeHtml(bookmark.safeUrl)}" data-title="${ZM.escapeHtml(bookmark.title)}" class="font-medium text-sm truncate hover:underline cursor-pointer">${ZM.escapeHtml(bookmark.title)}</a>`
            : `<span class="font-medium text-sm truncate opacity-70">${ZM.escapeHtml(bookmark.title)}</span>`;

        const selectRingClass = selectMode && selectedIds.has(bookmark.id) ? 'ring-2 ring-blue-400' : '';
        const reviewBadge = bookmark.needsReview || bookmark.confidence === 'low'
            ? '<span class="text-[10px] text-amber-500 flex-shrink-0" title="AI \u8bc6\u522b\u7ed3\u679c\u7f6e\u4fe1\u5ea6\u8f83\u4f4e\uff0c\u9700\u8981\u786e\u8ba4">\u5f85\u786e\u8ba4</span>'
            : '';
        const aiStatusBadge = bookmark.aiStatus === 'pending' || bookmark.aiStatus === 'running'
            ? '<span class="text-[10px] text-blue-500 flex-shrink-0" title="AI \u540e\u53f0\u8bc6\u522b\u4e2d">AI\u4e2d</span>'
            : bookmark.aiStatus === 'failure'
                ? `<span class="text-[10px] text-red-500 flex-shrink-0" title="${ZM.escapeHtml(bookmark.aiError || 'AI 识别失败')}">AI失败</span>`
                : '';

        // 手机�?
        if (isMobile) {
            return `
                <div class="list-row group relative ${selectRingClass}" data-bookmark-id="${ZM.escapeHtml(bookmark.id)}" data-virtual-index="${ZM.escapeHtml(virtualIndex)}">
                    ${checkboxHtml}
                    ${faviconHtml}
                    <div class="flex-1 min-w-0">
                        <div class="truncate">${titleLink}</div>
                        <p class="text-xs opacity-50 truncate">${ZM.escapeHtml(bookmark.description || '暂无详细描述')}</p>
                        ${reviewBadge}${aiStatusBadge}
                    </div>
                    <div class="list-actions flex gap-1 flex-shrink-0" aria-label="List actions">
                        ${canManageItem ? `<button type="button" class="action-btn list-extra-action" data-action="refresh-ai" data-id="${ZM.escapeHtml(bookmark.id)}" title="重新 AI 识别"><i class="fa-solid fa-wand-magic-sparkles text-xs"></i></button>` : ''}
                        ${canManageItem ? `<button type="button" class="action-btn list-extra-action" data-action="refresh-cover" data-id="${ZM.escapeHtml(bookmark.id)}" title="刷新封面"><i class="fas fa-image text-xs"></i></button>` : ''}
                        ${renderWhitelistActionButton(bookmark, 'action-btn list-extra-action', 'text-xs')}
                        ${canUploadCover(bookmark) ? `<button type="button" class="action-btn list-extra-action" data-action="upload-cover" data-id="${ZM.escapeHtml(bookmark.id)}" title="上传封面"><i class="fas fa-cloud-upload-alt text-xs"></i></button>` : ''}
                        ${canManageItem ? `<button type="button" class="action-btn list-edit" data-action="edit" data-id="${ZM.escapeHtml(bookmark.id)}" title="编辑"><i class="fas fa-pen text-xs"></i></button>` : ''}
                        ${canDeleteItem ? `<button type="button" class="action-btn list-delete" data-action="delete" data-id="${ZM.escapeHtml(bookmark.id)}" title="删除"><i class="fas fa-trash-can text-xs"></i></button>` : ''}
                    </div>
                </div>`;
        }

        // 电脑�?
        const listCategoryName = ZM.escapeHtml(bookmark.category || '\u672a\u5206\u7c7b');
        const catBadgeHtml = `<span class="cat-badge cat-badge-btn text-xs flex-shrink-0" data-action="filter-cat" data-cat="${listCategoryName}" title="\u70b9\u51fb\u5207\u6362\u5230\u300c${listCategoryName}\u300d">${listCategoryName}</span>`;
        const tagsHtml = bookmark.tags.slice(0, 3).map((tag) =>
            `<span class="card-tag card-tag-clickable text-xs flex-shrink-0" data-action="filter-tag" data-tag="${ZM.escapeHtml(tag)}" data-bookmark-id="${ZM.escapeHtml(bookmark.id)}" title="点击按「${ZM.escapeHtml(tag)}」筛选，长按删除">${ZM.escapeHtml(tag)}</span>`
        ).join('');

        const quickActionsHtml = bookmark.id ? `
            <div class="list-actions flex gap-1 flex-shrink-0" aria-label="List actions">
                ${canWriteItem ? `<button type="button" class="action-btn" data-action="toggle-star" data-id="${ZM.escapeHtml(bookmark.id)}" title="${bookmark.starred ? '取消收藏' : '收藏'}" style="${bookmark.starred ? 'color:#f59e0b' : ''}"><i class="fas fa-star text-xs"></i></button>` : ''}
                ${canWriteItem ? `<button type="button" class="action-btn" data-action="toggle-archive" data-id="${ZM.escapeHtml(bookmark.id)}" title="${bookmark.archived ? '取消归档' : '归档'}" style="${bookmark.archived ? 'color:#94a3b8' : ''}"><i class="fas fa-archive text-xs"></i></button>` : ''}
                ${renderWhitelistActionButton(bookmark, 'action-btn list-extra-action', 'text-xs')}
                ${canManageItem ? `<button type="button" class="action-btn list-edit" data-action="edit" data-id="${ZM.escapeHtml(bookmark.id)}" title="编辑"><i class="fas fa-pen text-xs"></i></button>` : ''}
                ${canDeleteItem ? `<button type="button" class="action-btn list-delete" data-action="delete" data-id="${ZM.escapeHtml(bookmark.id)}" title="删除"><i class="fas fa-trash-can text-xs"></i></button>` : ''}
            </div>` : '';

        return `
            <div class="list-row group relative ${selectRingClass}" data-bookmark-id="${ZM.escapeHtml(bookmark.id)}" data-virtual-index="${ZM.escapeHtml(virtualIndex)}">
                ${checkboxHtml}
                ${faviconHtml}
                <div class="flex-1 min-w-0 flex items-center gap-3 overflow-hidden">
                    ${titleLink}
                    <span class="text-xs opacity-50 truncate flex-1">${ZM.escapeHtml(bookmark.description || '暂无详细描述')}</span>
                </div>
                ${catBadgeHtml}
                <div class="flex gap-1 flex-shrink-0">${tagsHtml}</div>
                ${reviewBadge}${aiStatusBadge}
                ${quickActionsHtml}
            </div>`;
    };

    // ┢�┢�┢� 桌面模式渲染 ┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�

    const desktopClockState = {
        timer: 0,
        searchTimer: 0,
        openCategory: '',
        engineOpen: false,
        engineOutsideHandler: null,
        keyHandler: null,
        immersiveClickTimer: 0,
        boardResizeHandler: null,
        boardResizeTimer: 0,
        boardFitFrame: 0,
        boardFitFallbackTimer: 0,
        boardFitToken: 0,
        boardPage: 0,
        boardSignature: '',
        boardWheelLockedUntil: 0,
        folderVisibleCounts: Object.create(null),
        folderSortMode: false,
        folderSortCategory: '',
        folderSortSaving: false,
        folderSortLongPressTimer: 0,
        folderSortDrag: null,
        suppressFolderClickUntil: 0,
        engineEditMode: false,
        engineSortLongPressTimer: 0,
        engineSortDrag: null,
        suppressEngineClickUntil: 0
    };
    const DESKTOP_FOLDER_BATCH_SIZE = 96;
    const DESKTOP_SEARCH_ENGINE_STORAGE_KEY = 'zenmark-desktop-search-engine';
    const DESKTOP_CUSTOM_ENGINES_STORAGE_KEY = 'zenmark-desktop-custom-search-engines';
    const DESKTOP_HIDDEN_ENGINES_STORAGE_KEY = 'zenmark-desktop-hidden-search-engines';
    const DESKTOP_ENGINE_ORDER_STORAGE_KEY = 'zenmark-desktop-search-engine-order';
    const DESKTOP_DEFAULT_SEARCH_ENGINES = [
        { id: 'local', label: '\u7ad9\u5185', icon: '\u7ad9', logo: '/favicon.svg', url: '' },
        { id: 'google', label: 'Google', icon: 'G', logo: 'https://www.google.com/favicon.ico', url: 'https://www.google.com/search?q=' },
        { id: 'bing', label: '\u5fc5\u5e94', icon: 'B', logo: 'https://www.bing.com/favicon.ico', url: 'https://www.bing.com/search?q=' },
        { id: 'baidu', label: '\u767e\u5ea6', icon: '\u767e', logo: 'https://www.baidu.com/favicon.ico', url: 'https://www.baidu.com/s?wd=' },
        { id: 'sogou', label: '\u641c\u72d7', icon: 'S', logo: 'https://www.sogou.com/favicon.ico', url: 'https://www.sogou.com/web?query=' },
        { id: 'so', label: '360', icon: '360', logo: 'https://www.so.com/favicon.ico', url: 'https://www.so.com/s?q=' },
        { id: 'dev', label: '\u5f00\u53d1\u8005', icon: 'D', logo: 'https://www.baidu.com/favicon.ico', url: 'https://kaifa.baidu.com/searchPage?wd=' },
        { id: 'bilibili', label: 'B\u7ad9', icon: 'B', logo: 'https://www.bilibili.com/favicon.ico', url: 'https://search.bilibili.com/all?keyword=' },
        { id: 'weibo', label: '\u5fae\u535a', icon: '\u5fae', logo: 'https://weibo.com/favicon.ico', url: 'https://s.weibo.com/weibo?q=' },
        { id: 'duckduckgo', label: 'Duck', icon: 'D', logo: 'https://duckduckgo.com/favicon.ico', url: 'https://duckduckgo.com/?q=' },
        { id: 'brave', label: 'Brave', icon: 'B', logo: 'https://brave.com/static-assets/images/brave-favicon.png', url: 'https://search.brave.com/search?q=' }
    ];

    const readDesktopJsonSetting = (key, fallback) => {
        try {
            const value = JSON.parse(localStorage.getItem(key) || 'null');
            return value ?? fallback;
        } catch {
            return fallback;
        }
    };

    const writeDesktopJsonSetting = (key, value) => {
        try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
    };

    const normalizeDesktopEngineId = (value = '') => String(value)
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48);

    const normalizeDesktopEngineUrl = (value = '') => {
        const raw = String(value || '').trim();
        if (!raw) return '';
        try {
            const url = new URL(raw);
            if (!['http:', 'https:'].includes(url.protocol)) return '';
            return url.href;
        } catch {
            return '';
        }
    };

    const normalizeDesktopSearchEngine = (engine = {}, index = 0) => {
        const label = String(engine.label || '').trim().slice(0, 18);
        const url = normalizeDesktopEngineUrl(engine.url || '');
        if (!label || !url) return null;
        const baseId = normalizeDesktopEngineId(engine.id || label) || `custom-${index + 1}`;
        const logo = normalizeDesktopEngineUrl(engine.logo || '');
        return {
            id: baseId.startsWith('custom-') ? baseId : `custom-${baseId}`,
            label,
            icon: String(engine.icon || label[0] || 'S').trim().slice(0, 3),
            logo,
            url,
            custom: true
        };
    };

    const getDesktopCustomSearchEngines = () => {
        const list = readDesktopJsonSetting(DESKTOP_CUSTOM_ENGINES_STORAGE_KEY, []);
        if (!Array.isArray(list)) return [];
        const used = new Set(DESKTOP_DEFAULT_SEARCH_ENGINES.map((engine) => engine.id));
        return list
            .map((engine, index) => normalizeDesktopSearchEngine(engine, index))
            .filter(Boolean)
            .map((engine, index) => {
                let id = engine.id;
                while (used.has(id)) id = `${engine.id}-${index + 1}`;
                used.add(id);
                return { ...engine, id };
            });
    };

    const setDesktopCustomSearchEngines = (engines = []) => {
        writeDesktopJsonSetting(DESKTOP_CUSTOM_ENGINES_STORAGE_KEY, engines);
    };

    const getDesktopHiddenSearchEngines = () => {
        const list = readDesktopJsonSetting(DESKTOP_HIDDEN_ENGINES_STORAGE_KEY, []);
        return Array.isArray(list) ? new Set(list.filter((id) => id && id !== 'local')) : new Set();
    };

    const setDesktopHiddenSearchEngines = (hiddenSet) => {
        writeDesktopJsonSetting(DESKTOP_HIDDEN_ENGINES_STORAGE_KEY, [...hiddenSet].filter((id) => id && id !== 'local'));
    };

    const getDesktopSearchEngineOrder = () => {
        const list = readDesktopJsonSetting(DESKTOP_ENGINE_ORDER_STORAGE_KEY, []);
        if (!Array.isArray(list)) return [];
        const used = new Set();
        return list
            .map((id) => normalizeDesktopEngineId(id))
            .filter((id) => id && !used.has(id) && used.add(id));
    };

    const sortDesktopSearchEngines = (engines = []) => {
        const order = getDesktopSearchEngineOrder();
        if (!order.length) return engines;
        const orderMap = new Map(order.map((id, index) => [id, index]));
        return [...engines].sort((a, b) => {
            const aOrder = orderMap.has(a.id) ? orderMap.get(a.id) : Number.MAX_SAFE_INTEGER;
            const bOrder = orderMap.has(b.id) ? orderMap.get(b.id) : Number.MAX_SAFE_INTEGER;
            if (aOrder !== bOrder) return aOrder - bOrder;
            return engines.indexOf(a) - engines.indexOf(b);
        });
    };

    const setDesktopSearchEngineOrder = (ids = []) => {
        const known = new Set([...DESKTOP_DEFAULT_SEARCH_ENGINES, ...getDesktopCustomSearchEngines()].map((engine) => engine.id));
        const used = new Set();
        writeDesktopJsonSetting(
            DESKTOP_ENGINE_ORDER_STORAGE_KEY,
            ids
                .map((id) => normalizeDesktopEngineId(id))
                .filter((id) => known.has(id) && !used.has(id) && used.add(id))
        );
    };

    const getDesktopSearchEngines = (includeHidden = false) => {
        const hidden = getDesktopHiddenSearchEngines();
        const engines = sortDesktopSearchEngines([...DESKTOP_DEFAULT_SEARCH_ENGINES, ...getDesktopCustomSearchEngines()]);
        return includeHidden ? engines : engines.filter((engine) => engine.id === 'local' || !hidden.has(engine.id));
    };

    const getDesktopSearchEngine = () => {
        const saved = localStorage.getItem(DESKTOP_SEARCH_ENGINE_STORAGE_KEY) || 'local';
        return getDesktopSearchEngines().some((engine) => engine.id === saved) ? saved : 'local';
    };

    const setDesktopSearchEngine = (engineId) => {
        const next = getDesktopSearchEngines().some((engine) => engine.id === engineId) ? engineId : 'local';
        localStorage.setItem(DESKTOP_SEARCH_ENGINE_STORAGE_KEY, next);
        return next;
    };

    const getDesktopSearchEngineMeta = (engineId = getDesktopSearchEngine()) => (
        getDesktopSearchEngines(true).find((engine) => engine.id === engineId) || DESKTOP_DEFAULT_SEARCH_ENGINES[0]
    );

    const formatDesktopDate = (date = new Date()) => {
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        const weekdays = ['\u661f\u671f\u65e5', '\u661f\u671f\u4e00', '\u661f\u671f\u4e8c', '\u661f\u671f\u4e09', '\u661f\u671f\u56db', '\u661f\u671f\u4e94', '\u661f\u671f\u516d'];
        return `${month}\u6708${day}\u65e5 ${weekdays[date.getDay()]}`;
    };

    const updateDesktopClock = () => {
        const timeEl = document.getElementById('desktopClockTime');
        const dateEl = document.getElementById('desktopClockDate');
        if (!timeEl || !dateEl) return;
        const now = new Date();
        timeEl.textContent = now.toLocaleTimeString('zh-CN', { hour12: false });
        dateEl.textContent = formatDesktopDate(now);
    };

    const ensureDesktopClock = () => {
        updateDesktopClock();
        if (desktopClockState.timer) return;
        desktopClockState.timer = window.setInterval(updateDesktopClock, 1000);
    };

    const desktopColorFor = (bookmark = {}) => {
        const source = `${bookmark.category || ''}${bookmark.title || ''}`;
        let hash = 0;
        for (let i = 0; i < source.length; i += 1) hash = ((hash << 5) - hash) + source.charCodeAt(i);
        const palettes = [
            ['#4f8cff', '#26c6a8'],
            ['#f43f5e', '#f59e0b'],
            ['#7c3aed', '#06b6d4'],
            ['#10b981', '#84cc16'],
            ['#ef4444', '#ec4899'],
            ['#0ea5e9', '#6366f1'],
            ['#f97316', '#eab308']
        ];
        const pair = palettes[Math.abs(hash) % palettes.length];
        return `linear-gradient(135deg, ${pair[0]}, ${pair[1]})`;
    };

    const desktopInitial = (bookmark = {}) => {
        const title = String(bookmark.title || bookmark.siteName || bookmark.category || '?').trim();
        return ZM.escapeHtml((title[0] || '?').toUpperCase());
    };

    const renderDesktopMiniIcon = (bookmark = {}) => {
        const favicon = bookmark.favicon || ZM.getFavicon(bookmark.safeUrl || bookmark.url);
        if (favicon) {
            return `<span class="desktop-folder-mini"><img src="${ZM.escapeHtml(favicon)}" alt="" draggable="false" onerror="this.remove()"></span>`;
        }
        return `<span class="desktop-folder-mini">${desktopInitial(bookmark)}</span>`;
    };

    const renderDesktopFolderPreviewIcon = (bookmark = {}) => {
        const favicon = bookmark.favicon || ZM.getFavicon(bookmark.safeUrl || bookmark.url);
        const title = ZM.escapeHtml(bookmark.title || '\u672a\u547d\u540d');
        const safeUrl = ZM.escapeHtml(bookmark.safeUrl || bookmark.url || '');
        const id = ZM.escapeHtml(bookmark.id || '');
        const action = bookmark.safeUrl ? 'open' : (canManageBookmark(bookmark) ? 'edit' : 'copy');
        const iconHtml = favicon
            ? `<img class="desktop-folder-preview-img" src="${ZM.escapeHtml(favicon)}" alt="" draggable="false" onerror="const n=this.nextElementSibling;n.style.display='flex';this.replaceWith(n)"><span class="desktop-folder-preview-letter" style="display:none;background:${desktopColorFor(bookmark)}">${desktopInitial(bookmark)}</span>`
            : `<span class="desktop-folder-preview-letter" style="background:${desktopColorFor(bookmark)}">${desktopInitial(bookmark)}</span>`;
        return `
            <button type="button" class="desktop-folder-preview-item desktop-folder-preview-open"
                    data-desktop-preview-open="1"
                    data-action="${action}"
                    data-id="${id}"
                    data-url="${safeUrl}"
                    data-title="${title}"
                    title="${title}"
                    aria-label="打开${title}">
                ${iconHtml}
            </button>`;
    };

    const renderDesktopFolderStackMiniIcon = (bookmark = {}) => {
        const favicon = bookmark.favicon || ZM.getFavicon(bookmark.safeUrl || bookmark.url);
        if (favicon) {
            return `<span class="desktop-folder-stack-icon"><img src="${ZM.escapeHtml(favicon)}" alt="" draggable="false" onerror="this.remove()"></span>`;
        }
        return `<span class="desktop-folder-stack-icon desktop-folder-stack-letter" style="background:${desktopColorFor(bookmark)}">${desktopInitial(bookmark)}</span>`;
    };

    const renderDesktopFolderStackTile = (group = {}) => {
        const category = ZM.escapeHtml(group.category || '\u672a\u5206\u7c7b');
        const stackItems = (group.list || []).slice(3, 7);
        const stackHtml = stackItems.map((bookmark) => renderDesktopFolderStackMiniIcon(bookmark)).join('');
        return `
            <button type="button" class="desktop-folder-preview-item desktop-folder-preview-stack"
                    data-desktop-folder="${category}"
                    title="\u6253\u5f00${category}\u6587\u4ef6\u5939"
                    aria-label="\u6253\u5f00${category}\u6587\u4ef6\u5939">
                <span class="desktop-folder-stack-grid" aria-hidden="true">${stackHtml}</span>
            </button>`;
    };

    const renderDesktopIcon = (bookmark = {}, options = {}) => {
        const favicon = bookmark.favicon || ZM.getFavicon(bookmark.safeUrl || bookmark.url);
        const title = ZM.escapeHtml(bookmark.title || '\u672a\u547d\u540d');
        const safeUrl = ZM.escapeHtml(bookmark.safeUrl || bookmark.url || '');
        const id = ZM.escapeHtml(bookmark.id || '');
        const action = bookmark.safeUrl ? 'open' : (canManageBookmark(bookmark) ? 'edit' : 'copy');
        const imageHtml = favicon
            ? `<img class="desktop-icon-img" src="${ZM.escapeHtml(favicon)}" alt="" draggable="false" onerror="const n=this.nextElementSibling;n.style.display='flex';this.replaceWith(n)"><span class="desktop-icon-letter" style="display:none;background:${desktopColorFor(bookmark)}">${desktopInitial(bookmark)}</span>`
            : `<span class="desktop-icon-letter" style="background:${desktopColorFor(bookmark)}">${desktopInitial(bookmark)}</span>`;
        const label = options.withLabel ? `<div class="desktop-loose-title" title="${title}">${title}</div>` : '';
        return `
            <div class="${options.withLabel ? 'desktop-loose-item desktop-folder-engine-slot' : ''}" data-bookmark-id="${id}" data-desktop-sort-item="${id}">
                <button type="button" class="desktop-icon desktop-folder-engine-button" data-action="${action}" data-id="${id}" data-url="${safeUrl}" data-title="${title}" title="${title}">
                    <span class="desktop-folder-engine-icon" aria-hidden="true">${imageHtml}</span>
                </button>
                ${label}
            </div>`;
    };

    const getDesktopBookmarkCreatedTime = (bookmark = {}) => new Date(bookmark.createdAt || 0).getTime() || 0;

    const getDesktopBookmarkManualOrder = (bookmark = {}) => {
        const value = Number(bookmark.manualOrder);
        return Number.isFinite(value) ? value : null;
    };

    const compareDesktopManualOrder = (a, b) => {
        if (String(a?.category || '') !== String(b?.category || '')) return 0;
        const aOrder = getDesktopBookmarkManualOrder(a);
        const bOrder = getDesktopBookmarkManualOrder(b);
        if (aOrder === null && bOrder === null) return 0;
        if (aOrder === null) return 1;
        if (bOrder === null) return -1;
        return aOrder - bOrder;
    };

    const compareDesktopBookmarkOrder = (a, b) => {
        if (Boolean(a.starred) !== Boolean(b.starred)) return a.starred ? -1 : 1;
        const manualDiff = compareDesktopManualOrder(a, b);
        if (manualDiff !== 0) return manualDiff;
        const timeDiff = getDesktopBookmarkCreatedTime(b) - getDesktopBookmarkCreatedTime(a);
        if (timeDiff !== 0) return timeDiff;
        return String(a.title || a.url || '').localeCompare(String(b.title || b.url || ''), 'zh-CN');
    };

    const groupDesktopItems = (items = []) => {
        const groups = new Map();
        items.forEach((bookmark) => {
            const category = bookmark.category || '\u672a\u5206\u7c7b';
            if (!groups.has(category)) groups.set(category, []);
            groups.get(category).push(bookmark);
        });
        return [...groups.entries()]
            .map(([category, list]) => ({
                category,
                list: [...list].sort(compareDesktopBookmarkOrder)
            }))
            .sort((a, b) => b.list.length - a.list.length || a.category.localeCompare(b.category, 'zh-CN'));
    };

    const getDesktopGroupsSignature = (groups = []) => groups.map((group) => {
        const itemSignature = group.list.map((bookmark) => [
            bookmark.id,
            bookmark.title,
            bookmark.category,
            bookmark.favicon,
            bookmark.safeUrl || bookmark.url,
            bookmark.manualOrder ?? '',
            bookmark.starred ? '1' : '0'
        ].map((value) => String(value ?? '').replace(/[|~^]/g, ' ')).join('^')).join('~');
        return `${group.category}:${itemSignature}`;
    }).join('|');

    const getDesktopBoardRenderSignature = (groups = []) => [
        getRenderSignature('desktop'),
        getDesktopSearchEngine(),
        desktopClockState.engineOpen ? 'engine-open' : 'engine-closed',
        desktopBackgroundLibrary.active,
        getDesktopGroupsSignature(groups)
    ].join('||');

    const renderDesktopFolder = (group, index = 0, visible = true) => {
        const category = ZM.escapeHtml(group.category || '\u672a\u5206\u7c7b');
        const directCount = group.list.length <= 4 ? Math.min(4, group.list.length) : Math.min(3, group.list.length);
        const preview = [
            ...group.list.slice(0, directCount).map((bookmark) => renderDesktopFolderPreviewIcon(bookmark)),
            ...(group.list.length > 4 ? [renderDesktopFolderStackTile(group)] : [])
        ].join('');
        const hiddenAttr = visible ? '' : ' hidden';
        return `
            <section class="desktop-folder${hiddenAttr}" data-desktop-folder-shell="${category}" tabindex="0" aria-label="\u6253\u5f00${category}\u6587\u4ef6\u5939">
                <div class="desktop-folder-btn" data-desktop-folder="${category}" role="button" tabindex="-1" title="\u6253\u5f00${category}\u6587\u4ef6\u5939" aria-label="\u6253\u5f00${category}\u6587\u4ef6\u5939">
                    <span class="desktop-folder-icon"><span class="desktop-folder-preview">${preview}</span></span>
                    <span class="desktop-folder-name">${category}</span>
                </div>
            </section>`;
    };

    const renderDesktopFolderOverlay = (group) => {
        if (!group) return '';
        const category = ZM.escapeHtml(group.category || '\u672a\u5206\u7c7b');
        const visibleCount = Math.min(
            group.list.length,
            Math.max(DESKTOP_FOLDER_BATCH_SIZE, Number(desktopClockState.folderVisibleCounts[group.category]) || DESKTOP_FOLDER_BATCH_SIZE)
        );
        desktopClockState.folderVisibleCounts[group.category] = visibleCount;
        const visible = group.list.slice(0, visibleCount);
        const sorting = desktopClockState.folderSortMode && desktopClockState.folderSortCategory === group.category;
        const note = visibleCount < group.list.length
            ? '<div class="desktop-folder-note" data-desktop-folder-load-state>向下滚动加载更多</div>'
            : '';
        const sortHiddenAttr = sorting ? '' : ' hidden';
        return `
            <div class="desktop-folder-overlay" data-desktop-folder-overlay data-desktop-folder-category="${category}">
                <div class="desktop-folder-window-wrap">
                    <div class="desktop-folder-heading">
                        <h2>${category}</h2>
                        <span class="desktop-folder-sort-chip${sorting ? '' : ' hidden'}" data-desktop-folder-sort-chip aria-label="排序中"${sortHiddenAttr}>排序中</span>
                    </div>
                    <div class="desktop-folder-window${sorting ? ' is-sorting' : ''}" data-desktop-folder-window data-visible-count="${visibleCount}" data-total-count="${group.list.length}">
                        <div class="desktop-folder-grid">
                            ${visible.map((bookmark) => renderDesktopIcon(bookmark, { withLabel: true })).join('')}
                        </div>
                        ${note}
                    </div>
                </div>
            </div>`;
    };

    const appendDesktopFolderItems = (folderWindow, group) => {
        if (!folderWindow || !group) return;
        const current = Number(folderWindow.dataset.visibleCount) || 0;
        if (current >= group.list.length) return;
        const nextCount = Math.min(group.list.length, current + DESKTOP_FOLDER_BATCH_SIZE);
        const grid = folderWindow.querySelector('.desktop-folder-grid');
        if (!grid) return;
        const html = group.list
            .slice(current, nextCount)
            .map((bookmark) => renderDesktopIcon(bookmark, { withLabel: true }))
            .join('');
        if (html) grid.insertAdjacentHTML('beforeend', html);
        folderWindow.dataset.visibleCount = String(nextCount);
        desktopClockState.folderVisibleCounts[group.category] = nextCount;
        const note = folderWindow.querySelector('[data-desktop-folder-load-state]');
        if (note && nextCount >= group.list.length) note.remove();
    };

    const clearDesktopFolderSortLongPress = () => {
        if (!desktopClockState.folderSortLongPressTimer) return;
        window.clearTimeout(desktopClockState.folderSortLongPressTimer);
        desktopClockState.folderSortLongPressTimer = 0;
    };

    const setDesktopFolderSortMode = (overlay, folderWindow, category = '', enabled = true) => {
        desktopClockState.folderSortMode = enabled;
        desktopClockState.folderSortCategory = enabled ? category : '';
        folderWindow?.classList.toggle('is-sorting', enabled);
        const sortChip = overlay?.querySelector('[data-desktop-folder-sort-chip]');
        sortChip?.classList.toggle('hidden', !enabled);
        if (sortChip) sortChip.hidden = !enabled;
        if (!enabled) {
            folderWindow?.querySelectorAll('.sort-dragging').forEach((item) => item.classList.remove('sort-dragging'));
        }
    };

    const exitDesktopFolderSortMode = (container) => {
        clearDesktopFolderSortLongPress();
        setDesktopFolderSortMode(
            container?.querySelector?.('[data-desktop-folder-overlay]'),
            container?.querySelector?.('[data-desktop-folder-window]'),
            '',
            false
        );
    };

    const getDesktopFolderOrderedIds = (grid, activeGroup) => {
        const orderedIds = [...(grid?.querySelectorAll?.('.desktop-loose-item[data-bookmark-id]') || [])]
            .map((item) => String(item.dataset.bookmarkId || '').trim())
            .filter(Boolean);
        const seen = new Set(orderedIds);
        (activeGroup?.list || []).forEach((bookmark) => {
            const id = String(bookmark.id || '').trim();
            if (id && !seen.has(id)) {
                seen.add(id);
                orderedIds.push(id);
            }
        });
        return orderedIds;
    };

    const mergeDesktopReorderUpdates = (bookmarks = []) => {
        if (typeof ZM.applyBookmarkUpdates === 'function') {
            ZM.applyBookmarkUpdates(bookmarks, { render: false });
        } else {
            const state = getState();
            const updates = (Array.isArray(bookmarks) ? bookmarks : [])
                .map((bookmark) => ZM.normalizeBookmark(bookmark))
                .filter((bookmark) => bookmark.id);
            const byId = new Map(updates.map((bookmark) => [String(bookmark.id), bookmark]));
            ['bookmarks'].forEach((key) => {
                if (!Array.isArray(state[key])) return;
                state[key] = state[key].map((bookmark) => byId.has(String(bookmark.id || ''))
                    ? ZM.normalizeBookmark({ ...bookmark, ...byId.get(String(bookmark.id || '')) })
                    : bookmark);
            });
            if (Array.isArray(state.desktopAll?.items)) {
                state.desktopAll.items = state.desktopAll.items.map((bookmark) => byId.has(String(bookmark.id || ''))
                    ? ZM.normalizeBookmark({ ...bookmark, ...byId.get(String(bookmark.id || '')) })
                    : bookmark);
            }
        }
        ZM.markBookmarkListStale?.();
        virtualState.renderKey = '';
        virtualState.itemsSignature = '';
        virtualState.desktopRenderSignature = '';
    };

    const saveDesktopFolderOrder = async (container, items, activeGroup, orderedIds) => {
        if (!activeGroup || !Array.isArray(orderedIds) || orderedIds.length === 0 || desktopClockState.folderSortSaving) return;
        if (!canWriteBookmarkState()) return;
        const folderWindow = container.querySelector('[data-desktop-folder-window]');
        desktopClockState.folderSortSaving = true;
        folderWindow?.classList.add('is-saving');
        try {
            const result = await ZM.api.reorderBookmarks(activeGroup.category, orderedIds);
            mergeDesktopReorderUpdates(result?.bookmarks || []);
            desktopClockState.folderVisibleCounts[activeGroup.category] = Math.max(
                Number(folderWindow?.dataset.visibleCount) || DESKTOP_FOLDER_BATCH_SIZE,
                Math.min(orderedIds.length, Number(folderWindow?.dataset.totalCount) || orderedIds.length)
            );
            ZM.filter.syncFilters();
            ZM.filter.renderAll();
            const promotedCount = Array.isArray(result?.promotedStarred) ? result.promotedStarred.length : 0;
            const savedMessage = promotedCount > 0
                ? `\u6392\u5e8f\u5df2\u4fdd\u5b58\uff0c${promotedCount} \u4e2a\u4e66\u7b7e\u5df2\u52a0\u5165\u6536\u85cf`
                : '\u6392\u5e8f\u5df2\u4fdd\u5b58';
            ZM.showToast(savedMessage, 'success');
        } catch (error) {
            console.error('[Desktop folder reorder] Error:', error);
            ZM.showToast(error.message || '排序保存失败', 'error');
            virtualState.desktopRenderSignature = '';
            ZM.filter.renderAll();
        } finally {
            desktopClockState.folderSortSaving = false;
            folderWindow?.classList.remove('is-saving');
        }
    };

    const getDesktopFolderDropReference = (grid, clientX, clientY) => {
        const measured = [...(grid?.querySelectorAll?.('.desktop-loose-item[data-bookmark-id]') || [])]
            .filter((node) => !node.classList.contains('sort-dragging'))
            .map((node) => ({ node, rect: node.getBoundingClientRect() }))
            .filter(({ rect }) => rect.width > 0 && rect.height > 0);
        if (measured.length === 0) return null;

        const rows = [];
        measured.forEach((entry) => {
            const tolerance = Math.max(12, entry.rect.height * 0.34);
            let row = rows.find((candidate) => Math.abs(candidate.top - entry.rect.top) <= tolerance);
            if (!row) {
                row = { top: entry.rect.top, bottom: entry.rect.bottom, items: [] };
                rows.push(row);
            }
            row.top = Math.min(row.top, entry.rect.top);
            row.bottom = Math.max(row.bottom, entry.rect.bottom);
            row.items.push(entry);
        });
        rows.sort((a, b) => a.top - b.top);
        rows.forEach((row) => row.items.sort((a, b) => a.rect.left - b.rect.left));

        if (clientY < rows[0].top) return rows[0].items[0]?.node || null;
        for (let index = 0; index < rows.length; index += 1) {
            const row = rows[index];
            if (clientY > row.bottom + 8) continue;
            const before = row.items.find(({ rect }) => clientX < rect.left + rect.width / 2);
            if (before) return before.node;
            return rows[index + 1]?.items?.[0]?.node || null;
        }
        return null;
    };

    const moveDesktopFolderPlaceholder = (grid, placeholder, reference) => {
        if (!grid || !placeholder) return;
        if (reference) {
            if (reference !== placeholder && reference !== placeholder.nextElementSibling) {
                grid.insertBefore(placeholder, reference);
            }
            return;
        }
        if (placeholder.nextElementSibling) grid.appendChild(placeholder);
    };

    const scrollDesktopFolderWindowDuringDrag = (folderWindow, clientY) => {
        if (!folderWindow) return;
        const rect = folderWindow.getBoundingClientRect();
        const edge = Math.min(72, Math.max(44, rect.height * 0.14));
        let delta = 0;
        if (clientY < rect.top + edge) {
            delta = -Math.ceil((1 - Math.max(0, clientY - rect.top) / edge) * 22);
        } else if (clientY > rect.bottom - edge) {
            delta = Math.ceil((1 - Math.max(0, rect.bottom - clientY) / edge) * 22);
        }
        if (delta) folderWindow.scrollBy({ top: delta, behavior: 'auto' });
    };

    const applyDesktopDragPosition = (dragState, clientX, clientY) => {
        if (!dragState?.item) return;
        dragState.latestX = clientX;
        dragState.latestY = clientY;
        if (dragState.frame) return;
        dragState.frame = requestAnimationFrame(() => {
            dragState.frame = 0;
            const x = (dragState.latestX || 0) - dragState.offsetX;
            const y = (dragState.latestY || 0) - dragState.offsetY;
            dragState.item.style.left = `${x}px`;
            dragState.item.style.top = `${y}px`;
        });
    };

    const cleanupDesktopFolderDrag = (dragState) => {
        if (!dragState?.item) return;
        if (dragState.frame) cancelAnimationFrame(dragState.frame);
        dragState.item.classList.remove('sort-dragging');
        ['position', 'left', 'top', 'width', 'height', 'zIndex', 'margin', 'pointerEvents', 'boxSizing', 'transformOrigin', 'touchAction', 'willChange'].forEach((key) => {
            dragState.item.style[key] = '';
        });
        dragState.placeholder?.remove?.();
    };

    const startDesktopFolderSortDrag = (event, item, grid, container, items, activeGroup) => {
        if (!item || !grid || !activeGroup || desktopClockState.folderSortSaving) return;
        event.preventDefault?.();
        event.stopPropagation?.();
        clearDesktopFolderSortLongPress();
        const pointerId = event.pointerId;
        const folderWindow = container.querySelector('[data-desktop-folder-window]');
        const itemRect = item.getBoundingClientRect();
        const placeholder = document.createElement('div');
        placeholder.className = 'desktop-loose-item desktop-sort-placeholder';
        placeholder.setAttribute('aria-hidden', 'true');
        placeholder.style.minHeight = `${Math.max(1, itemRect.height)}px`;
        grid.insertBefore(placeholder, item.nextSibling);
        const dragState = {
            item,
            grid,
            placeholder,
            pointerId,
            startX: event.clientX || 0,
            startY: event.clientY || 0,
            offsetX: itemRect.width / 2,
            offsetY: itemRect.height / 2,
            startOrder: getDesktopFolderOrderedIds(grid, activeGroup).join('|'),
            moved: false
        };
        desktopClockState.folderSortDrag = dragState;
        desktopClockState.suppressFolderClickUntil = Date.now() + 900;
        item.classList.add('sort-dragging');
        item.style.position = 'fixed';
        item.style.left = `${itemRect.left}px`;
        item.style.top = `${itemRect.top}px`;
        item.style.width = `${itemRect.width}px`;
        item.style.height = `${itemRect.height}px`;
        item.style.zIndex = '90';
        item.style.margin = '0';
        item.style.pointerEvents = 'none';
        item.style.boxSizing = 'border-box';
        item.style.transformOrigin = 'center center';
        item.style.touchAction = 'none';
        item.style.willChange = 'left, top, transform';
        document.body.appendChild(item);
        applyDesktopDragPosition(dragState, event.clientX || 0, event.clientY || 0);
        try { item.setPointerCapture?.(pointerId); } catch {}

        const onMove = (moveEvent) => {
            if (moveEvent.pointerId !== pointerId) return;
            moveEvent.preventDefault();
            const dx = Math.abs((moveEvent.clientX || 0) - dragState.startX);
            const dy = Math.abs((moveEvent.clientY || 0) - dragState.startY);
            if (dx > 3 || dy > 3) dragState.moved = true;
            applyDesktopDragPosition(dragState, moveEvent.clientX || 0, moveEvent.clientY || 0);
            scrollDesktopFolderWindowDuringDrag(folderWindow, moveEvent.clientY || 0);
            moveDesktopFolderPlaceholder(
                grid,
                placeholder,
                getDesktopFolderDropReference(grid, moveEvent.clientX || 0, moveEvent.clientY || 0)
            );
            dragState.moved = true;
        };

        const finish = (upEvent) => {
            if (upEvent.pointerId !== pointerId) return;
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', finish);
            window.removeEventListener('pointercancel', cancel);
            try { item.releasePointerCapture?.(pointerId); } catch {}
            grid.insertBefore(item, placeholder);
            const nextOrder = getDesktopFolderOrderedIds(grid, activeGroup).join('|');
            cleanupDesktopFolderDrag(dragState);
            desktopClockState.folderSortDrag = null;
            desktopClockState.suppressFolderClickUntil = Date.now() + 500;
            setDesktopFolderSortMode(container.querySelector('[data-desktop-folder-overlay]'), folderWindow, '', false);
            if (!dragState.moved) return;
            if (nextOrder === dragState.startOrder) return;
            saveDesktopFolderOrder(container, items, activeGroup, getDesktopFolderOrderedIds(grid, activeGroup));
        };

        const cancel = (cancelEvent) => {
            if (cancelEvent.pointerId !== pointerId) return;
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', finish);
            window.removeEventListener('pointercancel', cancel);
            try { item.releasePointerCapture?.(pointerId); } catch {}
            grid.insertBefore(item, placeholder);
            cleanupDesktopFolderDrag(dragState);
            desktopClockState.folderSortDrag = null;
            setDesktopFolderSortMode(container.querySelector('[data-desktop-folder-overlay]'), folderWindow, '', false);
            virtualState.desktopRenderSignature = '';
            ZM.filter.renderAll();
        };

        window.addEventListener('pointermove', onMove, { passive: false });
        window.addEventListener('pointerup', finish);
        window.addEventListener('pointercancel', cancel);
    };

    const bindDesktopFolderSorting = (container, items, activeGroup) => {
        const overlay = container.querySelector('[data-desktop-folder-overlay]');
        const folderWindow = container.querySelector('[data-desktop-folder-window]');
        const grid = folderWindow?.querySelector('.desktop-folder-grid');
        if (!overlay || !folderWindow || !grid || !activeGroup || grid.dataset.sortBound === '1') return;
        if (!canWriteBookmarkState()) return;
        grid.dataset.sortBound = '1';

        grid.addEventListener('dragstart', (event) => {
            if (event.target.closest('.desktop-loose-item,.desktop-icon,img')) event.preventDefault();
        });

        grid.addEventListener('pointerdown', (event) => {
            const item = event.target.closest('.desktop-loose-item[data-bookmark-id]');
            if (!item || !grid.contains(item) || event.button !== 0) return;
            if (desktopClockState.folderSortMode && desktopClockState.folderSortCategory === activeGroup.category) {
                startDesktopFolderSortDrag(event, item, grid, container, items, activeGroup);
                return;
            }

            const startX = event.clientX;
            const startY = event.clientY;
            const pointerId = event.pointerId;
            const cancel = () => {
                clearDesktopFolderSortLongPress();
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onEnd);
                window.removeEventListener('pointercancel', onEnd);
            };
            const onMove = (moveEvent) => {
                if (moveEvent.pointerId !== pointerId) return;
                if (Math.abs(moveEvent.clientX - startX) > 14 || Math.abs(moveEvent.clientY - startY) > 14) cancel();
            };
            const onEnd = (endEvent) => {
                if (endEvent.pointerId !== pointerId) return;
                cancel();
            };

            clearDesktopFolderSortLongPress();
            window.addEventListener('pointermove', onMove, { passive: true });
            window.addEventListener('pointerup', onEnd);
            window.addEventListener('pointercancel', onEnd);
            desktopClockState.folderSortLongPressTimer = window.setTimeout(() => {
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onEnd);
                window.removeEventListener('pointercancel', onEnd);
                desktopClockState.folderSortLongPressTimer = 0;
                setDesktopFolderSortMode(overlay, folderWindow, activeGroup.category, true);
                desktopClockState.suppressFolderClickUntil = Date.now() + 900;
                startDesktopFolderSortDrag({
                    pointerId,
                    clientX: startX,
                    clientY: startY,
                    preventDefault: () => event.preventDefault(),
                    stopPropagation: () => event.stopPropagation()
                }, item, grid, container, items, activeGroup);
            }, 420);
        }, { passive: false });

        overlay.addEventListener('click', (event) => {
            if (!desktopClockState.folderSortMode && Date.now() >= desktopClockState.suppressFolderClickUntil) return;
            if (!event.target.closest('.desktop-loose-item,.desktop-icon')) return;
            event.preventDefault();
            event.stopPropagation();
        }, true);
    };

    const bindDesktopFolderOverlay = (container, items) => {
        const overlay = container.querySelector('[data-desktop-folder-overlay]');
        if (overlay && overlay.dataset.bound !== '1') {
            overlay.dataset.bound = '1';
            overlay.addEventListener('click', (event) => {
                if (!event.target.closest('.desktop-folder-window-wrap')) {
                    closeDesktopFolderOverlay(container, items);
                }
            });
        }
        const folderWindow = container.querySelector('[data-desktop-folder-window]');
        if (folderWindow && folderWindow.dataset.bound !== '1') {
            folderWindow.dataset.bound = '1';
            const activeGroup = groupDesktopItems(items).find((group) => group.category === desktopClockState.openCategory);
            folderWindow.addEventListener('scroll', () => {
                if (!activeGroup) return;
                const distanceToBottom = folderWindow.scrollHeight - folderWindow.scrollTop - folderWindow.clientHeight;
                if (distanceToBottom <= 160) appendDesktopFolderItems(folderWindow, activeGroup);
            }, { passive: true });
            bindDesktopFolderSorting(container, items, activeGroup);
        }
    };

    const syncDesktopFolderOverlay = (container, items) => {
        const shell = container.querySelector('.desktop-mode-shell');
        if (!shell) return false;
        const existing = shell.querySelector('[data-desktop-folder-overlay]');
        const activeGroup = groupDesktopItems(items).find((group) => group.category === desktopClockState.openCategory);
        if (desktopClockState.openCategory && !activeGroup) desktopClockState.openCategory = '';
        if (!activeGroup) {
            existing?.remove();
            setDesktopFolderSortMode(existing, existing?.querySelector?.('[data-desktop-folder-window]'), '', false);
            return true;
        }
        if (existing?.dataset.desktopFolderCategory === activeGroup.category) {
            bindDesktopFolderOverlay(container, items);
            return true;
        }
        existing?.remove();
        shell.insertAdjacentHTML('beforeend', renderDesktopFolderOverlay(activeGroup));
        bindDesktopFolderOverlay(container, items);
        return true;
    };

    const openDesktopFolderOverlay = (container, items, category = '') => {
        if (desktopClockState.openCategory && desktopClockState.openCategory !== category) {
            setDesktopFolderSortMode(container.querySelector('[data-desktop-folder-overlay]'), container.querySelector('[data-desktop-folder-window]'), '', false);
        }
        desktopClockState.openCategory = category;
        if (!syncDesktopFolderOverlay(container, items)) renderDesktopBoard(container, items);
    };

    const closeDesktopFolderOverlay = (container, items) => {
        setDesktopFolderSortMode(container.querySelector('[data-desktop-folder-overlay]'), container.querySelector('[data-desktop-folder-window]'), '', false);
        desktopClockState.openCategory = '';
        if (!syncDesktopFolderOverlay(container, items)) renderDesktopBoard(container, items);
    };

    const cancelDesktopLocalSearch = () => {
        if (!desktopClockState.searchTimer) return;
        window.clearTimeout(desktopClockState.searchTimer);
        desktopClockState.searchTimer = 0;
    };

    const dispatchDesktopLocalSearch = () => {
        const els = getElements();
        els.searchInput?.dispatchEvent(new Event('input', { bubbles: true }));
    };

    const runDesktopLocalSearch = (value) => {
        const els = getElements();
        if (els.searchInput) els.searchInput.value = value;
        const mobileSearch = document.getElementById('searchInputMobile');
        if (mobileSearch) mobileSearch.value = value;
        cancelDesktopLocalSearch();
        dispatchDesktopLocalSearch();
    };

    const normalizeDesktopSearchQuery = (value = '') => ZM.normalizeText(value).replace(/\s+/g, ' ');

    const getDesktopDirectVisitUrl = (query = '') => {
        const text = normalizeDesktopSearchQuery(query);
        if (!text || /\s/.test(text)) return '';
        const hasHttpProtocol = /^https?:\/\//i.test(text);
        if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text) && !hasHttpProtocol) return '';

        const rawHost = text
            .replace(/^https?:\/\//i, '')
            .split(/[/?#]/)[0]
            .split('@')
            .pop();
        const localHostPattern = /^(localhost|127(?:\.\d{1,3}){3}|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[0-1])(?:\.\d{1,3}){2}|\[[0-9a-f:]+\]|::1)(?::\d+)?$/i;
        const candidate = hasHttpProtocol
            ? text
            : `${localHostPattern.test(rawHost) ? 'http' : 'https'}://${text}`;

        try {
            const url = new URL(candidate);
            const hostname = url.hostname.toLowerCase();
            const isIpAddress = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname) || hostname.includes(':');
            const isLocalHost = hostname === 'localhost' || localHostPattern.test(rawHost);
            const hasDomainDot = hostname.includes('.');
            if (!hasHttpProtocol && !hasDomainDot && !isIpAddress && !isLocalHost) return '';
            if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
            return url.href;
        } catch {
            return '';
        }
    };

    const openDesktopDirectVisit = (query = '') => {
        const url = getDesktopDirectVisitUrl(query);
        if (!url) return false;
        window.open(url, '_blank', 'noopener,noreferrer');
        return true;
    };

    const buildDesktopExternalSearchUrl = (engine = {}, query = '') => {
        if (!engine.url || !query) return '';
        const encodedQuery = encodeURIComponent(query);
        return engine.url.includes('{query}')
            ? engine.url.replaceAll('{query}', encodedQuery)
            : `${engine.url}${encodedQuery}`;
    };

    const openDesktopExternalSearch = (engine = {}, query = '') => {
        const url = buildDesktopExternalSearchUrl(engine, query);
        if (!url) return false;
        window.open(url, '_blank', 'noopener,noreferrer');
        return true;
    };

    const performDesktopSearch = (container, forcedEngine = '') => {
        const input = container.querySelector('#desktopSearchInput');
        const query = normalizeDesktopSearchQuery(input?.value || '');
        const currentEngineId = container.querySelector('[data-desktop-engine-toggle]')?.dataset.desktopEngineSelected
            || container.querySelector('[data-desktop-engine].active')?.dataset.desktopEngine
            || getDesktopSearchEngine();
        const engineId = forcedEngine || currentEngineId;
        const engine = getDesktopSearchEngineMeta(engineId);
        if (!query) return;
        ZM.addSearchHistory?.(query);
        if (openDesktopDirectVisit(query)) {
            cancelDesktopLocalSearch();
            input?.blur();
            return;
        }
        if (engine.id !== 'local' && openDesktopExternalSearch(engine, query)) {
            cancelDesktopLocalSearch();
            input?.blur();
            return;
        }
        runDesktopLocalSearch(query);
        input?.blur();
    };

    const renderDesktopEngineIcon = (engine, extraClass = '', extraAttributes = '') => {
        const classes = `desktop-engine-icon ${extraClass} desktop-engine-${engine.id}`.trim();
        if (!engine.logo) {
            return `<span ${extraAttributes} class="${classes}" data-engine-icon-fallback="${ZM.escapeHtml(engine.icon)}">${ZM.escapeHtml(engine.icon)}</span>`;
        }
        return `
            <span ${extraAttributes} class="${classes} desktop-engine-logo-wrap" data-engine-icon-fallback="${ZM.escapeHtml(engine.icon)}">
                <img class="desktop-engine-logo" src="${ZM.escapeHtml(engine.logo)}" alt="" aria-hidden="true" loading="lazy" decoding="async" draggable="false">
            </span>`;
    };

    const renderDesktopEngineButton = (engine, selectedEngine) => `
        <div class="desktop-engine-slot">
            <button type="button" class="desktop-engine ${engine.id === selectedEngine ? 'active' : ''}" data-desktop-engine="${ZM.escapeHtml(engine.id)}" aria-label="使用${ZM.escapeHtml(engine.label)}搜索">
                ${renderDesktopEngineIcon(engine)}
                <span class="desktop-engine-label">${ZM.escapeHtml(engine.label)}</span>
            </button>
            ${desktopClockState.engineEditMode && engine.id !== 'local' ? `<button type="button" class="desktop-engine-remove" data-desktop-engine-remove="${ZM.escapeHtml(engine.id)}" aria-label="移除${ZM.escapeHtml(engine.label)}"><i class="fas fa-times"></i></button>` : ''}
        </div>`;

    const renderDesktopEngineRail = (selectedEngine) => {
        const enginesHtml = getDesktopSearchEngines().map((engine) => renderDesktopEngineButton(engine, selectedEngine)).join('');
        const addHtml = desktopClockState.engineEditMode ? `
            <div class="desktop-engine-slot">
                <button type="button" class="desktop-engine desktop-engine-tool" data-desktop-engine-add aria-label="添加搜索引擎">
                    <span class="desktop-engine-icon desktop-engine-tool-icon"><i class="fas fa-plus"></i></span>
                    <span class="desktop-engine-label">添加</span>
                </button>
            </div>` : '';
        const restoreHtml = desktopClockState.engineEditMode && getDesktopHiddenSearchEngines().size ? `
            <div class="desktop-engine-slot">
                <button type="button" class="desktop-engine desktop-engine-tool" data-desktop-engine-restore aria-label="恢复默认搜索引擎">
                    <span class="desktop-engine-icon desktop-engine-tool-icon"><i class="fas fa-check"></i></span>
                    <span class="desktop-engine-label">恢复</span>
                </button>
            </div>` : '';
        const editHtml = `
            <div class="desktop-engine-slot">
                <button type="button" class="desktop-engine desktop-engine-tool ${desktopClockState.engineEditMode ? 'active' : ''}" data-desktop-engine-edit aria-label="${desktopClockState.engineEditMode ? '完成搜索引擎编辑' : '编辑搜索引擎'}">
                    <span class="desktop-engine-icon desktop-engine-tool-icon"><i class="fas ${desktopClockState.engineEditMode ? 'fa-check' : 'fa-pen'}"></i></span>
                    <span class="desktop-engine-label">${desktopClockState.engineEditMode ? '完成' : '编辑'}</span>
                </button>
            </div>`;
        return `${enginesHtml}${addHtml}${restoreHtml}${editHtml}`;
    };

    const renderDesktopEngineToggle = (selectedEngine) => {
        const engine = getDesktopSearchEngineMeta(selectedEngine);
        return `
            <button type="button" class="desktop-engine-toggle" data-desktop-engine-toggle aria-label="切换搜索引擎" aria-expanded="${desktopClockState.engineOpen ? 'true' : 'false'}">
                ${renderDesktopEngineIcon(engine, 'desktop-engine-toggle-icon', 'data-desktop-engine-current-icon')}
                <span class="desktop-engine-toggle-label" data-desktop-engine-current>${ZM.escapeHtml(engine.label)}</span>
            </button>`;
    };

    const renderDesktopEmptyState = (query = '') => {
        const safeQuery = ZM.escapeHtml(query);
        return `
            <div class="desktop-empty" role="status">
                <div class="desktop-empty-icon"><i class="fas fa-search"></i></div>
                <div class="desktop-empty-title">没有找到相关书签</div>
                <div class="desktop-empty-desc">${safeQuery ? `当前搜索：${safeQuery}` : '可以换个关键词再试试'}</div>
                ${safeQuery ? '<button type="button" class="desktop-empty-clear" data-desktop-empty-clear>清空搜索</button>' : ''}
            </div>`;
    };
    const renderDesktopContextMenu = (container, x, y) => {
        document.querySelector('[data-desktop-context-menu]')?.remove();
        const currentBackground = getDesktopBackground();
        const menu = document.createElement('div');
        menu.className = 'desktop-context-menu';
        menu.dataset.desktopContextMenu = '1';
        menu.setAttribute('role', 'menu');
        const canWriteDesktop = canWriteBookmarkState();
        menu.innerHTML = [
            '<div class="desktop-context-header"><span>桌面操作</span><small>ZenMark</small></div>',
            canWriteDesktop ? '<button type="button" data-desktop-menu-action="add" role="menuitem">' +
                '<span class="desktop-context-icon"><i class="fas fa-plus"></i></span>' +
                '<span class="desktop-context-text"><strong>\u6dfb\u52a0\u4e66\u7b7e</strong><em>\u4ece\u684c\u9762\u5feb\u901f\u4fdd\u5b58\u94fe\u63a5</em></span>' +
            '</button>' : '',
            '<button type="button" data-desktop-menu-action="health" role="menuitem">' +
                '<span class="desktop-context-icon"><i class="fas fa-chart-pie"></i></span>' +
                '<span class="desktop-context-text"><strong>\u6574\u7406\u4e2d\u5fc3</strong><em>\u67e5\u770b\u5065\u5eb7\u6982\u89c8\u548c\u5de5\u5177</em></span>' +
            '</button>',
            canWriteDesktop ? '<div class="desktop-context-divider" aria-hidden="true"></div>' : '',
            canWriteDesktop ? '<button type="button" data-desktop-menu-action="background" role="menuitem">' +
                '<span class="desktop-context-icon"><i class="fas fa-image"></i></span>' +
                '<span class="desktop-context-text"><strong>\u5207\u6362\u80cc\u666f\u56fe\u7247</strong><em>\u5207\u6362\u5230\u4e0b\u4e00\u5f20\u80cc\u666f</em></span>' +
            '</button>' : ''
        ].join('');
        document.body.appendChild(menu);
        const rect = menu.getBoundingClientRect();
        menu.style.left = `${Math.max(10, Math.min(x, window.innerWidth - rect.width - 10))}px`;
        menu.style.top = `${Math.max(10, Math.min(y, window.innerHeight - rect.height - 10))}px`;
        menu.addEventListener('click', (event) => {
            const action = event.target.closest('[data-desktop-menu-action]')?.dataset.desktopMenuAction;
            if ((action === 'add' || action === 'background') && !canWriteBookmarkState()) {
                menu.remove();
                return;
            }
            if (action === 'add') document.getElementById('openModal')?.click();
            if (action === 'health') document.getElementById('healthCenterBtn')?.click();
            if (action === 'background') {
                const next = cycleDesktopBackground();
                if (next?.id && ZM.api?.setActiveBackground) {
                    ZM.api.setActiveBackground(next.id)
                        .then((result) => setDesktopBackgroundLibrary(result))
                        .catch(() => {});
                }
            }
            menu.remove();
        });
        setTimeout(() => {
            const close = (event) => {
                if (!menu.contains(event.target)) menu.remove();
                document.removeEventListener('pointerdown', close, true);
            };
            document.addEventListener('pointerdown', close, true);
        }, 0);
    };
    const renderDesktopBookmarkContextMenu = (bookmark = {}, x, y) => {
        document.querySelector('[data-desktop-context-menu]')?.remove();
        if (!canManageBookmark(bookmark)) return;
        const title = ZM.escapeHtml(bookmark.title || '\u672a\u547d\u540d');
        const menu = document.createElement('div');
        menu.className = 'desktop-context-menu desktop-bookmark-context-menu';
        menu.dataset.desktopContextMenu = '1';
        menu.setAttribute('role', 'menu');
        menu.innerHTML = [
            '<div class="desktop-context-header"><span>' + title + '</span><small>书签</small></div>',
            '<button type="button" data-desktop-bookmark-action="edit" role="menuitem">' +
                '<span class="desktop-context-icon"><i class="fas fa-pen"></i></span>' +
                '<span class="desktop-context-text"><strong>\u7f16\u8f91\u4e66\u7b7e</strong><em>\u4fee\u6539\u6807\u9898\u3001\u63cf\u8ff0\u3001\u5206\u7c7b\u548c\u6807\u7b7e</em></span>' +
            '</button>',
            '<button type="button" data-desktop-bookmark-action="upload-icon" role="menuitem">' +
                '<span class="desktop-context-icon"><i class="fas fa-cloud-upload-alt"></i></span>' +
                '<span class="desktop-context-text"><strong>\u4e0a\u4f20\u56fe\u6807</strong><em>\u66ff\u6362\u684c\u9762\u548c\u5217\u8868\u4e2d\u7684\u4e66\u7b7e\u56fe\u6807</em></span>' +
            '</button>'
        ].join('');
        document.body.appendChild(menu);
        const rect = menu.getBoundingClientRect();
        menu.style.left = `${Math.max(10, Math.min(x, window.innerWidth - rect.width - 10))}px`;
        menu.style.top = `${Math.max(10, Math.min(y, window.innerHeight - rect.height - 10))}px`;
        menu.addEventListener('click', (event) => {
            const action = event.target.closest('[data-desktop-bookmark-action]')?.dataset.desktopBookmarkAction;
            if (!canManageBookmark(bookmark)) {
                menu.remove();
                return;
            }
            if (action === 'edit') ZM.modal?.openModal?.('edit', bookmark);
            if (action === 'upload-icon') ZM.uploadBookmarkIcon?.(bookmark.id);
            menu.remove();
        });
        setTimeout(() => {
            const close = (event) => {
                if (!menu.contains(event.target)) menu.remove();
                document.removeEventListener('pointerdown', close, true);
            };
            document.addEventListener('pointerdown', close, true);
        }, 0);
    };
    const bindDesktopSearch = (container) => {
        const input = container.querySelector('#desktopSearchInput');
        const searchIcon = container.querySelector('[data-desktop-search-submit]');
        const clearButton = container.querySelector('[data-desktop-search-clear]');
        const toggleButton = container.querySelector('[data-desktop-engine-toggle]');
        const engineRail = container.querySelector('[data-desktop-engine-rail]');
        const searchWrap = container.querySelector('.desktop-search-wrap');
        const currentEngineLabel = container.querySelector('.desktop-engine-toggle-label[data-desktop-engine-current]');
        const currentEngineIcon = container.querySelector('[data-desktop-engine-current-icon]');
        if (!input || input.dataset.bound === '1') return;
        const bindEngineLogoFallbacks = (root = container) => {
            root.querySelectorAll('.desktop-engine-logo').forEach((img) => {
                if (img.dataset.fallbackBound === '1') return;
                img.dataset.fallbackBound = '1';
                img.addEventListener('error', () => {
                    const wrap = img.closest('.desktop-engine-icon');
                    if (!wrap) return;
                    wrap.textContent = wrap.dataset.engineIconFallback || '';
                    wrap.classList.remove('desktop-engine-logo-wrap');
                }, { once: true });
            });
        };
        const syncCurrentEngineIcon = (target, engine) => {
            if (!target) return;
            target.className = `desktop-engine-icon desktop-engine-toggle-icon desktop-engine-${engine.id}${engine.logo ? ' desktop-engine-logo-wrap' : ''}`;
            target.dataset.engineIconFallback = engine.icon || '';
            target.replaceChildren();
            if (engine.logo) {
                const img = document.createElement('img');
                img.className = 'desktop-engine-logo';
                img.src = engine.logo;
                img.alt = '';
                img.setAttribute('aria-hidden', 'true');
                img.loading = 'lazy';
                img.decoding = 'async';
                img.draggable = false;
                target.appendChild(img);
                bindEngineLogoFallbacks(target);
            } else {
                target.textContent = engine.icon || '';
            }
        };
        const syncDesktopSearchEngineState = (engineId = getDesktopSearchEngine()) => {
            const engine = getDesktopSearchEngineMeta(engineId);
            desktopClockState.searchEngine = engine.id;
            container.querySelectorAll('[data-desktop-engine]').forEach((item) => {
                item.classList.toggle('active', item.dataset.desktopEngine === engine.id);
                item.setAttribute('aria-pressed', item.dataset.desktopEngine === engine.id ? 'true' : 'false');
            });
            if (toggleButton) {
                delete toggleButton.dataset.desktopEngineCurrent;
                toggleButton.dataset.desktopEngineSelected = engine.id;
                toggleButton.setAttribute('aria-label', `切换搜索引擎，当前为${engine.label}`);
            }
            if (currentEngineLabel) currentEngineLabel.textContent = engine.label;
            syncCurrentEngineIcon(currentEngineIcon, engine);
            return engine;
        };
        const syncDesktopSearchState = () => {
            const hasQuery = Boolean(normalizeDesktopSearchQuery(input.value || ''));
            document.body.classList.toggle('desktop-search-has-query', hasQuery);
        };
        const selectDesktopSearchEngine = (engineId = 'local') => {
            const next = setDesktopSearchEngine(engineId);
            syncDesktopSearchEngineState(next);
            closeEngineRail();
            cancelDesktopLocalSearch();
            input.focus({ preventScroll: true });
        };
        const refreshDesktopEngineRail = () => {
            if (!engineRail) return;
            engineRail.innerHTML = renderDesktopEngineRail(getDesktopSearchEngine());
            bindEngineLogoFallbacks(engineRail);
            syncDesktopSearchEngineState();
            bindDesktopEngineManagementButtons();
        };
        const addDesktopSearchEngine = () => {
            document.querySelector('[data-dialog="desktop-engine-editor"]')?.remove();
            const overlay = document.createElement('div');
            overlay.className = 'fixed inset-0 z-[90] bg-black/35 backdrop-blur-sm flex items-center justify-center p-4';
            overlay.dataset.dialog = 'desktop-engine-editor';
            overlay.innerHTML = `
                <div class="modal-box desktop-engine-editor-dialog w-full max-w-md rounded-2xl p-6">
                    <div class="flex items-center justify-between mb-5">
                        <h2 class="text-lg font-semibold tracking-tight">添加搜索引擎</h2>
                        <button type="button" class="action-btn opacity-70 hover:opacity-100" data-engine-editor-close aria-label="关闭"><i class="fas fa-times text-sm"></i></button>
                    </div>
                    <div class="space-y-4">
                        <div>
                            <label class="text-[10px] uppercase tracking-widest opacity-50 ml-1 mb-1.5 block">名称</label>
                            <input class="input-field" data-engine-label placeholder="例如：知乎" maxlength="18" autofocus>
                        </div>
                        <div>
                            <label class="text-[10px] uppercase tracking-widest opacity-50 ml-1 mb-1.5 block">搜索 URL</label>
                            <input class="input-field" data-engine-url placeholder="https://www.zhihu.com/search?q={query}">
                        </div>
                        <div>
                            <label class="text-[10px] uppercase tracking-widest opacity-50 ml-1 mb-1.5 block">图标 URL</label>
                            <input class="input-field" data-engine-logo placeholder="可留空">
                        </div>
                        <div class="flex gap-3 pt-2">
                            <button type="button" class="secondary-btn flex-1 py-2.5 rounded-xl text-sm font-medium" data-engine-editor-close>取消</button>
                            <button type="button" class="primary-btn flex-1 py-2.5 rounded-xl text-sm font-medium" data-engine-editor-save>添加</button>
                        </div>
                    </div>
                </div>`;
            document.body.appendChild(overlay);
            const close = () => overlay.remove();
            overlay.addEventListener('click', (event) => {
                if (event.target === overlay || event.target.closest('[data-engine-editor-close]')) close();
            });
            overlay.querySelector('[data-engine-editor-save]')?.addEventListener('click', () => {
                const cleanLabel = ZM.normalizeText(overlay.querySelector('[data-engine-label]')?.value || '').slice(0, 18);
                const cleanUrl = normalizeDesktopEngineUrl(overlay.querySelector('[data-engine-url]')?.value || '');
                const logoValue = ZM.normalizeText(overlay.querySelector('[data-engine-logo]')?.value || '');
                const cleanLogo = logoValue ? normalizeDesktopEngineUrl(logoValue) : '';
                if (!cleanLabel) {
                    ZM.showToast?.('名称不能为空', 'warning');
                    return;
                }
                if (!cleanUrl) {
                    ZM.showToast?.('Search URL must start with http or https', 'error');
                    return;
                }
                if (logoValue && !cleanLogo) {
                    ZM.showToast?.('Icon URL is invalid, text icon will be used', 'warning');
                }
                const engines = getDesktopCustomSearchEngines();
                const nextEngine = normalizeDesktopSearchEngine({
                    id: `custom-${Date.now().toString(36)}`,
                    label: cleanLabel,
                    icon: cleanLabel[0] || 'S',
                    logo: cleanLogo,
                    url: cleanUrl
                }, engines.length);
                if (!nextEngine) {
                    ZM.showToast?.('Search engine info is invalid', 'error');
                    return;
                }
                setDesktopCustomSearchEngines([...engines, nextEngine]);
                close();
                refreshDesktopEngineRail();
                ZM.showToast?.(`已添加 ${nextEngine.label}`, 'success');
            });
            overlay.querySelector('[data-engine-label]')?.focus();
        };
        const removeDesktopSearchEngine = async (engineId = '') => {
            const engine = getDesktopSearchEngineMeta(engineId);
            if (!engine || engine.id === 'local') return;
            const confirmed = await ZM.showConfirm?.(`Remove ${engine.label}?`);
            if (!confirmed) return;
            if (engine.custom) {
                setDesktopCustomSearchEngines(getDesktopCustomSearchEngines().filter((item) => item.id !== engine.id));
                setDesktopSearchEngineOrder(getDesktopSearchEngineOrder().filter((id) => id !== engine.id));
            } else {
                const hidden = getDesktopHiddenSearchEngines();
                hidden.add(engine.id);
                setDesktopHiddenSearchEngines(hidden);
            }
            const savedEngine = localStorage.getItem(DESKTOP_SEARCH_ENGINE_STORAGE_KEY) || 'local';
            if (savedEngine === engine.id || !getDesktopSearchEngines().some((item) => item.id === getDesktopSearchEngine())) {
                setDesktopSearchEngine('local');
            }
            refreshDesktopEngineRail();
            ZM.showToast?.(`已移除 ${engine.label}`, 'success');
        };
        const bindDesktopEngineManagementButtons = () => {
            if (!engineRail) return;
            engineRail.querySelectorAll('[data-desktop-engine-edit]').forEach((button) => {
                if (button.dataset.engineManageBound === '1') return;
                button.dataset.engineManageBound = '1';
                button.addEventListener('click', (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    desktopClockState.engineEditMode = !desktopClockState.engineEditMode;
                    refreshDesktopEngineRail();
                });
            });
            engineRail.querySelectorAll('[data-desktop-engine-add]').forEach((button) => {
                if (button.dataset.engineManageBound === '1') return;
                button.dataset.engineManageBound = '1';
                button.addEventListener('click', (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    addDesktopSearchEngine();
                });
            });
            engineRail.querySelectorAll('[data-desktop-engine-remove]').forEach((button) => {
                if (button.dataset.engineManageBound === '1') return;
                button.dataset.engineManageBound = '1';
                button.addEventListener('click', (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    removeDesktopSearchEngine(button.dataset.desktopEngineRemove || '');
                });
            });
            engineRail.querySelectorAll('[data-desktop-engine-restore]').forEach((button) => {
                if (button.dataset.engineManageBound === '1') return;
                button.dataset.engineManageBound = '1';
                button.addEventListener('click', (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setDesktopHiddenSearchEngines(new Set());
                    refreshDesktopEngineRail();
                    ZM.showToast?.('Default search engines restored', 'success');
                });
            });
        };
        const syncClearButton = () => {
            if (clearButton) clearButton.hidden = !input.value;
        };
        const syncEngineRail = () => {
            if (!engineRail || !toggleButton) return;
            engineRail.classList.toggle('open', desktopClockState.engineOpen);
            toggleButton.setAttribute('aria-expanded', desktopClockState.engineOpen ? 'true' : 'false');
        };
        const detachEngineOutside = () => {
            if (!desktopClockState.engineOutsideHandler) return;
            document.removeEventListener('pointerdown', desktopClockState.engineOutsideHandler, true);
            desktopClockState.engineOutsideHandler = null;
        };
        const closeEngineRail = () => {
            desktopClockState.engineOpen = false;
            syncEngineRail();
            detachEngineOutside();
        };
        const armEngineOutsideClose = () => {
            detachEngineOutside();
            desktopClockState.engineOutsideHandler = (event) => {
                if (container.querySelector('.desktop-search-wrap')?.contains(event.target)) return;
                closeEngineRail();
            };
            window.setTimeout(() => document.addEventListener('pointerdown', desktopClockState.engineOutsideHandler, true), 0);
        };
        const bindEngineRailScroll = () => {
            if (!engineRail || engineRail.dataset.scrollBound === '1') return;
            engineRail.dataset.scrollBound = '1';
            let drag = null;
            let sortCandidate = null;
            let tapCandidate = null;
            let suppressClick = false;
            const getEnginePointerId = (event) => event.pointerId ?? 'mouse';
            const captureEnginePointer = (event) => {
                if (event.pointerId != null) {
                    try { engineRail.setPointerCapture?.(event.pointerId); } catch {}
                }
            };
            const releaseEnginePointer = (event) => {
                if (event.pointerId != null) {
                    try { engineRail.releasePointerCapture?.(event.pointerId); } catch {}
                }
            };
            const clearSortCandidate = () => {
                if (desktopClockState.engineSortLongPressTimer) {
                    window.clearTimeout(desktopClockState.engineSortLongPressTimer);
                    desktopClockState.engineSortLongPressTimer = 0;
                }
                sortCandidate = null;
            };
            const clearTapCandidate = () => {
                tapCandidate = null;
            };
            const getSortableEngineSlots = () => Array.from(engineRail.querySelectorAll('.desktop-engine-slot'))
                .filter((slot) => slot.querySelector('[data-desktop-engine]'));
            const getEngineDropReference = (clientX = 0) => {
                const slots = getSortableEngineSlots()
                    .filter((slot) => slot !== desktopClockState.engineSortDrag?.slot && slot !== desktopClockState.engineSortDrag?.placeholder);
                return slots
                    .map((slot) => ({ slot, rect: slot.getBoundingClientRect() }))
                    .filter(({ rect }) => rect.width > 0 && rect.height > 0)
                    .sort((a, b) => a.rect.left - b.rect.left)
                    .find(({ rect }) => clientX < rect.left + rect.width / 2)?.slot
                    || engineRail.querySelector('[data-desktop-engine-add]')?.closest('.desktop-engine-slot')
                    || engineRail.querySelector('[data-desktop-engine-restore]')?.closest('.desktop-engine-slot')
                    || engineRail.querySelector('[data-desktop-engine-edit]')?.closest('.desktop-engine-slot')
                    || null;
            };
            const moveEnginePlaceholder = (clientX = 0) => {
                const state = desktopClockState.engineSortDrag;
                if (!state?.placeholder) return;
                const reference = getEngineDropReference(clientX);
                if (reference && reference !== state.placeholder && reference !== state.placeholder.nextElementSibling) {
                    engineRail.insertBefore(state.placeholder, reference);
                }
                else if (!reference) engineRail.appendChild(state.placeholder);
            };
            const scrollEngineRailDuringSort = (clientX = 0) => {
                const rect = engineRail.getBoundingClientRect();
                const edge = 56;
                if (clientX < rect.left + edge) engineRail.scrollLeft -= Math.max(4, (rect.left + edge - clientX) * 0.16);
                if (clientX > rect.right - edge) engineRail.scrollLeft += Math.max(4, (clientX - (rect.right - edge)) * 0.16);
            };
            const applyEngineSortPosition = (state, clientX = 0, clientY = 0) => {
                if (!state?.slot) return;
                state.latestX = clientX;
                state.latestY = clientY;
                if (state.frame) return;
                state.frame = requestAnimationFrame(() => {
                    state.frame = 0;
                    state.slot.style.left = `${(state.latestX || 0) - state.offsetX}px`;
                    state.slot.style.top = `${(state.latestY || 0) - state.offsetY}px`;
                });
            };
            const cleanupEngineSortDrag = (state) => {
                if (!state) return;
                if (state.frame) cancelAnimationFrame(state.frame);
                state.placeholder?.remove();
                state.slot.classList.remove('engine-sort-dragging');
                state.slot.style.position = '';
                state.slot.style.left = '';
                state.slot.style.top = '';
                state.slot.style.width = '';
                state.slot.style.height = '';
                state.slot.style.zIndex = '';
                state.slot.style.margin = '';
                state.slot.style.pointerEvents = '';
                state.slot.style.boxSizing = '';
                state.slot.style.transformOrigin = '';
                state.slot.style.touchAction = '';
                state.slot.style.willChange = '';
                engineRail.classList.remove('is-engine-sorting');
            };
            const getCurrentEngineDomOrder = () => Array.from(engineRail.querySelectorAll('[data-desktop-engine]'))
                .map((button) => button.dataset.desktopEngine)
                .filter(Boolean);
            const finishEngineSortDrag = (event, shouldSave = true) => {
                const state = desktopClockState.engineSortDrag;
                const pointerId = getEnginePointerId(event);
                if (!state || state.pointerId !== pointerId) return;
                releaseEnginePointer(event);
                clearSortCandidate();
                clearTapCandidate();
                if (state.placeholder?.parentNode) engineRail.insertBefore(state.slot, state.placeholder);
                const nextOrder = getCurrentEngineDomOrder();
                const nextSignature = nextOrder.join('|');
                cleanupEngineSortDrag(state);
                desktopClockState.engineSortDrag = null;
                desktopClockState.suppressEngineClickUntil = Date.now() + 650;
                suppressClick = true;
                if (shouldSave && state.moved && nextSignature !== state.startOrder) {
                    setDesktopSearchEngineOrder(nextOrder);
                    refreshDesktopEngineRail();
                    ZM.showToast?.('Search engine order updated', 'success');
                }
                window.setTimeout(() => {
                    suppressClick = false;
                }, 0);
            };
            const startEngineSortDrag = (candidate) => {
                if (!candidate?.slot || !candidate?.button || desktopClockState.engineSortDrag) return;
                candidate.rawEvent?.preventDefault?.();
                candidate.rawEvent?.stopPropagation?.();
                clearSortCandidate();
                clearTapCandidate();
                const slot = candidate.slot;
                const rect = slot.getBoundingClientRect();
                const placeholder = document.createElement('div');
                placeholder.className = 'desktop-engine-slot desktop-engine-sort-placeholder';
                placeholder.setAttribute('aria-hidden', 'true');
                placeholder.style.width = `${Math.max(1, rect.width)}px`;
                placeholder.style.height = `${Math.max(1, rect.height)}px`;
                engineRail.insertBefore(placeholder, slot.nextSibling);
                const state = {
                    slot,
                    placeholder,
                    pointerId: candidate.pointerId,
                    startX: candidate.startX,
                    startY: candidate.startY,
                    offsetX: rect.width / 2,
                    offsetY: rect.height / 2,
                    startOrder: getCurrentEngineDomOrder().join('|'),
                    moved: false
                };
                desktopClockState.engineSortDrag = state;
                drag = null;
                desktopClockState.suppressEngineClickUntil = Date.now() + 900;
                suppressClick = true;
                engineRail.classList.add('is-engine-sorting');
                slot.classList.add('engine-sort-dragging');
                slot.style.position = 'fixed';
                slot.style.left = `${rect.left}px`;
                slot.style.top = `${rect.top}px`;
                slot.style.width = `${rect.width}px`;
                slot.style.height = `${rect.height}px`;
                slot.style.zIndex = '100';
                slot.style.margin = '0';
                slot.style.pointerEvents = 'none';
                slot.style.boxSizing = 'border-box';
                slot.style.transformOrigin = 'center center';
                slot.style.touchAction = 'none';
                slot.style.willChange = 'left, top, transform';
                document.body.appendChild(slot);
                applyEngineSortPosition(state, candidate.startX, candidate.startY);
                if (candidate.rawEvent?.pointerId != null) {
                    try { engineRail.setPointerCapture?.(candidate.rawEvent.pointerId); } catch {}
                }
            };
            engineRail.addEventListener('wheel', (event) => {
                if (engineRail.scrollWidth <= engineRail.clientWidth) return;
                const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
                if (!delta) return;
                engineRail.scrollLeft += delta;
                event.preventDefault();
                event.stopPropagation();
            }, { passive: false });
            const onEnginePointerDown = (event) => {
                if (event.button !== 0 || event.target.closest('[data-desktop-engine-remove],[data-desktop-engine-add],[data-desktop-engine-edit],[data-desktop-engine-restore]')) return;
                if (drag || desktopClockState.engineSortDrag || sortCandidate) return;
                const pointerId = getEnginePointerId(event);
                const engineButton = event.target.closest('[data-desktop-engine]');
                const engineSlot = engineButton?.closest('.desktop-engine-slot');
                if (engineButton && engineRail.contains(engineButton)) {
                    if (!desktopClockState.engineEditMode) {
                        tapCandidate = {
                            pointerId,
                            startX: event.clientX,
                            startY: event.clientY,
                            button: engineButton
                        };
                    }
                }
                if (engineButton && engineSlot && engineRail.contains(engineSlot)) {
                    clearSortCandidate();
                    sortCandidate = {
                        pointerId,
                        startX: event.clientX,
                        startY: event.clientY,
                        button: engineButton,
                        slot: engineSlot,
                        rawEvent: event
                    };
                    desktopClockState.engineSortLongPressTimer = window.setTimeout(() => {
                        startEngineSortDrag(sortCandidate);
                    }, 420);
                }
                if (engineRail.scrollWidth <= engineRail.clientWidth && !sortCandidate) return;
                drag = {
                    pointerId,
                    startX: event.clientX,
                    startScrollLeft: engineRail.scrollLeft,
                    moved: false
                };
                captureEnginePointer(event);
            };
            const onEnginePointerMove = (event) => {
                if (!document.body.contains(engineRail)) return;
                const pointerId = getEnginePointerId(event);
                const sortState = desktopClockState.engineSortDrag;
                if (sortState && sortState.pointerId === pointerId) {
                    const dx = Math.abs(event.clientX - sortState.startX);
                    const dy = Math.abs(event.clientY - sortState.startY);
                    if (dx > 3 || dy > 3) sortState.moved = true;
                    applyEngineSortPosition(sortState, event.clientX, event.clientY);
                    scrollEngineRailDuringSort(event.clientX);
                    moveEnginePlaceholder(event.clientX);
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                if (sortCandidate && sortCandidate.pointerId === pointerId) {
                    if (Math.abs(event.clientX - sortCandidate.startX) > 14 || Math.abs(event.clientY - sortCandidate.startY) > 14) {
                        clearSortCandidate();
                    }
                }
                if (tapCandidate && tapCandidate.pointerId === pointerId) {
                    if (Math.abs(event.clientX - tapCandidate.startX) > 10 || Math.abs(event.clientY - tapCandidate.startY) > 10) {
                        clearTapCandidate();
                    }
                }
                if (!drag || drag.pointerId !== pointerId) return;
                const distance = event.clientX - drag.startX;
                if (Math.abs(distance) > 10 && Math.abs(distance) > Math.abs((event.clientY || 0) - ((sortCandidate?.startY) || event.clientY || 0))) {
                    drag.moved = true;
                    suppressClick = true;
                }
                if (!drag.moved) return;
                engineRail.scrollLeft = drag.startScrollLeft - distance;
                event.preventDefault();
            };
            const finishDrag = (event) => {
                if (!document.body.contains(engineRail)) return;
                const pointerId = getEnginePointerId(event);
                if (desktopClockState.engineSortDrag?.pointerId === pointerId) {
                    finishEngineSortDrag(event, event.type !== 'pointercancel');
                    drag = null;
                    return;
                }
                if (sortCandidate?.pointerId === pointerId) clearSortCandidate();
                if (tapCandidate?.pointerId === pointerId) {
                    const candidate = tapCandidate;
                    clearTapCandidate();
                    releaseEnginePointer(event);
                    const dx = Math.abs((event.clientX || 0) - candidate.startX);
                    const dy = Math.abs((event.clientY || 0) - candidate.startY);
                    if (!desktopClockState.engineEditMode && event.type !== 'pointercancel' && dx <= 10 && dy <= 10) {
                        event.preventDefault?.();
                        event.stopPropagation?.();
                        suppressClick = true;
                        drag = null;
                        selectDesktopSearchEngine(candidate.button?.dataset.desktopEngine || 'local');
                        window.setTimeout(() => {
                            suppressClick = false;
                        }, 0);
                        return;
                    }
                }
                if (!drag || drag.pointerId !== pointerId) return;
                releaseEnginePointer(event);
                drag = null;
                window.setTimeout(() => {
                    suppressClick = false;
                }, 0);
            };
            engineRail.addEventListener('pointerdown', onEnginePointerDown);
            engineRail.addEventListener('mousedown', onEnginePointerDown);
            window.addEventListener('pointermove', onEnginePointerMove, { passive: false });
            window.addEventListener('mousemove', onEnginePointerMove, { passive: false });
            window.addEventListener('pointerup', finishDrag);
            window.addEventListener('pointercancel', finishDrag);
            window.addEventListener('mouseup', finishDrag);
            engineRail.addEventListener('click', (event) => {
                if (!suppressClick && Date.now() >= desktopClockState.suppressEngineClickUntil) return;
                event.preventDefault();
                event.stopPropagation();
                suppressClick = false;
            }, true);
        };
        input.dataset.bound = '1';
        searchWrap?.addEventListener('pointerdown', (event) => event.stopPropagation());
        searchWrap?.addEventListener('click', (event) => event.stopPropagation());
        searchWrap?.addEventListener('dblclick', (event) => {
            event.preventDefault();
            event.stopPropagation();
        });
        const setSearchEditing = (active) => {
            const editing = Boolean(active);
            document.body.classList.toggle('desktop-search-editing', editing);
            searchWrap?.classList.toggle('desktop-search-editing', editing);
        };
        searchWrap?.addEventListener('pointerdown', () => setSearchEditing(true), true);
        searchWrap?.addEventListener('focusin', () => setSearchEditing(true));
        searchWrap?.addEventListener('focusout', () => {
            window.setTimeout(() => {
                if (!searchWrap.contains(document.activeElement)) setSearchEditing(false);
            }, 200);
        });
        input.addEventListener('pointerdown', () => setSearchEditing(true), true);
        input.addEventListener('focus', () => setSearchEditing(true));
        input.addEventListener('blur', () => {
            window.setTimeout(() => {
                if (!container.querySelector('.desktop-search-wrap')?.contains(document.activeElement)) {
                    setSearchEditing(false);
                }
                ZM.hideSearchHistory?.();
            }, 200);
        });
        input.addEventListener('input', () => {
            const els = getElements();
            if (els.searchInput && els.searchInput.value !== input.value) els.searchInput.value = input.value;
            const mobileSearch = document.getElementById('searchInputMobile');
            if (mobileSearch && mobileSearch.value !== input.value) mobileSearch.value = input.value;
            ZM.syncSearchClearButtons?.();
            if (ZM.normalizeText(input.value || '')) ZM.hideSearchHistory?.();
            syncClearButton();
            syncDesktopSearchState();
            cancelDesktopLocalSearch();
            if (!ZM.normalizeText(input.value || '')) {
                runDesktopLocalSearch('');
            }
        });
        input.addEventListener('focus', () => {
            if (!ZM.normalizeText(input.value || '')) ZM.renderSearchHistory?.(input);
        });
        input.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && desktopClockState.engineOpen) {
                closeEngineRail();
                event.stopPropagation();
                return;
            }
            if (event.key === 'Enter') performDesktopSearch(container);
        });
        searchIcon?.addEventListener('click', () => performDesktopSearch(container));
        container.querySelector('[data-desktop-empty-clear]')?.addEventListener('click', () => {
            input.value = '';
            const els = getElements();
            if (els.searchInput) els.searchInput.value = '';
            const mobileSearch = document.getElementById('searchInputMobile');
            if (mobileSearch) mobileSearch.value = '';
            syncDesktopSearchState();
            runDesktopLocalSearch('');
            syncClearButton();
            input.focus();
        });
        clearButton?.addEventListener('click', () => {
            input.value = '';
            const els = getElements();
            if (els.searchInput) els.searchInput.value = '';
            const mobileSearch = document.getElementById('searchInputMobile');
            if (mobileSearch) mobileSearch.value = '';
            syncDesktopSearchState();
            runDesktopLocalSearch('');
            syncClearButton();
            input.focus();
        });
        toggleButton?.addEventListener('click', (event) => {
            event.stopPropagation();
            desktopClockState.engineOpen = !desktopClockState.engineOpen;
            syncEngineRail();
            if (desktopClockState.engineOpen) armEngineOutsideClose();
            else detachEngineOutside();
        });
        engineRail?.addEventListener('click', (event) => {
            const removeButton = event.target.closest('[data-desktop-engine-remove]');
            if (removeButton && engineRail.contains(removeButton)) {
                event.preventDefault();
                event.stopPropagation();
                removeDesktopSearchEngine(removeButton.dataset.desktopEngineRemove || '');
                return;
            }
            const editButton = event.target.closest('[data-desktop-engine-edit]');
            if (editButton && engineRail.contains(editButton)) {
                event.preventDefault();
                event.stopPropagation();
                desktopClockState.engineEditMode = !desktopClockState.engineEditMode;
                refreshDesktopEngineRail();
                return;
            }
            const addButton = event.target.closest('[data-desktop-engine-add]');
            if (addButton && engineRail.contains(addButton)) {
                event.preventDefault();
                event.stopPropagation();
                addDesktopSearchEngine();
                return;
            }
            const button = event.target.closest('[data-desktop-engine]');
            if (!button || !engineRail.contains(button)) return;
            event.preventDefault();
            event.stopPropagation();
            if (desktopClockState.engineEditMode) return;
            selectDesktopSearchEngine(button.dataset.desktopEngine || 'local');
        });
        syncClearButton();
        syncDesktopSearchState();
        syncDesktopSearchEngineState();
        syncEngineRail();
        bindEngineLogoFallbacks();
        bindEngineRailScroll();
        bindDesktopEngineManagementButtons();
    };

    const fitDesktopBoardPages = (container) => {
        const board = container?.querySelector?.('.desktop-board');
        if (!board) return;
        const folders = [...board.querySelectorAll('.desktop-folder')];
        const visibleFolders = folders.filter((folder) => !folder.hidden);
        const firstFolder = visibleFolders[0] || folders[0];
        if (!firstFolder) {
            board.dataset.pagingReady = '1';
            return;
        }

        board.style.removeProperty('height');
        board.style.removeProperty('flex');
        board.dataset.itemsPerPage = '';
        board.dataset.pageCount = '';
        board.dataset.pageRows = '';

        const boardStyle = window.getComputedStyle(board);
        const rowGap = Number.parseFloat(boardStyle.rowGap || boardStyle.gap || '0') || 0;
        const paddingTop = Number.parseFloat(boardStyle.paddingTop || '0') || 0;
        const paddingBottom = Number.parseFloat(boardStyle.paddingBottom || '0') || 0;
        const availableHeight = board.getBoundingClientRect().height;
        const rowHeight = firstFolder.getBoundingClientRect().height;
        if (!availableHeight || !rowHeight) {
            board.dataset.pagingReady = '1';
            return;
        }

        const usableHeight = Math.max(rowHeight, availableHeight - paddingTop - paddingBottom);
        const rowStep = rowHeight + rowGap;
        const boardTop = board.getBoundingClientRect().top;
        const firstTop = firstFolder.getBoundingClientRect().top - boardTop;
        const columns = Math.max(1, (visibleFolders.length ? visibleFolders : folders)
            .filter((folder) => Math.abs((folder.getBoundingClientRect().top - boardTop) - firstTop) <= 2).length);
        const rowsPerPage = Math.max(1, Math.floor((usableHeight + rowGap) / rowStep));
        const pageHeight = Math.floor(rowsPerPage * rowHeight + Math.max(0, rowsPerPage - 1) * rowGap + paddingTop + paddingBottom);
        const itemsPerPage = Math.max(1, columns * rowsPerPage);
        const pageCount = Math.max(1, Math.ceil(folders.length / itemsPerPage));

        board.style.height = `${pageHeight}px`;
        board.style.flex = '0 0 auto';
        board.dataset.itemsPerPage = String(itemsPerPage);
        board.dataset.pageCount = String(pageCount);
        board.dataset.pageRows = String(rowsPerPage);

        desktopClockState.boardPage = Math.max(0, Math.min(pageCount - 1, desktopClockState.boardPage || 0));
        applyDesktopBoardPage(board, desktopClockState.boardPage);
        board.dataset.pagingReady = '1';
    };

    const scheduleDesktopBoardFit = (container) => {
        if (desktopClockState.boardResizeHandler) {
            window.removeEventListener('resize', desktopClockState.boardResizeHandler);
            desktopClockState.boardResizeHandler = null;
        }
        if (desktopClockState.boardFitFrame) {
            cancelAnimationFrame(desktopClockState.boardFitFrame);
            desktopClockState.boardFitFrame = 0;
        }
        if (desktopClockState.boardFitFallbackTimer) {
            window.clearTimeout(desktopClockState.boardFitFallbackTimer);
            desktopClockState.boardFitFallbackTimer = 0;
        }
        const fitToken = desktopClockState.boardFitToken + 1;
        desktopClockState.boardFitToken = fitToken;
        let didFit = false;
        const run = () => {
            if (didFit || fitToken !== desktopClockState.boardFitToken) return;
            didFit = true;
            if (desktopClockState.boardFitFallbackTimer) {
                window.clearTimeout(desktopClockState.boardFitFallbackTimer);
                desktopClockState.boardFitFallbackTimer = 0;
            }
            desktopClockState.boardFitFrame = 0;
            fitDesktopBoardPages(container);
        };
        desktopClockState.boardFitFrame = requestAnimationFrame(() => {
            desktopClockState.boardFitFrame = requestAnimationFrame(run);
        });
        desktopClockState.boardFitFallbackTimer = window.setTimeout(() => {
            const board = container?.querySelector?.('.desktop-board');
            if (board?.dataset.pagingReady !== '1') run();
        }, 160);
        desktopClockState.boardResizeHandler = () => {
            window.clearTimeout(desktopClockState.boardResizeTimer);
            desktopClockState.boardResizeTimer = window.setTimeout(() => fitDesktopBoardPages(container), 80);
        };
        window.addEventListener('resize', desktopClockState.boardResizeHandler, { passive: true });
    };

    const applyDesktopBoardPage = (board, page = 0) => {
        if (!board) return false;
        const folders = [...board.querySelectorAll('.desktop-folder')];
        if (folders.length === 0) return false;
        const itemsPerPage = Math.max(1, Number(board.dataset.itemsPerPage) || folders.length);
        const pageCount = Math.max(1, Number(board.dataset.pageCount) || Math.ceil(folders.length / itemsPerPage));
        const nextPage = Math.max(0, Math.min(pageCount - 1, Number(page) || 0));
        const start = nextPage * itemsPerPage;
        const end = start + itemsPerPage;
        folders.forEach((folder, index) => {
            folder.hidden = index < start || index >= end;
        });
        desktopClockState.boardPage = nextPage;
        return pageCount > 1;
    };

    const scrollDesktopBoardPage = (board, deltaY) => {
        if (!board || !deltaY) return false;
        const pageCount = Math.max(1, Number(board.dataset.pageCount) || 1);
        if (pageCount <= 1) return false;
        const now = Date.now();
        if (now < desktopClockState.boardWheelLockedUntil) return true;
        const nextPage = Math.max(0, Math.min(pageCount - 1, (desktopClockState.boardPage || 0) + (deltaY > 0 ? 1 : -1)));
        applyDesktopBoardPage(board, nextPage);
        desktopClockState.boardWheelLockedUntil = now + 320;
        return true;
    };

    const bindDesktopBoardPaging = (container) => {
        const board = container.querySelector('.desktop-board');
        if (!board) return;
        const onBoardWheel = (event) => {
            if (event.target.closest('.desktop-folder-window-wrap,.desktop-context-menu,.desktop-engine-rail,input,textarea,[contenteditable="true"]')) return;
            if (Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
            if (scrollDesktopBoardPage(board, event.deltaY)) event.preventDefault();
        };
        board.addEventListener('wheel', onBoardWheel, { passive: false });
    };

    const bindDesktopFolders = (container, items) => {
        const shell = container.querySelector('.desktop-mode-shell');
        const board = container.querySelector('.desktop-board');
        const redirectWheelToBoard = (event) => {
            if (!board || (Number(board.dataset.pageCount) || 1) <= 1) return;
            if (event.target.closest('.desktop-board,.desktop-folder-window-wrap,.desktop-context-menu,.desktop-engine-rail,input,textarea,[contenteditable="true"]')) return;
            event.preventDefault();
            scrollDesktopBoardPage(board, event.deltaY);
        };
        bindDesktopBoardPaging(container);
        shell?.addEventListener('wheel', redirectWheelToBoard, { passive: false });
        container.querySelectorAll('[data-desktop-folder]').forEach((button) => {
            button.addEventListener('click', (event) => {
                if (event.target.closest('[data-desktop-preview-open]')) return;
                event.stopPropagation();
                openDesktopFolderOverlay(container, items, button.dataset.desktopFolder || '');
            });
        });
        container.querySelectorAll('[data-desktop-folder-shell]').forEach((folder) => {
            const openFolder = () => {
                openDesktopFolderOverlay(container, items, folder.dataset.desktopFolderShell || '');
            };
            folder.addEventListener('click', (event) => {
                if (event.target.closest('[data-desktop-preview-open],[data-desktop-folder]')) return;
                openFolder();
            });
            folder.addEventListener('keydown', (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                if (event.target.closest('[data-desktop-preview-open],[data-desktop-folder]')) return;
                event.preventDefault();
                openFolder();
            });
        });
        bindDesktopFolderOverlay(container, items);
        const isDesktopEditableTarget = (event) => event.target.closest('input,textarea,[contenteditable="true"]');
        const isDesktopBlankTarget = (event) => !event.target.closest('button,input,a,.desktop-search-wrap,.desktop-engine-rail,.desktop-folder,.desktop-icon,.desktop-folder-window-wrap,.desktop-context-menu');
        const clearDesktopTextSelection = () => {
            const selection = window.getSelection?.();
            if (selection && !selection.isCollapsed) selection.removeAllRanges();
        };
        shell?.addEventListener('selectstart', (event) => {
            if (isDesktopEditableTarget(event)) return;
            event.preventDefault();
        });
        shell?.addEventListener('dragstart', (event) => {
            if (event.target.closest('.desktop-icon,.desktop-folder-preview-open,.desktop-folder-mini,.desktop-folder-stack-icon,img')) {
                event.preventDefault();
            }
        });
        const cancelImmersiveClick = () => {
            if (!desktopClockState.immersiveClickTimer) return;
            window.clearTimeout(desktopClockState.immersiveClickTimer);
            desktopClockState.immersiveClickTimer = 0;
        };
        shell?.addEventListener('click', (event) => {
            if (event.button !== 0) return;
            if (!isDesktopBlankTarget(event)) return;
            if (document.body.classList.contains('desktop-immersive-active')) return;
            cancelImmersiveClick();
            desktopClockState.immersiveClickTimer = window.setTimeout(() => {
                desktopClockState.immersiveClickTimer = 0;
                document.body.classList.add('desktop-immersive-active');
            }, 180);
        });
        shell?.addEventListener('dblclick', (event) => {
            if (!isDesktopEditableTarget(event)) {
                event.preventDefault();
                clearDesktopTextSelection();
            }
            if (!isDesktopBlankTarget(event)) return;
            cancelImmersiveClick();
            if (document.body.classList.contains('desktop-immersive-active')) {
                document.body.classList.remove('desktop-immersive-active');
            }
        });
        shell?.addEventListener('contextmenu', (event) => {
            if (desktopClockState.folderSortMode && event.target.closest('.desktop-folder-window-wrap')) {
                event.preventDefault();
                return;
            }
            const icon = event.target.closest('.desktop-icon[data-id],.desktop-folder-preview-open[data-id]');
            if (icon) {
                event.preventDefault();
                const bookmark = items.find((item) => String(item.id) === String(icon.dataset.id || ''));
                if (bookmark) renderDesktopBookmarkContextMenu(bookmark, event.clientX, event.clientY);
                return;
            }
            if (event.target.closest('input,.desktop-folder-window-wrap')) return;
            event.preventDefault();
            renderDesktopContextMenu(container, event.clientX, event.clientY);
        });
        if (desktopClockState.keyHandler) {
            document.removeEventListener('keydown', desktopClockState.keyHandler);
        }
        desktopClockState.keyHandler = (event) => {
            if (event.key !== 'Escape') return;
            if (desktopClockState.folderSortMode) {
                event.preventDefault();
                exitDesktopFolderSortMode(container);
                return;
            }
            if (desktopClockState.openCategory) {
                closeDesktopFolderOverlay(container, items);
                return;
            }
            document.body.classList.remove('desktop-immersive-active');
        };
        document.addEventListener('keydown', desktopClockState.keyHandler);
    };

    const estimateDesktopInitialItemsPerPage = (total = 0) => {
        const count = Number(total) || 0;
        if (count <= 0 || typeof window === 'undefined') return count;
        const width = Math.max(320, window.innerWidth || 1024);
        const height = Math.max(480, window.innerHeight || 760);
        const isMobile = width <= 639;
        const edgeGap = Math.min(56, Math.max(18, width * 0.04));
        const contentWidth = isMobile ? Math.max(1, width - edgeGap * 2) : Math.min(1240, Math.max(1, width - edgeGap * 2));
        const track = 124;
        const gap = Math.min(22, Math.max(12, width * 0.017));
        const columns = Math.max(1, Math.floor((contentWidth + gap) / (track + gap)));
        const topOffset = document.body.classList.contains('desktop-immersive-active') ? 0 : 56;
        const shellTop = document.body.classList.contains('desktop-immersive-active')
            ? Math.min(82, Math.max(58, height * 0.07))
            : Math.min(60, Math.max(42, height * 0.052));
        const shellBottom = Math.min(34, Math.max(18, height * 0.03));
        const clockBlock = 116;
        const searchBlock = 64;
        const usableHeight = Math.max(136, height - topOffset - shellTop - shellBottom - clockBlock - searchBlock);
        const rows = Math.max(1, Math.floor((usableHeight + 18) / (136 + 18)));
        return Math.min(count, Math.max(1, columns * rows));
    };

    const renderDesktopBoard = (container, items = []) => {
        applyDesktopBackground();
        const query = getElements().searchInput?.value || '';
        const groups = groupDesktopItems(items);
        const activeGroup = groups.find((group) => group.category === desktopClockState.openCategory);
        if (desktopClockState.openCategory && !activeGroup) desktopClockState.openCategory = '';
        const desktopRenderSignature = getDesktopBoardRenderSignature(groups);
        if (
            virtualState.desktopRenderSignature === desktopRenderSignature &&
            container.querySelector('.desktop-mode-shell')
        ) {
            syncDesktopFolderOverlay(container, items);
            ensureDesktopClock();
            return;
        }
        virtualState.desktopRenderSignature = desktopRenderSignature;
        const boardSignature = groups.map((group) => `${group.category}:${group.list.length}`).join('|');
        if (boardSignature !== desktopClockState.boardSignature) {
            desktopClockState.boardSignature = boardSignature;
            desktopClockState.boardPage = 0;
        }
        const initialItemsPerPage = estimateDesktopInitialItemsPerPage(groups.length);
        const initialStart = Math.max(0, (desktopClockState.boardPage || 0) * initialItemsPerPage);
        const initialEnd = initialStart + initialItemsPerPage;
        const folderHtml = groups
            .map((group, index) => renderDesktopFolder(group, index, index >= initialStart && index < initialEnd))
            .join('');
        const overlayHtml = renderDesktopFolderOverlay(activeGroup);
        const selectedEngine = getDesktopSearchEngine();
        const enginesHtml = renderDesktopEngineRail(selectedEngine);
        const engineToggleHtml = renderDesktopEngineToggle(selectedEngine);
        const engineRailOpenClass = desktopClockState.engineOpen ? ' open' : '';
        const clearHidden = query ? '' : ' hidden';

        container.innerHTML = `
            <div class="desktop-mode-shell">
                <div class="desktop-mode-content">
                    <div class="desktop-clock" aria-live="off">
                        <div id="desktopClockTime" class="desktop-clock-time">--:--:--</div>
                        <div id="desktopClockDate" class="desktop-clock-date">--</div>
                    </div>
                    <div class="desktop-search-wrap">
                        <div class="desktop-search">
                            ${engineToggleHtml}
                            <div class="desktop-search-history-wrap">
                            <input id="desktopSearchInput" type="text" value="${ZM.escapeHtml(query)}" placeholder="输入并搜索..." autocomplete="off" aria-label="搜索">
                            </div>
                            <button type="button" class="desktop-search-clear" data-desktop-search-clear aria-label="清空搜索"${clearHidden}><i class="fas fa-times"></i></button>
                            <button type="button" class="desktop-search-submit" data-desktop-search-submit aria-label="搜索"><i class="fas fa-search desktop-search-icon"></i></button>
                        </div>
                        <div class="desktop-engine-rail${engineRailOpenClass}" data-desktop-engine-rail aria-label="搜索引擎">${enginesHtml}</div>
                    </div>
                    ${items.length ? `<div class="desktop-board" data-paging-ready="0">${folderHtml}</div>` : renderDesktopEmptyState(query)}
                </div>
                ${overlayHtml}
            </div>`;
        ensureDesktopClock();
        bindDesktopSearch(container);
        bindDesktopFolders(container, items);
        scheduleDesktopBoardFit(container);
    };
    // ┢�┢�┢� 主渲染函�?┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�

    const render = () => {
        ensureVirtualListeners();
        const els = getElements();
        const filtered = ZM.filter.getSortedFiltered();
        const query = ZM.normalizeText(els.searchInput?.value || '');
        const view = getCurrentView();
        const hasViewFilters = view !== 'desktop' && (
            getState().currentCategory !== '全部' ||
            getState().selectedTags.size > 0 ||
            getState().currentDomain ||
            getState().currentStatus
        );
        const hasActiveFilters = query || hasViewFilters;
        const sourceLength = (ZM.getActiveBookmarkSource?.() || getState().bookmarks).length;
        const isEmpty = filtered.length === 0 && sourceLength === 0 && !hasActiveFilters;
        const isFiltered = filtered.length === 0 && (sourceLength > 0 || hasActiveFilters);
        const activeEl = view === 'list' ? els.list : view === 'desktop' ? els.desktop : els.grid;
        const inactiveEls = [els.grid, els.list, els.desktop].filter((el) => el && el !== activeEl);
        const signature = getRenderSignature(view);
        const itemsSignature = getItemsSignature(filtered);
        const shouldResetScroll = virtualState.signature && virtualState.signature !== signature;
        const shouldResetMeasurements = virtualState.signature !== signature || virtualState.itemsSignature !== itemsSignature;
        virtualState.signature = signature;
        virtualState.itemsSignature = itemsSignature;

        if (shouldResetScroll) {
            if (activeEl && usesInternalScroll(activeEl)) activeEl.scrollTop = 0;
            if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'auto' });
        }

        els.empty.classList.toggle('hidden', !isEmpty);

        inactiveEls.forEach((el) => { el.innerHTML = ''; });
        virtualState.items = filtered;
        virtualState.view = view;
        if (shouldResetMeasurements) resetMeasurements();
        virtualState.start = -1;
        virtualState.end = -1;
        virtualState.top = -1;
        virtualState.bottom = -1;
        virtualState.renderKey = '';
        if (shouldResetMeasurements) virtualState.mobileRenderedCount = 0;

        if (isEmpty) {
            if (activeEl) activeEl.innerHTML = '';
            return;
        }

        if (isFiltered) {
            if (activeEl) {
                if (view === 'desktop') renderDesktopBoard(activeEl, []);
                else activeEl.innerHTML = view === 'grid'
                    ? `<div class="col-span-full text-center py-16 opacity-40 text-sm">没有符合条件的书签</div>`
                    : `<div class="text-center py-16 opacity-40 text-sm">没有符合条件的书签</div>`;
            }
            return;
        }

        if (view === 'desktop') {
            renderDesktopBoard(activeEl, filtered);
            return;
        }

        renderVirtualWindow();
    };

    // ┢�┢�┢� 导出 ┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�

    ZM.render = {
        render,
        renderCard,
        renderListRow,
        renderDesktopBoard,
        desktopBackgrounds: DESKTOP_BACKGROUNDS,
        setDesktopBackgroundLibrary,
        getDesktopBackgroundItems,
        getDesktopBackground,
        applyDesktopBackground,
        cycleDesktopBackground,
        flushCoverFill,
        scheduleCoverFill,
        fetchCoverForNewBookmark,
        handleCoverHover,
        renderVirtualWindow,
    };

})(window.ZM);
