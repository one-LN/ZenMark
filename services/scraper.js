// ─── 网页元数据抓取 & 图片下载 ──────────────────────────────────────────────
const axios = require('axios');
const cheerio = require('cheerio');
const fs = require('fs').promises;
const path = require('path');
const { TIMING, COVERS_DIR } = require('../utils/constants');
const { cleanVisibleText, getQualityPatch } = require('../utils/content-quality');
const { enrichWithMetadataFallbacks } = require('./metadata-fallbacks');

const SCRAPE_MAX_BYTES = Math.max(256 * 1024, parseInt(process.env.SCRAPE_MAX_BYTES, 10) || 1536 * 1024);

// 图片压缩支持（可选）
let sharp;
try {
    sharp = require('sharp');
} catch (e) {
    // sharp 未安装时降级
}

function extractMainText($) {
    const clone = $.root().clone();
    clone.find('script,style,noscript,svg,canvas,iframe,nav,header,footer,aside,form,button').remove();
    const candidates = [
        clone.find('article').first().text(),
        clone.find('main').first().text(),
        clone.find('[role="main"]').first().text(),
        clone.find('body').text()
    ];
    return cleanVisibleText(
        candidates
            .map((text) => String(text || '').replace(/\s+/g, ' ').trim())
            .filter((text) => text.length >= 80)
            .sort((a, b) => b.length - a.length)[0] || '',
        1200
    );
}

/**
 * 抓取网页元数据（标题、描述、og:image 等）
 */
async function scrapeMetadata(url) {
    try {
        console.log('[Scrape] Fetching:', url.substring(0, 80));
        const response = await axios.get(url, {
            timeout: TIMING.SCRAPE_TIMEOUT,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
                'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
                'Accept-Encoding': 'gzip, deflate, br',
                'Connection': 'keep-alive',
                'Upgrade-Insecure-Requests': '1',
                'Sec-Fetch-Dest': 'document',
                'Sec-Fetch-Mode': 'navigate',
                'Sec-Fetch-Site': 'none',
            },
            // 允许跟随重定向，确保能获取到最终页面
            maxRedirects: 5,
            maxContentLength: SCRAPE_MAX_BYTES,
            maxBodyLength: SCRAPE_MAX_BYTES,
            validateStatus: (status) => status < 500,
        });

        const rawHtml = response.data || '';
        console.log('[Scrape] Response status:', response.status, 'Length:', rawHtml.length);

        // 检测 Cloudflare / 验证码 / 反爬拦截页面
        const cfPatterns = [
            /cloudflare/i, /cf-challenge/i, /ray id/i,
            /attention required/i, /checking your browser/i,
            /just a moment/i, /access denied/i,
            /enable javascript/i, /captcha/i,
        ];
        const isBlocked = cfPatterns.some((p) => p.test(rawHtml)) ||
            response.status === 403 || response.status === 503 ||
            (rawHtml.length > 0 && rawHtml.length < 200);

        if (isBlocked) {
            console.log('[Scrape] Blocked by anti-bot protection');
            return await enrichWithMetadataFallbacks(url, {
                title: '',
                description: '',
                ogImage: '',
                siteName: '',
                publishDate: '',
                fetchStatus: 'blocked',
                fetchError: inferBlockedError(rawHtml, response.status),
                confidence: 'low',
                needsReview: true
            });
        }

        const $ = cheerio.load(rawHtml);
        const title = cleanVisibleText(
            $('meta[property="og:title"]').attr('content') ||
            $('title').text().trim(),
            100
        );
        const description = cleanVisibleText(
            $('meta[name="description"]').attr('content') ||
            $('meta[property="og:description"]').attr('content'),
            500
        );
        const ogImage = $('meta[property="og:image"]').attr('content') || '';
        const siteName = $('meta[property="og:site_name"]').attr('content') || '';
        const publishDate = $('meta[property="article:published_time"]').attr('content') ||
            $('meta[name="date"]').attr('content') ||
            $('meta[property="datePublished"]').attr('content') ||
            $('time[datetime]').first().attr('datetime') || '';
        const contentText = extractMainText($);

        const quality = getQualityPatch({
            title,
            description,
            fetchStatus: title || description ? 'success' : 'partial',
            confidence: title || description ? 'medium' : 'low',
            needsReview: !(title || description)
        });
        console.log('[Scrape] Parsed - title:', (title || '').substring(0, 30), 'ogImage:', ogImage ? 'found' : 'not found');
        return await enrichWithMetadataFallbacks(url, {
            title,
            description,
            ogImage,
            siteName,
            publishDate,
            contentText,
            ...quality
        });
    } catch (err) {
        console.log('[Scrape] Error:', err?.code, err?.message);
        return await enrichWithMetadataFallbacks(url, {
            title: '',
            description: '',
            ogImage: '',
            siteName: '',
            publishDate: '',
            fetchStatus: 'failed',
            fetchError: String(err?.response?.status || err?.code || 'network_error').slice(0, 80),
            confidence: 'low',
            needsReview: true
        });
    }
}

function inferBlockedError(html, status) {
    if (/cloudflare|cf-challenge|checking your browser|just a moment|attention required/i.test(html)) return 'cloudflare';
    if (/captcha/i.test(html)) return 'captcha';
    if (/access denied|forbidden/i.test(html) || status === 403) return 'access_denied';
    if (status === 503) return 'unavailable';
    return 'anti_bot';
}

/**
 * 下载远程图片并保存到本地 covers 目录（支持 sharp 压缩）
 */
async function downloadAndSaveImage(imageUrl, bookmarkId) {
    const maxRetries = TIMING.MAX_COVER_RETRIES;
    const retryDelay = TIMING.COVER_RETRY_DELAY;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            console.log(`[downloadAndSaveImage] Attempt ${attempt}/${maxRetries}: ${imageUrl.substring(0, 80)}...`);

            const response = await axios.get(imageUrl, {
                timeout: 30000,
                responseType: 'arraybuffer',
                headers: { 'Accept': 'image/*' }
            });

            const contentType = response.headers['content-type'] || 'image/png';
            console.log(`[downloadAndSaveImage] Response content-type: ${contentType}, data type: ${typeof response.data}`);

            // 检查 response.data 是否是 Buffer/ArrayBuffer（图片）还是对象（JSON）
            const isBuffer = Buffer.isBuffer(response.data) || response.data instanceof ArrayBuffer;
            console.log(`[downloadAndSaveImage] Is buffer: ${isBuffer}, data length: ${response.data?.length || 'unknown'}`);

            // 如果不是 Buffer，检查是否需要重试
            if (!isBuffer) {
                // 可能是 JSON 响应，尝试解析查看错误信息
                try {
                    const text = Buffer.from(response.data).toString('utf8');
                    console.log(`[downloadAndSaveImage] Response text: ${text.substring(0, 200)}`);
                } catch (e) {}

                if (attempt < maxRetries) {
                    console.log(`[downloadAndSaveImage] Not a buffer, waiting ${retryDelay}ms to retry...`);
                    await new Promise(resolve => setTimeout(resolve, retryDelay));
                    continue;
                }
                throw new Error('Response is not a buffer');
            }

            // 检查是否是图片
            if (!contentType.startsWith('image')) {
                console.log(`[downloadAndSaveImage] Not an image, content-type: ${contentType}`);
                if (attempt < maxRetries) {
                    console.log(`[downloadAndSaveImage] Waiting ${retryDelay}ms to retry...`);
                    await new Promise(resolve => setTimeout(resolve, retryDelay));
                    continue;
                }
                throw new Error('Not an image');
            }

            // 生成固定文件名（不包含时间戳，便于覆盖）
            const filename = `${bookmarkId}.webp`;
            const filepath = path.join(COVERS_DIR, filename);

            // 删除该书签的旧封面文件（如果有）
            try {
                const files = await fs.readdir(COVERS_DIR);
                const oldFiles = files.filter(f => f.startsWith(`${bookmarkId}_`) || f.startsWith(`${bookmarkId}.`));
                for (const oldFile of oldFiles) {
                    await fs.unlink(path.join(COVERS_DIR, oldFile));
                    console.log(`[downloadAndSaveImage] Deleted old cover: ${oldFile}`);
                }
            } catch (e) {
                // 忽略删除错误（文件可能不存在）
            }

            // 使用 sharp 压缩并转换为 webp
            if (sharp) {
                const inputBuffer = Buffer.isBuffer(response.data) ? response.data : Buffer.from(response.data);
                const thumbPath = path.join(COVERS_DIR, `${bookmarkId}.thumb.webp`);
                await sharp(inputBuffer)
                    .resize(1600, 900, { fit: 'inside', withoutEnlargement: true }) // 1600x900，保持16:9比例
                    .webp({ quality: 80 }) // webp 压缩质量 80
                    .toFile(filepath);
                await sharp(inputBuffer)
                    .resize(480, 270, { fit: 'cover', position: 'attention' })
                    .webp({ quality: 72 })
                    .toFile(thumbPath);
                const stats = await fs.stat(filepath);
                console.log(`[downloadAndSaveImage] Sharp compressed: ${inputBuffer.length} -> ${stats.size} bytes`);
            } else {
                // 无 sharp 时直接保存（保持原格式）
                await fs.writeFile(filepath, response.data);
                console.log(`[downloadAndSaveImage] Saved original: ${response.data.length} bytes`);
            }

            return `/covers/${filename}`;
        } catch (err) {
            console.error(`[downloadAndSaveImage] Attempt ${attempt} failed:`, err.message);
            if (attempt < maxRetries) {
                console.log(`[downloadAndSaveImage] Retrying in ${retryDelay}ms...`);
                await new Promise(resolve => setTimeout(resolve, retryDelay));
            }
        }
    }

    console.error('[downloadAndSaveImage] All attempts failed');
    return null;
}

module.exports = { scrapeMetadata, downloadAndSaveImage };
