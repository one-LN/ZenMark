// ─── URL 规范化与去重 ──────────────────────────────────────────────────────

/**
 * 规范化 URL：统一协议、去 www、去尾部斜杠
 */
function normalizeUrl(urlStr) {
    try {
        const u = new URL(urlStr);
        let host = u.hostname.toLowerCase();
        if (host.startsWith('www.')) host = host.slice(4);
        let pathname = u.pathname.replace(/\/+$/, '') || '';
        const search = u.search || '';
        return `https://${host}${pathname}${search}`;
    } catch {
        return urlStr.toLowerCase().replace(/\/+$/, '');
    }
}

// 内存 URL 索引：normalizedUrl → bookmark id
const urlIndex = new Map();

// 构建索引（启动时调用）
function buildUrlIndex(bookmarks) {
    urlIndex.clear();
    for (const b of bookmarks) {
        const norm = normalizeUrl(b.url);
        if (norm) urlIndex.set(norm, b.id);
    }
    console.log(`[URL Index] Built index with ${urlIndex.size} entries`);
}

// 添加条目
function indexAdd(url, id) {
    const norm = normalizeUrl(url);
    if (norm) urlIndex.set(norm, id);
}

// 删除条目
function indexRemove(url) {
    const norm = normalizeUrl(url);
    if (norm) urlIndex.delete(norm);
}

// 查重（O(1) 查找）— 返回 bookmark id 或 null
function findDuplicateId(url) {
    const norm = normalizeUrl(url);
    return norm ? (urlIndex.get(norm) || null) : null;
}

/**
 * 在书签列表中查找 URL 重复项
 */
function findDuplicate(bookmarks, url) {
    const id = findDuplicateId(url);
    if (!id) return null;
    return bookmarks.find(b => b.id === id) || null;
}

module.exports = { normalizeUrl, findDuplicate, buildUrlIndex, indexAdd, indexRemove, findDuplicateId };
