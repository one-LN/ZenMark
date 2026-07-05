// ─── 书签 CRUD 路由 ───────────────────────────────────────────────────────
const express = require('express');
const router = express.Router();
const { readBookmarks, writeBookmarks, withWriteLock } = require('../utils/data');
const { sanitize, generateId, isValidUrl, sanitizeTags } = require('../utils/helpers');
const { normalizeUrl, findDuplicate, indexAdd, indexRemove, buildUrlIndex } = require('../utils/url');
const { guessCategory, normalizeCategory, normalizeTags } = require('../utils/synonyms');
const { enqueueCoverJobs } = require('../services/cover-queue');
const { enqueueAiRecognition } = require('../services/ai-queue');
const {
    cleanVisibleText,
    cleanBookmarkLike,
    fallbackTitleFromUrl,
    getQualityPatch
} = require('../utils/content-quality');
const { getPublicAccessStatus } = require('../utils/access-control');
const {
    getRequestLibraryId,
    getBookmarkLibraryId,
    stampBookmarkLibrary,
    scopeBookmarksToLibrary,
    getFamilyPermissionContext,
    requireFamilyBookmarkWrite,
    requireBookmarkManage,
    canManageBookmark,
    stampBookmarkOwner,
    setBookmarkPersonalState,
    toFamilyBookmarkView,
    toFamilyBookmarkViews
} = require('../utils/family-store');

function parsePositiveInt(value) {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function getScopedBookmarks(req, data = []) {
    return scopeBookmarksToLibrary(data, getRequestLibraryId(req));
}

function isInRequestLibrary(req, bookmark = {}) {
    return getBookmarkLibraryId(bookmark) === getRequestLibraryId(req);
}

const PERSONAL_BOOKMARK_FIELDS = new Set(['read', 'starred', 'archived']);

function getPersonalPatch(body = {}) {
    const patch = {};
    PERSONAL_BOOKMARK_FIELDS.forEach((key) => {
        if (Object.prototype.hasOwnProperty.call(body, key)) patch[key] = !!body[key];
    });
    return patch;
}

function hasPersonalPatch(body = {}) {
    return Object.keys(getPersonalPatch(body)).length > 0;
}

function isPersonalOnlyPatch(body = {}) {
    const keys = Object.keys(body || {});
    return keys.length > 0 && keys.every((key) => PERSONAL_BOOKMARK_FIELDS.has(key));
}

function ensureManageResponse(res, bookmark, permission) {
    try {
        requireBookmarkManage(bookmark, permission);
        return true;
    } catch (error) {
        res.status(error.status || 403).json({ success: false, error: error.message || 'bookmark permission denied' });
        return false;
    }
}

function parseOffsetCursor(value) {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function normalizeText(value) {
    return String(value ?? '').trim();
}

function shouldPreserveCategory(body = {}) {
    return body.preserveCategory === true ||
        body.preserveCategory === 'true' ||
        body.categorySource === 'manual';
}

function cleanManualCategory(value, fallback = '其他') {
    return cleanVisibleText(sanitize(value, 50), 50) || fallback;
}

function includesLower(value, query) {
    return normalizeText(value).toLowerCase().includes(normalizeText(query).toLowerCase());
}

function getHostname(value) {
    try {
        return new URL(value).hostname;
    } catch {
        return '';
    }
}

function parseBool(value) {
    const text = normalizeText(value).toLowerCase();
    if (!text) return null;
    if (['1', 'true', 'yes', '是'].includes(text)) return true;
    if (['0', 'false', 'no', '否'].includes(text)) return false;
    return null;
}

function parseIdSet(value) {
    const raw = Array.isArray(value) ? value.join(',') : normalizeText(value);
    const ids = raw.split(',')
        .map((item) => normalizeText(item))
        .filter(Boolean);
    return ids.length > 0 ? new Set(ids) : null;
}

function parseListParam(value) {
    const raw = Array.isArray(value) ? value.join(',') : normalizeText(value);
    return [...new Set(raw.split(',')
        .map((item) => normalizeText(item))
        .filter(Boolean))];
}

function parseSearchQuery(value) {
    const tokens = normalizeText(value).match(/"[^"]+"|\S+/g) || [];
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
        else if (key === 'read') advanced.read = parseBool(valuePart);
        else if (key === 'unread') advanced.unread = parseBool(valuePart);
        else if (key === 'starred' || key === 'star') advanced.starred = parseBool(valuePart);
        else if (key === 'archived' || key === 'archive') advanced.archived = parseBool(valuePart);
        else if (key === 'review' || key === 'needsreview') advanced.needsReview = parseBool(valuePart);
        else if (key === 'cover' || key === 'coverquality') {
            if (negated) advanced.notCoverQualities.push(valuePart.toLowerCase());
            else advanced.coverQuality = valuePart.toLowerCase();
        }
        else if (key === 'ai' || key === 'aistatus') {
            if (negated) advanced.notAiStatuses.push(valuePart.toLowerCase());
            else advanced.aiStatus = valuePart.toLowerCase();
        }
        else if (key === 'checked' || key === 'lastchecked') advanced.checked = parseBool(valuePart);
        else if (key === 'unchecked') advanced.unchecked = parseBool(valuePart);
        else advanced.text.push(raw);
    });

    return advanced;
}

function matchesBool(actual, expected) {
    return expected === null || actual === expected;
}

function matchesBookmarkStatus(bookmark, status) {
    const value = normalizeText(status).toLowerCase();
    if (!value) return true;
    const bookmarkStatus = normalizeText(bookmark.status).toLowerCase();
    const fetchStatus = normalizeText(bookmark.fetchStatus).toLowerCase();
    if (value === 'failed') {
        return bookmarkStatus === value || ['failed', 'blocked'].includes(fetchStatus);
    }
    return bookmarkStatus === value;
}

function matchesFetchStatus(bookmark, status) {
    const value = normalizeText(status).toLowerCase();
    if (!value) return true;
    const fetchStatus = normalizeText(bookmark.fetchStatus).toLowerCase();
    if (value === 'failed') return ['failed', 'blocked'].includes(fetchStatus);
    return fetchStatus === value;
}

function isMissingCover(bookmark) {
    return !bookmark.ogImage && !bookmark.ogImageThumb && !bookmark.ogImageFull;
}

function matchesCoverQuality(bookmark, quality) {
    const value = normalizeText(quality).toLowerCase();
    if (!value) return true;
    if (['missing', 'none', 'empty'].includes(value)) return isMissingCover(bookmark);
    return normalizeText(bookmark.coverQuality).toLowerCase() === value;
}

function filterBookmarksForQuery(data, query = {}) {
    const idSet = parseIdSet(query.ids || query.id);
    const q = normalizeText(query.q || query.search);
    const categoryParam = normalizeText(query.category);
    const tagParam = normalizeText(query.tag);
    const tagParams = [...new Set([...parseListParam(query.tags), ...(tagParam ? [tagParam] : [])])];
    const domainParam = normalizeText(query.domain);
    const statusParam = normalizeText(query.status);
    const coverQualityParam = normalizeText(query.coverQuality).toLowerCase();
    const aiStatusParam = normalizeText(query.aiStatus || query.ai).toLowerCase();
    const needsReviewParam = parseBool(query.needsReview ?? query.review);
    const readParam = parseBool(query.read);
    const starredParam = parseBool(query.starred);
    const archivedParam = parseBool(query.archived);
    const advanced = parseSearchQuery(q);

    return data.filter((bookmark) => {
        const idMatch = !idSet || idSet.has(String(bookmark.id || ''));
        const tags = Array.isArray(bookmark.tags) ? bookmark.tags : [];
        const hostname = getHostname(bookmark.url);
        const textFields = [
            bookmark.title,
            bookmark.category,
            bookmark.description,
            bookmark.siteName,
            bookmark.url,
            hostname
        ];

        const textMatch = advanced.text.length === 0 || advanced.text.every((term) => (
            textFields.some((field) => includesLower(field, term)) ||
            tags.some((tag) => includesLower(tag, term))
        ));
        const notTextMatch = advanced.notText.length === 0 || advanced.notText.every((term) => (
            !textFields.some((field) => includesLower(field, term)) &&
            !tags.some((tag) => includesLower(tag, term))
        ));
        const advancedTagMatch = advanced.tags.length === 0 ||
            advanced.tags.every((term) => tags.some((tag) => includesLower(tag, term)));
        const advancedDomainMatch = advanced.domains.length === 0 ||
            advanced.domains.every((term) => includesLower(hostname, term));
        const advancedCategoryMatch = advanced.categories.length === 0 ||
            advanced.categories.every((term) => includesLower(bookmark.category, term));
        const advancedSiteMatch = advanced.sites.length === 0 ||
            advanced.sites.every((term) => includesLower(bookmark.siteName, term));

        const categoryMatch = !categoryParam || bookmark.category === categoryParam;
        const tagMatch = tagParams.length === 0 || tagParams.every((tag) => tags.includes(tag));
        const domainMatch = !domainParam || hostname === domainParam;
        const effectiveStatus = statusParam || advanced.status;
        const effectiveCoverQuality = coverQualityParam || advanced.coverQuality;
        const effectiveAiStatus = aiStatusParam || advanced.aiStatus;
        const statusMatch = matchesBookmarkStatus(bookmark, effectiveStatus);
        const statusExcludeMatch = advanced.notStatuses.every((status) => !matchesBookmarkStatus(bookmark, status));
        const fetchStatusMatch = matchesFetchStatus(bookmark, advanced.fetchStatus);
        const fetchStatusExcludeMatch = advanced.notFetchStatuses.every((status) => !matchesFetchStatus(bookmark, status));
        const coverQualityMatch = matchesCoverQuality(bookmark, effectiveCoverQuality);
        const coverQualityExcludeMatch = advanced.notCoverQualities.every((quality) => !matchesCoverQuality(bookmark, quality));
        const aiStatusMatch = !effectiveAiStatus || normalizeText(bookmark.aiStatus).toLowerCase() === effectiveAiStatus;
        const aiStatusExcludeMatch = advanced.notAiStatuses.every((status) => normalizeText(bookmark.aiStatus).toLowerCase() !== status);
        const readMatch = matchesBool(!!bookmark.read, advanced.read ?? readParam);
        const unreadMatch = advanced.unread === null || !!bookmark.read === !advanced.unread;
        const starredMatch = matchesBool(!!bookmark.starred, advanced.starred ?? starredParam);
        const archivedMatch = matchesBool(!!bookmark.archived, advanced.archived ?? archivedParam);
        const reviewMatch = matchesBool(!!bookmark.needsReview, advanced.needsReview ?? needsReviewParam);
        const checkedMatch = matchesBool(!!bookmark.lastChecked, advanced.checked);
        const uncheckedMatch = advanced.unchecked === null || !!bookmark.lastChecked === !advanced.unchecked;

        return idMatch && textMatch && notTextMatch && advancedTagMatch && advancedDomainMatch && advancedCategoryMatch &&
            advancedSiteMatch && categoryMatch && tagMatch && domainMatch && statusMatch && statusExcludeMatch &&
            fetchStatusMatch && fetchStatusExcludeMatch && coverQualityMatch && coverQualityExcludeMatch &&
            readMatch && unreadMatch && starredMatch && archivedMatch && reviewMatch && checkedMatch &&
            uncheckedMatch && aiStatusMatch && aiStatusExcludeMatch;
    });
}

function getBookmarkCreatedTime(bookmark) {
    return new Date(bookmark?.createdAt || 0).getTime() || 0;
}

function getBookmarkManualOrder(bookmark) {
    const value = Number(bookmark?.manualOrder);
    return Number.isFinite(value) ? value : null;
}

function compareBookmarkManualOrder(a, b) {
    if (normalizeText(a?.category) !== normalizeText(b?.category)) return 0;
    const aOrder = getBookmarkManualOrder(a);
    const bOrder = getBookmarkManualOrder(b);
    if (aOrder === null && bOrder === null) return 0;
    if (aOrder === null) return 1;
    if (bOrder === null) return -1;
    return aOrder - bOrder;
}

function compareBookmarksRecent(a, b) {
    const manualDiff = compareBookmarkManualOrder(a, b);
    if (manualDiff !== 0) return manualDiff;
    const timeDiff = getBookmarkCreatedTime(b) - getBookmarkCreatedTime(a);
    if (timeDiff !== 0) return timeDiff;
    return normalizeText(a?.title || a?.url).localeCompare(normalizeText(b?.title || b?.url), 'zh-CN');
}

function isCategoryScopedQuery(query = {}) {
    const categoryParam = normalizeText(query.category);
    if (categoryParam) return true;
    const advanced = parseSearchQuery(query.q || query.search);
    return advanced.categories.length > 0;
}

function sortBookmarksForQuery(data, query = {}) {
    const sort = normalizeText(query.sort).toLowerCase();
    const pinStarred = sort === 'starred' || isCategoryScopedQuery(query);
    const sorted = [...data];
    sorted.sort((a, b) => {
        if (pinStarred && Boolean(a.starred) !== Boolean(b.starred)) {
            return a.starred ? -1 : 1;
        }
        const manualDiff = compareBookmarkManualOrder(a, b);
        if (manualDiff !== 0) return manualDiff;
        return compareBookmarksRecent(a, b);
    });
    return sorted;
}

function buildHealthSummary(data) {
    const duplicateMap = new Map();
    const broadCategories = new Set(['其他', '未分类', 'Other', 'others']);
    const failedFetchItems = data.filter((bookmark) => matchesFetchStatus(bookmark, 'failed'));
    const actionableReviewItems = data.filter((bookmark) => (
        bookmark.needsReview === true &&
        !matchesFetchStatus(bookmark, 'failed') &&
        normalizeText(bookmark.aiStatus).toLowerCase() !== 'failure'
    ));
    const actionableMissingCoverItems = data.filter((bookmark) => (
        isMissingCover(bookmark) &&
        !matchesFetchStatus(bookmark, 'failed')
    ));
    const checkedUnknownItems = data.filter((bookmark) => (
        normalizeText(bookmark.status).toLowerCase() === 'unknown' &&
        !!bookmark.lastChecked
    ));
    const stats = {
        total: data.length,
        needsReview: 0,
        lowConfidence: 0,
        dead: 0,
        unknownStatus: 0,
        unchecked: 0,
        failedFetch: 0,
        missingCovers: 0,
        broadCategory: 0,
        aiPending: 0,
        aiRunning: 0,
        aiFailure: 0,
        duplicateGroups: 0,
        duplicateItems: 0
    };

    data.forEach((bookmark) => {
        if (bookmark.needsReview === true) stats.needsReview += 1;
        if (bookmark.confidence === 'low') stats.lowConfidence += 1;
        if (bookmark.status === 'dead') stats.dead += 1;
        if (bookmark.status === 'unknown') stats.unknownStatus += 1;
        if (!bookmark.lastChecked) stats.unchecked += 1;
        if (['failed', 'blocked'].includes(bookmark.fetchStatus)) stats.failedFetch += 1;
        if (!bookmark.ogImage && !bookmark.ogImageThumb && !bookmark.ogImageFull) stats.missingCovers += 1;
        if (broadCategories.has(bookmark.category || '')) stats.broadCategory += 1;
        if (bookmark.aiStatus === 'pending') stats.aiPending += 1;
        if (bookmark.aiStatus === 'running') stats.aiRunning += 1;
        if (bookmark.aiStatus === 'failure') stats.aiFailure += 1;

        const normalized = normalizeUrl(bookmark.url || '');
        if (!normalized) return;
        duplicateMap.set(normalized, (duplicateMap.get(normalized) || 0) + 1);
    });

    duplicateMap.forEach((count) => {
        if (count <= 1) return;
        stats.duplicateGroups += 1;
        stats.duplicateItems += count - 1;
    });

    stats.actionable = {
        failedFetch: failedFetchItems.length,
        needsReview: actionableReviewItems.length,
        missingCovers: actionableMissingCoverItems.length,
        dead: stats.dead,
        unknownLinks: checkedUnknownItems.length,
        unchecked: stats.unchecked,
        aiFailure: stats.aiFailure,
        broadCategory: stats.broadCategory
    };

    const suggestions = [
        {
            id: 'failed-fetch',
            title: '复核抓取失败',
            count: stats.actionable.failedFetch,
            description: '判定依据：fetchStatus 为 failed 或 blocked，fetchError 记录 Cloudflare、captcha、access_denied、anti_bot、fetch_failed 等原因。',
            solution: '解决方案：筛选后手动编辑标题、描述、分类或标签；保存后系统会认为已人工复核，并从抓取失败待办中移除。',
            query: 'fetch:failed',
            actions: [
                { label: '筛选复核', query: 'fetch:failed' }
            ]
        },
        {
            id: 'dead-links',
            title: '处理失效链接',
            count: stats.dead,
            description: '失效链接可打开验证、加入白名单或删除。',
            solution: '解决方案：先筛选失效链接，再用检测链接入口复查，确认后加入白名单或删除。',
            query: 'status:dead'
        },
        {
            id: 'unknown-links',
            title: '复查状态未知链接',
            count: stats.actionable.unknownLinks,
            description: '这些链接已经执行过检测，但结果仍为未知，通常来自超时、网络受限、站点拒绝探测或临时失败。',
            solution: '解决方案：筛选后重新运行链接检测；如果浏览器可正常打开但检测持续未知，可加入白名单或手动确认。',
            query: 'status:unknown checked:true'
        },
        {
            id: 'missing-covers',
            title: '补全缺失封面',
            count: stats.actionable.missingCovers,
            description: '这些书签没有可用封面，可筛选后自动补全或在卡片上手动上传本地图片。',
            solution: '解决方案：先筛选确认范围；能自动抓取的用补全封面队列，无法自动获取的点击卡片上的上传封面。',
            query: 'cover:missing -fetch:failed',
            actions: [
                { label: '筛选处理', query: 'cover:missing -fetch:failed' }
            ]
        },
        {
            id: 'ai-failure',
            title: '重试 AI 识别失败',
            count: stats.aiFailure,
            description: '查看 AI 失败原因，并对这些书签重新加入后台识别队列。',
            solution: '解决方案：先筛选失败项，检查 API 配置或错误原因后重新入队。',
            query: 'ai:failure'
        },
        {
            id: 'needs-review',
            title: '确认 AI 待复核',
            count: stats.actionable.needsReview,
            description: '仅显示抓取正常但仍需人工确认的标题、描述、分类和标签。',
            solution: '解决方案：逐条确认分类与标签，或批量重新 AI 识别后再人工复核。',
            query: 'review:true -fetch:failed -ai:failure'
        },
        {
            id: 'unchecked-links',
            title: '检测未检查链接',
            count: stats.unchecked,
            description: '这些书签还没有死链检测记录，可筛选后运行链接检测。',
            solution: '解决方案：筛选未检测链接后运行检测链接，更新 lastChecked 和链接状态。',
            query: 'checked:false'
        },
        {
            id: 'broad-category',
            title: '收敛泛化分类',
            count: stats.broadCategory,
            description: '将“其他/未分类”里的书签归入稳定一级分类。',
            solution: '解决方案：筛选泛化分类后批量重新 AI 识别，或手动归并到稳定一级分类。',
            query: 'category:其他'
        }
    ].filter((item) => item.count > 0);

    return { stats, suggestions };
}

function prepareBookmarkFields(body = {}, url, existing = {}) {
    const cleaned = cleanBookmarkLike({
        title: sanitize(body.title, 100),
        description: sanitize(body.description, 500),
        category: sanitize(body.category, 50),
        tags: sanitizeTags(body.tags),
        fetchStatus: body.fetchStatus,
        fetchError: body.fetchError,
        confidence: body.confidence,
        needsReview: body.needsReview
    }, existing);
    const guess = guessCategory(url, cleaned.title, cleaned.description);
    const preserveCategory = shouldPreserveCategory(body);
    const manualCategory = preserveCategory ? cleanManualCategory(body.category, '') : '';
    const finalCategory = (cleaned.category && cleaned.category !== '未分类' && cleaned.category !== '其他')
        ? cleaned.category
        : guess.category;

    return {
        title: cleaned.title || fallbackTitleFromUrl(url) || '未命名',
        description: cleaned.description,
        category: manualCategory || normalizeCategory(finalCategory),
        tags: normalizeTags(cleaned.tags.length > 0 ? cleaned.tags : guess.tags),
        fetchStatus: cleaned.fetchStatus,
        fetchError: cleaned.fetchError,
        confidence: cleaned.confidence,
        needsReview: cleaned.needsReview
    };
}

function mergeQualityFields(target, source = {}) {
    const quality = getQualityPatch(source, target);
    target.fetchStatus = quality.fetchStatus;
    target.fetchError = quality.fetchError;
    target.confidence = quality.confidence;
    target.needsReview = quality.needsReview;
}

function toPublicBookmark(bookmark = {}) {
    return {
        id: String(bookmark.id || ''),
        createdAt: bookmark.createdAt || '',
        updatedAt: bookmark.updatedAt || '',
        url: bookmark.url || '',
        title: bookmark.title || '未命名',
        description: bookmark.description || '',
        category: bookmark.category || '未分类',
        tags: Array.isArray(bookmark.tags) ? bookmark.tags : [],
        status: bookmark.status || 'unknown',
        ogImage: bookmark.ogImage || '',
        siteName: bookmark.siteName || '',
        publishDate: bookmark.publishDate || '',
        favicon: bookmark.favicon || '',
        manualOrder: getBookmarkManualOrder(bookmark),
        fetchStatus: bookmark.fetchStatus || 'unknown',
        confidence: bookmark.confidence || 'medium',
        needsReview: bookmark.needsReview === true,
        aiStatus: bookmark.aiStatus || '',
        aiUpdatedAt: bookmark.aiUpdatedAt || ''
    };
}

function maybePublicBookmarks(req, items) {
    const access = getPublicAccessStatus(req);
    if (access.mode === 'public' && !access.authenticated) {
        return items.map(toPublicBookmark);
    }
    return items;
}

function pushFacet(map, key) {
    const value = normalizeText(key);
    if (!value) return;
    map.set(value, (map.get(value) || 0) + 1);
}

function mapToFacetList(map) {
    return [...map.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'));
}

function buildBookmarkFacets(data = []) {
    const categories = new Map();
    const tags = new Map();
    const domains = new Map();

    data.forEach((bookmark) => {
        pushFacet(categories, bookmark.category || '未分类');
        (Array.isArray(bookmark.tags) ? bookmark.tags : []).forEach((tag) => pushFacet(tags, tag));
        pushFacet(domains, getHostname(bookmark.url));
    });

    return {
        total: data.length,
        categories: mapToFacetList(categories),
        tags: mapToFacetList(tags),
        domains: mapToFacetList(domains)
    };
}

// 列出书签（支持 limit/cursor 分页；无参数时保持旧接口数组返回）
router.get('/', async (req, res) => {
    try {
        const permission = await getFamilyPermissionContext(req);
        const scoped = getScopedBookmarks(req, await readBookmarks());
        const data = sortBookmarksForQuery(filterBookmarksForQuery(toFamilyBookmarkViews(scoped, permission), req.query), req.query);
        const hasLimit = Object.prototype.hasOwnProperty.call(req.query, 'limit');
        const limitRaw = parsePositiveInt(req.query.limit);

        // 不传 limit 或 limit <= 0 时，返回全部（兼容旧前端）
        if (!hasLimit || limitRaw <= 0) {
            return res.json(maybePublicBookmarks(req, data));
        }

        const limit = Math.min(200, limitRaw);
        const total = data.length;
        const hasCursor = Object.prototype.hasOwnProperty.call(req.query, 'cursor');
        const page = parsePositiveInt(req.query.page) || 1;
        const offset = hasCursor ? parseOffsetCursor(req.query.cursor) : (page - 1) * limit;
        const start = Math.min(offset, total);
        const end = Math.min(start + limit, total);
        const items = maybePublicBookmarks(req, data.slice(start, end));
        const nextCursor = end < total ? String(end) : null;
        const totalPages = Math.ceil(total / limit);
        const currentPage = Math.floor(start / limit) + 1;

        res.json({
            items,
            data: items,
            pagination: {
                limit,
                total,
                cursor: String(start),
                nextCursor,
                hasMore: nextCursor !== null,
                page: currentPage,
                totalPages
            }
        });
    } catch (error) {
        console.error("Read Error:", error.message);
        res.status(500).json({ error: '读取书签失败' });
    }
});

// 全量筛选目录：供分页视图生成分类/标签/域名选项，避免只看当前页数据
router.get('/facets', async (req, res) => {
    try {
        const permission = await getFamilyPermissionContext(req);
        const data = maybePublicBookmarks(req, toFamilyBookmarkViews(getScopedBookmarks(req, await readBookmarks()), permission));
        res.json({
            success: true,
            generatedAt: new Date().toISOString(),
            facets: buildBookmarkFacets(data)
        });
    } catch (error) {
        console.error('[Facets] Error:', error.message);
        res.status(500).json({ error: 'generate bookmark facets failed' });
    }
});

// 只读健康度摘要与整理建议
router.get('/health', async (req, res) => {
    try {
        const permission = await getFamilyPermissionContext(req);
        const data = toFamilyBookmarkViews(getScopedBookmarks(req, await readBookmarks()), permission);
        const { stats, suggestions } = buildHealthSummary(data);
        res.json({
            success: true,
            generatedAt: new Date().toISOString(),
            stats,
            suggestions
        });
    } catch (error) {
        console.error('[Health] Error:', error.message);
        res.status(500).json({ error: '生成健康度摘要失败' });
    }
});

// 只读检测重复链接（按规范化 URL 分组）
router.get('/duplicates', async (req, res) => {
    try {
        const permission = await getFamilyPermissionContext(req);
        const data = toFamilyBookmarkViews(getScopedBookmarks(req, await readBookmarks()), permission);
        const groupsByUrl = new Map();

        data.forEach((bookmark) => {
            const normalizedUrl = normalizeUrl(bookmark.url || '');
            if (!normalizedUrl) return;
            if (!groupsByUrl.has(normalizedUrl)) {
                groupsByUrl.set(normalizedUrl, {
                    normalizedUrl,
                    count: 0,
                    bookmarks: []
                });
            }
            const group = groupsByUrl.get(normalizedUrl);
            group.count += 1;
            group.bookmarks.push({
                id: String(bookmark.id || ''),
                title: bookmark.title || '未命名',
                url: bookmark.url || '',
                category: bookmark.category || '未分类',
                tags: Array.isArray(bookmark.tags) ? bookmark.tags : [],
                createdAt: bookmark.createdAt || '',
                updatedAt: bookmark.updatedAt || '',
                siteName: bookmark.siteName || '',
                status: bookmark.status || 'unknown'
            });
        });

        const groups = [...groupsByUrl.values()]
            .filter((group) => group.count > 1)
            .sort((a, b) => b.count - a.count || a.normalizedUrl.localeCompare(b.normalizedUrl));

        res.json({
            success: true,
            totalGroups: groups.length,
            totalDuplicates: groups.reduce((sum, group) => sum + group.count - 1, 0),
            groups
        });
    } catch (error) {
        console.error('[Duplicates] Error:', error.message);
        res.status(500).json({ error: '检测重复链接失败' });
    }
});

// 创建书签（含去重检测）
router.post('/', async (req, res) => {
    try {
        const { url, title, description, category, tags, forceUpdate } = req.body;
        if (!url || !isValidUrl(url)) {
            return res.status(400).json({ error: '请提供有效的 URL' });
        }

        await withWriteLock(async () => {
            const data = await readBookmarks();

            // 去重检测
            const permission = await getFamilyPermissionContext(req);
            requireFamilyBookmarkWrite(permission);
            const scopedData = getScopedBookmarks(req, data);
            const libraryId = getRequestLibraryId(req);
            const existing = findDuplicate(scopedData, url);
            if (existing && !forceUpdate) {
                return res.status(409).json({
                    error: 'duplicate',
                    message: '该书签已存在',
                    existingId: existing.id,
                    existingTitle: existing.title
                });
            }

            const fields = prepareBookmarkFields(req.body, url);
            const shouldQueueAi = req.body.queueAi === true ||
                req.body.queueAi === 'true' ||
                req.body.aiStatus === 'pending';

            if (existing && forceUpdate) {
                if (!ensureManageResponse(res, existing, permission)) return;
                const index = data.findIndex(b => b.id === existing.id);
                const oldUrl = data[index].url;
                data[index].url = sanitize(url, 2048);
                data[index].title = fields.title;
                data[index].description = fields.description;
                data[index].category = fields.category;
                data[index].tags = fields.tags;
                data[index].fetchStatus = fields.fetchStatus;
                data[index].fetchError = fields.fetchError;
                data[index].confidence = fields.confidence;
                data[index].needsReview = fields.needsReview;
                if (shouldQueueAi) {
                    data[index].aiStatus = 'pending';
                    data[index].aiError = '';
                    data[index].aiUpdatedAt = new Date().toISOString();
                    setImmediate(() => enqueueAiRecognition([data[index].id], { force: true, source: 'bookmark-update' }).catch((err) => {
                        console.warn('[Bookmarks] Queue AI failed:', err.message);
                    }));
                }
                if (req.body.ogImage !== undefined) data[index].ogImage = sanitize(req.body.ogImage, 2048);
                if (req.body.siteName !== undefined) data[index].siteName = sanitize(req.body.siteName, 200);
                if (req.body.publishDate !== undefined) data[index].publishDate = sanitize(req.body.publishDate, 50);
                data[index].updatedAt = new Date().toISOString();
                data[index].updatedBy = permission.memberId || data[index].updatedBy || '';
                await writeBookmarks(data);
                // 更新索引：移除旧 URL，添加新 URL
                indexRemove(oldUrl);
                indexAdd(data[index].url, data[index].id);
                return res.json(toFamilyBookmarkView(data[index], permission));
            }

            const newBookmark = stampBookmarkOwner({
                id: generateId(),
                libraryId,
                createdAt: new Date().toISOString(),
                url: sanitize(url, 2048),
                title: fields.title,
                description: fields.description,
                category: fields.category,
                tags: fields.tags,
                status: 'unknown',
                fetchStatus: fields.fetchStatus,
                fetchError: fields.fetchError,
                confidence: fields.confidence,
                needsReview: fields.needsReview,
                aiStatus: shouldQueueAi ? 'pending' : '',
                aiProvider: '',
                aiError: '',
                aiTaskId: '',
                aiUpdatedAt: '',
                ogImage: sanitize(req.body.ogImage || '', 2048),
                siteName: sanitize(req.body.siteName || '', 200),
                publishDate: sanitize(req.body.publishDate || '', 50)
            }, permission);
            data.unshift(stampBookmarkLibrary(newBookmark, libraryId));
            await writeBookmarks(data);
            // 将新书签加入索引
            indexAdd(newBookmark.url, newBookmark.id);
            // 新增书签单独自动刷新封面，不计入“补封面”列表/进度。
            const queueResult = enqueueCoverJobs(newBookmark, { source: 'new-bookmark' });
            if (queueResult.queued > 0) {
                console.log(`[Bookmarks] Auto queued cover refresh for new bookmark ${newBookmark.id}`);
            }
            if (shouldQueueAi) {
                setImmediate(() => enqueueAiRecognition([newBookmark.id], { force: true, source: 'new-bookmark' }).catch((err) => {
                    console.warn('[Bookmarks] Queue AI failed:', err.message);
                }));
            }
            res.status(201).json(toFamilyBookmarkView(newBookmark, permission));
        });
    } catch (error) {
        console.error("Create Error:", error.message);
        res.status(500).json({ error: '创建书签失败' });
    }
});

// 更新书签
router.put('/batch', async (req, res) => {
    try {
        const { ids, update } = req.body;
        if (!Array.isArray(ids) || ids.length === 0 || !update) {
            return res.status(400).json({ error: '请提供要更新的书签 ID 列表和更新内容' });
        }
        const permission = await getFamilyPermissionContext(req);
        requireFamilyBookmarkWrite(permission);

        await withWriteLock(async () => {
            const data = await readBookmarks();
            const scopedData = getScopedBookmarks(req, data);
            const idSet = new Set(ids.map(String));
            const existingIds = new Set(scopedData.map(b => b.id));
            const notFound = ids.filter(id => !existingIds.has(String(id)));
            const personalPatch = getPersonalPatch(update);
            const hasPersonal = hasPersonalPatch(update);
            const hasStructural = Object.keys(update || {}).some((key) => !PERSONAL_BOOKMARK_FIELDS.has(key));
            let updated = 0;
            let forbidden = 0;
            data.forEach(b => {
                if (!idSet.has(b.id) || !isInRequestLibrary(req, b)) return;
                let changed = false;
                if (hasPersonal) {
                    setBookmarkPersonalState(b, permission, personalPatch);
                    changed = true;
                }
                if (hasStructural) {
                    if (!canManageBookmark(b, permission)) {
                        forbidden++;
                        if (!changed) return;
                    } else if (Array.isArray(update.tags) && update.tags.length > 0) {
                        const existing = Array.isArray(b.tags) ? b.tags : [];
                        b.tags = normalizeTags(sanitizeTags([...existing, ...update.tags]));
                        b.updatedBy = permission.memberId || b.updatedBy || '';
                        changed = true;
                    }
                }
                if (!changed) return;
                b.updatedAt = new Date().toISOString();
                updated++;
            });
            await writeBookmarks(data);
            if (forbidden > 0 && updated === 0) {
                return res.status(403).json({ success: false, error: 'only the family owner or bookmark creators can change these bookmarks', forbidden });
            }
            if (notFound.length > 0 && updated === 0) {
                return res.status(404).json({ error: `书签不存在（${notFound.length} 个 ID 未找到）`, notFound });
            }
            res.json({ success: true, updated, forbidden: forbidden || undefined, notFound: notFound.length > 0 ? notFound : undefined });
        });
    } catch (error) {
        console.error("Batch Update Error:", error.message);
        res.status(500).json({ error: '批量更新失败' });
    }
});

/*
router.put('/reorder', async (req, res) => {
    try {
        const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : [])
            .map((id) => normalizeText(id))
            .filter(Boolean))];
        const requestedCategory = normalizeText(req.body?.category);
        if (ids.length === 0) {
            return res.status(400).json({ error: '璇锋彁渚涙帓搴忓悗鐨勪功绛?ID 鍒楄〃' });
        }

        await withWriteLock(async () => {
            const data = await readBookmarks();
            const scopedData = getScopedBookmarks(req, data);
            const libraryId = getRequestLibraryId(req);
            const byId = new Map(data.map((bookmark) => [String(bookmark.id || ''), bookmark]));
            const missing = ids.filter((id) => !byId.has(id));
            if (missing.length > 0) {
                return res.status(404).json({ error: '閮ㄥ垎涔︾涓嶅瓨鍦?, missing });
            }

            const targets = ids.map((id) => byId.get(id)).filter(Boolean);
            const category = requestedCategory || normalizeText(targets[0]?.category);
            if (!category) {
                return res.status(400).json({ error: '璇锋彁渚涙湁鏁堢殑鍒嗙被' });
            }
            const outOfCategory = targets.filter((bookmark) => normalizeText(bookmark.category) !== category);
            if (outOfCategory.length > 0) {
                return res.status(400).json({ error: '鍙兘鍦ㄥ悓涓€鍒嗙被鍐呮帓搴?, ids: outOfCategory.map((bookmark) => bookmark.id) });
            }

            const orderedSet = new Set(ids);
            const rest = data
                .filter((bookmark) => normalizeText(bookmark.category) === category && !orderedSet.has(String(bookmark.id || '')))
                .sort((a, b) => {
                    if (Boolean(a.starred) !== Boolean(b.starred)) return a.starred ? -1 : 1;
                    const manualDiff = compareBookmarkManualOrder(a, b);
                    if (manualDiff !== 0) return manualDiff;
                    return compareBookmarksRecent(a, b);
                });
            const finalIds = [...ids, ...rest.map((bookmark) => String(bookmark.id || '')).filter(Boolean)];
            const now = new Date().toISOString();
            const updatedBookmarks = [];
            const originalStarredCount = data.filter((bookmark) => (
                normalizeText(bookmark.category) === category && Boolean(bookmark.starred)
            )).length;
            const promotedStarred = [];

            finalIds.slice(0, originalStarredCount).forEach((id) => {
                const bookmark = byId.get(id);
                if (!bookmark || bookmark.starred) return;
                bookmark.starred = true;
                promotedStarred.push(bookmark.id);
            });

            finalIds.forEach((id, index) => {
                const bookmark = byId.get(id);
                if (!bookmark) return;
                bookmark.manualOrder = (index + 1) * 10;
                bookmark.updatedAt = now;
                updatedBookmarks.push(bookmark);
            });

            await writeBookmarks(data);
            res.json({
                success: true,
                category,
                updated: updatedBookmarks.length,
                promotedStarred,
                bookmarks: updatedBookmarks
            });
        });
    } catch (error) {
        console.error("Reorder Error:", error.message);
        res.status(500).json({ error: '淇濆瓨涔︾鎺掑簭澶辫触' });
    }
});

*/

router.put('/reorder', async (req, res) => {
    try {
        const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : [])
            .map((id) => normalizeText(id))
            .filter(Boolean))];
        const requestedCategory = normalizeText(req.body?.category);
        if (ids.length === 0) {
            return res.status(400).json({ error: 'ordered bookmark ids required' });
        }
        const permission = await getFamilyPermissionContext(req);
        requireFamilyBookmarkWrite(permission);

        await withWriteLock(async () => {
            const data = await readBookmarks();
            const scopedData = getScopedBookmarks(req, data);
            const scopedView = toFamilyBookmarkViews(scopedData, permission);
            const byId = new Map(scopedData.map((bookmark) => [String(bookmark.id || ''), bookmark]));
            const viewById = new Map(scopedView.map((bookmark) => [String(bookmark.id || ''), bookmark]));
            const missing = ids.filter((id) => !byId.has(id));
            if (missing.length > 0) {
                return res.status(404).json({ error: 'some bookmarks not found', missing });
            }

            const targets = ids.map((id) => byId.get(id)).filter(Boolean);
            const forbidden = targets.filter((bookmark) => !canManageBookmark(bookmark, permission));
            if (forbidden.length > 0) {
                return res.status(403).json({ error: 'only the family owner or bookmark creators can reorder these bookmarks', forbidden: forbidden.map((bookmark) => bookmark.id) });
            }
            const category = requestedCategory || normalizeText(targets[0]?.category);
            if (!category) {
                return res.status(400).json({ error: 'valid category required' });
            }
            const outOfCategory = targets.filter((bookmark) => normalizeText(bookmark.category) !== category);
            if (outOfCategory.length > 0) {
                return res.status(400).json({ error: 'reorder only supports one category', ids: outOfCategory.map((bookmark) => bookmark.id) });
            }
            const categoryForbidden = scopedData.filter((bookmark) => (
                normalizeText(bookmark.category) === category && !canManageBookmark(bookmark, permission)
            ));
            if (categoryForbidden.length > 0) {
                return res.status(403).json({ error: 'only the family owner can reorder a shared category', forbidden: categoryForbidden.map((bookmark) => bookmark.id) });
            }

            const orderedSet = new Set(ids);
            const rest = scopedView
                .filter((bookmark) => normalizeText(bookmark.category) === category && !orderedSet.has(String(bookmark.id || '')))
                .sort((a, b) => {
                    if (Boolean(a.starred) !== Boolean(b.starred)) return a.starred ? -1 : 1;
                    const manualDiff = compareBookmarkManualOrder(a, b);
                    if (manualDiff !== 0) return manualDiff;
                    return compareBookmarksRecent(a, b);
                });
            const finalIds = [...ids, ...rest.map((bookmark) => String(bookmark.id || '')).filter(Boolean)];
            const now = new Date().toISOString();
            const updatedBookmarks = [];
            const originalStarredCount = scopedView.filter((bookmark) => (
                normalizeText(bookmark.category) === category && Boolean(bookmark.starred)
            )).length;
            const promotedStarred = [];

            finalIds.slice(0, originalStarredCount).forEach((id) => {
                const bookmark = byId.get(id);
                const view = viewById.get(id);
                if (!bookmark || view?.starred) return;
                setBookmarkPersonalState(bookmark, permission, { starred: true });
                promotedStarred.push(bookmark.id);
            });

            finalIds.forEach((id, index) => {
                const bookmark = byId.get(id);
                if (!bookmark) return;
                bookmark.manualOrder = (index + 1) * 10;
                bookmark.updatedAt = now;
                bookmark.updatedBy = permission.memberId || bookmark.updatedBy || '';
                updatedBookmarks.push(toFamilyBookmarkView(bookmark, permission));
            });

            await writeBookmarks(data);
            res.json({
                success: true,
                category,
                updated: updatedBookmarks.length,
                promotedStarred,
                bookmarks: updatedBookmarks
            });
        });
    } catch (error) {
        console.error("Reorder Error:", error.message);
        res.status(500).json({ error: 'save bookmark order failed' });
    }
});

router.put('/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const { url, title, description, category, tags, ogImage, siteName, publishDate } = req.body;
        const manuallyReviewedContent = [url, title, description, category, tags].some((value) => value !== undefined);
        const hasExplicitQualityPatch = ['fetchStatus', 'fetchError', 'confidence', 'needsReview']
            .some((key) => Object.prototype.hasOwnProperty.call(req.body, key));
        const permission = await getFamilyPermissionContext(req);
        requireFamilyBookmarkWrite(permission);

        await withWriteLock(async () => {
            const data = await readBookmarks();
            const index = data.findIndex(b => b.id === id && isInRequestLibrary(req, b));

            if (index === -1) {
                return res.status(404).json({ error: '书签不存在' });
            }

            if (isPersonalOnlyPatch(req.body)) {
                setBookmarkPersonalState(data[index], permission, getPersonalPatch(req.body));
                await writeBookmarks(data);
                return res.json(toFamilyBookmarkView(data[index], permission));
            }

            if (!ensureManageResponse(res, data[index], permission)) return;

            if (url !== undefined) {
                if (!isValidUrl(url)) return res.status(400).json({ error: '无效的 URL' });
                // 更新索引：移除旧 URL，添加新 URL
                indexRemove(data[index].url);
                data[index].url = sanitize(url, 2048);
                indexAdd(data[index].url, data[index].id);
            }
            const incomingQuality = getQualityPatch({
                title,
                description,
                category,
                tags,
                fetchStatus: req.body.fetchStatus,
                fetchError: req.body.fetchError,
                confidence: req.body.confidence,
                needsReview: req.body.needsReview
            }, data[index]);

            if (title !== undefined) data[index].title = cleanVisibleText(sanitize(title, 100), 100) || fallbackTitleFromUrl(data[index].url) || '未命名';
            if (description !== undefined) data[index].description = cleanVisibleText(sanitize(description, 500), 500);
            if (category !== undefined) {
                data[index].category = shouldPreserveCategory(req.body)
                    ? cleanManualCategory(category)
                    : normalizeCategory(cleanManualCategory(category));
            }
            if (tags !== undefined) data[index].tags = normalizeTags(sanitizeTags(tags));
            if (ogImage !== undefined) {
                const nextOgImage = sanitize(ogImage, 2048);
                const hasExistingCover = !!(data[index].ogImage || data[index].ogImageThumb || data[index].ogImageFull);
                if (nextOgImage || !hasExistingCover) {
                    data[index].ogImage = nextOgImage;
                }
            }
            if (siteName !== undefined) data[index].siteName = sanitize(siteName, 200);
            if (publishDate !== undefined) data[index].publishDate = sanitize(publishDate, 50);
            if (hasPersonalPatch(req.body)) {
                setBookmarkPersonalState(data[index], permission, getPersonalPatch(req.body));
            }
            if (req.body.favicon !== undefined) data[index].favicon = sanitize(req.body.favicon, 2048);
            mergeQualityFields(data[index], incomingQuality);
            if (manuallyReviewedContent && !hasExplicitQualityPatch) {
                data[index].fetchStatus = 'success';
                data[index].fetchError = '';
                data[index].confidence = data[index].confidence === 'low' ? 'medium' : (data[index].confidence || 'medium');
                data[index].needsReview = false;
            }
            data[index].updatedAt = new Date().toISOString();
            data[index].updatedBy = permission.memberId || data[index].updatedBy || '';

            await writeBookmarks(data);
            res.json(toFamilyBookmarkView(data[index], permission));
        });
    } catch (error) {
        console.error("Update Error:", error.message);
        res.status(500).json({ error: '更新书签失败' });
    }
});

// DELETE 批量（兜底路由，通过 DELETE body 传 ids）
router.delete('/batch', async (req, res) => {
    try {
        const ids = req.body?.ids || [];
        if (!Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ error: '请提供要删除的书签 ID 列表' });
        }
        await withWriteLock(async () => {
            let data = await readBookmarks();
            const scopedData = getScopedBookmarks(req, data);
            const permission = await getFamilyPermissionContext(req);
            requireFamilyBookmarkWrite(permission);
            const before = scopedData.length;
            const idSet = new Set(ids.map(String));
            const existingIds = new Set(scopedData.map(b => b.id));
            const notFound = ids.filter(id => !existingIds.has(String(id)));
            const toDelete = scopedData.filter(b => idSet.has(b.id) && canManageBookmark(b, permission));
            const forbidden = scopedData.filter(b => idSet.has(b.id) && !canManageBookmark(b, permission)).length;
            data = data.filter(b => !(idSet.has(b.id) && isInRequestLibrary(req, b) && canManageBookmark(b, permission)));
            await writeBookmarks(data);
            const deleted = before - getScopedBookmarks(req, data).length;
            if (forbidden > 0 && deleted === 0) {
                return res.status(403).json({ success: false, error: 'only the family owner or bookmark creators can delete these bookmarks', forbidden });
            }
            if (notFound.length > 0 && deleted === 0) {
                return res.status(404).json({ error: `书签不存在（${notFound.length} 个 ID 未找到）`, notFound });
            }
            // 从索引中移除已删除的书签
            for (const b of toDelete) indexRemove(b.url);
            res.json({ success: true, deleted, forbidden: forbidden || undefined, notFound });
        });
    } catch (error) {
        console.error("Batch Delete Error:", error.message);
        res.status(500).json({ error: '批量删除失败' });
    }
});

// 批量操作（delete/archive/tag）— 统一用 POST 避免 DELETE body 解析问题
router.post('/batch-delete', async (req, res) => {
    try {
        const { ids, action, update } = req.body;
        if (!Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ error: '请提供书签 ID 列表' });
        }

        await withWriteLock(async () => {
            let data = await readBookmarks();
            const scopedData = getScopedBookmarks(req, data);
            const idSet = new Set(ids.map(String));
            const existingIds = new Set(scopedData.map(b => b.id));
            const notFound = ids.filter(id => !existingIds.has(String(id)));
            const permission = await getFamilyPermissionContext(req);
            requireFamilyBookmarkWrite(permission);
            let processed = 0;

            if (action === 'delete' || action === undefined) {
                // 批量删除
                const before = scopedData.length;
                const toDelete = scopedData.filter(b => idSet.has(b.id) && canManageBookmark(b, permission));
                const forbidden = scopedData.filter(b => idSet.has(b.id) && !canManageBookmark(b, permission)).length;
                data = data.filter(b => !(idSet.has(b.id) && isInRequestLibrary(req, b) && canManageBookmark(b, permission)));
                processed = before - getScopedBookmarks(req, data).length;
                await writeBookmarks(data);
                if (forbidden > 0 && processed === 0) {
                    return res.status(403).json({ success: false, error: 'only the family owner or bookmark creators can delete these bookmarks', forbidden });
                }
                if (notFound.length > 0 && processed === 0) {
                    return res.status(404).json({ error: `书签不存在（${notFound.length} 个 ID 未找到）`, notFound });
                }
                // 从索引中移除已删除的书签
                for (const b of toDelete) indexRemove(b.url);
                res.json({ success: true, deleted: processed, forbidden: forbidden || undefined, notFound });
            } else if (action === 'archive') {
                // 批量归档
                data.forEach(b => {
                    if (idSet.has(b.id) && isInRequestLibrary(req, b)) {
                        setBookmarkPersonalState(b, permission, { archived: true });
                        b.updatedAt = new Date().toISOString();
                        processed++;
                    }
                });
                await writeBookmarks(data);
                res.json({ success: true, updated: processed, notFound });
            } else if (action === 'tag' && Array.isArray(update?.tags)) {
                // 批量打标签
                const newTags = normalizeTags(sanitizeTags(update.tags));
                let forbidden = 0;
                data.forEach(b => {
                    if (idSet.has(b.id) && isInRequestLibrary(req, b)) {
                        if (!canManageBookmark(b, permission)) {
                            forbidden++;
                            return;
                        }
                        const existing = Array.isArray(b.tags) ? b.tags : [];
                        b.tags = normalizeTags(sanitizeTags([...existing, ...newTags]));
                        b.updatedAt = new Date().toISOString();
                        b.updatedBy = permission.memberId || b.updatedBy || '';
                        processed++;
                    }
                });
                await writeBookmarks(data);
                if (forbidden > 0 && processed === 0) {
                    return res.status(403).json({ success: false, error: 'only the family owner or bookmark creators can change these bookmarks', forbidden });
                }
                res.json({ success: true, updated: processed, forbidden: forbidden || undefined, notFound });
            } else {
                res.status(400).json({ error: '未知的操作类型（action 应为 delete/archive/tag）' });
            }
        });
    } catch (error) {
        console.error("Batch Error:", error.message);
        res.status(500).json({ error: '批量操作失败' });
    }
});

// 批量删除失效链接（必须在 /:id 之前注册，否则 dead-links 会被当成 id）
router.delete('/dead-links', async (req, res) => {
    try {
        await withWriteLock(async () => {
            const data = await readBookmarks();
            const permission = await getFamilyPermissionContext(req);
            requireFamilyBookmarkWrite(permission);
            const deadLinks = getScopedBookmarks(req, data).filter(b => b.status === 'dead' && canManageBookmark(b, permission));
            const deadIds = new Set(deadLinks.map((bookmark) => bookmark.id));
            const remainingLinks = data.filter(b => !(deadIds.has(b.id) && isInRequestLibrary(req, b)));
            const deletedCount = deadLinks.length;

            if (deletedCount === 0) {
                return res.json({ success: true, deleted: 0, message: '没有失效链接需要删除' });
            }

            await writeBookmarks(remainingLinks);
            buildUrlIndex(remainingLinks);
            res.json({
                success: true,
                deleted: deletedCount,
                message: `已删除 ${deletedCount} 个失效链接`
            });
        });
    } catch (error) {
        console.error('[Delete Dead Links] Error:', error.message);
        res.status(500).json({ error: '删除失效链接失败' });
    }
});

// 删除单个书签
router.delete('/:id', async (req, res) => {
    try {
        await withWriteLock(async () => {
            let data = await readBookmarks();
            const before = data.length;
            const toDelete = data.find(b => b.id === req.params.id && isInRequestLibrary(req, b));
            if (toDelete) {
                const permission = await getFamilyPermissionContext(req);
                requireFamilyBookmarkWrite(permission);
                if (!ensureManageResponse(res, toDelete, permission)) return;
            }
            data = data.filter(b => !(b.id === req.params.id && isInRequestLibrary(req, b)));
            if (data.length === before) {
                return res.status(404).json({ error: '书签不存在' });
            }
            await writeBookmarks(data);
            // 从索引中移除
            if (toDelete) indexRemove(toDelete.url);
            res.sendStatus(204);
        });
    } catch (error) {
        console.error("Delete Error:", error.message);
        res.status(500).json({ error: '删除书签失败' });
    }
});

// 加载示例数据
router.post('/sample-data', async (req, res) => {
    try {
        await withWriteLock(async () => {
            const data = await readBookmarks();
            const scopedData = getScopedBookmarks(req, data);
            const libraryId = getRequestLibraryId(req);
            const permission = await getFamilyPermissionContext(req);
            requireFamilyBookmarkWrite(permission);
            if (scopedData.length > 0) {
                return res.json({ success: false, message: '已有书签数据' });
            }
            const now = Date.now();
            const samples = [
                { id: String(now), createdAt: new Date(now - 86400000 * 0.5).toISOString(), url: 'https://github.com/features/copilot', title: 'GitHub Copilot — AI 编程助手', description: 'GitHub 推出的 AI 代码补全工具，支持多种编程语言和 IDE', category: '技术', tags: ['AI', '开发', '工具'], siteName: 'GitHub', ogImage: '' },
                { id: String(now + 1), createdAt: new Date(now - 86400000 * 1).toISOString(), url: 'https://openai.com/chatgpt', title: 'ChatGPT — 智能对话助手', description: 'OpenAI 推出的大语言模型对话产品，支持多轮对话和代码生成', category: '技术', tags: ['AI', '大模型', '效率'], siteName: 'OpenAI', ogImage: '' },
                { id: String(now + 2), createdAt: new Date(now - 86400000 * 2).toISOString(), url: 'https://www.figma.com', title: 'Figma — 在线协作设计工具', description: '专业的界面设计和原型工具，支持多人实时协作', category: '设计', tags: ['设计', 'UI', '协作'], siteName: 'Figma', ogImage: '' },
                { id: String(now + 3), createdAt: new Date(now - 86400000 * 3).toISOString(), url: 'https://www.bilibili.com', title: 'Bilibili — 年轻人的学习社区', description: '国内知名的视频弹幕网站，涵盖动画、游戏、知识等内容', category: '娱乐', tags: ['影音', '学习', '社区'], siteName: 'bilibili', ogImage: '' },
                { id: String(now + 4), createdAt: new Date(now - 86400000 * 5).toISOString(), url: 'https://tailwindcss.com', title: 'Tailwind CSS — 实用优先的 CSS 框架', description: '无需离开 HTML 即可构建现代网站的工具优先 CSS 框架', category: '技术', tags: ['前端', 'CSS', '框架'], siteName: 'Tailwind CSS', ogImage: '' },
                { id: String(now + 5), createdAt: new Date(now - 86400000 * 7).toISOString(), url: 'https://sspai.com', title: '少数派 — 高效工作与品质生活', description: '面向效率控和数码爱好者的内容平台，分享应用推荐和效率技巧', category: '其他', tags: ['资讯', '效率', '数码'], siteName: '少数派', ogImage: '' },
                { id: String(now + 6), createdAt: new Date(now - 86400000 * 10).toISOString(), url: 'https://nextjs.org', title: 'Next.js — React 全栈框架', description: '基于 React 的全栈框架，支持服务端渲染和静态生成', category: '技术', tags: ['前端', 'React', '框架'], siteName: 'Vercel', ogImage: '' },
                { id: String(now + 7), createdAt: new Date(now - 86400000 * 14).toISOString(), url: 'https://arxiv.org', title: 'arXiv — 学术预印本论文库', description: '康奈尔大学运营的开放获取学术论文平台，涵盖物理、数学、计算机科学等领域', category: '学习', tags: ['论文', '学术', '研究'], siteName: 'arXiv', ogImage: '' }
            ].map(s => ({
                ...s,
                status: 'unknown',
                fetchStatus: 'success',
                fetchError: '',
                confidence: 'high',
                needsReview: false,
                publishDate: '',
                read: false,
                starred: false,
                archived: false,
                favicon: ''
            }));
            await writeBookmarks([...samples.map((bookmark) => stampBookmarkLibrary(stampBookmarkOwner(bookmark, permission), libraryId)), ...data]);
            res.json({ success: true, count: samples.length });
        });
    } catch (error) {
        console.error("Sample Data Error:", error.message);
        res.status(500).json({ error: '加载示例数据失败' });
    }
});

module.exports = router;
