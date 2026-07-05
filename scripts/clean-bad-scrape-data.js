// 扫描并清理历史书签中的抓取失败污染文案。
// 默认 dry-run；传入 --write 才会写入 data/bookmarks.json。

const { readBookmarks, writeBookmarks, withWriteLock } = require('../utils/data');
const { guessCategory, normalizeTags } = require('../utils/synonyms');
const {
    cleanBookmarkLike,
    fallbackTitleFromUrl,
    getQualityPatch
} = require('../utils/content-quality');

const shouldWrite = process.argv.includes('--write');

function cleanBookmark(bookmark) {
    const cleaned = cleanBookmarkLike(bookmark, bookmark);
    const quality = getQualityPatch(bookmark, bookmark);
    const title = cleaned.title || fallbackTitleFromUrl(bookmark.url) || '未命名';
    const description = cleaned.description;
    let category = cleaned.category;
    let tags = cleaned.tags;

    if (!category || category === '未分类') {
        const guess = guessCategory(bookmark.url, title, description);
        category = guess.category;
        if (tags.length === 0) tags = guess.tags;
    }

    return {
        ...bookmark,
        title,
        description,
        category,
        tags: normalizeTags(tags),
        fetchStatus: quality.fetchStatus,
        fetchError: quality.fetchError,
        confidence: quality.confidence,
        needsReview: quality.needsReview,
        updatedAt: quality.needsReview ? new Date().toISOString() : bookmark.updatedAt
    };
}

function hasChanged(before, after) {
    const keys = [
        'title',
        'description',
        'category',
        'tags',
        'fetchStatus',
        'fetchError',
        'confidence',
        'needsReview'
    ];
    return keys.some((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
}

async function main() {
    const data = await readBookmarks();
    const cleaned = data.map(cleanBookmark);
    const changed = cleaned.filter((item, index) => hasChanged(data[index], item));
    const review = cleaned.filter((item) => item.needsReview).length;

    console.log(`[Clean Bad Scrape] scanned=${data.length} changed=${changed.length} needsReview=${review} mode=${shouldWrite ? 'write' : 'dry-run'}`);

    if (changed.length > 0) {
        changed.slice(0, 20).forEach((item) => {
            console.log(`- ${item.id} | ${item.fetchStatus}/${item.fetchError || '-'} | ${item.title}`);
        });
        if (changed.length > 20) console.log(`... ${changed.length - 20} more`);
    }

    if (!shouldWrite || changed.length === 0) return;

    await withWriteLock(async () => {
        await writeBookmarks(cleaned);
    });
    console.log(`[Clean Bad Scrape] wrote ${changed.length} cleaned bookmarks`);
}

main().catch((err) => {
    console.error('[Clean Bad Scrape] failed:', err);
    process.exit(1);
});
