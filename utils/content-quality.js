// ─── 内容质量与抓取污染清洗 ────────────────────────────────────────────────

const BAD_SCRAPE_TEXT = /(Cloudflare|cf-challenge|反爬|反爬虫|无法自动获取|请手动填写|解析失败|暂无描述|未命名页面|access denied|captcha|网站已屏蔽|屏蔽自动抓取|无法访问该链接|checking your browser|just a moment|attention required|enable javascript|forbidden|403|503)/i;

const FETCH_STATUSES = new Set(['success', 'partial', 'blocked', 'failed', 'unknown']);
const CONFIDENCE_LEVELS = new Set(['high', 'medium', 'low']);

function normalizeText(value) {
    return String(value ?? '').trim();
}

function isBadScrapeText(value) {
    const text = normalizeText(value);
    return !!text && BAD_SCRAPE_TEXT.test(text);
}

function isUsefulText(value) {
    const text = normalizeText(value);
    return !!text && !isBadScrapeText(text);
}

function cleanVisibleText(value, maxLen = 500) {
    const text = normalizeText(value);
    if (!text || isBadScrapeText(text)) return '';
    return text.slice(0, maxLen);
}

function cleanTags(tags) {
    if (!Array.isArray(tags)) return [];
    const result = [];
    const seen = new Set();
    for (const tag of tags) {
        const text = cleanVisibleText(tag, 30);
        if (!text) continue;
        const key = text.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        result.push(text);
    }
    return result;
}

function normalizeFetchStatus(value, fallback = 'unknown') {
    const status = normalizeText(value).toLowerCase();
    return FETCH_STATUSES.has(status) ? status : fallback;
}

function normalizeConfidence(value, fallback = 'medium') {
    const confidence = normalizeText(value).toLowerCase();
    return CONFIDENCE_LEVELS.has(confidence) ? confidence : fallback;
}

function booleanFrom(value, fallback = false) {
    if (typeof value === 'boolean') return value;
    if (value === undefined || value === null || value === '') return fallback;
    return ['1', 'true', 'yes', 'on', '是'].includes(String(value).trim().toLowerCase());
}

function inferFetchError(source = {}) {
    const text = [
        source.fetchError,
        source.title,
        source.description,
        source.category,
        ...(Array.isArray(source.tags) ? source.tags : [])
    ].map(normalizeText).filter(Boolean).join(' ');

    if (/cloudflare|cf-challenge|checking your browser|just a moment|attention required/i.test(text)) return 'cloudflare';
    if (/captcha/i.test(text)) return 'captcha';
    if (/access denied|forbidden|403/i.test(text)) return 'access_denied';
    if (/503/i.test(text)) return 'unavailable';
    if (/反爬|屏蔽|无法自动获取/i.test(text)) return 'anti_bot';
    if (/解析失败|无法访问|网络错误/i.test(text)) return 'fetch_failed';
    if (isBadScrapeText(text)) return 'bad_scrape_text';
    return '';
}

function hasBadScrapeFields(source = {}) {
    return [
        source.title,
        source.description,
        source.category,
        ...(Array.isArray(source.tags) ? source.tags : [])
    ].some(isBadScrapeText);
}

function getQualityPatch(source = {}, defaults = {}) {
    const badFields = hasBadScrapeFields(source);
    const explicitStatus = normalizeFetchStatus(source.fetchStatus, '');
    const error = cleanVisibleText(source.fetchError, 80) || inferFetchError(source);
    const status = explicitStatus ||
        (badFields ? (error === 'cloudflare' || error === 'captcha' || error === 'access_denied' || error === 'anti_bot' ? 'blocked' : 'failed') : '') ||
        normalizeFetchStatus(defaults.fetchStatus, 'unknown');
    const forcedReview = badFields || ['blocked', 'failed'].includes(status);

    return {
        fetchStatus: status,
        fetchError: forcedReview ? (error || 'bad_scrape_text') : cleanVisibleText(source.fetchError || defaults.fetchError || '', 80),
        confidence: forcedReview
            ? 'low'
            : normalizeConfidence(source.confidence, normalizeConfidence(defaults.confidence, 'medium')),
        needsReview: forcedReview || booleanFrom(source.needsReview, booleanFrom(defaults.needsReview, false))
    };
}

function fallbackTitleFromUrl(url) {
    try {
        const parsed = new URL(url);
        const path = parsed.pathname
            .split('/')
            .filter(Boolean)
            .pop();
        return decodeURIComponent(path || parsed.hostname).replace(/[-_]+/g, ' ').trim().slice(0, 80);
    } catch {
        return '';
    }
}

function cleanBookmarkLike(input = {}, defaults = {}) {
    const quality = getQualityPatch(input, defaults);
    return {
        title: cleanVisibleText(input.title, 100),
        description: cleanVisibleText(input.description, 500),
        category: cleanVisibleText(input.category, 50),
        tags: cleanTags(input.tags),
        fetchStatus: quality.fetchStatus,
        fetchError: quality.fetchError,
        confidence: quality.confidence,
        needsReview: quality.needsReview
    };
}

module.exports = {
    BAD_SCRAPE_TEXT,
    isBadScrapeText,
    isUsefulText,
    cleanVisibleText,
    cleanTags,
    normalizeFetchStatus,
    normalizeConfidence,
    getQualityPatch,
    fallbackTitleFromUrl,
    cleanBookmarkLike
};
