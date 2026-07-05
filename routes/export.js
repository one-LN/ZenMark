// ─── 数据导出路由 ─────────────────────────────────────────────────────────
const express = require('express');
const router = express.Router();
const { readBookmarks } = require('../utils/data');
const { escapeAttr, escapeText, csvEscape } = require('../utils/helpers');
const { getRequestLibraryId, scopeBookmarksToLibrary } = require('../utils/family-store');

// GET /api/export — 导出书签（支持 json/html/csv 格式）
router.get('/', async (req, res) => {
    try {
        const data = scopeBookmarksToLibrary(await readBookmarks(), getRequestLibraryId(req));
        const format = (req.query.format || 'json').toLowerCase();

        if (format === 'html') {
            // 导出为 Netscape Bookmark HTML 格式（可导入浏览器）
            const htmlRows = data.map(b => {
                const addDate = b.createdAt ? Math.floor(new Date(b.createdAt).getTime() / 1000) : '';
                return `    <DT><A HREF="${escapeAttr(b.url)}" ADD_DATE="${addDate}">${escapeText(b.title)}</A>`;
            }).join('\n');
            const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>ZenMark Bookmarks</TITLE>
<H1>ZenMark 书签导出</H1>
<DL><p>
${htmlRows}
</DL><p>`;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.setHeader('Content-Disposition', 'attachment; filename="zenmark_bookmarks.html"');
            return res.send(html);
        }

        if (format === 'csv') {
            const header = 'title,url,description,tags,createdAt\n';
            const rows = data.map(b =>
                `"${csvEscape(b.title)}","${csvEscape(b.url)}","${csvEscape(b.description)}","${csvEscape((b.tags || []).join(';'))}","${csvEscape(b.createdAt || '')}"`
            ).join('\n');
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', 'attachment; filename="zenmark_bookmarks.csv"');
            // UTF-8 BOM for Excel
            return res.send('\uFEFF' + header + rows);
        }

        // 默认 JSON 格式
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="zenmark_bookmarks.json"');
        res.json(data);
    } catch (error) {
        console.error("Export Error:", error.message);
        res.status(500).json({ error: '导出失败' });
    }
});

module.exports = router;
