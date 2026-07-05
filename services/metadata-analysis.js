// ─── 书签元数据 + AI 分析服务 ─────────────────────────────────────────────
const { scrapeMetadata } = require('./scraper');
const { inferBookmarkMetadata, inferFromText } = require('./inference-client');
const { readBookmarks } = require('../utils/data');
const { guessCategory, normalizeCategory, normalizeTags } = require('../utils/synonyms');
const {
    cleanVisibleText,
    cleanTags,
    getQualityPatch,
    normalizeConfidence,
    normalizeFetchStatus
} = require('../utils/content-quality');

async function getExistingCategories() {
    try {
        const data = await readBookmarks();
        const categories = new Set();
        for (const bookmark of data) {
            if (bookmark.category && typeof bookmark.category === 'string') {
                categories.add(bookmark.category.trim());
            }
        }
        return [...categories].sort();
    } catch (err) {
        console.warn('[AI Analysis] Failed to load existing categories:', err.message);
        return [];
    }
}

function normalizeAiData(aiData) {
    if (!aiData || typeof aiData !== 'object') return null;
    const data = {
        ...aiData,
        title: cleanVisibleText(aiData.title, 100),
        description: cleanVisibleText(aiData.description, 500),
        category: cleanVisibleText(aiData.category, 50),
        tags: cleanTags(aiData.tags),
        confidence: normalizeConfidence(aiData.confidence, 'medium'),
        needsReview: aiData.needsReview === true
    };
    if (data.category) data.category = normalizeCategory(data.category);
    if (Array.isArray(data.tags)) data.tags = normalizeTags(cleanTags(data.tags));
    return data;
}

function cleanSiteDescription(value = '') {
    const text = String(value || '')
        .replace(/^\d{4}年\d{1,2}月\d{1,2}日\s*[·\-—]?\s*/u, '')
        .replace(/\s*(关于|小黑屋|帮助|FAQ|协议|Powered by|@ 20\d{2}|©|Copyright).*$/iu, '')
        .replace(/\s*(访问新站|重设密码|登录方法|平台已更新|社区系统已于近期完成升级).*$/iu, '')
        .replace(/\s*(最新|排行榜|类别|热门|投票|由 Discourse 提供|由 Rhex 提供).*$/iu, '')
        .replace(/\s+/g, ' ')
        .trim();
    const intro = text.match(/^(.{6,56}?(?:社区|平台|工具|服务|网站|论坛|项目|应用|框架|库))/u);
    return cleanVisibleText(intro?.[1] || text, 60);
}

function isDynamicSearchResult(item = {}) {
    const text = `${item.title || ''} ${item.snippet || ''} ${item.url || ''}`;
    return /(最新动态|新动态|更新|升级|公告|登录方法|重设密码|changelog|release|\/post\/|\/article\/)/i.test(text);
}

function isMostlyEnglish(value = '') {
    const text = String(value || '').trim();
    if (!text) return false;
    const cjk = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
    const latin = (text.match(/[a-z]/gi) || []).length;
    return latin >= 12 && cjk < Math.max(2, latin * 0.12);
}

function needsMixedEnglishRewrite(value = '') {
    const text = String(value || '').trim();
    if (!text || !/[\u4e00-\u9fa5]/.test(text)) return false;
    const latinWords = text.match(/[A-Za-z][A-Za-z0-9.+#-]*/g) || [];
    const meaningful = latinWords.filter((word) => !/^(AI|API|HTTP|HTTPS|JSON|CSS|HTML|JS|SDK|npm|GitHub|Node\.?js|DeepLearning\.?AI)$/i.test(word));
    return meaningful.length >= 3 && /(课程|课时|讲解|介绍|文档|页面|主题)/.test(text);
}

function hasDescriptionNoise(value = '') {
    return /(最新|排行榜|类别|热门|投票|公告|动态|更新|升级|登录方法|重设密码|Powered by|Copyright|FAQ)/i.test(String(value || ''));
}

async function translateDescriptionToChinese(description = '', context = {}) {
    const cleanDescription = cleanSiteDescription(description);
    if (!isMostlyEnglish(cleanDescription)) return cleanDescription;

    const prompt = `请把下面的网站描述翻译或改写成自然、简洁的中文，保留网站定位，不要加入广告语、动态新闻、公告或无法确认的信息。
URL: ${context.url || ''}
标题: ${context.title || ''}
英文描述: ${cleanDescription}

只输出严格 JSON：{"description":"20-40字中文描述"}`;

    try {
        const result = await inferFromText(prompt, {
            jsonMode: true,
            retry: false,
            validate: (data) => {
                const translated = cleanSiteDescription(data?.description);
                if (!translated || isMostlyEnglish(translated)) {
                    throw new Error('translated description is not Chinese');
                }
                return { description: translated };
            }
        });
        return result?.data?.description || cleanDescription;
    } catch (err) {
        console.warn('[AI Analysis] Description translation skipped:', err.message);
        return cleanDescription;
    }
}

async function refineFinalDescription(data = {}, baseData = {}) {
    const description = cleanSiteDescription(data.description);
    if (!description) return description;
    if (isMostlyEnglish(description) || needsMixedEnglishRewrite(description)) {
        return translateDescriptionToChinese(description, {
            url: baseData.url,
            title: data.title || baseData.title
        });
    }
    if (hasDescriptionNoise(description)) {
        return cleanSiteDescription(description);
    }
    return description;
}

function descriptionFromSearchEvidence(baseData = {}) {
    const results = Array.isArray(baseData.searchResults) ? baseData.searchResults : [];
    const candidates = results
        .map((item) => ({
            item,
            text: cleanSiteDescription(item.snippet) || cleanSiteDescription(item.title)
        }))
        .filter(({ text }) => text && text.length >= 8)
        .sort((a, b) => {
            const stableA = isDynamicSearchResult(a.item) ? 0 : 1;
            const stableB = isDynamicSearchResult(b.item) ? 0 : 1;
            if (stableA !== stableB) return stableB - stableA;
            const introA = /(是|为|提供|社区|平台|工具|服务|网站|论坛|项目)/.test(a.text) ? 1 : 0;
            const introB = /(是|为|提供|社区|平台|工具|服务|网站|论坛|项目)/.test(b.text) ? 1 : 0;
            return introB - introA;
        });
    return candidates[0]?.text || '';
}

function mergeAnalysisData(baseData = {}, aiData = {}) {
    const sourceUrl = baseData.url || '';
    const cleanBase = {
        ...baseData,
        title: cleanVisibleText(baseData.title, 100),
        description: cleanVisibleText(baseData.description, 500),
        category: cleanVisibleText(baseData.category, 50),
        tags: cleanTags(baseData.tags)
    };
    const quality = getQualityPatch({ ...cleanBase, ...aiData }, cleanBase);
    const isLowTrustFetch = ['blocked', 'failed'].includes(normalizeFetchStatus(cleanBase.fetchStatus, 'unknown'));
    const hasStructuredEvidence = Boolean(cleanBase.structuredEvidence || cleanBase.categoryHint || cleanBase.tagHints?.length);
    const searchDescription = descriptionFromSearchEvidence(baseData);
    const mergedDescription = hasStructuredEvidence && cleanBase.description
        ? cleanBase.description
        : isLowTrustFetch && searchDescription
        ? searchDescription
        : cleanSiteDescription(aiData.description) || cleanBase.description || searchDescription || '';
    const searchText = [
        cleanBase.structuredEvidence,
        cleanBase.searchEvidence,
        ...(Array.isArray(baseData.searchResults)
            ? baseData.searchResults.flatMap((item) => [item.title, item.snippet])
            : [])
    ].filter(Boolean).join(' ');
    const guess = guessCategory(
        sourceUrl,
        [aiData.title, cleanBase.title].filter(Boolean).join(' '),
        [mergedDescription, searchText].filter(Boolean).join(' ')
    );
    const mergedCategory = aiData.category || cleanBase.category || guess.category || '';
    const categoryHint = normalizeCategory(cleanBase.categoryHint || '');
    const shouldPreferHint = hasStructuredEvidence && categoryHint;
    const shouldPreferGuess = isLowTrustFetch && searchText && guess.category && guess.category !== '其他';
    const finalCategory = shouldPreferGuess
        ? guess.category
        : shouldPreferHint
        ? categoryHint
        : (!mergedCategory || ['其他', '未分类', 'Other'].includes(mergedCategory))
        ? guess.category
        : mergedCategory;
    const mergedTags = cleanTags(aiData.tags?.length ? aiData.tags : cleanBase.tags);
    const hintTags = cleanTags(cleanBase.tagHints || []);
    const finalTags = hasStructuredEvidence && hintTags.length
        ? hintTags.slice(0, 5)
        : isLowTrustFetch && guess.tags?.length
        ? normalizeTags([...mergedTags, ...guess.tags]).slice(0, 5)
        : (mergedTags.length ? mergedTags : cleanTags(guess.tags));
    const finalTitle = hasStructuredEvidence && cleanBase.title
        ? cleanBase.title
        : aiData.title || cleanBase.title || '';
    const {
        url: _url,
        searchEvidence: _searchEvidence,
        searchResults: _searchResults,
        structuredEvidence: _structuredEvidence,
        searchQueries: _searchQueries,
        categoryHint: _categoryHint,
        tagHints: _tagHints,
        contentText: _contentText,
        fallbackSource: _fallbackSource,
        ...visibleBase
    } = cleanBase;

    return {
        ...visibleBase,
        title: finalTitle,
        description: cleanSiteDescription(mergedDescription),
        category: finalCategory,
        tags: finalTags,
        fetchStatus: isLowTrustFetch ? cleanBase.fetchStatus : quality.fetchStatus,
        fetchError: isLowTrustFetch ? (cleanBase.fetchError || quality.fetchError) : quality.fetchError,
        confidence: isLowTrustFetch ? 'low' : quality.confidence,
        needsReview: isLowTrustFetch || quality.needsReview || aiData.needsReview === true
    };
}

async function finalizeAnalysisData(data = {}, baseData = {}) {
    const description = await refineFinalDescription(data, baseData);
    return {
        ...data,
        description
    };
}

async function analyzeUrlMetadata(url, options = {}) {
    const existingCategories = Array.isArray(options.existingCategories)
        ? options.existingCategories
        : await getExistingCategories();

    const baseData = {
        ...(await scrapeMetadata(url)),
        url
    };
    const scrapeState = {
        ...baseData,
        similarHints: options.similarHints || {}
    };
    const inference = await inferBookmarkMetadata({
        url,
        title: baseData.title,
        description: baseData.description,
        existingCategories,
        scrapeState
    });

    if (inference?.data) {
        const aiData = normalizeAiData(inference.data);
        console.log(`[AI Analysis] ${inference.provider}:`, JSON.stringify({ category: aiData.category, tags: aiData.tags }));
        return {
            provider: inference.provider,
            data: await finalizeAnalysisData(mergeAnalysisData(baseData, aiData), baseData)
        };
    }

    console.log('[AI Analysis] all providers failed, using keyword fallback');
    const guess = guessCategory(url, baseData.title, baseData.description);
    const fallbackData = normalizeAiData({
        category: guess.category,
        tags: guess.tags,
        confidence: ['blocked', 'failed'].includes(baseData.fetchStatus) ? 'low' : 'medium',
        needsReview: ['blocked', 'failed', 'partial'].includes(baseData.fetchStatus)
    });
    return {
        provider: 'fallback',
        data: await finalizeAnalysisData(mergeAnalysisData(baseData, fallbackData), baseData)
    };
}

module.exports = { analyzeUrlMetadata, getExistingCategories };
