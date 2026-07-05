// ─── Persistent async AI recognition queue ───────────────────────────────
const { readBookmarks, writeBookmarks, withWriteLock } = require('../utils/data');
const { analyzeUrlMetadata, getExistingCategories } = require('./metadata-analysis');
const { createTask, updateTask, getTask, findRecoverableTasks, listTasks } = require('./task-store');
const {
    updateBookmarkEmbedding,
    findSimilarBookmarks,
    buildSimilarHints
} = require('./embedding-store');

const AI_QUEUE_CONCURRENCY = Math.max(1, Math.min(3, parseInt(process.env.AI_QUEUE_CONCURRENCY, 10) || 1));
const AI_QUEUE_INTERVAL_MS = Math.max(0, parseInt(process.env.AI_QUEUE_INTERVAL_MS, 10) || 250);
const AI_QUEUE_AUTO_RECOVER = ['1', 'true', 'yes', 'on'].includes(String(process.env.AI_QUEUE_AUTO_RECOVER || '').trim().toLowerCase());

const pendingTaskIds = [];
const runningTaskIds = new Set();
let activeWorkers = 0;
let manualPaused = false;
let lastError = null;

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function enqueueTaskId(taskId) {
    if (!taskId || pendingTaskIds.includes(taskId) || runningTaskIds.has(taskId)) return;
    pendingTaskIds.push(taskId);
}

function normalizeIds(ids) {
    return (Array.isArray(ids) ? ids : [ids])
        .map((id) => String(id || '').trim())
        .filter(Boolean);
}

async function markBookmarksAiQueued(ids, taskId) {
    const idSet = new Set(ids);
    await withWriteLock(async () => {
        const data = await readBookmarks();
        let changed = false;
        const now = new Date().toISOString();
        data.forEach((bookmark) => {
            if (!idSet.has(String(bookmark.id))) return;
            bookmark.aiStatus = 'pending';
            bookmark.aiTaskId = taskId;
            bookmark.aiError = '';
            bookmark.aiUpdatedAt = now;
            changed = true;
        });
        if (changed) await writeBookmarks(data);
    });
}

async function resetInterruptedAiStatuses(ids, taskId) {
    const idSet = new Set(normalizeIds(ids));
    if (idSet.size === 0) return;
    await withWriteLock(async () => {
        const data = await readBookmarks();
        let changed = false;
        const now = new Date().toISOString();
        data.forEach((bookmark) => {
            if (!idSet.has(String(bookmark.id))) return;
            if (!['running', 'pending'].includes(String(bookmark.aiStatus || ''))) return;
            bookmark.aiStatus = 'pending';
            bookmark.aiTaskId = taskId;
            bookmark.aiError = '';
            bookmark.aiUpdatedAt = now;
            changed = true;
        });
        if (changed) await writeBookmarks(data);
    });
}


async function enqueueAiRecognition(ids, options = {}) {
    const cleanIds = normalizeIds(ids);
    if (cleanIds.length === 0) {
        return { success: false, error: '请选择要重新 AI 识别的书签' };
    }

    const task = await createTask('ai-recognition', {
        title: cleanIds.length > 1 ? `批量 AI 识别 ${cleanIds.length} 条` : 'AI 重新识别',
        state: 'queued',
        phase: '等待识别',
        message: `已加入 AI 队列，共 ${cleanIds.length} 条`,
        total: cleanIds.length,
        payload: {
            ids: cleanIds,
            force: options.force !== false,
            source: options.source || 'manual'
        }
    });

    await markBookmarksAiQueued(cleanIds, task.id);
    enqueueTaskId(task.id);
    startAiQueue();
    return { success: true, task, queue: getAiQueueStatus() };
}

function mergeAiData(bookmark = {}, aiData = {}, taskId = '', provider = '', options = {}) {
    const force = options.force !== false;
    const shouldReplace = force || bookmark.needsReview === true || bookmark.confidence === 'low';
    const next = { ...bookmark };

    if (shouldReplace || !next.title) next.title = aiData.title || next.title;
    if (shouldReplace || !next.description) next.description = aiData.description || next.description || '';
    if (shouldReplace || !next.category || next.category === '其他' || next.category === '未分类') {
        next.category = aiData.category || next.category || '其他';
    }
    if ((shouldReplace || !Array.isArray(next.tags) || next.tags.length === 0) && Array.isArray(aiData.tags)) {
        next.tags = aiData.tags;
    }
    if (aiData.ogImage && (!next.ogImage || force)) next.ogImage = aiData.ogImage;
    if (aiData.siteName) next.siteName = aiData.siteName;
    if (aiData.publishDate) next.publishDate = aiData.publishDate;

    next.fetchStatus = aiData.fetchStatus || next.fetchStatus || 'unknown';
    next.fetchError = aiData.fetchError || '';
    next.confidence = aiData.confidence || next.confidence || 'medium';
    next.needsReview = aiData.needsReview === true;
    next.aiStatus = 'success';
    next.aiProvider = provider || '';
    next.aiError = '';
    next.aiTaskId = taskId;
    next.aiUpdatedAt = new Date().toISOString();
    next.updatedAt = next.aiUpdatedAt;
    return next;
}

async function processBookmark(task, bookmarkId, index, total) {
    const force = task.payload?.force !== false;
    let bookmark = null;
    let snapshot = [];
    await withWriteLock(async () => {
        snapshot = await readBookmarks();
        bookmark = snapshot.find((item) => String(item.id) === String(bookmarkId)) || null;
    });

    if (!bookmark) {
        throw new Error(`书签不存在：${bookmarkId}`);
    }

    await withWriteLock(async () => {
        const data = await readBookmarks();
        const idx = data.findIndex((item) => String(item.id) === String(bookmarkId));
        if (idx === -1) return;
        data[idx].aiStatus = 'running';
        data[idx].aiTaskId = task.id;
        data[idx].aiError = '';
        data[idx].aiUpdatedAt = new Date().toISOString();
        await writeBookmarks(data);
    });

    await updateTask(task.id, {
        state: 'running',
        phase: 'AI 识别',
        message: `正在识别 ${index + 1}/${total}：${bookmark.title || bookmark.url}`,
        processed: index,
        progress: total ? 5 + (85 * index / total) : 5
    });

    const similar = await findSimilarBookmarks(bookmark, snapshot, { limit: 5 }).catch(() => []);
    const similarHints = buildSimilarHints(similar);
    const existingCategories = await getExistingCategories();
    const result = await analyzeUrlMetadata(bookmark.url, { existingCategories, similarHints });

    let updatedBookmark = null;
    await withWriteLock(async () => {
        const data = await readBookmarks();
        const idx = data.findIndex((item) => String(item.id) === String(bookmarkId));
        if (idx === -1) throw new Error(`书签不存在：${bookmarkId}`);
        data[idx] = mergeAiData(data[idx], result.data || {}, task.id, result.provider || '', { force });
        updatedBookmark = data[idx];
        await writeBookmarks(data);
    });

    await updateBookmarkEmbedding(updatedBookmark).catch((err) => {
        console.warn('[AI Queue] Embedding skipped:', err.message);
    });

    return updatedBookmark;
}

async function markBookmarkAiFailed(bookmarkId, taskId, error) {
    await withWriteLock(async () => {
        const data = await readBookmarks();
        const idx = data.findIndex((item) => String(item.id) === String(bookmarkId));
        if (idx === -1) return;
        data[idx].aiStatus = 'failure';
        data[idx].aiTaskId = taskId;
        data[idx].aiError = String(error?.message || error || 'AI 识别失败').slice(0, 180);
        data[idx].aiUpdatedAt = new Date().toISOString();
        data[idx].confidence = 'low';
        data[idx].needsReview = true;
        data[idx].updatedAt = data[idx].aiUpdatedAt;
        await writeBookmarks(data);
    });
}

async function runTask(taskId) {
    let task = await getTask(taskId);
    if (!task) return;
    const ids = normalizeIds(task.payload?.ids || []);
    const total = ids.length;
    let successCount = 0;
    let failCount = 0;

    await updateTask(taskId, {
        state: 'running',
        phase: 'AI 识别',
        message: `开始识别 ${total} 条书签`,
        total,
        processed: 0,
        progress: 3
    });

    for (let index = 0; index < ids.length; index += 1) {
        if (manualPaused) {
            await updateTask(taskId, {
                state: 'paused',
                phase: '已暂停',
                message: 'AI 队列已暂停，可稍后继续',
                processed: index,
                successCount,
                failCount
            });
            enqueueTaskId(taskId);
            return;
        }

        try {
            task = await getTask(taskId);
            await processBookmark(task, ids[index], index, total);
            successCount += 1;
        } catch (error) {
            failCount += 1;
            lastError = {
                id: ids[index],
                error: error.message,
                at: new Date().toISOString()
            };
            console.warn('[AI Queue] Failed:', ids[index], error.message);
            await markBookmarkAiFailed(ids[index], taskId, error);
        }

        await updateTask(taskId, {
            state: 'running',
            phase: 'AI 识别',
            message: `识别进度 ${index + 1}/${total}`,
            processed: index + 1,
            successCount,
            failCount,
            progress: total ? 5 + (90 * (index + 1) / total) : 95
        });

        if (AI_QUEUE_INTERVAL_MS > 0 && index < ids.length - 1) {
            await sleep(AI_QUEUE_INTERVAL_MS);
        }
    }

    await updateTask(taskId, {
        state: failCount > 0 && successCount === 0 ? 'failed' : 'done',
        phase: failCount > 0 ? '部分完成' : '识别完成',
        message: failCount > 0
            ? `AI 识别完成：成功 ${successCount} 条，失败 ${failCount} 条`
            : `AI 识别完成：成功 ${successCount} 条`,
        processed: total,
        successCount,
        failCount,
        progress: 100,
        error: failCount > 0 && successCount === 0 ? (lastError?.error || 'AI 识别失败') : '',
        result: { successCount, failCount }
    });
}

function startAiQueue() {
    if (manualPaused) return;
    while (activeWorkers < AI_QUEUE_CONCURRENCY && pendingTaskIds.length > 0) {
        const taskId = pendingTaskIds.shift();
        if (!taskId || runningTaskIds.has(taskId)) continue;
        runningTaskIds.add(taskId);
        activeWorkers += 1;
        runTask(taskId)
            .catch((error) => {
                lastError = { id: taskId, error: error.message, at: new Date().toISOString() };
                updateTask(taskId, {
                    state: 'failed',
                    phase: '识别失败',
                    message: error.message || 'AI 识别失败',
                    error: error.message || 'AI 识别失败',
                    progress: 100
                }).catch(() => {});
            })
            .finally(() => {
                runningTaskIds.delete(taskId);
                activeWorkers -= 1;
                if (pendingTaskIds.length > 0) startAiQueue();
            });
    }
}

function pauseAiQueue() {
    manualPaused = true;
    return getAiQueueStatus();
}

function resumeAiQueue() {
    manualPaused = false;
    startAiQueue();
    return getAiQueueStatus();
}

async function retryAiTask(taskId) {
    const task = await getTask(taskId);
    if (!task || task.type !== 'ai-recognition') {
        return { success: false, error: 'AI 任务不存在' };
    }
    await updateTask(taskId, {
        state: 'queued',
        phase: '等待重试',
        message: '已重新加入 AI 队列',
        processed: 0,
        successCount: 0,
        failCount: 0,
        progress: 0,
        error: '',
        retryCount: (task.retryCount || 0) + 1,
        finishedAt: ''
    });
    await markBookmarksAiQueued(normalizeIds(task.payload?.ids || []), taskId);
    enqueueTaskId(taskId);
    startAiQueue();
    return { success: true, task: await getTask(taskId), queue: getAiQueueStatus() };
}

function getAiQueueStatus() {
    return {
        pending: pendingTaskIds.length,
        running: runningTaskIds.size,
        concurrency: AI_QUEUE_CONCURRENCY,
        intervalMs: AI_QUEUE_INTERVAL_MS,
        paused: manualPaused,
        runningTaskIds: [...runningTaskIds],
        pendingTaskIds: [...pendingTaskIds],
        lastError
    };
}

async function recoverAiQueue() {
    const recoverable = await findRecoverableTasks('ai-recognition');
    if (recoverable.length > 0 && !AI_QUEUE_AUTO_RECOVER) {
        manualPaused = true;
    }
    for (const task of recoverable) {
        const phase = AI_QUEUE_AUTO_RECOVER ? '等待恢复' : '已恢复并暂停';
        const message = AI_QUEUE_AUTO_RECOVER
            ? '服务重启后已恢复到 AI 队列'
            : '服务重启后已恢复到 AI 队列，当前暂停，手动继续后再处理';
        const shouldPatchTask = task.state !== 'queued' || task.phase !== phase || task.message !== message;
        if (shouldPatchTask) await updateTask(task.id, {
            state: 'queued',
            phase,
            message
        });
        await resetInterruptedAiStatuses(task.payload?.ids || [], task.id);
        enqueueTaskId(task.id);
    }
    if (AI_QUEUE_AUTO_RECOVER) startAiQueue();
    return { recovered: recoverable.length, queue: getAiQueueStatus() };
}

async function getRecentAiTasks(limit = 20) {
    return listTasks({ type: 'ai-recognition', limit });
}

module.exports = {
    enqueueAiRecognition,
    retryAiTask,
    pauseAiQueue,
    resumeAiQueue,
    getAiQueueStatus,
    recoverAiQueue,
    getRecentAiTasks
};
