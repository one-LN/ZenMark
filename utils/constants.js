// ─── 常量定义 ─────────────────────────────────────────────────────────────
const path = require('path');

const TIMING = {
    SCRAPE_TIMEOUT: 10000,         // 网页抓取超时（毫秒）
    SCREENSHOT_TIMEOUT: 15000,     // 截图服务超时（毫秒）
    COVER_RETRY_DELAY: 3000,      // 截图重试间隔（毫秒）
    MAX_COVER_RETRIES: 3,          // 截图最大重试次数
    RATE_LIMIT_WINDOW: 60 * 1000, // 限流时间窗口（毫秒）
};

const COVERS_DIR = path.join(__dirname, '..', 'public', 'covers');
const ICONS_DIR = path.join(__dirname, '..', 'public', 'icons');

module.exports = { TIMING, COVERS_DIR, ICONS_DIR };
