// ─── 解析 Netscape Bookmark HTML 格式 ────────────────────────────────────
const cheerio = require('cheerio');

/**
 * 解析浏览器导出的书签 HTML（Netscape 格式）
 */
function parseBookmarkHtml(html) {
    const $ = cheerio.load(html);
    const results = [];
    $('a[href]').each((_, el) => {
        const a = $(el);
        const href = a.attr('href') || '';
        if (!href.startsWith('http')) return;
        const title = a.text().trim() || '未命名';
        const addDate = a.attr('add_date');
        let createdAt = '';
        if (addDate) {
            const ts = parseInt(addDate, 10);
            if (ts > 0) createdAt = new Date(ts * 1000).toISOString();
        }
        results.push({ url: href, title, createdAt });
    });
    return results;
}

module.exports = { parseBookmarkHtml };
