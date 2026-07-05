const fs = require('fs');
const http = require('http');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const INDEX_PATH = path.join(PUBLIC_DIR, 'index.html');
const BOOKMARKS_PATH = path.join(ROOT, 'data', 'bookmarks.json');

const BUDGETS = {
    firstScreenJsGzip: 200 * 1024,
    firstScreenApi: 100 * 1024,
    firstScreenImages: 300 * 1024
};
const FIRST_SCREEN_LIMIT = 45;

function bytesLabel(value) {
    return `${(value / 1024).toFixed(1)}KB`;
}

function getScriptFiles() {
    const html = fs.readFileSync(INDEX_PATH, 'utf8');
    const matches = [...html.matchAll(/<script\s+src="([^"]+)"/g)];
    return matches
        .map((match) => match[1].split('?')[0].replace(/^\//, ''))
        .filter((src) => src.endsWith('.js'));
}

function gzipSize(buffer) {
    return zlib.gzipSync(buffer, { level: 9 }).length;
}

function getJsBudget() {
    const files = getScriptFiles();
    const items = files.map((file) => {
        const filePath = path.join(PUBLIC_DIR, file);
        const buffer = fs.readFileSync(filePath);
        return {
            file,
            raw: buffer.length,
            gzip: gzipSize(buffer)
        };
    });
    return {
        raw: items.reduce((sum, item) => sum + item.raw, 0),
        gzip: items.reduce((sum, item) => sum + item.gzip, 0),
        items
    };
}

function fetchText(url) {
    return new Promise((resolve, reject) => {
        const request = http.get(url, (response) => {
            const chunks = [];
            response.on('data', (chunk) => chunks.push(chunk));
            response.on('end', () => {
                const body = Buffer.concat(chunks).toString('utf8');
                if (response.statusCode < 200 || response.statusCode >= 300) {
                    reject(new Error(`HTTP ${response.statusCode}: ${body.slice(0, 120)}`));
                    return;
                }
                resolve(body);
            });
        });
        request.on('error', reject);
        request.setTimeout(3000, () => {
            request.destroy(new Error('request_timeout'));
        });
    });
}

async function getApiBytes() {
    const baseUrl = process.env.PERF_BUDGET_BASE_URL || 'http://localhost:8080';
    try {
        const text = await fetchText(`${baseUrl.replace(/\/$/, '')}/api/bookmarks?limit=${FIRST_SCREEN_LIMIT}`);
        return {
            bytes: Buffer.byteLength(text, 'utf8'),
            source: `${baseUrl}/api/bookmarks?limit=${FIRST_SCREEN_LIMIT}`
        };
    } catch (error) {
        if (!fs.existsSync(BOOKMARKS_PATH)) throw error;
        const data = JSON.parse(fs.readFileSync(BOOKMARKS_PATH, 'utf8'));
        const items = Array.isArray(data) ? data.slice(0, FIRST_SCREEN_LIMIT) : [];
        const body = JSON.stringify({
            items,
            data: items,
            pagination: {
                limit: FIRST_SCREEN_LIMIT,
                total: Array.isArray(data) ? data.length : items.length,
                cursor: '0',
                nextCursor: items.length < (Array.isArray(data) ? data.length : items.length) ? String(FIRST_SCREEN_LIMIT) : null,
                hasMore: items.length < (Array.isArray(data) ? data.length : items.length)
            }
        });
        return {
            bytes: Buffer.byteLength(body, 'utf8'),
            source: 'local data fallback'
        };
    }
}

function getFirstScreenImageBytes() {
    if (!fs.existsSync(BOOKMARKS_PATH)) {
        return { bytes: 0, items: [], warnings: ['data/bookmarks.json 不存在，跳过首屏图片预算'] };
    }
    const data = JSON.parse(fs.readFileSync(BOOKMARKS_PATH, 'utf8'));
    const warnings = [];
    const items = (Array.isArray(data) ? data : []).slice(0, 6).map((bookmark) => {
        const url = bookmark.ogImageThumb || bookmark.ogImage || '';
        if (!url) return { id: bookmark.id, url, bytes: 0 };
        if (url.startsWith('data:')) {
            const bytes = Math.ceil((url.length * 3) / 4);
            return { id: bookmark.id, url: 'data:', bytes };
        }
        if (!url.startsWith('/')) {
            warnings.push(`外部封面未计入本地体积: ${url}`);
            return { id: bookmark.id, url, bytes: 0, external: true };
        }
        const filePath = path.join(PUBLIC_DIR, url.replace(/^\//, ''));
        if (!fs.existsSync(filePath)) {
            warnings.push(`封面文件不存在: ${url}`);
            return { id: bookmark.id, url, bytes: 0, missing: true };
        }
        return { id: bookmark.id, url, bytes: fs.statSync(filePath).size };
    });
    return {
        bytes: items.reduce((sum, item) => sum + item.bytes, 0),
        items,
        warnings
    };
}

async function main() {
    const js = getJsBudget();
    const api = await getApiBytes();
    const images = getFirstScreenImageBytes();
    const checks = [
        ['首屏 JS gzip', js.gzip, BUDGETS.firstScreenJsGzip],
        ['首屏 API', api.bytes, BUDGETS.firstScreenApi],
        ['首屏图片', images.bytes, BUDGETS.firstScreenImages]
    ];
    const failures = checks.filter(([, actual, budget]) => actual > budget);

    console.log('ZenMark performance budget');
    console.log(`- 首屏 JS gzip: ${bytesLabel(js.gzip)} / ${bytesLabel(BUDGETS.firstScreenJsGzip)} (raw ${bytesLabel(js.raw)})`);
    console.log(`- 首屏 API: ${bytesLabel(api.bytes)} / ${bytesLabel(BUDGETS.firstScreenApi)} (${api.source})`);
    console.log(`- 首屏图片: ${bytesLabel(images.bytes)} / ${bytesLabel(BUDGETS.firstScreenImages)}`);
    images.warnings.forEach((warning) => console.warn(`  warning: ${warning}`));

    if (failures.length > 0) {
        console.error('Performance budget failed:');
        failures.forEach(([label, actual, budget]) => {
            console.error(`- ${label}: ${bytesLabel(actual)} > ${bytesLabel(budget)}`);
        });
        process.exitCode = 1;
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
