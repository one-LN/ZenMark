// ─── 导入路由 ─────────────────────────────────────────────────────────────
const express = require('express');
const multer = require('multer');
const router = express.Router();
const { readBookmarks, writeBookmarks, withWriteLock } = require('../utils/data');
const { sanitize, generateId, isValidUrl } = require('../utils/helpers');
const { normalizeUrl, buildUrlIndex } = require('../utils/url');
const { normalizeCategory, normalizeTags, guessCategory } = require('../utils/synonyms');
const { parseBookmarkHtml } = require('../utils/bookmark-html');
const { analyzeUrlMetadata } = require('../services/metadata-analysis');
const { enqueueCoverJobs } = require('../services/cover-queue');
const { createTask, updateTask } = require('../services/task-store');
const {
    cleanVisibleText,
    cleanTags,
    cleanBookmarkLike,
    fallbackTitleFromUrl,
    getQualityPatch
} = require('../utils/content-quality');
const {
    DEFAULT_LIBRARY_ID,
    getRequestLibraryId,
    stampBookmarkLibrary,
    scopeBookmarksToLibrary,
    getFamilyPermissionContext,
    requireFamilyBookmarkWrite,
    stampBookmarkOwner
} = require('../utils/family-store');

// Multer：内存存储，限制 5MB
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const IMPORT_AI_CONCURRENCY = Math.max(1, Math.min(4, parseInt(process.env.IMPORT_AI_CONCURRENCY, 10) || 2));
const IMPORT_JOB_TTL_MS = 30 * 60 * 1000;
const importJobs = new Map();

function shouldRunImportAi(value) {
    return !['0', 'false', 'off', 'no'].includes(String(value ?? '1').trim().toLowerCase());
}

async function createImportJob(filename, enableAi) {
    cleanupImportJobs();
    const now = new Date().toISOString();
    const id = generateId();
    const job = {
        id,
        filename,
        enableAi,
        state: 'queued',
        phase: '等待中',
        message: '等待开始导入',
        progress: 0,
        total: 0,
        processed: 0,
        imported: 0,
        skipped: 0,
        aiAnalyzed: 0,
        aiFailed: 0,
        coverQueued: 0,
        pauseRequested: false,
        resumeResolvers: [],
        createdAt: now,
        updatedAt: now,
        finishedAt: '',
        error: ''
    };
    importJobs.set(id, job);
    await createTask('import', {
        id,
        title: `导入书签：${filename || 'bookmarks'}`,
        state: job.state,
        phase: job.phase,
        message: job.message,
        total: job.total,
        payload: { filename, enableAi }
    });
    return job;
}

function cleanupImportJobs() {
    const now = Date.now();
    for (const [id, job] of importJobs.entries()) {
        if (!['done', 'failed'].includes(job.state)) continue;
        const endedAt = job.finishedAt ? new Date(job.finishedAt).getTime() : 0;
        if (endedAt && now - endedAt > IMPORT_JOB_TTL_MS) importJobs.delete(id);
    }
}

function touchJob(job, patch = {}) {
    Object.assign(job, patch, { updatedAt: new Date().toISOString() });
    updateTask(job.id, {
        state: job.state,
        phase: job.phase,
        message: job.message,
        progress: job.progress,
        total: job.total,
        processed: job.processed,
        successCount: job.imported,
        failCount: job.aiFailed,
        payload: { filename: job.filename, enableAi: job.enableAi },
        result: {
            imported: job.imported,
            skipped: job.skipped,
            aiAnalyzed: job.aiAnalyzed,
            aiFailed: job.aiFailed,
            coverQueued: job.coverQueued
        },
        error: job.error,
        finishedAt: job.finishedAt
    }).catch((err) => console.warn('[Import Task] Update failed:', err.message));
}

function getPublicJob(job) {
    if (!job) return null;
    return {
        id: job.id,
        filename: job.filename,
        enableAi: job.enableAi,
        state: job.state,
        phase: job.phase,
        message: job.message,
        progress: Math.max(0, Math.min(100, Math.round(job.progress || 0))),
        total: job.total,
        processed: job.processed,
        imported: job.imported,
        skipped: job.skipped,
        aiAnalyzed: job.aiAnalyzed,
        aiFailed: job.aiFailed,
        coverQueued: job.coverQueued,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
        finishedAt: job.finishedAt,
        error: job.error
    };
}

async function waitIfPaused(job) {
    if (!job) return;
    while (job.pauseRequested && !['done', 'failed'].includes(job.state)) {
        touchJob(job, { state: 'paused', phase: '已暂停', message: '导入已暂停' });
        await new Promise((resolve) => job.resumeResolvers.push(resolve));
    }
    if (job.state === 'paused') touchJob(job, { state: 'running' });
}

function resumeImportJob(job) {
    job.pauseRequested = false;
    const resolvers = job.resumeResolvers.splice(0);
    resolvers.forEach((resolve) => resolve());
    touchJob(job, { state: 'running', message: '继续导入中' });
}

function releasePausedImportJob(job) {
    job.pauseRequested = false;
    const resolvers = job.resumeResolvers.splice(0);
    resolvers.forEach((resolve) => resolve());
}

function isUsefulImportedText(text) {
    return !!cleanVisibleText(text);
}

function mergeAiResult(item, aiData) {
    if (!aiData || typeof aiData !== 'object') return item;
    const quality = getQualityPatch(aiData, item);
    return {
        ...item,
        title: isUsefulImportedText(aiData.title) ? cleanVisibleText(aiData.title, 100) : item.title,
        description: isUsefulImportedText(aiData.description) ? cleanVisibleText(aiData.description, 500) : item.description,
        category: cleanVisibleText(aiData.category, 50) || item.category || '',
        tags: normalizeTags([
            ...(Array.isArray(item.tags) ? item.tags : []),
            ...cleanTags(aiData.tags)
        ]),
        ogImage: aiData.ogImage || item.ogImage || '',
        siteName: aiData.siteName || item.siteName || '',
        publishDate: aiData.publishDate || item.publishDate || '',
        fetchStatus: quality.fetchStatus,
        fetchError: quality.fetchError,
        confidence: quality.confidence,
        needsReview: quality.needsReview
    };
}

function parseUploadedBookmarks(file) {
    if (!file) {
        return { error: '请上传书签文件（HTML、JSON 或 CSV）', status: 400 };
    }

    const content = file.buffer.toString('utf8');
    const mimetype = (file.mimetype || '').toLowerCase();
    const originalname = (file.originalname || '').toLowerCase();

    // 判断文件格式：优先按扩展名，其次按 MIME，再按内容首字符
    const isJson = originalname.endsWith('.json')
        || mimetype.includes('json')
        || content.trimStart().startsWith('[')
        || content.trimStart().startsWith('{');
    const isCsv = !isJson && (originalname.endsWith('.csv') || mimetype === 'text/csv');

    let parsed;
    if (isJson) {
        parsed = parseBookmarkJson(content);
        if (parsed === null) {
            return { error: 'JSON 格式无效，无法解析', status: 400 };
        }
    } else if (isCsv) {
        parsed = parseBookmarkCsv(content);
        if (parsed === null) {
            return { error: 'CSV 格式无效或缺少 url 列', status: 400 };
        }
    } else {
        parsed = parseBookmarkHtml(content);
    }

    if (parsed.length === 0) {
        return { error: '未在文件中找到有效书签', status: 400 };
    }

    return { parsed, isJson, isCsv };
}

async function enrichImportedBookmarks(items, existingCategories) {
    let aiAnalyzed = 0;
    let aiFailed = 0;
    let cursor = 0;
    const enriched = new Array(items.length);

    async function worker() {
        while (cursor < items.length) {
            const index = cursor++;
            const item = items[index];
            try {
                const result = await analyzeUrlMetadata(item.url, { existingCategories });
                enriched[index] = mergeAiResult(item, result.data);
                aiAnalyzed++;
            } catch (err) {
                console.warn(`[Import AI] Failed for ${item.url}:`, err.message);
                enriched[index] = item;
                aiFailed++;
            }
        }
    }

    await Promise.all(Array.from(
        { length: Math.min(IMPORT_AI_CONCURRENCY, items.length) },
        () => worker()
    ));

    return { items: enriched, aiAnalyzed, aiFailed };
}

function buildImportedBookmark(item) {
    const cleaned = cleanBookmarkLike(item);
    // JSON 导入保留原有分类/标签/描述；HTML 导入则猜测
    let category = cleaned.category;
    let tags = cleaned.tags;
    if (!category) {
        const guess = guessCategory(item.url, cleaned.title, cleaned.description);
        category = guess.category;
        tags = tags && tags.length ? tags : guess.tags;
    }

    return {
        id: generateId(),
        createdAt: item.createdAt || new Date().toISOString(),
        url: sanitize(item.url, 2048),
        title: cleaned.title || fallbackTitleFromUrl(item.url) || '未命名',
        description: cleaned.description,
        category: normalizeCategory(category),
        tags: normalizeTags(tags || []),
        status: 'unknown',
        fetchStatus: cleaned.fetchStatus,
        fetchError: cleaned.fetchError,
        confidence: cleaned.confidence,
        needsReview: cleaned.needsReview,
        ogImage: item.ogImage || '',
        siteName: sanitize(item.siteName || '', 100),
        publishDate: item.publishDate || ''
    };
}

function setJobProgress(job, patch) {
    if (!job) return;
    touchJob(job, patch);
}

async function enrichImportedBookmarksWithProgress(items, existingCategories, job, stats) {
    if (!job) return enrichImportedBookmarks(items, existingCategories);

    let cursor = 0;
    let finished = 0;
    const enriched = new Array(items.length);
    const total = items.length || 1;

    async function worker() {
        while (cursor < items.length) {
            await waitIfPaused(job);
            const index = cursor++;
            const item = items[index];
            setJobProgress(job, {
                state: 'running',
                phase: 'AI 识别',
                total: items.length,
                processed: finished,
                progress: 20 + (60 * finished / total),
                message: `正在识别 ${index + 1}/${items.length}：${item.title || item.url}`
            });

            try {
                const result = await analyzeUrlMetadata(item.url, { existingCategories });
                enriched[index] = mergeAiResult(item, result.data);
                stats.aiAnalyzed++;
            } catch (err) {
                console.warn(`[Import AI] Failed for ${item.url}:`, err.message);
                enriched[index] = item;
                stats.aiFailed++;
            } finally {
                finished++;
                setJobProgress(job, {
                    phase: 'AI 识别',
                    processed: finished,
                    progress: 20 + (60 * finished / total),
                    message: `AI 识别进度 ${finished}/${items.length}`,
                    aiAnalyzed: stats.aiAnalyzed,
                    aiFailed: stats.aiFailed
                });
            }
        }
    }

    await Promise.all(Array.from(
        { length: Math.min(IMPORT_AI_CONCURRENCY, items.length) },
        () => worker()
    ));

    return { items: enriched, aiAnalyzed: stats.aiAnalyzed, aiFailed: stats.aiFailed };
}

async function runImport(parsed, enableAi, job = null, options = {}) {
    const libraryId = options.libraryId || DEFAULT_LIBRARY_ID;
    const permission = options.permission || {};
    const stats = {
        total: parsed.length,
        imported: 0,
        skipped: 0,
        aiAnalyzed: 0,
        aiFailed: 0,
        coverQueued: 0
    };

    setJobProgress(job, {
        state: 'running',
        phase: '准备导入',
        message: `正在检查 ${parsed.length} 条书签`,
        total: parsed.length,
        processed: 0,
        progress: 3
    });

    let preparedItems = [];
    const snapshotAll = await readBookmarks();
    const snapshot = scopeBookmarksToLibrary(snapshotAll, libraryId);
    const existingUrls = new Set(snapshot.map((bookmark) => normalizeUrl(bookmark.url)));
    const importUrls = new Set();

    for (let i = 0; i < parsed.length; i++) {
        await waitIfPaused(job);
        const item = parsed[i];

        if (!isValidUrl(item.url)) {
            stats.skipped++;
        } else {
            const normalizedUrl = normalizeUrl(item.url);
            if (existingUrls.has(normalizedUrl) || importUrls.has(normalizedUrl)) {
                stats.skipped++;
            } else {
                importUrls.add(normalizedUrl);
                preparedItems.push(item);
            }
        }

        setJobProgress(job, {
            phase: '去重检查',
            message: `正在检查 ${i + 1}/${parsed.length}`,
            total: parsed.length,
            processed: i + 1,
            skipped: stats.skipped,
            progress: 5 + (15 * (i + 1) / Math.max(parsed.length, 1))
        });
    }

    if (enableAi && preparedItems.length > 0) {
        await waitIfPaused(job);
        const existingCategories = [...new Set(
            snapshot
                .map((bookmark) => typeof bookmark.category === 'string' ? bookmark.category.trim() : '')
                .filter(Boolean)
        )].sort();
        const enriched = await enrichImportedBookmarksWithProgress(preparedItems, existingCategories, job, stats);
        preparedItems = enriched.items;
        stats.aiAnalyzed = enriched.aiAnalyzed;
        stats.aiFailed = enriched.aiFailed;
    } else {
        setJobProgress(job, {
            phase: 'AI 识别',
            message: enableAi ? '没有需要 AI 识别的新书签' : '已跳过 AI 识别',
            total: preparedItems.length,
            processed: preparedItems.length,
            progress: 80
        });
    }

    await waitIfPaused(job);
    setJobProgress(job, {
        phase: '写入书签',
        message: '正在写入书签数据',
        total: preparedItems.length,
        processed: 0,
        progress: 84,
        imported: stats.imported,
        skipped: stats.skipped
    });

    const importedBookmarks = [];

    await withWriteLock(async () => {
        const data = await readBookmarks();
        const scopedData = scopeBookmarksToLibrary(data, libraryId);
        const currentUrls = new Set(scopedData.map((bookmark) => normalizeUrl(bookmark.url)));

        for (const item of preparedItems) {
            const normalizedUrl = normalizeUrl(item.url);
            if (currentUrls.has(normalizedUrl)) {
                stats.skipped++;
                continue;
            }

            const newBookmark = stampBookmarkLibrary(stampBookmarkOwner(buildImportedBookmark(item), permission), libraryId);
            data.unshift(newBookmark);
            importedBookmarks.push({
                id: newBookmark.id,
                url: newBookmark.url,
                title: newBookmark.title,
                ogImage: newBookmark.ogImage
            });
            currentUrls.add(normalizedUrl);
            stats.imported++;
        }

        await writeBookmarks(data);
        buildUrlIndex(data);
    });

    setJobProgress(job, {
        phase: '封面队列',
        message: '正在加入后台封面队列',
        progress: 96,
        imported: stats.imported,
        skipped: stats.skipped
    });

    const queueResult = enqueueCoverJobs(importedBookmarks, {
        source: job ? `import-job:${job.id}` : 'import'
    });
    stats.coverQueued = queueResult.queued || 0;

    setJobProgress(job, {
        state: 'done',
        phase: '导入完成',
        message: `已导入 ${stats.imported} 条，跳过 ${stats.skipped} 条，后台补封面 ${stats.coverQueued} 条`,
        total: parsed.length,
        processed: parsed.length,
        imported: stats.imported,
        skipped: stats.skipped,
        aiAnalyzed: stats.aiAnalyzed,
        aiFailed: stats.aiFailed,
        coverQueued: stats.coverQueued,
        progress: 100,
        finishedAt: new Date().toISOString()
    });

    return stats;
}

// 解析 CSV 文本为行列数组（正确处理双引号转义）
function parseCsvRows(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    let i = 0;
    // 统一换行符
    const s = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    while (i < s.length) {
        const ch = s[i];
        if (inQuotes) {
            if (ch === '"') {
                if (s[i + 1] === '"') {
                    // 转义双引号 "" → "
                    field += '"';
                    i += 2;
                } else {
                    inQuotes = false;
                    i++;
                }
            } else {
                field += ch;
                i++;
            }
        } else {
            if (ch === '"') {
                inQuotes = true;
                i++;
            } else if (ch === ',') {
                row.push(field);
                field = '';
                i++;
            } else if (ch === '\n') {
                row.push(field);
                field = '';
                rows.push(row);
                row = [];
                i++;
            } else {
                field += ch;
                i++;
            }
        }
    }
    // 最后一个字段和行
    row.push(field);
    if (row.some(f => f !== '')) {
        rows.push(row);
    }
    return rows;
}

// 解析 CSV 书签文件，第一行为表头，支持 title/url/description/tags/createdAt 列
function parseBookmarkCsv(text) {
    const rows = parseCsvRows(text);
    if (rows.length < 2) return null;

    // 表头（不区分大小写）
    const headers = rows[0].map(h => h.trim().toLowerCase());
    const urlIdx = headers.indexOf('url');
    if (urlIdx === -1) return null;

    const titleIdx = headers.indexOf('title');
    const descIdx = headers.indexOf('description');
    const tagsIdx = headers.indexOf('tags');
    const createdAtIdx = headers.indexOf('createdat');

    const result = [];
    for (let i = 1; i < rows.length; i++) {
        const cols = rows[i];
        const url = (cols[urlIdx] || '').trim();
        if (!url) continue;
        const tagsRaw = tagsIdx !== -1 ? (cols[tagsIdx] || '').trim() : '';
        result.push({
            url,
            title: titleIdx !== -1 ? (cols[titleIdx] || '').trim() : '未命名',
            description: descIdx !== -1 ? (cols[descIdx] || '').trim() : '',
            tags: tagsRaw ? tagsRaw.split(';').map(t => t.trim()).filter(Boolean) : [],
            createdAt: createdAtIdx !== -1 ? (cols[createdAtIdx] || '').trim() : '',
            category: '',
        });
    }
    return result;
}

// 解析 ZenMark JSON 导出文件（书签数组）
function parseBookmarkJson(text) {
    let arr;
    try {
        arr = JSON.parse(text);
    } catch (e) {
        return null; // 不是有效 JSON
    }
    if (!Array.isArray(arr)) return null;
    // 过滤出含有 url 字段的条目
    return arr
        .filter(item => item && typeof item.url === 'string')
        .map(item => ({
            url: item.url,
            title: item.title || '未命名',
            createdAt: item.createdAt || '',
            description: item.description || '',
            category: item.category || '',
            tags: Array.isArray(item.tags) ? item.tags : [],
            ogImage: item.ogImage || '',
            siteName: item.siteName || '',
            publishDate: item.publishDate || '',
            fetchStatus: item.fetchStatus || '',
            fetchError: item.fetchError || '',
            confidence: item.confidence || '',
            needsReview: item.needsReview === true,
        }));
}

// POST /api/import — 导入书签（支持 HTML 和 JSON 格式）
router.post('/', upload.single('file'), async (req, res) => {
    try {
        const parsedResult = parseUploadedBookmarks(req.file);
        if (parsedResult.error) {
            return res.status(parsedResult.status || 400).json({ error: parsedResult.error });
        }
        const enableAi = shouldRunImportAi(req.body?.ai);
        const libraryId = getRequestLibraryId(req);
        const permission = await getFamilyPermissionContext(req);
        requireFamilyBookmarkWrite(permission);

        console.log(`[Import] 共 ${parsedResult.parsed.length} 条书签，开始导入，AI=${enableAi ? 'on' : 'off'}`);
        let task = await createTask('import', {
            title: `导入书签：${req.file.originalname || 'bookmarks'}`,
            state: 'running',
            phase: '导入中',
            message: `正在导入 ${parsedResult.parsed.length} 条书签`,
            total: parsedResult.parsed.length,
            progress: 5,
            payload: { filename: req.file.originalname || '', enableAi }
        });
        try {
            const stats = await runImport(parsedResult.parsed, enableAi, null, { libraryId, permission });
            await updateTask(task.id, {
                state: 'done',
                phase: '导入完成',
                message: `已导入 ${stats.imported} 条，跳过 ${stats.skipped} 条`,
                total: stats.total,
                processed: stats.total,
                successCount: stats.imported,
                failCount: stats.aiFailed,
                result: stats,
                progress: 100
            });
            console.log(`[Import] 导入完成：${stats.imported} 条成功，${stats.skipped} 条跳过，AI ${stats.aiAnalyzed} 成功/${stats.aiFailed} 失败，后台补封面 ${stats.coverQueued} 条`);
            res.json({ success: true, taskId: task.id, imported: stats.imported, skipped: stats.skipped, total: stats.total, aiAnalyzed: stats.aiAnalyzed, aiFailed: stats.aiFailed, coverQueued: stats.coverQueued });
        } catch (error) {
            await updateTask(task.id, {
                state: 'failed',
                phase: '导入失败',
                message: error.message || '导入失败',
                error: error.message || '导入失败',
                progress: 100
            });
            throw error;
        }
    } catch (error) {
        console.error("Import Error:", error.message);
        res.status(error.status || 500).json({ error: error.message || '导入失败' });
    }
});

// POST /api/import/jobs — 创建带进度的导入任务
router.post('/jobs', upload.single('file'), async (req, res) => {
    try {
        const parsedResult = parseUploadedBookmarks(req.file);
        if (parsedResult.error) {
            return res.status(parsedResult.status || 400).json({ error: parsedResult.error });
        }

        const enableAi = shouldRunImportAi(req.body?.ai);
        const libraryId = getRequestLibraryId(req);
        const permission = await getFamilyPermissionContext(req);
        requireFamilyBookmarkWrite(permission);
        const job = await createImportJob(req.file.originalname || 'bookmarks', enableAi);
        touchJob(job, {
            total: parsedResult.parsed.length,
            message: `已解析 ${parsedResult.parsed.length} 条书签`,
            phase: '已创建',
            progress: 1
        });

        res.status(202).json({ success: true, job: getPublicJob(job) });

        setImmediate(async () => {
            try {
                console.log(`[Import Job ${job.id}] 共 ${parsedResult.parsed.length} 条书签，AI=${enableAi ? 'on' : 'off'}`);
                await runImport(parsedResult.parsed, enableAi, job, { libraryId, permission });
                console.log(`[Import Job ${job.id}] 导入完成：${job.imported} 条成功，${job.skipped} 条跳过`);
            } catch (error) {
                console.error(`[Import Job ${job.id}] Error:`, error.message);
                touchJob(job, {
                    state: 'failed',
                    phase: '导入失败',
                    message: error.message || '导入失败',
                    error: error.message || '导入失败',
                    finishedAt: new Date().toISOString()
                });
                releasePausedImportJob(job);
            }
        });
    } catch (error) {
        console.error("Import Job Create Error:", error.message);
        res.status(error.status || 500).json({ error: error.message || '创建导入任务失败' });
    }
});

// GET /api/import/jobs/:id — 查询导入任务进度
router.get('/jobs/:id', (req, res) => {
    cleanupImportJobs();
    const job = importJobs.get(req.params.id);
    if (!job) return res.status(404).json({ error: '导入任务不存在或已过期' });
    res.json({ success: true, job: getPublicJob(job) });
});

// POST /api/import/jobs/:id/pause — 暂停导入任务
router.post('/jobs/:id/pause', (req, res) => {
    const job = importJobs.get(req.params.id);
    if (!job) return res.status(404).json({ error: '导入任务不存在或已过期' });
    if (['done', 'failed'].includes(job.state)) {
        return res.json({ success: true, job: getPublicJob(job) });
    }
    job.pauseRequested = true;
    touchJob(job, {
        state: job.state === 'paused' ? 'paused' : 'pausing',
        message: job.state === 'paused' ? '导入已暂停' : '正在暂停，当前项目处理完后会暂停'
    });
    res.json({ success: true, job: getPublicJob(job) });
});

// POST /api/import/jobs/:id/resume — 继续导入任务
router.post('/jobs/:id/resume', (req, res) => {
    const job = importJobs.get(req.params.id);
    if (!job) return res.status(404).json({ error: '导入任务不存在或已过期' });
    if (['done', 'failed'].includes(job.state)) {
        return res.json({ success: true, job: getPublicJob(job) });
    }
    resumeImportJob(job);
    res.json({ success: true, job: getPublicJob(job) });
});

module.exports = router;
