// ─── 链接检测路由 ─────────────────────────────────────────────────────────
const express = require('express');
const axios = require('axios');
const router = express.Router();
const { readBookmarks, writeBookmarks, withWriteLock } = require('../utils/data');
const { buildUrlIndex } = require('../utils/url');
const { readWhitelist } = require('./whitelist');
const { createTask, updateTask } = require('../services/task-store');
const {
    getRequestLibraryId,
    getBookmarkLibraryId,
    scopeBookmarksToLibrary,
    getFamilyPermissionContext,
    requireFamilyBookmarkWrite,
    canManageBookmark
} = require('../utils/family-store');

// 从 URL 提取域名
const getDomain = (url) => {
    try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
};

// 判断状态码：收到反爬/鉴权限制响应时，说明链接仍可到达；真正无响应才保留 unknown。
const classifyStatus = (status) => {
    if (status >= 200 && status < 400) return 'active';
    if ([401, 403, 405, 406, 407, 429, 503].includes(status)) return 'active';
    if ([404, 410, 451].includes(status)) return 'dead';
    if (status >= 500) return 'unknown';
    return 'dead';
};

// 判断是否为网络超时错误
const isTimeoutError = (err) => {
    if (!err) return false;
    const code = err.code || '';
    const msg = err.message || '';
    return (
        code === 'ECONNABORTED' ||
        code === 'ETIMEDOUT' ||
        msg.includes('timeout') ||
        (err.response === undefined && msg.includes('ECONNRESET'))
    );
};

// 单条链接检测逻辑（复用）
const checkSingleBookmark = async (bookmark) => {
    const requestOpts = {
        timeout: 12000,
        headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            'Accept': 'text/html,application/xhtml+xml,*/*;q=0.9',
        },
        maxRedirects: 5,
        validateStatus: () => true   // 不抛错，始终拿到 status
    };

    try {
        const response = await axios.head(bookmark.url, requestOpts);
        const result = classifyStatus(response.status);

        // HEAD 不被支持时降级到 GET；其他明确响应直接按状态归类。
        if (response.status === 405) {
            throw new Error('fallback');
        }
        return { status: result, statusCode: response.status };
    } catch (firstErr) {
        // 超时直接标为 unknown，不做 fallback
        if (isTimeoutError(firstErr)) {
            return { status: 'unknown', statusCode: 0 };
        }

        // Fallback to GET (some servers reject HEAD or block bots only on HEAD)
        try {
            const response = await axios.get(bookmark.url, {
                ...requestOpts,
                responseType: 'stream'   // 只读 headers，不下载 body
            });
            // 拿到响应后立即销毁 stream，避免下载整个页面
            response.data.destroy();
            const result = classifyStatus(response.status);
            return { status: result, statusCode: response.status };
        } catch (err) {
            // GET 也超时 → unknown；其他网络错误 → dead
            if (isTimeoutError(err)) {
                return { status: 'unknown', statusCode: 0 };
            }
            return { status: 'dead', statusCode: 0 };
        }
    }
};

// GET /api/check-links — 批量 HEAD 检测书签存活状态（SSE 流式响应）
router.get('/', async (req, res) => {
    // 设置 SSE 头
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no'); // 禁用 Nginx 缓冲
    res.flushHeaders();

    // 辅助：发送 SSE 事件
    const sendEvent = (eventName, data) => {
        if (eventName) {
            res.write(`event: ${eventName}\n`);
        }
        res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    try {
        const allData = await readBookmarks();
        const libraryId = getRequestLibraryId(req);
        const permission = await getFamilyPermissionContext(req);
        requireFamilyBookmarkWrite(permission);
        const data = scopeBookmarksToLibrary(allData, libraryId).filter((bookmark) => canManageBookmark(bookmark, permission));
        const whitelist = await readWhitelist();  // 加载白名单
        let active = 0, dead = 0, unknown = 0;
        const deadLinks = [];
        const total = data.length;
        const task = await createTask('dead-link-check', {
            title: '检测链接',
            state: 'running',
            phase: '链接检测',
            message: `正在检测 ${total} 条书签`,
            total,
            progress: 1
        });

        const checkTasks = data.map((bookmark, index) => async () => {
            // 白名单域名直接标为 active，不发网络请求
            const domain = getDomain(bookmark.url);
            let status, statusCode;
            if (domain && whitelist.includes(domain)) {
                status = 'active';
                statusCode = 0;
            } else {
                ({ status, statusCode } = await checkSingleBookmark(bookmark));
            }
            data[index].status = status;
            data[index].lastChecked = new Date().toISOString();

            if (status === 'active') active++;
            else if (status === 'dead') {
                dead++;
                deadLinks.push({ id: bookmark.id, title: bookmark.title, url: bookmark.url, statusCode });
            }
            else unknown++;

            // 每检测完一条，推送进度
            sendEvent(null, {
                taskId: task.id,
                current: index + 1,
                total,
                url: bookmark.url,
                title: bookmark.title,
                status,
                statusCode
            });
            if ((index + 1) % 10 === 0 || index + 1 === total) {
                updateTask(task.id, {
                    state: 'running',
                    phase: '链接检测',
                    message: `检测进度 ${index + 1}/${total}`,
                    processed: index + 1,
                    successCount: active,
                    failCount: dead,
                    progress: total ? Math.round(((index + 1) / total) * 96) : 96,
                    result: { active, dead, unknown }
                }).catch(() => {});
            }
        });

        // 以 10 个为一批处理
        const batchSize = 10;
        for (let i = 0; i < checkTasks.length; i += batchSize) {
            await Promise.all(checkTasks.slice(i, i + batchSize).map(fn => fn()));
        }

        await withWriteLock(() => writeBookmarks(allData));

        // 发送完成事件（汇总结果）
        await updateTask(task.id, {
            state: 'done',
            phase: '检测完成',
            message: `检测完成：正常 ${active}，失效 ${dead}，未知 ${unknown}`,
            processed: total,
            successCount: active,
            failCount: dead,
            progress: 100,
            result: { active, dead, unknown, deadLinks }
        });
        sendEvent('done', {
            success: true,
            taskId: task.id,
            total,
            active,
            dead,
            unknown,
            deadLinks,
            hasDead: dead > 0
        });

        res.end();
    } catch (error) {
        console.error('[CheckLinks] Error:', error.message);
        sendEvent('check-error', { error: '链接检测失败' });
        res.end();
    }
});

// POST /api/check-links/:id — 检测单条书签
router.post('/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const task = await createTask('dead-link-check', {
            title: '检测单条链接',
            state: 'running',
            phase: '链接检测',
            message: `正在检测书签 ${id}`,
            total: 1,
            progress: 10,
            payload: { id }
        });
        await withWriteLock(async () => {
            const data = await readBookmarks();
            const libraryId = getRequestLibraryId(req);
            const idx = data.findIndex(b => b.id === id && getBookmarkLibraryId(b) === libraryId);
            if (idx === -1) {
                await updateTask(task.id, {
                    state: 'failed',
                    phase: '检测失败',
                    message: '书签不存在',
                    error: '书签不存在',
                    progress: 100
                });
                return res.status(404).json({ error: '书签不存在' });
            }
            const permission = await getFamilyPermissionContext(req);
            requireFamilyBookmarkWrite(permission);
            if (!canManageBookmark(data[idx], permission)) {
                await updateTask(task.id, {
                    state: 'failed',
                    phase: 'permission denied',
                    message: 'permission denied',
                    error: 'permission denied',
                    progress: 100
                });
                return res.status(403).json({ error: 'only the owner or an admin can check this bookmark' });
            }
            const bookmark = data[idx];
            // 白名单域名直接标为 active
            const whitelist = await readWhitelist();
            const domain = getDomain(bookmark.url);
            let status, statusCode;
            if (domain && whitelist.includes(domain)) {
                status = 'active';
                statusCode = 0;
            } else {
                ({ status, statusCode } = await checkSingleBookmark(bookmark));
            }
            data[idx].status = status;
            data[idx].lastChecked = new Date().toISOString();
            await writeBookmarks(data);
            await updateTask(task.id, {
                state: 'done',
                phase: '检测完成',
                message: `检测完成：${status}`,
                processed: 1,
                successCount: status === 'active' ? 1 : 0,
                failCount: status === 'dead' ? 1 : 0,
                progress: 100,
                result: { status, statusCode, lastChecked: data[idx].lastChecked }
            });
            res.json({ success: true, taskId: task.id, status, statusCode, lastChecked: data[idx].lastChecked });
        });
    } catch (error) {
        console.error('[CheckLink Single] Error:', error.message);
        res.status(500).json({ error: '链接检测失败' });
    }
});

// DELETE /api/bookmarks/dead-links — 批量删除失效链接
router.delete('/dead-links', async (req, res) => {
    try {
        await withWriteLock(async () => {
            const data = await readBookmarks();
            const libraryId = getRequestLibraryId(req);
            const permission = await getFamilyPermissionContext(req);
            requireFamilyBookmarkWrite(permission);
            const deadLinks = data.filter(b => b.status === 'dead' && getBookmarkLibraryId(b) === libraryId && canManageBookmark(b, permission));
            const deadIds = new Set(deadLinks.map((bookmark) => bookmark.id));
            const remainingLinks = data.filter(b => !(deadIds.has(b.id) && getBookmarkLibraryId(b) === libraryId));
            const deletedCount = deadLinks.length;

            if (deletedCount === 0) {
                return res.json({ success: true, deleted: 0, message: '没有失效链接需要删除' });
            }

            await writeBookmarks(remainingLinks);
            // 删除失效链接后重建索引
            buildUrlIndex(remainingLinks);
            res.json({
                success: true,
                deleted: deletedCount,
                message: `已删除 ${deletedCount} 个失效链接`
            });
        });
    } catch (error) {
        console.error('[Delete Dead Links] Error:', error.message);
        res.status(500).json({ error: '删除失效链接失败' });
    }
});

module.exports = router;
