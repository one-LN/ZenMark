// ─── 封面抓取与保存服务 ─────────────────────────────────────────────────────
const { isValidUrl } = require('../utils/helpers');
const { readBookmarks, writeBookmarks, withWriteLock } = require('../utils/data');
const { scrapeMetadata, downloadAndSaveImage } = require('./scraper');
const { SCREENSHOT_SERVICES, getScreenshot } = require('./screenshot');
const { assessCoverQuality, getCoverThumbPath } = require('../utils/cover-quality');

async function saveCoverToBookmark(id, coverImage, options = {}) {
    await withWriteLock(async () => {
        const freshData = await readBookmarks();
        const freshIndex = freshData.findIndex(b => b.id === id);
        if (freshIndex !== -1) {
            freshData[freshIndex].ogImage = coverImage;
            if (options.ogImageThumb !== undefined) freshData[freshIndex].ogImageThumb = options.ogImageThumb;
            if (options.ogImageFull !== undefined) freshData[freshIndex].ogImageFull = options.ogImageFull;
            if (options.coverQuality !== undefined) freshData[freshIndex].coverQuality = options.coverQuality;
            if (options.coverQualityReason !== undefined) freshData[freshIndex].coverQualityReason = options.coverQualityReason;
            freshData[freshIndex].updatedAt = new Date().toISOString();
            await writeBookmarks(freshData);
        }
    });
}

function buildCoverFields(coverImage, source, metadata = {}) {
    const quality = assessCoverQuality({ imageUrl: coverImage, source, metadata });
    return {
        ogImageThumb: getCoverThumbPath(coverImage),
        ogImageFull: coverImage,
        ...quality
    };
}

async function fallbackScreenshotToLocal(id, url, excludedSource = '') {
    const serviceOrder = ['hqapi', 'thumbnail'].filter((name) => name !== excludedSource);

    for (const serviceName of serviceOrder) {
        const svc = SCREENSHOT_SERVICES[serviceName];
        if (!svc || !svc.enabled()) continue;

        console.log(`[Fetch Cover] Trying fallback screenshot service: ${serviceName}`);
        const screenshotUrl = svc.getUrl(url);
        const localUrl = await downloadAndSaveImage(screenshotUrl, id);
        if (localUrl) {
            return { coverImage: localUrl, source: serviceName, imageType: 'local', coverFields: buildCoverFields(localUrl, serviceName) };
        }
    }

    console.log('[Fetch Cover] Trying fallback screenshot service: google');
    const googleData = await SCREENSHOT_SERVICES.google.getScreenshot(url);
    if (googleData) {
        return { coverImage: googleData, source: 'google', imageType: 'base64', coverFields: buildCoverFields(googleData, 'google') };
    }

    return null;
}

async function fetchAndSaveCover({ id, url, service, force = false }) {
    console.log('[Fetch Cover] Request:', { id, url: url?.substring(0, 80), service, force, envService: process.env.SCREENSHOT_SERVICE });

    if (!id || !url || !isValidUrl(url)) {
        console.log('[Fetch Cover] Invalid params');
        return { success: false, status: 400, error: '参数无效' };
    }

    // 先检查书签是否已有 ogImage（读操作不加锁）
    const data = await readBookmarks();
    const index = data.findIndex(b => b.id === id);
    if (index === -1) return { success: false, status: 404, error: '书签不存在' };
    let storedOgImage = data[index].ogImage;

    // 强制刷新模式：跳过已有封面，直接重新截图
    if (force) {
        console.log('[Fetch Cover] Force refresh mode, clearing old cover');
        storedOgImage = '';
    }

    // 如果已有 base64 图片且非强制模式，直接返回
    if (storedOgImage && typeof storedOgImage === 'string' && storedOgImage.startsWith('data:')) {
        console.log('[Fetch Cover] Using stored base64 image');
        return { success: true, ogImage: storedOgImage, cached: true, source: 'stored', type: 'base64' };
    }

    // 如果已有本地封面且非强制模式，直接返回
    if (storedOgImage && typeof storedOgImage === 'string' && storedOgImage.startsWith('/covers/')) {
        console.log('[Fetch Cover] Using stored local cover');
        return { success: true, ogImage: storedOgImage, cached: true, source: 'stored', type: 'local' };
    }

    // 如果已有外部 URL（hqapi/thumbnail），下载并保存到本地（避免 hotlinking）
    const isExternalScreenshot = storedOgImage && typeof storedOgImage === 'string' &&
        storedOgImage.startsWith('http') &&
        (storedOgImage.includes('hqapi.com') || storedOgImage.includes('thumbnail.ws'));
    if (isExternalScreenshot) {
        const svcName = storedOgImage.includes('hqapi.com') ? 'hqapi' : 'thumbnail';
        console.log(`[Fetch Cover] Found existing ${svcName} URL, downloading to local...`);
        const localUrl = await downloadAndSaveImage(storedOgImage, id);
        if (localUrl) {
            const coverFields = buildCoverFields(localUrl, 'converted');
            await saveCoverToBookmark(id, localUrl, coverFields);
            console.log(`[Fetch Cover] ${svcName} URL saved locally:`, localUrl);
            return { success: true, ogImage: localUrl, cached: true, source: 'converted', type: 'local', ...coverFields };
        }
        console.log(`[Fetch Cover] Failed to download existing ${svcName} URL, clearing...`);
        storedOgImage = '';
    }

    // 其他外部 URL 下载到本地保存
    if (storedOgImage && typeof storedOgImage === 'string' && storedOgImage.startsWith('http')) {
        console.log('[Fetch Cover] Found stored external URL, downloading to local...');
        const localUrl = await downloadAndSaveImage(storedOgImage, id);
        if (localUrl) {
            const coverFields = buildCoverFields(localUrl, 'converted');
            await saveCoverToBookmark(id, localUrl, coverFields);
            console.log('[Fetch Cover] External URL saved locally:', localUrl);
            return { success: true, ogImage: localUrl, cached: true, source: 'converted', type: 'local', ...coverFields };
        }
        // 下载失败，保持原 URL
        console.log('[Fetch Cover] Failed to download stored URL, using original');
        return { success: true, ogImage: storedOgImage, cached: true, source: 'stored', type: 'url' };
    }

    // 第一层：尝试抓取网站自身的 og:image
    console.log('[Fetch Cover] Scraping metadata...');
    const meta = await scrapeMetadata(url);
    let coverImage = meta.ogImage || '';
    let source = 'og:image';
    let imageType = 'url';
    console.log('[Fetch Cover] Metadata ogImage:', coverImage ? 'found' : 'not found');

    // 第二层：无 og:image 时，使用截图服务
    if (!coverImage) {
        console.log('[Fetch Cover] Trying screenshot service...');
        const screenshot = await getScreenshot(url, service);
        console.log('[Fetch Cover] Screenshot result:', screenshot ? `${screenshot.source} (${screenshot.type})` : 'null');
        if (screenshot) {
            coverImage = screenshot.type === 'base64' ? screenshot.data : screenshot.url;
            source = screenshot.source;
            imageType = screenshot.type;

            // 如果是外部 URL（hqapi/thumbnail），下载并保存到本地（避免 hotlinking 限制）
            if ((source === 'hqapi' || source === 'thumbnail') && imageType === 'url') {
                console.log(`[Fetch Cover] ${source} screenshot requested, downloading to local...`);
                const localUrl = await downloadAndSaveImage(coverImage, id);
                if (localUrl) {
                    coverImage = localUrl;
                    imageType = 'local';
                    console.log(`[Fetch Cover] ${source} image saved locally:`, localUrl);
                } else {
                    console.log(`[Fetch Cover] ${source} download failed, trying fallback screenshot services`);
                    const fallback = await fallbackScreenshotToLocal(id, url, source);
                    if (fallback) {
                        coverImage = fallback.coverImage;
                        source = fallback.source;
                        imageType = fallback.imageType;
                        Object.assign(meta, fallback.coverFields || {});
                    } else {
                        // 所有截图服务都失败了，直接返回失败，不返回无效的 URL
                        console.log('[Fetch Cover] All screenshot services failed, returning error');
                        return { success: false, error: '截图服务暂时不可用，请稍后重试' };
                    }
                }
            }
        }
    }

    // 第三层：如果 og:image 是远程 URL，下载到本地保存
    if (coverImage && coverImage.startsWith('http') && imageType === 'url') {
        console.log('[Fetch Cover] Downloading og:image to local...');
        const localUrl = await downloadAndSaveImage(coverImage, id);
        if (localUrl) {
            coverImage = localUrl;
            imageType = 'local';
            source = 'og:image';
            console.log('[Fetch Cover] og:image saved locally:', localUrl);
        } else {
            // 下载失败，尝试截图服务作为 fallback
            console.log('[Fetch Cover] og:image download failed, trying screenshot service...');
            const screenshot = await getScreenshot(url, service);
            if (screenshot) {
                coverImage = screenshot.type === 'base64' ? screenshot.data : screenshot.url;
                source = screenshot.source;
                imageType = screenshot.type;

                // 如果是外部 URL，下载到本地
                if ((source === 'hqapi' || source === 'thumbnail') && imageType === 'url') {
                    console.log(`[Fetch Cover] ${source} screenshot requested, downloading to local...`);
                    const fallbackLocalUrl = await downloadAndSaveImage(coverImage, id);
                    if (fallbackLocalUrl) {
                        coverImage = fallbackLocalUrl;
                        imageType = 'local';
                    } else {
                        console.log(`[Fetch Cover] ${source} download failed, trying fallback screenshot services`);
                        const fallback = await fallbackScreenshotToLocal(id, url, source);
                        if (fallback) {
                            coverImage = fallback.coverImage;
                            source = fallback.source;
                            imageType = fallback.imageType;
                            Object.assign(meta, fallback.coverFields || {});
                        } else {
                            coverImage = null;
                        }
                    }
                }
            } else {
                // 截图服务也失败，清空 coverImage
                console.log('[Fetch Cover] All services failed, clearing cover');
                coverImage = null;
            }
        }
    }

    // 保存到 JSON（无论 og:image 还是截图服务，都持久化，加写锁）
    if (coverImage) {
        console.log('[Fetch Cover] Saving cover to bookmark...');
        const coverFields = buildCoverFields(coverImage, source, meta);
        try {
            await saveCoverToBookmark(id, coverImage, coverFields);
            console.log('[Fetch Cover] Saved successfully');
        } catch (saveErr) {
            console.error('[Fetch Cover] Save failed:', saveErr.message);
            // 即使保存失败，也返回截图 URL，只是不持久化
            return {
                success: true,
                ogImage: coverImage,
                cached: false,
                source,
                type: imageType,
                ...coverFields,
                warning: '封面获取成功但保存失败，刷新后可能需要重新获取'
            };
        }
    }

    return {
        success: true,
        ogImage: coverImage,
        cached: false,
        source,
        type: imageType,
        ...(coverImage ? buildCoverFields(coverImage, source, meta) : {})
    };
}

module.exports = { fetchAndSaveCover };
