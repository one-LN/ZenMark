// ─── 封面图片路由 ─────────────────────────────────────────────────────────
const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs').promises;
const router = express.Router();
const { readBookmarks, writeBookmarks, withWriteLock } = require('../utils/data');
const { fetchAndSaveCover } = require('../services/cover-fetcher');
const { enqueueCoverJobs, enqueueMissingCoverBackfill, getCoverQueueStatus, pauseCoverQueue, shouldQueueCover, resumeCoverQueue } = require('../services/cover-queue');
const { COVERS_DIR, ICONS_DIR } = require('../utils/constants');
const {
    getRequestLibraryId,
    getBookmarkLibraryId,
    scopeBookmarksToLibrary,
    getFamilyPermissionContext,
    requireFamilyBookmarkWrite,
    canManageBookmark
} = require('../utils/family-store');

let sharp;
try {
    sharp = require('sharp');
} catch {
    sharp = null;
}

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 8 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (!String(file.mimetype || '').startsWith('image/')) {
            return cb(new Error('请上传图片文件'));
        }
        cb(null, true);
    }
});

function parseQueueLimit(value, fallback = 50) {
    const parsed = parseInt(value, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
    return Math.min(parsed, 100);
}

async function removeOldCoverFiles(bookmarkId) {
    try {
        const files = await fs.readdir(COVERS_DIR);
        const oldFiles = files.filter((file) => file.startsWith(`${bookmarkId}_`) || file.startsWith(`${bookmarkId}.`));
        await Promise.all(oldFiles.map((file) => fs.unlink(path.join(COVERS_DIR, file)).catch(() => {})));
    } catch {}
}

async function saveUploadedCover(bookmarkId, buffer) {
    await fs.mkdir(COVERS_DIR, { recursive: true });
    await removeOldCoverFiles(bookmarkId);

    const filename = `${bookmarkId}.webp`;
    const thumbFilename = `${bookmarkId}.thumb.webp`;
    const filepath = path.join(COVERS_DIR, filename);
    const thumbPath = path.join(COVERS_DIR, thumbFilename);

    if (!sharp) {
        await fs.writeFile(filepath, buffer);
        return {
            ogImage: `/covers/${filename}`,
            ogImageFull: `/covers/${filename}`,
            ogImageThumb: ''
        };
    }

    await sharp(buffer)
        .resize(1600, 900, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 84 })
        .toFile(filepath);
    await sharp(buffer)
        .resize(480, 270, { fit: 'cover', position: 'attention' })
        .webp({ quality: 76 })
        .toFile(thumbPath);

    return {
        ogImage: `/covers/${filename}`,
        ogImageFull: `/covers/${filename}`,
        ogImageThumb: `/covers/${thumbFilename}`
    };
}

function safeIconFileId(bookmarkId) {
    return String(bookmarkId || '').replace(/[^a-zA-Z0-9_-]/g, '_');
}

function extensionForMime(mimetype = '') {
    const value = String(mimetype || '').toLowerCase();
    if (value.includes('png')) return 'png';
    if (value.includes('webp')) return 'webp';
    if (value.includes('gif')) return 'gif';
    return 'jpg';
}

async function removeOldIconFiles(bookmarkId) {
    try {
        const safeId = safeIconFileId(bookmarkId);
        const files = await fs.readdir(ICONS_DIR);
        const oldFiles = files.filter((file) => file.startsWith(`${safeId}.icon.`));
        await Promise.all(oldFiles.map((file) => fs.unlink(path.join(ICONS_DIR, file)).catch(() => {})));
    } catch {}
}

async function saveUploadedIcon(bookmarkId, file) {
    await fs.mkdir(ICONS_DIR, { recursive: true });
    await removeOldIconFiles(bookmarkId);

    const safeId = safeIconFileId(bookmarkId);
    const filename = sharp ? `${safeId}.icon.webp` : `${safeId}.icon.${extensionForMime(file.mimetype)}`;
    const filepath = path.join(ICONS_DIR, filename);

    if (!sharp) {
        await fs.writeFile(filepath, file.buffer);
        return `/icons/${filename}`;
    }

    await sharp(file.buffer)
        .resize(128, 128, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .webp({ quality: 84, alphaQuality: 90 })
        .toFile(filepath);

    return `/icons/${filename}`;
}

// GET /api/fetch-cover/queue — 查看后台封面队列状态
router.get('/queue', async (req, res) => {
    try {
        const data = scopeBookmarksToLibrary(await readBookmarks(), getRequestLibraryId(req));
        const eligible = data.filter(shouldQueueCover).length;
        res.json({ success: true, queue: getCoverQueueStatus(), eligible });
    } catch (error) {
        console.error('[Cover Queue] Status error:', error.message);
        res.status(500).json({ success: false, error: '读取封面队列状态失败' });
    }
});

// POST /api/fetch-cover/queue/missing — 将缺失封面的旧书签加入后台队列
router.post('/queue/missing', async (req, res) => {
    try {
        const batchSize = parseQueueLimit(req.body?.limit ?? req.query?.limit);
        const queueResult = await enqueueMissingCoverBackfill({ batchSize });
        res.status(202).json({
            success: true,
            ...queueResult
        });
    } catch (error) {
        console.error('[Cover Queue] Missing enqueue error:', error.message);
        res.status(500).json({ success: false, error: '加入封面队列失败' });
    }
});

// POST /api/fetch-cover/queue/batch — 将指定书签加入后台封面刷新队列
router.post('/queue/batch', async (req, res) => {
    try {
        const ids = Array.isArray(req.body?.ids)
            ? req.body.ids.map((id) => String(id)).filter(Boolean)
            : [];
        if (ids.length === 0) {
            return res.status(400).json({ success: false, error: '请选择要刷新封面的书签' });
        }

        const idSet = new Set(ids);
        const data = await readBookmarks();
        const libraryId = getRequestLibraryId(req);
        const permission = await getFamilyPermissionContext(req);
        requireFamilyBookmarkWrite(permission);
        const selected = data.filter((bookmark) => (
            idSet.has(String(bookmark.id)) &&
            getBookmarkLibraryId(bookmark) === libraryId &&
            canManageBookmark(bookmark, permission)
        ));
        const forbidden = data.filter((bookmark) => (
            idSet.has(String(bookmark.id)) &&
            getBookmarkLibraryId(bookmark) === libraryId &&
            !canManageBookmark(bookmark, permission)
        )).length;
        if (forbidden > 0 && selected.length === 0) {
            return res.status(403).json({ success: false, error: 'only the owner or an admin can refresh these covers', forbidden });
        }
        const queueResult = enqueueCoverJobs(selected, {
            force: req.body?.force !== false,
            source: 'batch-cover-refresh'
        });

        res.status(202).json({
            success: true,
            requested: ids.length,
            matched: selected.length,
            forbidden: forbidden || undefined,
            ...queueResult,
            queue: getCoverQueueStatus()
        });
    } catch (error) {
        console.error('[Cover Queue] Batch enqueue error:', error.message);
        res.status(500).json({ success: false, error: '批量加入封面队列失败' });
    }
});

// POST /api/fetch-cover/queue/pause — 手动暂停封面队列
router.post('/queue/pause', (req, res) => {
    pauseCoverQueue('手动暂停封面刷新', { manual: true });
    res.json({ success: true, queue: getCoverQueueStatus() });
});

// POST /api/fetch-cover/queue/resume — 手动恢复暂停中的封面队列
router.post('/queue/resume', (req, res) => {
    resumeCoverQueue();
    res.json({ success: true, queue: getCoverQueueStatus() });
});

// POST /api/fetch-cover/upload-icon — 手动上传书签图标
router.post('/upload-icon', upload.single('icon'), async (req, res) => {
    try {
        const id = String(req.body?.id || '').trim();
        if (!id) return res.status(400).json({ success: false, error: '缺少书签 ID' });
        if (!req.file?.buffer) return res.status(400).json({ success: false, error: '请选择要上传的图标' });

        let updated = null;
        let favicon = '';

        await withWriteLock(async () => {
            const data = await readBookmarks();
            const libraryId = getRequestLibraryId(req);
            const index = data.findIndex((bookmark) => String(bookmark.id) === id && getBookmarkLibraryId(bookmark) === libraryId);
            if (index === -1) return;
            const permission = await getFamilyPermissionContext(req);
            requireFamilyBookmarkWrite(permission);
            if (!canManageBookmark(data[index], permission)) {
                throw Object.assign(new Error('only the owner or an admin can update this bookmark icon'), { status: 403 });
            }

            favicon = await saveUploadedIcon(id, req.file);
            data[index].favicon = favicon;
            data[index].updatedAt = new Date().toISOString();
            updated = data[index];
            await writeBookmarks(data);
        });

        if (!updated) return res.status(404).json({ success: false, error: '书签不存在' });

        res.json({
            success: true,
            bookmark: updated,
            favicon,
            iconVersion: Date.parse(updated.updatedAt) || Date.now()
        });
    } catch (error) {
        console.error('[Icon Upload] Error:', error.message);
        res.status(error.status || 500).json({ success: false, error: error.message || '上传图标失败' });
    }
});

// POST /api/fetch-cover/upload — 手动上传封面图片
router.post('/upload', upload.single('cover'), async (req, res) => {
    try {
        const id = String(req.body?.id || '').trim();
        if (!id) return res.status(400).json({ success: false, error: '缺少书签 ID' });
        if (!req.file?.buffer) return res.status(400).json({ success: false, error: '请选择要上传的图片' });

        const coverFields = await saveUploadedCover(id, req.file.buffer);
        let updated = null;

        await withWriteLock(async () => {
            const data = await readBookmarks();
            const libraryId = getRequestLibraryId(req);
            const index = data.findIndex((bookmark) => String(bookmark.id) === id && getBookmarkLibraryId(bookmark) === libraryId);
            if (index === -1) return;
            const permission = await getFamilyPermissionContext(req);
            requireFamilyBookmarkWrite(permission);
            if (!canManageBookmark(data[index], permission)) {
                throw Object.assign(new Error('only the owner or an admin can update this bookmark cover'), { status: 403 });
            }

            const updatedAt = new Date().toISOString();
            data[index].ogImage = coverFields.ogImage;
            data[index].ogImageFull = coverFields.ogImageFull;
            data[index].ogImageThumb = coverFields.ogImageThumb;
            data[index].coverQuality = 'ok';
            data[index].coverQualityReason = 'manual_upload';
            data[index].updatedAt = updatedAt;
            updated = data[index];
            await writeBookmarks(data);
        });

        if (!updated) return res.status(404).json({ success: false, error: '书签不存在' });

        res.json({
            success: true,
            bookmark: updated,
            ogImage: coverFields.ogImage,
            ...coverFields,
            coverVersion: Date.parse(updated.updatedAt) || Date.now(),
            coverQuality: 'ok',
            coverQualityReason: 'manual_upload'
        });
    } catch (error) {
        console.error('[Cover Upload] Error:', error.message);
        res.status(error.status || 500).json({ success: false, error: error.message || '上传封面失败' });
    }
});

// POST /api/fetch-cover — 为书签获取封面图（og:image > 截图服务）
router.post('/', async (req, res) => {
    try {
        const id = String(req.body?.id || '').trim();
        if (id) {
            const permission = await getFamilyPermissionContext(req);
            requireFamilyBookmarkWrite(permission);
            const libraryId = getRequestLibraryId(req);
            const bookmark = (await readBookmarks()).find((item) => String(item.id || '') === id && getBookmarkLibraryId(item) === libraryId);
            if (!bookmark) return res.status(404).json({ success: false, error: 'bookmark not found' });
            if (!canManageBookmark(bookmark, permission)) {
                return res.status(403).json({ success: false, error: 'only the owner or an admin can refresh this cover' });
            }
        }
        const result = await fetchAndSaveCover(req.body || {});
        if (!result.success && result.status) {
            const { status, ...payload } = result;
            return res.status(status).json(payload);
        }
        return res.json(result);
    } catch (error) {
        console.error('[Fetch Cover] Error:', error.message);
        return res.status(500).json({ success: false, error: '抓取失败: ' + error.message });
    }
});

module.exports = router;
