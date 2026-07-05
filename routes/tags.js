// ─── 标签路由 ─────────────────────────────────────────────────────────────
const express = require('express');
const router = express.Router();
const { readBookmarks } = require('../utils/data');
const { getRequestLibraryId, scopeBookmarksToLibrary } = require('../utils/family-store');

// GET /api/tags — 获取所有标签（去重、排序）
router.get('/', async (req, res) => {
    try {
        const data = scopeBookmarksToLibrary(await readBookmarks(), getRequestLibraryId(req));
        const allTags = new Set();
        data.forEach(b => {
            if (Array.isArray(b.tags)) {
                b.tags.forEach(t => allTags.add(t));
            }
        });
        const sorted = [...allTags].sort((a, b) => a.localeCompare(b, 'zh-CN'));
        res.json(sorted);
    } catch (error) {
        console.error("Tags Error:", error.message);
        res.status(500).json({ error: '获取标签失败' });
    }
});

module.exports = router;
