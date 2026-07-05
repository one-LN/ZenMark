// ─── 元数据抓取兜底链路：站点适配器 / oEmbed / Jina Reader ────────────────
const axios = require('axios');
const { TIMING } = require('../utils/constants');
const { cleanVisibleText, getQualityPatch } = require('../utils/content-quality');
const { fetchSearchFallback } = require('./search-fallbacks');
const { resolveSiteMetadata } = require('./site-resolvers');

const FALLBACK_TIMEOUT = Math.min(TIMING.SCRAPE_TIMEOUT || 8000, 8000);

function safeUrl(value) {
    try {
        return new URL(value);
    } catch {
        return null;
    }
}

function safeDecode(value) {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

function normalizeResult(result = {}, source = 'fallback') {
    const normalized = {
        title: cleanVisibleText(result.title, 100),
        description: cleanVisibleText(result.description, 500),
        contentText: cleanVisibleText(result.contentText, 1200),
        ogImage: cleanVisibleText(result.ogImage, 2048),
        siteName: cleanVisibleText(result.siteName, 200),
        publishDate: cleanVisibleText(result.publishDate, 50),
        fallbackSource: source,
        structuredEvidence: cleanVisibleText(result.structuredEvidence, 1200),
        searchQueries: Array.isArray(result.searchQueries) ? result.searchQueries.filter(Boolean).slice(0, 4) : [],
        categoryHint: cleanVisibleText(result.categoryHint, 50),
        tagHints: Array.isArray(result.tagHints) ? result.tagHints.filter(Boolean).slice(0, 8) : []
    };
    const quality = getQualityPatch({
        ...normalized,
        fetchStatus: normalized.title || normalized.description ? 'partial' : 'unknown',
        confidence: normalized.title || normalized.description ? 'medium' : 'low',
        needsReview: true
    });
    return { ...normalized, ...quality };
}

function hasUsefulMetadata(data = {}) {
    return !!(cleanVisibleText(data.title) || cleanVisibleText(data.description));
}

function mergeMetadata(base = {}, fallback = {}) {
    if (!fallback || !hasUsefulMetadata(fallback)) return base;
    const originalError = base.fetchError || fallback.fetchError || '';
    return {
        ...base,
        title: cleanVisibleText(base.title, 100) || fallback.title || '',
        description: cleanVisibleText(base.description, 500) || fallback.description || '',
        contentText: cleanVisibleText(base.contentText, 1200) || fallback.contentText || '',
        ogImage: base.ogImage || fallback.ogImage || '',
        siteName: base.siteName || fallback.siteName || '',
        publishDate: base.publishDate || fallback.publishDate || '',
        fallbackSource: fallback.fallbackSource || base.fallbackSource || '',
        structuredEvidence: fallback.structuredEvidence || base.structuredEvidence || '',
        searchQueries: fallback.searchQueries?.length ? fallback.searchQueries : (base.searchQueries || []),
        categoryHint: fallback.categoryHint || base.categoryHint || '',
        tagHints: fallback.tagHints?.length ? fallback.tagHints : (base.tagHints || []),
        fetchStatus: base.fetchStatus === 'success' ? 'success' : 'partial',
        fetchError: originalError,
        confidence: base.fetchStatus === 'success' ? (base.confidence || 'medium') : 'medium',
        needsReview: base.fetchStatus === 'success' ? base.needsReview === true : true
    };
}

async function getJson(url, options = {}) {
    const response = await axios.get(url, {
        timeout: FALLBACK_TIMEOUT,
        headers: {
            'User-Agent': 'ZenMark/5.0 metadata fallback',
            'Accept': 'application/json,text/plain,*/*'
        },
        ...options
    });
    return response.data;
}

function githubAdapterUrl(parsed) {
    if (!parsed || !/(^|\.)github\.com$/i.test(parsed.hostname)) return null;
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    return {
        owner: parts[0],
        repo: parts[1].replace(/\.git$/i, '')
    };
}

async function fetchGithub(parsed) {
    const repo = githubAdapterUrl(parsed);
    if (!repo) return null;
    const apiUrl = `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}`;
    const data = await getJson(apiUrl);
    return normalizeResult({
        title: data.full_name || `${repo.owner}/${repo.repo}`,
        description: data.description || '',
        ogImage: data.owner?.avatar_url || '',
        siteName: 'GitHub',
        publishDate: data.created_at || ''
    }, 'github');
}

function npmPackageName(parsed) {
    if (!parsed) return '';
    if (/(^|\.)npmjs\.com$/i.test(parsed.hostname)) {
        const parts = parsed.pathname.split('/').filter(Boolean);
        if (parts[0] === 'package' && parts[1]) {
            return parts[1].startsWith('@') && parts[2] ? `${parts[1]}/${parts[2]}` : parts[1];
        }
    }
    if (/^registry\.npmjs\.org$/i.test(parsed.hostname)) {
        return safeDecode(parsed.pathname.replace(/^\/+/, '').split('/')[0] || '');
    }
    return '';
}

async function fetchNpm(parsed) {
    const packageName = npmPackageName(parsed);
    if (!packageName) return null;
    const data = await getJson(`https://registry.npmjs.org/${encodeURIComponent(packageName).replace('%2F', '/')}`);
    const latest = data['dist-tags']?.latest;
    const version = latest ? data.versions?.[latest] : null;
    return normalizeResult({
        title: data.name || packageName,
        description: data.description || version?.description || '',
        siteName: 'npm',
        publishDate: latest ? data.time?.[latest] : ''
    }, 'npm');
}

function localSiteAdapter(parsed) {
    if (!parsed) return null;
    const host = parsed.hostname.replace(/^www\./i, '');
    const pathParts = parsed.pathname.split('/').filter(Boolean).map(safeDecode);

    if (/(^|\.)youtube\.com$|^youtu\.be$/i.test(host)) {
        return normalizeResult({ title: 'YouTube 视频', siteName: 'YouTube' }, 'youtube');
    }
    if (/(^|\.)bilibili\.com$/i.test(host)) {
        const bv = pathParts.find((part) => /^BV/i.test(part));
        return normalizeResult({ title: bv ? `Bilibili 视频 ${bv}` : 'Bilibili 内容', siteName: 'Bilibili' }, 'bilibili');
    }
    if (/(^|\.)douban\.com$/i.test(host)) {
        return normalizeResult({ title: pathParts.length ? `豆瓣 ${pathParts.join(' ')}` : '豆瓣内容', siteName: '豆瓣' }, 'douban');
    }
    if (/(^|\.)zhihu\.com$/i.test(host)) {
        return normalizeResult({ title: pathParts.length ? `知乎 ${pathParts.join(' ')}` : '知乎内容', siteName: '知乎' }, 'zhihu');
    }
    return null;
}

async function fetchOEmbed(url) {
    const endpoints = [
        `https://noembed.com/embed?url=${encodeURIComponent(url)}`,
        `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`,
        `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(url)}`
    ];

    for (const endpoint of endpoints) {
        try {
            const data = await getJson(endpoint);
            if (!data || data.error) continue;
            const result = normalizeResult({
                title: data.title || '',
                description: data.author_name || data.provider_name || '',
                ogImage: data.thumbnail_url || '',
                siteName: data.provider_name || '',
                publishDate: data.upload_date || ''
            }, 'oembed');
            if (hasUsefulMetadata(result)) return result;
        } catch {}
    }
    return null;
}

async function fetchJinaReader(url) {
    if (!['1', 'true', 'yes', 'on'].includes(String(process.env.JINA_READER_ENABLED || '').trim().toLowerCase())) {
        return null;
    }
    const readerUrl = `https://r.jina.ai/http://r.jina.ai/http://${url}`;
    const response = await axios.get(readerUrl, {
        timeout: Math.max(FALLBACK_TIMEOUT, 12000),
        responseType: 'text',
        headers: { 'User-Agent': 'ZenMark/5.0 metadata fallback', 'Accept': 'text/plain' }
    });
    const text = String(response.data || '');
    const title = (text.match(/^Title:\s*(.+)$/im) || [])[1] || '';
    const lines = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !/^(Title|URL Source|Published Time):/i.test(line));
    return normalizeResult({
        title,
        description: lines.slice(0, 3).join(' ').slice(0, 300),
        contentText: lines.slice(0, 12).join(' ').slice(0, 1200)
    }, 'jina');
}

async function enrichWithMetadataFallbacks(url, baseData = {}) {
    const parsed = safeUrl(url);
    const shouldFallback = !hasUsefulMetadata(baseData) || ['blocked', 'failed', 'partial'].includes(baseData.fetchStatus);
    if (!shouldFallback) return baseData;

    const attempts = [
        () => fetchGithub(parsed),
        () => fetchNpm(parsed),
        () => Promise.resolve(localSiteAdapter(parsed)),
        () => {
            const resolved = resolveSiteMetadata(parsed);
            return Promise.resolve(resolved ? normalizeResult(resolved, 'site-resolver') : null);
        },
        () => fetchOEmbed(url),
        () => fetchJinaReader(url)
    ];

    let result = baseData;
    for (const attempt of attempts) {
        try {
            const fallback = await attempt();
            if (!fallback) continue;
            if (fallback.results && Array.isArray(fallback.results)) {
                result = {
                    ...result,
                    searchEvidence: fallback.evidence || '',
                    searchResults: fallback.results
                };
                continue;
            }
            if (!hasUsefulMetadata(fallback)) continue;
            result = mergeMetadata(result, fallback);
            if (cleanVisibleText(result.title) && cleanVisibleText(result.description)) break;
        } catch (err) {
            console.warn('[Metadata Fallback] failed:', err.message);
        }
    }
    try {
        const searchFallback = await fetchSearchFallback(url, result);
        if (searchFallback?.results?.length) {
            result = {
                ...result,
                searchEvidence: searchFallback.evidence || '',
                searchResults: searchFallback.results
            };
        }
    } catch (err) {
        console.warn('[Metadata Fallback] search failed:', err.message);
    }
    return result;
}

module.exports = {
    enrichWithMetadataFallbacks,
    fetchOEmbed,
    fetchJinaReader
};
