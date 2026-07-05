// ─── 搜索摘要兜底：Google / Bing / Baidu ─────────────────────────────────
const axios = require('axios');
const cheerio = require('cheerio');
const { TIMING } = require('../utils/constants');
const { cleanVisibleText } = require('../utils/content-quality');

const DEFAULT_PROVIDERS = ['google', 'bing'];
const DEFAULT_MAX_RESULTS = 3;
const SEARCH_TIMEOUT = Math.min(
    parseInt(process.env.SEARCH_FALLBACK_TIMEOUT, 10) || TIMING.SCRAPE_TIMEOUT || 8000,
    10000
);

function isEnabled() {
    return ['1', 'true', 'yes', 'on'].includes(String(process.env.SEARCH_FALLBACK_ENABLED || '').trim().toLowerCase());
}

function configuredProviders() {
    const raw = String(process.env.SEARCH_FALLBACK_PROVIDERS || '').trim();
    const providers = raw
        ? raw.split(/[,，\s]+/).map((item) => item.trim().toLowerCase()).filter(Boolean)
        : DEFAULT_PROVIDERS;
    return [...new Set(providers)].filter((name) => ['google', 'bing', 'baidu'].includes(name));
}

function maxResults() {
    const parsed = parseInt(process.env.SEARCH_FALLBACK_MAX_RESULTS, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_MAX_RESULTS;
    return Math.min(parsed, 5);
}

function hostnameFromUrl(url) {
    try {
        return new URL(url).hostname.replace(/^www\./i, '');
    } catch {
        return '';
    }
}

function brandTokenFromHost(host = '') {
    const first = String(host || '')
        .replace(/^www\./i, '')
        .split('.')[0]
        .replace(/[^a-z0-9\u4e00-\u9fa5-]+/gi, '')
        .toLowerCase();
    return first.length >= 3 ? first : '';
}

function buildQuery(url, metadata = {}) {
    const host = hostnameFromUrl(url);
    const title = cleanVisibleText(metadata.title, 80);
    if (title && host) return `${title} site:${host}`;
    if (host) return `site:${host}`;
    return cleanVisibleText(url, 120);
}

function buildRelaxedQuery(url, metadata = {}) {
    const host = hostnameFromUrl(url);
    const title = cleanVisibleText(metadata.title, 80);
    if (title && host) return `"${host}" ${title}`;
    return host ? `"${host}"` : cleanVisibleText(url, 120);
}

function buildBrandQuery(url, metadata = {}) {
    const host = hostnameFromUrl(url);
    const token = brandTokenFromHost(host);
    const title = cleanVisibleText(metadata.title, 80);
    if (title && token && title.toLowerCase() !== token) return `${title} ${token}`;
    return token || title || cleanVisibleText(url, 120);
}

function metadataQueries(metadata = {}) {
    return Array.isArray(metadata.searchQueries)
        ? metadata.searchQueries.map((item) => cleanVisibleText(item, 160)).filter(Boolean)
        : [];
}

function normalizeSearchUrl(rawHref = '') {
    const href = String(rawHref || '').trim();
    if (!href) return '';
    if (href.startsWith('/url?')) {
        try {
            const parsed = new URL(`https://www.google.com${href}`);
            return parsed.searchParams.get('q') || '';
        } catch {
            return '';
        }
    }
    if (/^https?:\/\//i.test(href)) return href;
    return '';
}

function isUsefulResultUrl(resultUrl = '') {
    if (!resultUrl) return false;
    try {
        const host = new URL(resultUrl).hostname;
        return !/(^|\.)google\./i.test(host) &&
            !/(^|\.)bing\./i.test(host) &&
            !/(^|\.)baidu\./i.test(host) &&
            !/(^|\.)microsoft\./i.test(host);
    } catch {
        return false;
    }
}

function matchesTarget(item = {}, targetHost = '') {
    if (!targetHost) return true;
    const normalizedHost = targetHost.replace(/^www\./i, '').toLowerCase();
    const brandToken = brandTokenFromHost(normalizedHost);
    try {
        const resultHost = new URL(item.url).hostname.replace(/^www\./i, '').toLowerCase();
        if (resultHost === normalizedHost || resultHost.endsWith(`.${normalizedHost}`)) return true;
    } catch {}
    const text = `${item.title || ''} ${item.snippet || ''}`.toLowerCase();
    return text.includes(normalizedHost) ||
        text.includes('site:' + normalizedHost) ||
        (!!brandToken && text.includes(brandToken));
}

function uniqueResults(results = [], limit = DEFAULT_MAX_RESULTS, targetHost = '') {
    const seen = new Set();
    const output = [];
    for (const item of results) {
        const title = cleanVisibleText(item.title, 120);
        const snippet = cleanVisibleText(item.snippet, 320);
        const url = normalizeSearchUrl(item.url);
        if (!title || !isUsefulResultUrl(url)) continue;
        if (targetHost && !matchesTarget({ ...item, url }, targetHost)) continue;
        const key = url.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        output.push({
            provider: item.provider,
            title,
            snippet,
            url
        });
        if (output.length >= limit) break;
    }
    return output;
}

async function fetchSearchHtml(endpoint, query) {
    const response = await axios.get(endpoint, {
        timeout: SEARCH_TIMEOUT,
        responseType: 'text',
        params: query,
        headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
        },
        validateStatus: (status) => status >= 200 && status < 400
    });
    return String(response.data || '');
}

function parseGoogle(html) {
    const $ = cheerio.load(html);
    const results = [];
    $('a').each((_, link) => {
        const $link = $(link);
        const title = cleanVisibleText($link.find('h3').first().text(), 120);
        if (!title) return;
        const containerText = cleanVisibleText($link.closest('div').parent().text(), 420);
        const snippet = containerText.replace(title, '').trim();
        results.push({
            provider: 'google',
            title,
            snippet,
            url: normalizeSearchUrl($link.attr('href') || '')
        });
    });
    return results;
}

function parseBing(html) {
    const $ = cheerio.load(html);
    const results = [];
    $('li.b_algo').each((_, item) => {
        const $item = $(item);
        results.push({
            provider: 'bing',
            title: cleanVisibleText($item.find('h2 a').first().text(), 120),
            snippet: cleanVisibleText($item.find('p').first().text(), 320),
            url: normalizeSearchUrl($item.find('h2 a').first().attr('href') || '')
        });
    });
    return results;
}

function parseBaidu(html) {
    const $ = cheerio.load(html);
    const results = [];
    $('.result, .c-container').each((_, item) => {
        const $item = $(item);
        const $link = $item.find('h3 a').first();
        results.push({
            provider: 'baidu',
            title: cleanVisibleText($link.text(), 120),
            snippet: cleanVisibleText($item.find('.c-abstract').first().text() || $item.text(), 320),
            url: normalizeSearchUrl($link.attr('href') || '')
        });
    });
    return results;
}

async function fetchProvider(provider, query, limit) {
    if (provider === 'google') {
        const html = await fetchSearchHtml('https://www.google.com/search', { q: query, hl: 'zh-CN', num: limit });
        return uniqueResults(parseGoogle(html), limit);
    }
    if (provider === 'bing') {
        const html = await fetchSearchHtml('https://www.bing.com/search', { q: query, setlang: 'zh-CN', count: limit });
        return uniqueResults(parseBing(html), limit);
    }
    if (provider === 'baidu') {
        const html = await fetchSearchHtml('https://www.baidu.com/s', { wd: query, rn: limit });
        return uniqueResults(parseBaidu(html), limit);
    }
    return [];
}

function buildSearchEvidence(results = []) {
    return results
        .map((item, index) => `${index + 1}. [${item.provider}] ${item.title}${item.snippet ? `：${item.snippet}` : ''}`)
        .join('\n')
        .slice(0, 1200);
}

async function fetchSearchFallback(url, metadata = {}) {
    if (!isEnabled()) {
        return { enabled: false, results: [], evidence: '', providers: [] };
    }

    const query = buildQuery(url, metadata);
    if (!query) return { enabled: true, results: [], evidence: '', providers: configuredProviders() };

    const limit = maxResults();
    const providers = configuredProviders();
    const targetHost = hostnameFromUrl(url);
    const results = [];
    const queries = [...new Set([
        ...metadataQueries(metadata),
        query,
        buildRelaxedQuery(url, metadata),
        buildBrandQuery(url, metadata)
    ].filter(Boolean))];

    for (const currentQuery of queries) {
        for (const provider of providers) {
            try {
                const providerResults = await fetchProvider(provider, currentQuery, limit);
                results.push(...providerResults);
                if (uniqueResults(results, limit, targetHost).length >= limit) break;
            } catch (err) {
                console.warn(`[Search Fallback] ${provider} failed:`, err.message);
            }
        }
        if (uniqueResults(results, limit, targetHost).length > 0) break;
    }

    const unique = uniqueResults(results, limit, targetHost);
    return {
        enabled: true,
        providers,
        query,
        results: unique,
        evidence: buildSearchEvidence(unique)
    };
}

module.exports = {
    fetchSearchFallback,
    buildSearchEvidence,
    parseGoogle,
    parseBing,
    parseBaidu
};
