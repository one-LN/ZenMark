require('dotenv').config();
// ZenMark v5.0 Server - v20260530 (modular)
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs').promises;
const rateLimit = require('express-rate-limit');

// 图片压缩支持（可选）
let sharp;
try {
    sharp = require('sharp');
    console.log('[Sharp] 图片压缩已启用');
} catch (e) {
    console.log('[Sharp] 未安装，图片将保持原始格式');
}

const { initData } = require('./utils/data');
const { readBookmarks } = require('./utils/data');
const { buildUrlIndex } = require('./utils/url');
const { loadSynonyms } = require('./utils/synonyms');
const { TIMING, COVERS_DIR, ICONS_DIR } = require('./utils/constants');
const BACKGROUNDS_DIR = path.join(__dirname, 'public', 'backgrounds');
const { apiAccessControl, getAccessMode, getPublicAccessStatus } = require('./utils/access-control');
const { initFamilyStore, familyContextMiddleware, getFamilyAccessStatus } = require('./utils/family-store');
const { initTaskStore, markInterruptedTasks } = require('./services/task-store');
const { initEmbeddingStore } = require('./services/embedding-store');
const { recoverAiQueue } = require('./services/ai-queue');

process.on('unhandledRejection', (reason) => {
    const error = reason instanceof Error ? reason : new Error(String(reason));
    console.error('[Unhandled Rejection]', error.stack || error.message);
});

process.on('uncaughtException', (error) => {
    console.error('[Uncaught Exception]', error.stack || error.message);
});

const app = express();
const PORT = process.env.PORT || 8080;

// ─── 确保 covers 目录存在 ──────────────────────────────────────────────────
(async () => {
    try {
        await fs.mkdir(COVERS_DIR, { recursive: true });
        await fs.mkdir(ICONS_DIR, { recursive: true });
        await fs.mkdir(BACKGROUNDS_DIR, { recursive: true });
    } catch (err) {
        console.error('[Init] Failed to create covers directory:', err.message);
    }
})();

// 启动时加载持久化的同义词
loadSynonyms();

// ─── 中间件 ────────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.get('/robots.txt', (req, res) => {
    const mode = getAccessMode();
    res.type('text/plain');
    if (mode === 'open') {
        return res.send('User-agent: *\nDisallow:\n');
    }
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.send('User-agent: *\nDisallow: /\n');
});
app.get('/favicon.ico', (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.type('image/svg+xml').sendFile(path.join(__dirname, 'public', 'favicon.svg'));
});
app.get('/vite.svg', (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.type('image/svg+xml').sendFile(path.join(__dirname, 'public', 'favicon.svg'));
});
app.use(express.static(path.join(__dirname, 'public'), {
    etag: true,
    maxAge: 0,
    setHeaders: (res, filePath) => {
        const normalizedPath = filePath.replace(/\\/g, '/');
        const ext = path.extname(filePath).toLowerCase();
        if (normalizedPath.endsWith('/index.html') && getAccessMode() !== 'open') {
            res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        }

        if (normalizedPath.endsWith('/index.html') || normalizedPath.endsWith('/sw.js')) {
            res.setHeader('Cache-Control', 'no-store');
            return;
        }

        if (normalizedPath.includes('/public/covers/') || normalizedPath.includes('/public/icons/') || normalizedPath.includes('/public/backgrounds/')) {
            res.setHeader('Cache-Control', 'no-store');
            return;
        }

        if (normalizedPath.endsWith('/site.webmanifest')) {
            res.setHeader('Cache-Control', 'public, max-age=3600');
            return;
        }

        if (['.js', '.css', '.woff2', '.woff', '.ttf', '.svg'].includes(ext)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            return;
        }

        res.setHeader('Cache-Control', 'public, max-age=86400');
    }
}));

// ─── 限流 ──────────────────────────────────────────────────────────────────
const aiLimiter = rateLimit({
    windowMs: TIMING.RATE_LIMIT_WINDOW,
    max: 20, // 每分钟最多 20 次 AI 请求
    message: { success: false, error: '请求过于频繁，请稍后再试' },
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false }, // Docker/Nginx 反向代理环境
    skip: (req) => req.baseUrl === '/api/fetch-cover' && req.path.startsWith('/queue'),
});

const generalLimiter = rateLimit({
    windowMs: TIMING.RATE_LIMIT_WINDOW,
    max: 120,
    message: { success: false, error: '请求过于频繁，请稍后再试' },
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false }, // Docker/Nginx 反向代理环境
});

app.use('/api/extract', aiLimiter);
app.use('/api/fetch-cover', aiLimiter);
app.use('/api/import', generalLimiter);
app.use('/api/check-links', generalLimiter);

// ─── API 访问控制 ──────────────────────────────────────────────────────────
app.use('/api', familyContextMiddleware);

app.get('/api/auth/status', (req, res) => {
    res.json({ success: true, ...getPublicAccessStatus(req), family: getFamilyAccessStatus(req.familyContext) });
});
app.use('/api/account', require('./routes/account'));

app.use('/api', apiAccessControl);

// ─── 路由挂载 ──────────────────────────────────────────────────────────────
app.use('/api/bookmarks', require('./routes/bookmarks'));
app.use('/api/extract', require('./routes/ai'));
app.use('/api/fetch-cover', require('./routes/cover'));
app.use('/api/config', require('./routes/config'));         // GET /api/config/screenshot
app.use('/api/synonyms', require('./routes/synonyms'));
app.use('/api/export', require('./routes/export'));
app.use('/api/import', require('./routes/import'));
app.use('/api/check-links', require('./routes/links'));
app.use('/api/bookmarks', require('./routes/links'));       // dead-links DELETE 也挂载在 /api/bookmarks
app.use('/api/tags', require('./routes/tags'));
app.use('/api/whitelist', require('./routes/whitelist').router);
app.use('/api/ai', require('./routes/ai-queue'));
app.use('/api/tasks', require('./routes/tasks'));
app.use('/api/backgrounds', require('./routes/backgrounds'));

// ─── 404 处理 ─────────────────────────────────────────────────────────────
app.use('/api', (req, res) => {
    res.status(404).json({ success: false, error: '接口不存在' });
});

app.use((req, res) => {
    res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
});

// ─── 全局错误处理 ──────────────────────────────────────────────────────────
app.use((err, req, res, next) => {
    console.error('[Unhandled Error]', err.stack || err.message);
    res.status(err.status || 500).json({
        success: false,
        error: process.env.NODE_ENV === 'production' ? '服务器内部错误' : (err.message || '服务器内部错误')
    });
});

// ─── 启动 ──────────────────────────────────────────────────────────────────
initFamilyStore().then(async (familyStoreStatus) => {
    console.log(`[Family] shared library=${familyStoreStatus.defaultLibraryId} members=${familyStoreStatus.memberCount}`);
    await initData();
    await initTaskStore();
    const interruptedTasks = await markInterruptedTasks({ excludeTypes: ['ai-recognition'] });
    if (interruptedTasks.interrupted > 0) {
        console.log(`[Task Store] Marked ${interruptedTasks.interrupted} interrupted task(s) as failed`);
    }
    await initEmbeddingStore();
    const bookmarks = await readBookmarks();
    buildUrlIndex(bookmarks);
    const recoveredAi = await recoverAiQueue();
    if (recoveredAi.recovered > 0) {
        console.log(`[AI Queue] Recovered ${recoveredAi.recovered} pending task(s)`);
    }
    app.listen(PORT, () => {
        const access = getPublicAccessStatus();
        console.log(`ZenMark v5.0 running on http://localhost:${PORT}`);
        console.log(`[Access] mode=${access.mode} tokenConfigured=${access.tokenConfigured}`);
        if (access.mode === 'open') {
            console.warn('[Access] open mode: API reads and writes are not protected. Set ZENMARK_ACCESS_MODE=public/private and ZENMARK_ACCESS_TOKEN to enable protection.');
        }
    });
}).catch((error) => {
    console.error('[Startup] Failed:', error.stack || error.message);
});
