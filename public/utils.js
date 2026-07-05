/**
 * utils.js — ZenMark 工具函数模块
 * 包含：HTML 转义、URL 处理、相对时间、Toast、Confirm 弹窗等
 */

// 命名空间初始化
window.ZM = window.ZM || {};

window.ZM = window.ZM || {};

(function (ZM) {
    'use strict';

    // ─── HTML 安全转义 ───────────────────────────────────────────────────────

    const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => {
        const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
        return map[char] || char;
    });

    const escapeHtmlContent = (value) => {
        const escaped = escapeHtml(value);
        return escaped.replace(/\n+/g, '<br>').replace(/ {2,}/g, ' ');
    };

    // ─── URL 工具 ───────────────────────────────────────────────────────────

    const isSafeUrl = (url) => {
        try {
            const parsed = new URL(url);
            return ['http:', 'https:'].includes(parsed.protocol);
        } catch {
            return false;
        }
    };

    const normalizeText = (value) => String(value ?? '').trim();
    const toLower = (value) => normalizeText(value).toLowerCase();

    const uniqueStrings = (value) => {
        const list = Array.isArray(value) ? value : [];
        return [...new Set(list.map((item) => normalizeText(item)).filter(Boolean))];
    };

    const autoFixUrl = (value) => {
        const text = normalizeText(value);
        if (!text) return text;
        if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return text;
        return 'https://' + text;
    };

    const normalizeUrl = (value) => {
        const text = normalizeText(value);
        if (!text) return '';
        try {
            const url = new URL(text);
            if (!['http:', 'https:'].includes(url.protocol)) return '';
            return url.href;
        } catch {
            return '';
        }
    };

    const getHostname = (value) => {
        const safeUrl = normalizeUrl(value);
        if (safeUrl) {
            try { return new URL(safeUrl).hostname; } catch { return safeUrl; }
        }
        const raw = normalizeText(value);
        return raw.length > 30 ? `${raw.slice(0, 30)}...` : raw;
    };

    const getFavicon = (value) => {
        const safeUrl = normalizeUrl(value);
        if (!safeUrl) return '';
        try {
            const hostname = new URL(safeUrl).hostname;
            return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=32`;
        } catch { return ''; }
    };

    // ─── 相对时间 ────────────────────────────────────────────────────────────

    const relativeTime = (dateStr) => {
        if (!dateStr) return '';
        const now = Date.now();
        const then = new Date(dateStr).getTime();
        if (isNaN(then)) return '';
        const diff = now - then;
        const sec = Math.floor(diff / 1000);
        if (sec < 60) return '刚刚';
        const min = Math.floor(sec / 60);
        if (min < 60) return min + '分钟前';
        const hr = Math.floor(min / 60);
        if (hr < 24) return hr + '小时前';
        const day = Math.floor(hr / 24);
        if (day < 30) return day + '天前';
        const mon = Math.floor(day / 30);
        if (mon < 12) return mon + '个月前';
        return Math.floor(mon / 12) + '年前';
    };

    // ─── 书签数据规范化 ───────────────────────────────────────────────────────

    const normalizeBookmark = (item = {}) => {
        const status = normalizeText(item.status);
        const ogImageRaw = normalizeText(item.ogImage);
        let ogImage = '';
        if (ogImageRaw) {
            if (ogImageRaw.startsWith('data:') || ogImageRaw.startsWith('http') || ogImageRaw.startsWith('/')) {
                ogImage = ogImageRaw;
            } else {
                ogImage = normalizeUrl(ogImageRaw);
            }
        }
        return {
            id: normalizeText(item.id),
            url: normalizeText(item.url),
            safeUrl: normalizeUrl(item.url),
            title: normalizeText(item.title) || '未命名',
            description: normalizeText(item.description),
            category: normalizeText(item.category) || '未分类',
            tags: uniqueStrings(item.tags),
            ogImage: ogImage,
            ogImageThumb: normalizeText(item.ogImageThumb),
            ogImageFull: normalizeText(item.ogImageFull) || ogImage,
            coverQuality: ['ok', 'low', 'unknown'].includes(normalizeText(item.coverQuality))
                ? normalizeText(item.coverQuality)
                : 'unknown',
            coverQualityReason: normalizeText(item.coverQualityReason),
            siteName: normalizeText(item.siteName),
            publishDate: normalizeText(item.publishDate),
            createdAt: normalizeText(item.createdAt),
            status: ['active', 'dead', 'unknown'].includes(status) ? status : 'unknown',
            lastChecked: normalizeText(item.lastChecked),
            manualOrder: Number.isFinite(Number(item.manualOrder)) ? Number(item.manualOrder) : null,
            read: typeof item.read === 'boolean' ? item.read : false,
            starred: typeof item.starred === 'boolean' ? item.starred : false,
            archived: typeof item.archived === 'boolean' ? item.archived : false,
            favicon: normalizeText(item.favicon),
            fetchStatus: ['success', 'partial', 'blocked', 'failed', 'unknown'].includes(normalizeText(item.fetchStatus))
                ? normalizeText(item.fetchStatus)
                : 'unknown',
            fetchError: normalizeText(item.fetchError),
            confidence: ['high', 'medium', 'low'].includes(normalizeText(item.confidence))
                ? normalizeText(item.confidence)
                : 'medium',
            needsReview: item.needsReview === true,
            aiStatus: normalizeText(item.aiStatus),
            aiProvider: normalizeText(item.aiProvider),
            aiError: normalizeText(item.aiError),
            aiTaskId: normalizeText(item.aiTaskId),
            aiUpdatedAt: normalizeText(item.aiUpdatedAt),
            createdBy: normalizeText(item.createdBy),
            ownerMemberId: normalizeText(item.ownerMemberId),
            ownedByMe: item.ownedByMe === true,
            canEdit: item.canEdit !== false,
            canDelete: item.canDelete !== false,
            canManage: item.canManage !== false
        };
    };

    // ─── 搜索历史 ────────────────────────────────────────────────────────────

    const SEARCH_HISTORY_KEY = 'zenmark-search-history';
    const MAX_SEARCH_HISTORY = 10;

    const getSearchHistory = () => {
        try { return JSON.parse(localStorage.getItem(SEARCH_HISTORY_KEY) || '[]'); } catch { return []; }
    };
    const addSearchHistory = (query) => {
        const text = normalizeText(query);
        if (!text || text.length < 2) return;
        let history = getSearchHistory().filter(h => h !== text);
        history.unshift(text);
        if (history.length > MAX_SEARCH_HISTORY) history = history.slice(0, MAX_SEARCH_HISTORY);
        localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(history));
    };
    const clearSearchHistory = () => {
        localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify([]));
    };

    // ─── Toast 通知 ───────────────────────────────────────────────────────────

    const TOAST_DURATION = 3000;
    const OPERATION_LOG_KEY = 'zenmark-operation-log';
    const MAX_OPERATION_LOG = 30;

    const showToast = (message, type = 'success') => {
        const toastType = ['success', 'error', 'warning', 'info'].includes(type) ? type : 'info';
        const icons = {
            success: 'fa-check',
            error: 'fa-xmark',
            warning: 'fa-triangle-exclamation',
            info: 'fa-heartbeat'
        };
        const unifiedToast = document.createElement('div');
        unifiedToast.className = `app-toast app-toast-${toastType}`;
        unifiedToast.setAttribute('role', toastType === 'error' ? 'alert' : 'status');
        unifiedToast.setAttribute('aria-live', toastType === 'error' ? 'assertive' : 'polite');
        unifiedToast.innerHTML = `
            <span class="app-toast-icon"><i class="fas ${icons[toastType]}"></i></span>
            <span class="app-toast-message">${escapeHtml(normalizeText(message) || '操作完成')}</span>
        `;
        document.body.appendChild(unifiedToast);
        requestAnimationFrame(() => unifiedToast.classList.add('is-visible'));
        setTimeout(() => {
            unifiedToast.classList.remove('is-visible');
            setTimeout(() => unifiedToast.remove(), 300);
        }, TOAST_DURATION);
        return;
        const toast = document.createElement('div');
        const colors = type === 'success' ? 'bg-emerald-500' : type === 'error' ? 'bg-red-500' : type === 'warning' ? 'bg-amber-500' : 'bg-blue-500';
        toast.className = `fixed top-6 left-1/2 -translate-x-1/2 z-[80] ${colors} text-white px-6 py-3 rounded-xl text-sm font-medium shadow-lg transition-all duration-300 opacity-0 -translate-y-2`;
        toast.textContent = normalizeText(message) || '操作完成';
        document.body.appendChild(toast);
        requestAnimationFrame(() => {
            toast.style.opacity = '1';
            toast.style.transform = 'translateX(-50%) translateY(0)';
        });
        setTimeout(() => {
            toast.style.opacity = '0';
            toast.style.transform = 'translateX(-50%) translateY(-4px)';
            setTimeout(() => toast.remove(), 300);
        }, TOAST_DURATION);
    };

    // ─── 操作日志与焦点回退 ─────────────────────────────────────────────────

    const getOperationLog = () => {
        try {
            const list = JSON.parse(localStorage.getItem(OPERATION_LOG_KEY) || '[]');
            return Array.isArray(list) ? list : [];
        } catch {
            return [];
        }
    };

    const recordOperation = (title, detail = {}) => {
        const entry = {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            title: normalizeText(title) || '操作完成',
            detail,
            createdAt: new Date().toISOString()
        };
        const next = [entry, ...getOperationLog()].slice(0, MAX_OPERATION_LOG);
        localStorage.setItem(OPERATION_LOG_KEY, JSON.stringify(next));
        return entry;
    };

    const focusableSelector = [
        'button:not([disabled])',
        'input:not([disabled])',
        'textarea:not([disabled])',
        'select:not([disabled])',
        'a[href]',
        '[tabindex]:not([tabindex="-1"])'
    ].join(',');

    const attachDialogFocusReturn = (overlay, preferredSelector = '') => {
        if (!overlay || overlay.dataset.focusReturnAttached === '1') return;
        overlay.dataset.focusReturnAttached = '1';
        const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const originalRemove = overlay.remove.bind(overlay);
        overlay.remove = () => {
            originalRemove();
            if (previous && previous.isConnected && !previous.closest('[data-dialog]')) {
                requestAnimationFrame(() => previous.focus({ preventScroll: true }));
            }
        };
        requestAnimationFrame(() => {
            const target = preferredSelector
                ? overlay.querySelector(preferredSelector)
                : overlay.querySelector('[autofocus], input, textarea, select, [data-role="confirm"], button');
            if (target instanceof HTMLElement) target.focus({ preventScroll: true });
        });
    };

    // ─── Confirm 弹窗（替代 window.confirm）──────────────────────────────────

    const showConfirm = (message) => {
        return new Promise((resolve) => {
            const existing = document.querySelector('[data-dialog="confirm"]');
            if (existing) existing.remove();

            const overlay = document.createElement('div');
            overlay.dataset.dialog = 'confirm';
            overlay.className = 'fixed inset-0 bg-black/50 backdrop-blur-sm z-[90] flex items-center justify-center p-4';

            overlay.innerHTML = `
                <div class="modal-box w-full max-w-sm rounded-2xl p-6 text-center">
                    <div class="w-12 h-12 mx-auto mb-4 rounded-full bg-amber-100 dark:bg-amber-900/30 flex items-center justify-center">
                        <i class="fas fa-exclamation-triangle text-amber-500 text-lg"></i>
                    </div>
                    <p class="text-base font-medium mb-6 whitespace-pre-line">${escapeHtml(message)}</p>
                    <div class="flex gap-3">
                        <button class="confirm-cancel flex-1 py-2.5 rounded-xl font-medium bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors">
                            取消
                        </button>
                        <button class="confirm-ok flex-1 py-2.5 rounded-xl font-medium bg-red-500 text-white hover:bg-red-600 transition-colors">
                            确认
                        </button>
                    </div>
                </div>
            `;

            document.body.appendChild(overlay);
            attachDialogFocusReturn(overlay, '.confirm-cancel');

            const closeDialog = (result) => {
                overlay.remove();
                resolve(result);
            };

            overlay.querySelector('.confirm-cancel').addEventListener('click', () => closeDialog(false));
            overlay.querySelector('.confirm-ok').addEventListener('click', () => closeDialog(true));
            overlay.addEventListener('click', (e) => { if (e.target === overlay) closeDialog(false); });
        });
    };

    // ─── 外链跳转确认弹窗 ─────────────────────────────────────────────────────

    const SKIP_JUMP_CONFIRM_KEY = 'zenmark-skip-jump-confirm';

    const showJumpConfirm = (url, title) => {
        if (localStorage.getItem(SKIP_JUMP_CONFIRM_KEY) === '1') {
            window.open(url, '_blank', 'noopener,noreferrer');
            return;
        }
        const overlay = document.createElement('div');
        overlay.dataset.dialog = 'jump-confirm';
        overlay.className = 'fixed inset-0 bg-black/50 backdrop-blur-sm z-[90] flex items-center justify-center p-4';
        const hostname = (() => { try { return new URL(url).hostname; } catch { return url; } })();
        overlay.innerHTML = `
            <div class="modal-box jump-confirm-box w-full max-w-sm rounded-2xl p-6 text-center">
                <div class="mb-3"><i class="fas fa-arrow-up-right-from-square text-2xl" style="color:var(--accent)"></i></div>
                <h3 class="text-base font-semibold mb-1">即将跳转到外部网站</h3>
                <p class="card-desc text-sm mb-1 truncate">${escapeHtml(title || '该书签')}</p>
                <p class="jump-confirm-host text-xs mb-5 break-all">${escapeHtml(hostname)}</p>
                <div class="flex gap-3 mb-3">
                    <button type="button" data-role="cancel" class="secondary-btn flex-1 py-2 rounded-xl text-sm font-medium transition-colors">取消</button>
                    <button type="button" data-role="confirm" class="primary-btn flex-1 py-2 rounded-xl text-sm font-medium transition-colors">确认跳转</button>
                </div>
                <label class="flex items-center justify-center gap-2 text-xs opacity-40 cursor-pointer select-none">
                    <input type="checkbox" id="skipJumpConfirm" class="select-checkbox"> 不再提醒
                </label>
            </div>`;
        document.body.appendChild(overlay);
        attachDialogFocusReturn(overlay, '[data-role="confirm"]');
        overlay.querySelector('[data-role="cancel"]')?.addEventListener('click', () => overlay.remove());
        overlay.querySelector('[data-role="confirm"]')?.addEventListener('click', () => {
            const skip = overlay.querySelector('#skipJumpConfirm');
            if (skip?.checked) localStorage.setItem(SKIP_JUMP_CONFIRM_KEY, '1');
            overlay.remove();
            window.open(url, '_blank', 'noopener,noreferrer');
        });
        overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    };

    // ─── 导出 ────────────────────────────────────────────────────────────────

    Object.assign(ZM, {
        escapeHtml,
        escapeHtmlContent,
        isSafeUrl,
        normalizeText,
        toLower,
        uniqueStrings,
        autoFixUrl,
        normalizeUrl,
        getHostname,
        getFavicon,
        relativeTime,
        normalizeBookmark,
        getSearchHistory,
        addSearchHistory,
        clearSearchHistory,
        showToast,
        showConfirm,
        showJumpConfirm,
        getOperationLog,
        recordOperation,
        attachDialogFocusReturn,
        SKIP_JUMP_CONFIRM_KEY,
    });

})(window.ZM);
