// ─── AI queue routes ──────────────────────────────────────────────────────
const express = require('express');
const router = express.Router();
const {
    enqueueAiRecognition,
    retryAiTask,
    pauseAiQueue,
    resumeAiQueue,
    getAiQueueStatus,
    getRecentAiTasks
} = require('../services/ai-queue');
const { getEmbeddingStats } = require('../services/embedding-store');
const { readBookmarks } = require('../utils/data');
const {
    getRequestLibraryId,
    getBookmarkLibraryId,
    scopeBookmarksToLibrary,
    getFamilyPermissionContext,
    requireFamilyBookmarkWrite,
    canManageBookmark
} = require('../utils/family-store');

router.get('/queue', async (req, res) => {
    try {
        res.json({
            success: true,
            queue: getAiQueueStatus(),
            tasks: await getRecentAiTasks(req.query.limit || 20),
            embeddings: await getEmbeddingStats()
        });
    } catch (error) {
        console.error('[AI Queue] Status error:', error.message);
        res.status(500).json({ success: false, error: '读取 AI 队列状态失败' });
    }
});

router.post('/queue', async (req, res) => {
    try {
        const ids = Array.isArray(req.body?.ids) ? req.body.ids : [req.body?.id];
        const idSet = new Set(ids.map((id) => String(id || '')).filter(Boolean));
        const libraryId = getRequestLibraryId(req);
        const permission = await getFamilyPermissionContext(req);
        requireFamilyBookmarkWrite(permission);
        const allowed = (await readBookmarks())
            .filter((bookmark) => idSet.has(String(bookmark.id || '')) && getBookmarkLibraryId(bookmark) === libraryId && canManageBookmark(bookmark, permission))
            .map((bookmark) => String(bookmark.id || ''));
        if (idSet.size > 0 && allowed.length === 0) {
            return res.status(403).json({ success: false, error: 'only the owner or an admin can run AI recognition for these bookmarks' });
        }
        const result = await enqueueAiRecognition(allowed, {
            force: req.body?.force !== false,
            source: req.body?.source || 'manual'
        });
        if (!result.success) {
            return res.status(400).json(result);
        }
        res.status(202).json(result);
    } catch (error) {
        console.error('[AI Queue] Enqueue error:', error.message);
        res.status(500).json({ success: false, error: '加入 AI 队列失败' });
    }
});

router.post('/queue/failed-fetch', async (req, res) => {
    try {
        const limit = Math.max(1, Math.min(100, parseInt(req.body?.limit ?? req.query?.limit, 10) || 100));
        const dryRun = req.body?.dryRun === true || req.query?.dryRun === 'true';
        const permission = await getFamilyPermissionContext(req);
        requireFamilyBookmarkWrite(permission);
        const data = scopeBookmarksToLibrary(await readBookmarks(), getRequestLibraryId(req));
        const candidates = data
            .filter((bookmark) => canManageBookmark(bookmark, permission))
            .filter((bookmark) => ['failed', 'blocked'].includes(String(bookmark.fetchStatus || '').toLowerCase()))
            .slice(0, limit);
        const ids = candidates.map((bookmark) => String(bookmark.id || '')).filter(Boolean);
        if (dryRun) {
            return res.json({
                success: true,
                dryRun: true,
                matched: ids.length,
                requested: candidates.length,
                queue: getAiQueueStatus()
            });
        }
        const result = await enqueueAiRecognition(ids, {
            force: req.body?.force !== false,
            source: 'failed-fetch-review'
        });
        if (!result.success) {
            return res.status(400).json({ ...result, matched: ids.length });
        }
        res.status(202).json({
            ...result,
            matched: ids.length,
            requested: candidates.length
        });
    } catch (error) {
        console.error('[AI Queue] Failed fetch enqueue error:', error.message);
        res.status(500).json({ success: false, error: '抓取失败项加入 AI 队列失败' });
    }
});

router.post('/queue/pause', (req, res) => {
    res.json({ success: true, queue: pauseAiQueue() });
});

router.post('/queue/resume', (req, res) => {
    res.json({ success: true, queue: resumeAiQueue() });
});

router.post('/queue/:taskId/retry', async (req, res) => {
    try {
        const result = await retryAiTask(req.params.taskId);
        if (!result.success) {
            return res.status(404).json(result);
        }
        res.status(202).json(result);
    } catch (error) {
        console.error('[AI Queue] Retry error:', error.message);
        res.status(500).json({ success: false, error: '重试 AI 任务失败' });
    }
});

module.exports = router;
