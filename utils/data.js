// ─── 数据读写与锁 ──────────────────────────────────────────────────────────
const fs = require('fs').promises;
const path = require('path');
const { getQualityPatch } = require('./content-quality');
const bookmarkStore = require('./bookmark-store');
const { DEFAULT_LIBRARY_ID } = require('./family-store');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DATA_PATH = path.join(DATA_DIR, 'bookmarks.json');
const TEMP_PATH = path.join(DATA_DIR, 'bookmarks.tmp.json');

async function initData() {
    try {
        await fs.mkdir(DATA_DIR, { recursive: true });
        let jsonBookmarks = [];
        try {
            await fs.access(DATA_PATH);
            const raw = await fs.readFile(DATA_PATH, 'utf8');
            const parsed = JSON.parse(raw || '[]');
            jsonBookmarks = Array.isArray(parsed) ? parsed : [];
        } catch {
            await fs.writeFile(DATA_PATH, JSON.stringify([]));
        }
        bookmarkStore.importFromJsonIfEmpty(jsonBookmarks);
        const storeStatus = bookmarkStore.getBookmarkStoreStatus();
        if (storeStatus.enabled) {
            console.log(`[Data] SQLite bookmark store ready: ${storeStatus.count} rows`);
        }
    } catch (err) {
        console.error("Init Error:", err);
    }
}

async function readBookmarks() {
    try {
        let parsed = bookmarkStore.readAllBookmarks();
        if (!parsed) {
            const data = await fs.readFile(DATA_PATH, 'utf8');
            parsed = JSON.parse(data);
        }
        const arr = Array.isArray(parsed) ? parsed : [];
        // 向后兼容：自动补全缺失的字段
        return arr.map(b => {
            const quality = getQualityPatch(b, {
                fetchStatus: b.fetchStatus || 'unknown',
                confidence: b.confidence || 'medium',
                needsReview: b.needsReview || false
            });
            return {
            ...b,
            libraryId: b.libraryId || DEFAULT_LIBRARY_ID,
            tags: Array.isArray(b.tags) ? b.tags : [],
            status: b.status || 'unknown',
            read: typeof b.read === 'boolean' ? b.read : false,
            starred: typeof b.starred === 'boolean' ? b.starred : false,
            archived: typeof b.archived === 'boolean' ? b.archived : false,
            favicon: b.favicon || '',
            fetchStatus: quality.fetchStatus,
            fetchError: quality.fetchError,
            confidence: quality.confidence,
            needsReview: quality.needsReview,
            aiStatus: b.aiStatus || '',
            aiProvider: b.aiProvider || '',
            aiError: b.aiError || '',
            aiTaskId: b.aiTaskId || '',
            aiUpdatedAt: b.aiUpdatedAt || '',
            embeddingStatus: b.embeddingStatus || '',
            embeddingUpdatedAt: b.embeddingUpdatedAt || ''
        };
        });
    } catch {
        console.warn("bookmarks.json unreadable, returning empty array");
        return [];
    }
}

async function writeBookmarks(data) {
    const normalized = Array.isArray(data)
        ? data.map((bookmark) => ({ ...bookmark, libraryId: bookmark?.libraryId || DEFAULT_LIBRARY_ID }))
        : [];
    const json = JSON.stringify(normalized, null, 2);
    try {
        bookmarkStore.writeAllBookmarks(normalized);
        // 保留 JSON 镜像，方便人工查看和旧脚本兼容。
        // 先尝试原子写入（rename）
        await fs.writeFile(TEMP_PATH, json, 'utf8');
        await fs.rename(TEMP_PATH, DATA_PATH);
    } catch (err) {
        // 如果 rename 失败（跨设备链接问题），直接写入原文件
        console.warn('[Write Bookmarks] Atomic write failed, falling back to direct write:', err.message);
        await fs.writeFile(DATA_PATH, json, 'utf8');
    }
}

// ─── 异步写锁（防止并发写入导致数据竞争）─────────────────────────────────
class AsyncMutex {
    constructor() { this._queue = []; this._locked = false; }
    async acquire() {
        if (this._locked) {
            await new Promise(resolve => this._queue.push(resolve));
        }
        this._locked = true;
    }
    release() {
        this._locked = false;
        const next = this._queue.shift();
        if (next) { this._locked = true; next(); }
    }
}

const writeLock = new AsyncMutex();

/**
 * 用写锁包裹读-改-写操作，确保同一时间只有一个写操作在进行
 */
async function withWriteLock(fn) {
    await writeLock.acquire();
    try {
        return await fn();
    } finally {
        writeLock.release();
    }
}

module.exports = { DATA_DIR, DATA_PATH, TEMP_PATH, initData, readBookmarks, writeBookmarks, AsyncMutex, withWriteLock };
