/**
 * api.js — ZenMark API 调用封装模块
 * 所有后端 fetch 请求统一在此处理
 */

window.ZM = window.ZM || {};

(function (ZM) {
    'use strict';

    // ─── 通用 JSON 请求 ───────────────────────────────────────────────────────

    const ACCESS_TOKEN_KEY = 'zenmark-access-token';
    const FAMILY_SESSION_KEY = 'zenmark-family-session';

    const getAccessToken = () => {
        try { return localStorage.getItem(ACCESS_TOKEN_KEY) || ''; } catch { return ''; }
    };

    const setAccessToken = (token) => {
        try {
            const value = String(token || '').trim();
            if (value) localStorage.setItem(ACCESS_TOKEN_KEY, value);
            else localStorage.removeItem(ACCESS_TOKEN_KEY);
        } catch {}
    };

    const getFamilySessionToken = () => {
        try { return localStorage.getItem(FAMILY_SESSION_KEY) || ''; } catch { return ''; }
    };

    const setFamilySessionToken = (token) => {
        try {
            const value = String(token || '').trim();
            if (value) localStorage.setItem(FAMILY_SESSION_KEY, value);
            else localStorage.removeItem(FAMILY_SESSION_KEY);
        } catch {}
    };

    const shouldPromptForAccessToken = (data) => {
        const message = String(data?.error || data?.message || '').toLowerCase();
        return message.includes('access token') ||
            message.includes('zenmark_access_token') ||
            message.includes('访问令牌');
    };

    const requestJson = async (url, options = {}) => {
        const { __retriedAuth, ...fetchOptions } = options;
        const headers = new Headers(fetchOptions.headers || {});
        const token = getAccessToken();
        if (token && !headers.has('Authorization')) {
            headers.set('Authorization', `Bearer ${token}`);
        }
        const familySession = getFamilySessionToken();
        if (familySession && !headers.has('X-ZenMark-Session')) {
            headers.set('X-ZenMark-Session', familySession);
        }
        const res = await fetch(url, { ...fetchOptions, headers });
        let data = null;
        if (res.status !== 204) {
            const contentType = res.headers.get('content-type') || '';
            try {
                if (contentType.includes('application/json')) {
                    data = await res.json();
                } else {
                    const text = await res.text();
                    data = text ? { message: text } : null;
                }
            } catch { data = null; }
        }
        if (!res.ok) {
            if (res.status === 401 && !__retriedAuth && shouldPromptForAccessToken(data)) {
                const nextToken = window.prompt?.('请输入 ZenMark 访问令牌');
                if (nextToken) {
                    setAccessToken(nextToken);
                    return requestJson(url, { ...options, __retriedAuth: true });
                }
            }
            const error = new Error(data?.error || data?.message || `请求失败（${res.status}）`);
            error.status = res.status;
            error.data = data;
            throw error;
        }
        return data;
    };

    // ─── 书签 CRUD ────────────────────────────────────────────────────────────

    const fetchBookmarkList = (params = {}) => {
        const query = new URLSearchParams();
        if (params.limit !== undefined) query.set('limit', params.limit);
        if (params.cursor !== undefined && params.cursor !== null) query.set('cursor', params.cursor);
        if (params.page !== undefined) query.set('page', params.page);
        if (params.ids !== undefined && params.ids !== null) {
            query.set('ids', Array.isArray(params.ids) ? params.ids.join(',') : params.ids);
        }
        ['q', 'search', 'category', 'tag', 'tags', 'domain', 'status', 'sort', 'read', 'starred', 'archived', 'needsReview', 'review', 'coverQuality', 'aiStatus', 'ai']
            .forEach((key) => {
                if (params[key] !== undefined && params[key] !== null && params[key] !== '') {
                    query.set(key, params[key]);
                }
            });
        const suffix = query.toString();
        return requestJson(`/api/bookmarks${suffix ? `?${suffix}` : ''}`);
    };

    const createBookmark = (payload) => requestJson('/api/bookmarks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });

    const updateBookmark = (id, fields) => requestJson(`/api/bookmarks/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fields)
    });

    const reorderBookmarks = (category, ids) => requestJson('/api/bookmarks/reorder', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category, ids })
    });

    const getBookmarkFacets = () => requestJson('/api/bookmarks/facets');

    const deleteBookmark = (id) => requestJson(`/api/bookmarks/${encodeURIComponent(id)}`, { method: 'DELETE' });

    // ─── 批量操作 ─────────────────────────────────────────────────────────────

    const batchDelete = (ids, action = 'delete', update = undefined) => requestJson('/api/bookmarks/batch-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, action, ...(update ? { update } : {}) })
    });

    const deleteDeadLinks = () => requestJson('/api/bookmarks/dead-links', { method: 'DELETE' });

    const getDuplicateLinks = () => requestJson('/api/bookmarks/duplicates');
    const getBookmarkHealth = () => requestJson('/api/bookmarks/health');

    // ─── AI / 封面 ────────────────────────────────────────────────────────────

    const extractUrl = (url, signal) => requestJson('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
        ...(signal ? { signal } : {})
    });

    const fetchCover = (id, url, force = false) => requestJson('/api/fetch-cover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, url, ...(force ? { force: true } : {}) })
    });

    const uploadCover = (id, file) => {
        const formData = new FormData();
        formData.append('id', id);
        formData.append('cover', file);
        return requestJson('/api/fetch-cover/upload', {
            method: 'POST',
            body: formData
        });
    };

    const loadImageForIcon = (file) => new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = () => reject(new Error('无法读取图标图片'));
            image.src = String(reader.result || '');
        };
        reader.onerror = () => reject(new Error('无法读取图标图片'));
        reader.readAsDataURL(file);
    });

    const canvasToDataUrl = (canvas, type, quality) => {
        try { return canvas.toDataURL(type, quality); }
        catch { return canvas.toDataURL('image/png'); }
    };

    const compressIconInBrowser = async (file) => {
        const image = await loadImageForIcon(file);
        const sizes = [64, 48, 32, 24, 16];
        const qualities = [0.82, 0.7, 0.55, 0.42];
        let best = '';
        for (const size of sizes) {
            const canvas = document.createElement('canvas');
            canvas.width = size;
            canvas.height = size;
            const ctx = canvas.getContext('2d');
            if (!ctx) continue;
            ctx.clearRect(0, 0, size, size);
            const scale = Math.min(size / image.naturalWidth, size / image.naturalHeight);
            const width = image.naturalWidth * scale;
            const height = image.naturalHeight * scale;
            const x = (size - width) / 2;
            const y = (size - height) / 2;
            ctx.drawImage(image, x, y, width, height);
            for (const quality of qualities) {
                const webp = canvasToDataUrl(canvas, 'image/webp', quality);
                if (webp && (!best || webp.length < best.length)) best = webp;
                if (webp.length <= 1900) return webp;
            }
        }
        if (best && best.length <= 2040) return best;
        throw new Error('图标图片过于复杂，请换一张更简洁的图片');
    };

    const uploadIcon = async (id, file) => {
        const formData = new FormData();
        formData.append('id', id);
        formData.append('icon', file);
        try {
            return await requestJson('/api/fetch-cover/upload-icon', {
                method: 'POST',
                body: formData
            });
        } catch (error) {
            if (error.status !== 404) throw error;
            const favicon = await compressIconInBrowser(file);
            const bookmark = await updateBookmark(id, { favicon });
            return {
                success: true,
                bookmark,
                favicon,
                iconVersion: Date.parse(bookmark.updatedAt) || Date.now(),
                clientFallback: true
            };
        }
    };

    const getBackgrounds = () => requestJson('/api/backgrounds');

    const uploadBackground = (file) => {
        const formData = new FormData();
        formData.append('background', file);
        return requestJson('/api/backgrounds/upload', {
            method: 'POST',
            body: formData
        });
    };

    const setActiveBackground = (id) => requestJson('/api/backgrounds/active', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
    });

    const deleteBackground = (id) => requestJson('/api/backgrounds/' + encodeURIComponent(id), { method: 'DELETE' });

    const batchRefreshCovers = (ids, force = true) => requestJson('/api/fetch-cover/queue/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, force })
    });

    const enqueueAiRecognition = (ids, force = true) => requestJson('/api/ai/queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: Array.isArray(ids) ? ids : [ids], force })
    });

    const queueFailedFetchAi = (limit = 100) => requestJson('/api/ai/queue/failed-fetch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit })
    });

    const getAiQueueStatus = () => requestJson('/api/ai/queue');

    const resumeAiQueue = () => requestJson('/api/ai/queue/resume', {
        method: 'POST'
    });

    const pauseAiQueue = () => requestJson('/api/ai/queue/pause', {
        method: 'POST'
    });

    const retryAiTask = (taskId) => requestJson(`/api/ai/queue/${encodeURIComponent(taskId)}/retry`, {
        method: 'POST'
    });

    const getTasks = (params = {}) => {
        const query = new URLSearchParams();
        if (params.type) query.set('type', params.type);
        if (params.state) query.set('state', params.state);
        if (params.limit) query.set('limit', params.limit);
        const suffix = query.toString();
        return requestJson(`/api/tasks${suffix ? `?${suffix}` : ''}`);
    };

    const rememberFamilySession = (result) => {
        if (result?.sessionToken) setFamilySessionToken(result.sessionToken);
        return result;
    };

    const getAuthStatus = () => requestJson('/api/auth/status');

    const getAccountStatus = () => requestJson('/api/account/status');

    const requestFamilyEmailCode = (payload) => requestJson('/api/account/email-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {})
    });

    const setupFamilyAccount = (payload) => requestJson('/api/account/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {})
    }).then(rememberFamilySession);

    const loginFamilyAccount = (payload) => requestJson('/api/account/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {})
    }).then(rememberFamilySession);

    const logoutFamilyAccount = () => requestJson('/api/account/logout', {
        method: 'POST'
    }).then((result) => {
        setFamilySessionToken('');
        return result;
    });

    const getFamilyMembers = () => requestJson('/api/account/members');

    const updateFamilyMember = (id, payload) => requestJson(`/api/account/members/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {})
    });

    const removeFamilyMember = (id) => requestJson(`/api/account/members/${encodeURIComponent(id)}`, {
        method: 'DELETE'
    });

    const transferFamilyOwner = (id) => requestJson(`/api/account/members/${encodeURIComponent(id)}/transfer-owner`, {
        method: 'POST'
    });

    const updateFamilyProfile = (payload) => requestJson('/api/account/family', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {})
    });

    const uploadFamilyIcon = (file) => {
        const formData = new FormData();
        formData.append('icon', file);
        return requestJson('/api/account/family/icon', {
            method: 'POST',
            body: formData
        });
    };

    const getFamilyInvites = () => requestJson('/api/account/invites');

    const createFamilyInvite = (payload = {}) => requestJson('/api/account/invites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });

    const revokeFamilyInvite = async (id) => {
        const encodedId = encodeURIComponent(id);
        try {
            return await requestJson(`/api/account/invites/${encodedId}`, {
                method: 'DELETE'
            });
        } catch (error) {
            if (error.status !== 404) throw error;
            return requestJson('/api/account/invites/revoke', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id })
            });
        }
    };

    const joinFamilyAccount = (payload) => requestJson('/api/account/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {})
    }).then(rememberFamilySession);

    // ─── 工具性 API ────────────────────────────────────────────────────────────

    // checkLinks 已改为 SSE，不再是 JSON 请求，保留此函数供兼容但不推荐直接使用
    const checkLinks = () => requestJson('/api/check-links');

    // 检测单条书签链接状态
    const checkSingleLink = (id) => requestJson(`/api/check-links/${encodeURIComponent(id)}`, { method: 'POST' });

    const importBookmarks = (formData) => requestJson('/api/import', { method: 'POST', body: formData });

    const loadSampleData = () => requestJson('/api/sample-data', { method: 'POST' });

    // ─── 标签同义词 ────────────────────────────────────────────────────────────

    const getSynonyms = () => requestJson('/api/synonyms');

    const addSynonym = (tag, standard) => requestJson('/api/synonyms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tag, standard })
    });

    const deleteSynonym = (tag) => requestJson(`/api/synonyms/${encodeURIComponent(tag)}`, { method: 'DELETE' });

    const applySynonyms = () => requestJson('/api/synonyms/apply', { method: 'POST' });

    // ─── 白名单 ────────────────────────────────────────────────────────────────

    const getWhitelist = () => requestJson('/api/whitelist');

    const addToWhitelist = (domain) => requestJson('/api/whitelist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain })
    });

    const removeFromWhitelist = (domain) => requestJson(`/api/whitelist/${encodeURIComponent(domain)}`, { method: 'DELETE' });

    // ─── 导出 ─────────────────────────────────────────────────────────────────

    ZM.api = {
        requestJson,
        getAccessToken,
        setAccessToken,
        getFamilySessionToken,
        setFamilySessionToken,
        getAuthStatus,
        getAccountStatus,
        requestFamilyEmailCode,
        setupFamilyAccount,
        loginFamilyAccount,
        logoutFamilyAccount,
        getFamilyMembers,
        updateFamilyMember,
        removeFamilyMember,
        transferFamilyOwner,
        updateFamilyProfile,
        uploadFamilyIcon,
        getFamilyInvites,
        createFamilyInvite,
        revokeFamilyInvite,
        joinFamilyAccount,
        fetchBookmarkList,
        getBookmarkFacets,
        createBookmark,
        updateBookmark,
        reorderBookmarks,
        deleteBookmark,
        batchDelete,
        deleteDeadLinks,
        getDuplicateLinks,
        getBookmarkHealth,
        extractUrl,
        fetchCover,
        uploadCover,
        uploadIcon,
        getBackgrounds,
        uploadBackground,
        setActiveBackground,
        deleteBackground,
        batchRefreshCovers,
        enqueueAiRecognition,
        queueFailedFetchAi,
        getAiQueueStatus,
        resumeAiQueue,
        pauseAiQueue,
        retryAiTask,
        getTasks,
        checkLinks,
        checkSingleLink,
        importBookmarks,
        loadSampleData,
        getSynonyms,
        addSynonym,
        deleteSynonym,
        applySynonyms,
        getWhitelist,
        addToWhitelist,
        removeFromWhitelist,
    };

})(window.ZM);
