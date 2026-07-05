// ─── 截图服务 ─────────────────────────────────────────────────────────────
const axios = require('axios');

/**
 * 支持的截图服务配置
 * 用户通过 SCREENSHOT_SERVICE 环境变量选择: hqapi | thumbnail | google | none
 */
const SCREENSHOT_SERVICES = {
    hqapi: {
        name: 'hqapi',
        enabled: () => {
            const hasKey = !!process.env.HQAPI_KEY;
            console.log('[Screenshot] HQAPI enabled:', hasKey);
            return hasKey;
        },
        getUrl: (url) => {
            const key = process.env.HQAPI_KEY;
            // 正确的 hqapi 格式（不支持 width/height 参数）：
            // https://api.eu-west.hqapi.com/api/v1/{TOKEN}/screenshot/create?url={URL}
            const template = process.env.HQAPI_URL_TEMPLATE ||
                `https://api.eu-west.hqapi.com/api/v1/{KEY}/screenshot/create?url={URL}`;
            const result = template
                .replace('{URL}', encodeURIComponent(url))
                .replace('{KEY}', encodeURIComponent(key));
            console.log('[Screenshot] HQAPI URL generated');
            return result;
        }
    },
    thumbnail: {
        name: 'thumbnail',
        enabled: () => {
            const hasKey = !!process.env.THUMBNAIL_KEY;
            console.log('[Screenshot] Thumbnail.ws enabled check:', hasKey);
            return hasKey;
        },
        getUrl: (url) => {
            const key = process.env.THUMBNAIL_KEY;
            // thumbnail.ws API: https://api.thumbnail.ws/api/{KEY}/thumbnail/get?url={URL}&width=1600
            const width = process.env.THUMBNAIL_WIDTH || 1600;
            const template = `https://api.thumbnail.ws/api/{KEY}/thumbnail/get?url={URL}&width=${width}`;
            const result = template
                .replace('{URL}', encodeURIComponent(url))
                .replace('{KEY}', encodeURIComponent(key));
            console.log('[Screenshot] Thumbnail.ws URL generated, width:', width);
            return result;
        }
    },
    google: {
        name: 'google',
        enabled: () => true, // 不需要 API Key
        getScreenshot: async (url) => {
            const apiUrl = `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(url)}&screenshot=true`;
            try {
                const response = await axios.get(apiUrl, { timeout: 30000 });
                const data = response.data?.lighthouseResult?.audits?.['final-screenshot']?.details?.data;
                return data || null; // 返回 base64 data URI
            } catch (err) {
                console.error('Google screenshot failed:', err.message);
                return null;
            }
        }
    }
};

/**
 * 检测是否为本地/内网地址（Docker 中无法访问）
 */
function isLocalOrPrivateUrl(url) {
    try {
        const u = new URL(url);
        const hostname = u.hostname.toLowerCase();
        if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') return true;
        if (hostname.startsWith('10.')) return true;
        if (hostname.startsWith('172.')) {
            const second = parseInt(hostname.split('.')[1], 10);
            if (second >= 16 && second <= 31) return true;
        }
        if (hostname.startsWith('192.168.')) return true;
        return false;
    } catch {
        return false;
    }
}

/**
 * 获取截图 URL 或数据
 * 优先级: hqapi > thumbnail > google > null
 */
async function getScreenshot(url, preferredService = null) {
    if (isLocalOrPrivateUrl(url)) {
        console.log('[getScreenshot] Local/private URL detected, skipping screenshot:', url);
        return null;
    }

    const service = preferredService || process.env.SCREENSHOT_SERVICE || 'hqapi';
    console.log('[getScreenshot] Service:', service, 'Preferred:', preferredService, 'Env:', process.env.SCREENSHOT_SERVICE);
    console.log('[getScreenshot] HQAPI_KEY exists:', !!process.env.HQAPI_KEY);
    console.log('[getScreenshot] THUMBNAIL_KEY exists:', !!process.env.THUMBNAIL_KEY);

    // 如果指定了具体服务，先尝试
    if (service !== 'none' && SCREENSHOT_SERVICES[service]) {
        const svc = SCREENSHOT_SERVICES[service];
        console.log('[getScreenshot] Trying service:', service, 'Enabled:', svc.enabled());
        if (svc.enabled()) {
            if (service === 'google') {
                const data = await svc.getScreenshot(url);
                if (data) return { type: 'base64', data, source: 'google' };
            } else {
                const screenshotUrl = svc.getUrl(url);
                console.log('[getScreenshot] Generated screenshot URL via', service);
                return { type: 'url', url: screenshotUrl, source: service };
            }
        }
    }

    // 按优先级尝试所有可用服务
    // 1. 尝试 hqapi
    if (SCREENSHOT_SERVICES.hqapi.enabled()) {
        const screenshotUrl = SCREENSHOT_SERVICES.hqapi.getUrl(url);
        console.log('[getScreenshot] Fallback to hqapi');
        return { type: 'url', url: screenshotUrl, source: 'hqapi' };
    }

    // 2. 尝试 thumbnail.ws
    if (SCREENSHOT_SERVICES.thumbnail.enabled()) {
        const screenshotUrl = SCREENSHOT_SERVICES.thumbnail.getUrl(url);
        console.log('[getScreenshot] Fallback to thumbnail.ws');
        return { type: 'url', url: screenshotUrl, source: 'thumbnail' };
    }

    // 3. 尝试 Google
    const googleData = await SCREENSHOT_SERVICES.google.getScreenshot(url);
    if (googleData) {
        return { type: 'base64', data: googleData, source: 'google' };
    }

    console.log('[getScreenshot] No screenshot service available');
    return null;
}

module.exports = { SCREENSHOT_SERVICES, getScreenshot, isLocalOrPrivateUrl };
