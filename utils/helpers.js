// ─── 通用工具函数 ──────────────────────────────────────────────────────────
const { cleanTags } = require('./content-quality');

/**
 * 清理字符串：去首尾空格、截断长度
 */
function sanitize(str, maxLen = 200) {
    if (typeof str !== 'string') return '';
    return str.trim().slice(0, maxLen);
}

/**
 * 生成唯一书签ID
 * 使用时间戳+随机字符串组合，确保高并发下也不会重复
 */
function generateId() {
    return `${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
}

/**
 * 校验 URL 是否合法（仅允许 http/https）
 */
function isValidUrl(str) {
    try {
        const url = new URL(str);
        return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
        return false;
    }
}

/**
 * 清理标签数组：去重、去空、截断
 */
function sanitizeTags(tags) {
    return cleanTags(Array.isArray(tags) ? tags : []);
}

// HTML/CSV 转义工具
function escapeAttr(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeText(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function csvEscape(str) {
    return String(str || '').replace(/"/g, '""');
}

module.exports = { sanitize, generateId, isValidUrl, sanitizeTags, escapeAttr, escapeText, csvEscape };
