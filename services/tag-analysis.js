// ─── 标签相似度分析 ───────────────────────────────────────────────────────
const { inferFromText, validateSimilarPairs } = require('./inference-client');

/**
 * 编辑距离（Levenshtein Distance）
 */
function levenshtein(a, b) {
    const m = a.length, n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;
    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = 0; i <= m; i++) dp[i][0] = i;
    for (let j = 0; j <= n; j++) dp[0][j] = j;
    for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
            dp[i][j] = a[i - 1] === b[j - 1]
                ? dp[i - 1][j - 1]
                : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
        }
    }
    return dp[m][n];
}

/**
 * 字符串相似度（0-1）
 */
function similarity(a, b) {
    const maxLen = Math.max(a.length, b.length);
    if (maxLen === 0) return 1;
    return 1 - levenshtein(a, b) / maxLen;
}

/**
 * 无 AI Key 时的降级相似度分析
 */
function fallbackTagSimilarity(tags) {
    const suggestions = [];
    const seenPairs = new Set();
    const lowerTags = tags.map(t => t.toLowerCase());

    for (let i = 0; i < tags.length; i++) {
        for (let j = i + 1; j < tags.length; j++) {
            const a = tags[i];
            const b = tags[j];
            const la = lowerTags[i];
            const lb = lowerTags[j];
            const pairKey = la < lb ? `${la}->${lb}` : `${lb}->${la}`;
            if (seenPairs.has(pairKey)) continue;

            let matched = false;
            let reason = '';

            // 1. 完全包含（短的被长的包含，且长度差>1，避免 "AI" 和 "AI工具" 被忽略）
            if (la !== lb && (la.includes(lb) || lb.includes(la))) {
                const short = a.length <= b.length ? a : b;
                const long = a.length <= b.length ? b : a;
                matched = true;
                reason = `包含关系："${short}" 是 "${long}" 的子集`;
            }
            // 2. 编辑距离高相似（至少2个字符，相似度>=0.75）
            else if (la.length >= 2 && lb.length >= 2) {
                const sim = similarity(la, lb);
                if (sim >= 0.75 && la !== lb) {
                    matched = true;
                    reason = `字符串相似度 ${(sim * 100).toFixed(0)}%`;
                }
            }
            // 3. 中英文字数对应（如 "AI" 和 "人工智能"）—— 简单启发式，留给 AI 语义分析

            if (matched) {
                seenPairs.add(pairKey);
                // from 取较短的标签（通常是被合并的），to 取较长的
                const fromTag = a.length <= b.length ? a : b;
                const toTag = a.length <= b.length ? b : a;
                suggestions.push({
                    from: fromTag,
                    to: toTag,
                    reason: reason + '（本地算法，非 AI）'
                });
            }
        }
    }

    console.log(`[Tag Analysis] Fallback found ${suggestions.length} similar pairs`);
    return suggestions;
}

/**
 * AI 分析标签相似度
 * 收集所有标签，让 AI 找出语义相似的标签对
 */
async function analyzeTagSimilarity(tags) {
    if (!Array.isArray(tags) || tags.length < 2) {
        return [];
    }

    const prompt = `你是一个标签相似度分析助手。
我有以下列表标签：${JSON.stringify(tags)}

请分析这些标签，找出语义相似或可以合并的标签对。
只返回确实相似、可以合并的标签对，不要强行配对。

要求输出严格的 JSON 格式（不要包含 markdown 代码块标记），包含以下结构：
{
  "similar_pairs": [
    {"from": "标签A", "to": "标签B", "reason": "相似原因说明"},
    ...
  ]
}

注意：
1. from 是需要被合并的标签（同义词）
2. to 是合并后的标准标签
3. 只返回置信度高的配对（明显同义或高度相关）
4. 如果没有相似标签，返回 {"similar_pairs": []}`;

    const inference = await inferFromText(prompt, {
        jsonMode: true,
        validate: validateSimilarPairs
    });

    if (inference?.data && Array.isArray(inference.data.similar_pairs)) {
        console.log(`[Tag Analysis] ${inference.provider} found ${inference.data.similar_pairs.length} similar pairs`);
        return inference.data.similar_pairs;
    }

    // 降级：无 AI Key 时使用字符串相似度算法
    console.log('[Tag Analysis] No AI keys configured, falling back to string similarity');
    return fallbackTagSimilarity(tags);
}

module.exports = { analyzeTagSimilarity, fallbackTagSimilarity, levenshtein, similarity };
