// ─── 后台封面补全队列 ─────────────────────────────────────────────────────
const { readBookmarks } = require('../utils/data');
const { fetchAndSaveCover } = require('./cover-fetcher');
const { createTask, updateTask } = require('./task-store');

const COVER_QUEUE_CONCURRENCY = Math.max(1, Math.min(4, parseInt(process.env.COVER_QUEUE_CONCURRENCY, 10) || 1));
const COVER_QUEUE_INTERVAL_MS = Math.max(0, parseInt(process.env.COVER_QUEUE_INTERVAL_MS, 10) || 1000);
const COVER_QUEUE_MAX_CONSECUTIVE_FAILURES = Math.max(1, parseInt(process.env.COVER_QUEUE_MAX_CONSECUTIVE_FAILURES, 10) || 8);
const COVER_QUEUE_COOLDOWN_MS = Math.max(60 * 1000, parseInt(process.env.COVER_QUEUE_COOLDOWN_MS, 10) || 6 * 60 * 60 * 1000);
const COVER_BACKFILL_BATCH_SIZE = Math.max(1, Math.min(100, parseInt(process.env.COVER_BACKFILL_BATCH_SIZE, 10) || 50));

const coverQueue = [];
const queuedIds = new Set();
const runningIds = new Set();
const runningJobs = new Map();
let activeWorkers = 0;
let consecutiveFailures = 0;
let pausedUntil = 0;
let manualPaused = false;
let pauseReason = '';
let resumeTimer = null;
let lastFailure = null;
let progress = createEmptyProgress();
let sourceProgress = createEmptySourceProgress();
let backfill = createEmptyBackfill();

function createEmptyProgress() {
    return {
        id: '',
        total: 0,
        processed: 0,
        succeeded: 0,
        failed: 0,
        startedAt: '',
        updatedAt: '',
        finishedAt: '',
        current: null,
        lastResult: null,
        ids: []
    };
}

function createEmptySourceProgress() {
    return {
        missing: createEmptyProgress(),
        new: createEmptyProgress(),
        batch: createEmptyProgress(),
        manual: createEmptyProgress()
    };
}

function getSourceProgressKey(jobOrOptions = {}) {
    const source = jobOrOptions.source || '';
    if (source === 'missing-cover-backfill') return 'missing';
    if (source === 'import' || source.startsWith('import-job:')) return 'missing';
    if (source === 'new-bookmark') return 'new';
    if (source === 'batch-cover-refresh') return 'batch';
    return 'manual';
}

function getOrCreateSourceProgress(key) {
    if (!sourceProgress[key]) sourceProgress[key] = createEmptyProgress();
    return sourceProgress[key];
}

function resetSourceProgress(key, total, now) {
    sourceProgress[key] = {
        ...createEmptyProgress(),
        id: `cover-${key}-${Date.now().toString(36)}`,
        total,
        startedAt: now,
        updatedAt: now
    };
}

function getJobPriority(jobOrOptions = {}) {
    const key = getSourceProgressKey(jobOrOptions);
    if (key === 'batch') return 0;
    if (key === 'new') return 1;
    if (key === 'manual') return 2;
    return 3;
}

function persistCoverTask(progressRef, sourceKey, patch = {}) {
    if (!progressRef?.id) return;
    const type = sourceKey === 'batch' ? 'cover-batch-refresh' : 'cover-refresh';
    const payload = {
        state: progressRef.finishedAt ? 'done' : 'running',
        phase: patch.phase || '封面刷新',
        message: patch.message || '后台封面队列处理中',
        total: progressRef.total,
        processed: progressRef.processed,
        successCount: progressRef.succeeded,
        failCount: progressRef.failed,
        progress: progressRef.total > 0 ? Math.round((progressRef.processed / progressRef.total) * 100) : 0,
        payload: { source: sourceKey, ids: progressRef.ids || [] },
        result: { source: sourceKey, lastResult: progressRef.lastResult },
        error: progressRef.lastResult?.ok === false ? progressRef.lastResult.error : '',
        finishedAt: progressRef.finishedAt || ''
    };
    updateTask(progressRef.id, payload).then(async (updated) => {
        if (updated) return;
        await createTask(type, {
            id: progressRef.id,
            title: sourceKey === 'batch' ? '批量刷新封面' : '后台封面刷新',
            ...payload
        });
    }).catch(() => {});
}

function insertCoverJob(job) {
    const priority = getJobPriority(job);
    const index = coverQueue.findIndex((queuedJob) => getJobPriority(queuedJob) > priority);
    if (index === -1) coverQueue.push(job);
    else coverQueue.splice(index, 0, job);
}

function createEmptyBackfill() {
    return {
        active: false,
        batchSize: COVER_BACKFILL_BATCH_SIZE,
        totalEligible: 0,
        seenIds: new Set(),
        startedAt: '',
        updatedAt: ''
    };
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function shouldQueueCover(bookmark) {
    if (!bookmark || !bookmark.id || !bookmark.url) return false;
    const ogImage = typeof bookmark.ogImage === 'string' ? bookmark.ogImage.trim() : '';
    if (!ogImage) return true;
    if (ogImage.includes('hqapi.com') || ogImage.includes('thumbnail.ws')) return true;
    return ogImage.startsWith('http');
}

function enqueueCoverJobs(bookmarks, options = {}) {
    const list = Array.isArray(bookmarks) ? bookmarks : [bookmarks];
    const wasIdle = coverQueue.length === 0 && activeWorkers === 0 && queuedIds.size === 0 && runningIds.size === 0;
    let queued = 0;
    const addedIds = [];

    for (const bookmark of list) {
        if (!options.force && !shouldQueueCover(bookmark)) continue;
        if (!bookmark || !bookmark.id || !bookmark.url) continue;
        const id = String(bookmark.id);
        if (queuedIds.has(id) || runningIds.has(id)) continue;

        queuedIds.add(id);
        insertCoverJob({
            id,
            url: bookmark.url,
            service: options.service,
            force: !!options.force,
            source: options.source || 'manual',
            addedAt: new Date().toISOString()
        });
        queued++;
        addedIds.push(id);
    }

    if (queued > 0) {
        const now = new Date().toISOString();
        const sourceKey = getSourceProgressKey(options);
        const scopedProgress = getOrCreateSourceProgress(sourceKey);
        if (options.keepProgress) {
            progress.updatedAt = now;
            progress.finishedAt = '';
            scopedProgress.updatedAt = now;
            scopedProgress.finishedAt = '';
        } else if (wasIdle || progress.total === 0 || progress.finishedAt) {
            progress = {
                ...createEmptyProgress(),
                id: `cover-${Date.now().toString(36)}`,
                total: queued,
                startedAt: now,
                updatedAt: now
            };
        } else {
            progress.total += queued;
            progress.updatedAt = now;
            progress.finishedAt = '';
        }
        if (!options.keepProgress) {
            if (scopedProgress.total === 0 || scopedProgress.finishedAt) {
                resetSourceProgress(sourceKey, queued, now);
            } else {
                scopedProgress.total += queued;
                scopedProgress.updatedAt = now;
                scopedProgress.finishedAt = '';
            }
        }
        progress.ids = [...new Set([...(progress.ids || []), ...addedIds])];
        scopedProgress.ids = [...new Set([...(scopedProgress.ids || []), ...addedIds])];
        persistCoverTask(progress, sourceKey, { message: `已加入 ${queued} 个封面刷新任务` });
        console.log(`[Cover Queue] Enqueued ${queued}, pending ${coverQueue.length}`);
        startCoverQueue();
    }

    return { queued, pending: coverQueue.length, running: activeWorkers };
}

function pickBackfillCandidates(data, batchSize) {
    return data
        .filter(shouldQueueCover)
        .filter((bookmark) => {
            const id = String(bookmark.id || '');
            return id && !backfill.seenIds.has(id) && !queuedIds.has(id) && !runningIds.has(id);
        })
        .slice(0, batchSize);
}

async function enqueueMissingCoverBackfill(options = {}) {
    const batchSize = Math.max(1, Math.min(100, parseInt(options.batchSize, 10) || COVER_BACKFILL_BATCH_SIZE));
    const data = await readBookmarks();
    const candidates = data.filter(shouldQueueCover);
    const now = new Date().toISOString();

    backfill = {
        active: candidates.length > 0,
        batchSize,
        totalEligible: candidates.length,
        seenIds: new Set(),
        startedAt: now,
        updatedAt: now
    };

    progress = {
        ...createEmptyProgress(),
        id: `cover-${Date.now().toString(36)}`,
        total: candidates.length,
        ids: candidates.map((bookmark) => String(bookmark.id || '')).filter(Boolean),
        startedAt: now,
        updatedAt: now
    };
    resetSourceProgress('missing', candidates.length, now);
    persistCoverTask(progress, 'missing', { message: `准备补全 ${candidates.length} 个缺失封面` });

    const selected = candidates.slice(0, batchSize);
    selected.forEach((bookmark) => backfill.seenIds.add(String(bookmark.id)));
    const queueResult = enqueueCoverJobs(selected, { source: 'missing-cover-backfill', keepProgress: true });
    if (queueResult.queued === 0 && candidates.length === 0) {
        progress.finishedAt = now;
    }

    return {
        totalEligible: candidates.length,
        requested: candidates.length,
        queued: queueResult.queued,
        batchSize,
        queue: getCoverQueueStatus()
    };
}

async function refillBackfillQueue() {
    if (!backfill.active || isQueuePaused() || coverQueue.length > 0) return;

    const data = await readBookmarks();
    const selected = pickBackfillCandidates(data, backfill.batchSize);
    if (selected.length === 0) {
        backfill.active = false;
        backfill.updatedAt = new Date().toISOString();
        if (!progress.finishedAt && progress.total > 0 && progress.processed >= progress.total) {
            progress.finishedAt = backfill.updatedAt;
        }
        console.log('[Cover Queue] Backfill complete');
        return;
    }

    selected.forEach((bookmark) => backfill.seenIds.add(String(bookmark.id)));
    backfill.updatedAt = new Date().toISOString();
    enqueueCoverJobs(selected, { source: 'missing-cover-backfill', keepProgress: true });
}

function isQueuePaused() {
    return manualPaused || pausedUntil > Date.now();
}

function scheduleResume() {
    if (manualPaused || !isQueuePaused()) return;
    if (resumeTimer) clearTimeout(resumeTimer);
    resumeTimer = setTimeout(() => {
        resumeTimer = null;
        if (!isQueuePaused()) startCoverQueue();
    }, Math.max(1000, pausedUntil - Date.now()));
}

function pauseCoverQueue(reason, options = {}) {
    if (options.manual) {
        manualPaused = true;
        pausedUntil = 0;
        pauseReason = reason || '手动暂停封面刷新';
        console.warn(`[Cover Queue] Manually paused: ${pauseReason}`);
        return;
    }
    manualPaused = false;
    pausedUntil = Date.now() + COVER_QUEUE_COOLDOWN_MS;
    pauseReason = reason || '连续封面获取失败';
    console.warn(`[Cover Queue] Paused for ${Math.round(COVER_QUEUE_COOLDOWN_MS / 60000)} minutes: ${pauseReason}`);
    scheduleResume();
}

function resumeCoverQueue() {
    manualPaused = false;
    pausedUntil = 0;
    pauseReason = '';
    consecutiveFailures = 0;
    if (resumeTimer) {
        clearTimeout(resumeTimer);
        resumeTimer = null;
    }
    startCoverQueue();
}

function markJobStarted(job) {
    const now = new Date().toISOString();
    progress.current = {
        id: job.id,
        url: job.url,
        source: job.source || '',
        startedAt: now
    };
    progress.updatedAt = progress.current.startedAt;
    progress.finishedAt = '';

    const sourceKey = getSourceProgressKey(job);
    const scopedProgress = getOrCreateSourceProgress(sourceKey);
    scopedProgress.current = { ...progress.current };
    scopedProgress.updatedAt = now;
    scopedProgress.finishedAt = '';
    persistCoverTask(progress, sourceKey, { message: `正在刷新封面：${job.url}` });
}

function markJobFinished(job, ok, result) {
    const now = new Date().toISOString();
    const sourceKey = getSourceProgressKey(job);
    const scopedProgress = getOrCreateSourceProgress(sourceKey);
    progress.processed++;
    if (ok) progress.succeeded++;
    else progress.failed++;
    progress.current = null;
    progress.updatedAt = now;
    progress.lastResult = {
        id: job.id,
        url: job.url,
        ok,
        source: result?.source || '',
        error: ok ? '' : (result?.error || 'no cover'),
        at: now
    };
    if (progress.total > 0 && progress.processed >= progress.total && coverQueue.length === 0) {
        progress.finishedAt = now;
    }

    scopedProgress.processed++;
    if (ok) scopedProgress.succeeded++;
    else scopedProgress.failed++;
    scopedProgress.current = null;
    scopedProgress.updatedAt = now;
    scopedProgress.lastResult = { ...progress.lastResult };
    const remainingRunning = Math.max(0, getRunningCountBySource(sourceKey) - 1);
    if (scopedProgress.total > 0 && scopedProgress.processed >= scopedProgress.total && getPendingCountBySource(sourceKey) === 0 && remainingRunning === 0) {
        scopedProgress.finishedAt = now;
    }
    persistCoverTask(progress, sourceKey, {
        message: ok ? `封面刷新成功：${job.url}` : `封面刷新失败：${result?.error || 'no cover'}`
    });
}

function startCoverQueue() {
    if (isQueuePaused()) {
        scheduleResume();
        return;
    }
    if (coverQueue.length === 0 && backfill.active && activeWorkers === 0) {
        refillBackfillQueue().catch((err) => {
            console.error('[Cover Queue] Backfill refill failed:', err.message);
        });
        return;
    }
    while (activeWorkers < COVER_QUEUE_CONCURRENCY && coverQueue.length > 0) {
        activeWorkers++;
        runCoverWorker().catch((err) => {
            console.error('[Cover Queue] Worker failed:', err.message);
        }).finally(() => {
            activeWorkers--;
            if (coverQueue.length > 0) startCoverQueue();
        });
    }
}

async function runCoverWorker() {
    while (coverQueue.length > 0) {
        if (isQueuePaused()) break;
        const job = coverQueue.shift();
        queuedIds.delete(job.id);
        runningIds.add(job.id);
        runningJobs.set(job.id, getSourceProgressKey(job));

        try {
            console.log(`[Cover Queue] Fetching cover for ${job.id}: ${job.url}`);
            markJobStarted(job);
            const result = await fetchAndSaveCover(job);
            if (result?.success && result.ogImage) {
                consecutiveFailures = 0;
                markJobFinished(job, true, result);
                console.log(`[Cover Queue] Done ${job.id}: ${result.source || 'unknown'}`);
            } else {
                consecutiveFailures++;
                lastFailure = {
                    id: job.id,
                    url: job.url,
                    error: result?.error || 'no cover',
                    at: new Date().toISOString()
                };
                markJobFinished(job, false, result);
                console.warn(`[Cover Queue] Failed ${job.id}: ${lastFailure.error} (${consecutiveFailures}/${COVER_QUEUE_MAX_CONSECUTIVE_FAILURES})`);
                if (consecutiveFailures >= COVER_QUEUE_MAX_CONSECUTIVE_FAILURES) {
                    pauseCoverQueue(lastFailure.error);
                }
            }
        } catch (err) {
            consecutiveFailures++;
            lastFailure = {
                id: job.id,
                url: job.url,
                error: err.message,
                at: new Date().toISOString()
            };
            markJobFinished(job, false, { error: err.message });
            console.error(`[Cover Queue] Error ${job.id}:`, err.message);
            if (consecutiveFailures >= COVER_QUEUE_MAX_CONSECUTIVE_FAILURES) {
                pauseCoverQueue(err.message);
            }
        } finally {
            runningIds.delete(job.id);
            runningJobs.delete(job.id);
        }

        if (isQueuePaused()) break;
        if (coverQueue.length === 0) {
            await refillBackfillQueue();
        }
        if (COVER_QUEUE_INTERVAL_MS > 0 && coverQueue.length > 0) {
            await sleep(COVER_QUEUE_INTERVAL_MS);
        }
    }
}

function getPendingCountBySource(sourceKey) {
    return coverQueue.filter((job) => getSourceProgressKey(job) === sourceKey).length;
}

function getRunningCountBySource(sourceKey) {
    let count = 0;
    runningJobs.forEach((key) => {
        if (key === sourceKey) count++;
    });
    return count;
}

function buildSourceStatus(sourceKey) {
    const scopedProgress = getOrCreateSourceProgress(sourceKey);
    const percent = scopedProgress.total > 0 ? Math.round((scopedProgress.processed / scopedProgress.total) * 100) : 0;
    return {
        pending: getPendingCountBySource(sourceKey),
        running: getRunningCountBySource(sourceKey),
        progress: {
            ...scopedProgress,
            percent: Math.max(0, Math.min(100, percent))
        }
    };
}

function getCoverQueueStatus() {
    const percent = progress.total > 0 ? Math.round((progress.processed / progress.total) * 100) : 0;
    return {
        pending: coverQueue.length,
        running: activeWorkers,
        queuedIds: queuedIds.size,
        runningIds: runningIds.size,
        concurrency: COVER_QUEUE_CONCURRENCY,
        intervalMs: COVER_QUEUE_INTERVAL_MS,
        paused: isQueuePaused(),
        manualPaused,
        pausedUntil: isQueuePaused() && !manualPaused ? new Date(pausedUntil).toISOString() : '',
        pauseReason: isQueuePaused() ? pauseReason : '',
        consecutiveFailures,
        maxConsecutiveFailures: COVER_QUEUE_MAX_CONSECUTIVE_FAILURES,
        cooldownMs: COVER_QUEUE_COOLDOWN_MS,
        lastFailure,
        progress: {
            ...progress,
            percent: Math.max(0, Math.min(100, percent))
        },
        backfill: {
            active: backfill.active,
            batchSize: backfill.batchSize,
            totalEligible: backfill.totalEligible,
            seen: backfill.seenIds.size,
            startedAt: backfill.startedAt,
            updatedAt: backfill.updatedAt
        },
        sources: {
            missing: buildSourceStatus('missing'),
            new: buildSourceStatus('new'),
            batch: buildSourceStatus('batch'),
            manual: buildSourceStatus('manual')
        }
    };
}

module.exports = { enqueueCoverJobs, enqueueMissingCoverBackfill, getCoverQueueStatus, pauseCoverQueue, shouldQueueCover, resumeCoverQueue };
