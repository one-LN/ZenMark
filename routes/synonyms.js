// ─── 同义词管理路由 ───────────────────────────────────────────────────────
const express = require('express');
const router = express.Router();
const { SYNONYM_MAP, normalizeTags, saveSynonyms } = require('../utils/synonyms');
const { readBookmarks, writeBookmarks, withWriteLock } = require('../utils/data');
const { analyzeTagSimilarity } = require('../services/tag-analysis');

// GET /api/synonyms — 获取所有同义词映射
router.get('/', (req, res) => {
    try {
        const result = {};
        for (const [tag, standard] of Object.entries(SYNONYM_MAP)) {
            if (!result[standard]) result[standard] = [];
            result[standard].push(tag);
        }
        res.json({ success: true, synonyms: result, raw: SYNONYM_MAP });
    } catch (error) {
        res.status(500).json({ error: '获取同义词表失败' });
    }
});

// POST /api/synonyms — 添加/更新同义词映射
router.post('/', async (req, res) => {
    try {
        const { tag, standard } = req.body;
        if (!tag || !standard) {
            return res.status(400).json({ error: 'tag 和 standard 参数必填' });
        }
        const tagStr = String(tag).trim();
        const standardStr = String(standard).trim();
        if (!tagStr || !standardStr) {
            return res.status(400).json({ error: 'tag 和 standard 不能为空' });
        }
        SYNONYM_MAP[tagStr] = standardStr;
        await saveSynonyms();
        console.log('[Synonyms] Added: ' + tagStr + ' -> ' + standardStr);
        res.json({ success: true, synonyms: SYNONYM_MAP });
    } catch (error) {
        res.status(500).json({ error: '添加同义词失败' });
    }
});

// DELETE /api/synonyms/:tag — 删除同义词映射
router.delete('/:tag', async (req, res) => {
    try {
        const tag = decodeURIComponent(req.params.tag);
        if (!SYNONYM_MAP[tag]) {
            return res.status(404).json({ error: '同义词不存在' });
        }
        delete SYNONYM_MAP[tag];
        await saveSynonyms();
        console.log('[Synonyms] Deleted: ' + tag);
        res.json({ success: true, synonyms: SYNONYM_MAP });
    } catch (error) {
        res.status(500).json({ error: '删除同义词失败' });
    }
});

// POST /api/synonyms/apply — 将同义词映射应用到现有书签（批量重写标签）
router.post('/apply', async (req, res) => {
    try {
        await withWriteLock(async () => {
            const data = await readBookmarks();
            let changedCount = 0;
            const tagChanges = [];

            for (const bookmark of data) {
                if (!Array.isArray(bookmark.tags)) continue;
                const originalTags = [...bookmark.tags];
                const newTags = normalizeTags(bookmark.tags);
                // 对比是否有变化
                const originalSet = new Set(originalTags);
                const newSet = new Set(newTags);
                const hasChanged = originalTags.length !== newTags.length ||
                    !originalTags.every(t => newSet.has(t)) ||
                    !newTags.every(t => originalSet.has(t));

                if (hasChanged) {
                    bookmark.tags = newTags;
                    bookmark.updatedAt = new Date().toISOString();
                    changedCount++;
                    // 记录变化详情
                    const merged = originalTags.filter(t => !newSet.has(t));
                    if (merged.length > 0) {
                        tagChanges.push({
                            title: bookmark.title,
                            merged: merged,
                            result: newTags
                        });
                    }
                }
            }

            if (changedCount > 0) {
                await writeBookmarks(data);
            }

            console.log(`[Synonyms] Applied to ${changedCount} bookmarks, changes:`, tagChanges.slice(0, 5));
            res.json({
                success: true,
                changedCount,
                tagChanges: tagChanges.slice(0, 20),
                message: changedCount > 0 ? `已合并 ${changedCount} 个书签的标签` : '没有需要合并的标签'
            });
        });
    } catch (error) {
        console.error('[Synonyms] Apply failed:', error.message);
        res.status(500).json({ error: '应用同义词失败：' + error.message });
    }
});

// POST /api/synonyms/analyze — AI 分析标签相似度
router.post('/analyze', async (req, res) => {
    try {
        const data = await readBookmarks();

        // 收集所有标签
        const tagSet = new Set();
        data.forEach(b => {
            if (Array.isArray(b.tags)) {
                b.tags.forEach(t => {
                    const trimmed = String(t).trim();
                    if (trimmed) tagSet.add(trimmed);
                });
            }
        });

        let tags = [...tagSet];

        // 过滤掉已经在 SYNONYM_MAP 中的标签（作为 key 的）
        const existingSynonyms = new Set(Object.keys(SYNONYM_MAP));
        tags = tags.filter(t => !existingSynonyms.has(t));

        if (tags.length < 2) {
            return res.json({
                success: true,
                suggestions: [],
                message: tags.length < 2 ? '标签数量不足，无法分析（至少需要2个不同的标签）' : '暂无新标签需要分析'
            });
        }

        console.log(`[Tag Analysis] Analyzing ${tags.length} tags:`, tags.slice(0, 20).join(', ') + (tags.length > 20 ? '...' : ''));

        // 如果标签太多，分批分析（每批最多50个）
        const BATCH_SIZE = 50;
        let allSuggestions = [];

        for (let i = 0; i < tags.length; i += BATCH_SIZE) {
            const batch = tags.slice(i, i + BATCH_SIZE);
            const suggestions = await analyzeTagSimilarity(batch);

            // 过滤掉已经在 SYNONYM_MAP 中的映射
            const filtered = suggestions.filter(s =>
                !existingSynonyms.has(s.from) &&
                !existingSynonyms.has(s.to)
            );

            allSuggestions = allSuggestions.concat(filtered);

            // 避免 API 限流
            if (i + BATCH_SIZE < tags.length) {
                await new Promise(resolve => setTimeout(resolve, 1000));
            }
        }

        // 去重（可能有重复的建议）
        const seen = new Set();
        const uniqueSuggestions = allSuggestions.filter(s => {
            const key = `${s.from}->${s.to}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });

        console.log(`[Tag Analysis] Total suggestions: ${uniqueSuggestions.length}`);
        res.json({
            success: true,
            suggestions: uniqueSuggestions,
            analyzed: tags.length
        });
    } catch (error) {
        console.error("Tag Analysis Error:", error.message);
        res.status(500).json({ error: '标签分析失败：' + error.message });
    }
});

module.exports = router;
