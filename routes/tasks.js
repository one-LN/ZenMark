// ─── Persistent task history routes ───────────────────────────────────────
const express = require('express');
const router = express.Router();
const { listTasks, getTask } = require('../services/task-store');
const { retryAiTask } = require('../services/ai-queue');
const { enqueueCoverJobs, getCoverQueueStatus } = require('../services/cover-queue');
const { readBookmarks } = require('../utils/data');

router.get('/', async (req, res) => {
    try {
        const tasks = await listTasks({
            type: req.query.type,
            state: req.query.state,
            limit: req.query.limit
        });
        res.json({ success: true, tasks });
    } catch (error) {
        console.error('[Tasks] List error:', error.message);
        res.status(500).json({ success: false, error: '读取任务历史失败' });
    }
});

router.get('/:id', async (req, res) => {
    try {
        const task = await getTask(req.params.id);
        if (!task) return res.status(404).json({ success: false, error: '任务不存在' });
        res.json({ success: true, task });
    } catch (error) {
        console.error('[Tasks] Get error:', error.message);
        res.status(500).json({ success: false, error: '读取任务失败' });
    }
});

router.post('/:id/retry', async (req, res) => {
    try {
        const task = await getTask(req.params.id);
        if (!task) return res.status(404).json({ success: false, error: '任务不存在' });

        if (task.type === 'ai-recognition') {
            const result = await retryAiTask(task.id);
            return res.status(202).json(result);
        }

        if (task.type === 'cover-refresh' || task.type === 'cover-batch-refresh') {
            const ids = Array.isArray(task.payload?.ids) ? task.payload.ids.map(String) : [];
            if (ids.length === 0) {
                return res.status(400).json({ success: false, error: '该封面任务没有可重试的书签 ID' });
            }
            const idSet = new Set(ids);
            const data = await readBookmarks();
            const selected = data.filter((bookmark) => idSet.has(String(bookmark.id)));
            const queueResult = enqueueCoverJobs(selected, {
                force: true,
                source: task.type === 'cover-batch-refresh' ? 'batch-cover-refresh' : 'manual'
            });
            return res.status(202).json({
                success: true,
                requested: ids.length,
                matched: selected.length,
                ...queueResult,
                queue: getCoverQueueStatus()
            });
        }

        res.status(400).json({ success: false, error: '该任务类型暂不支持重试' });
    } catch (error) {
        console.error('[Tasks] Retry error:', error.message);
        res.status(500).json({ success: false, error: '重试任务失败' });
    }
});

module.exports = router;
