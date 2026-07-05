// ─── 多 AI 提供商支持 ─────────────────────────────────────────────────────
const axios = require('axios');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { TIMING } = require('../utils/constants');

const ANYROUTER_DEFAULT_MODEL = 'gemini-2.5-flash-lite';
const OPENAI_DEFAULT_MODEL = 'gpt-4o-mini';

function resolveOpenAICompatibleModel(baseUrl = '') {
    if (process.env.OPENAI_MODEL) return process.env.OPENAI_MODEL;
    return String(baseUrl).toLowerCase().includes('anyrouter.top')
        ? ANYROUTER_DEFAULT_MODEL
        : OPENAI_DEFAULT_MODEL;
}

// AI 分析提示词
// existingCategories: 当前系统已有的分类名称数组（用于引导 AI 优先复用）
const AI_PROMPT = (url, title, desc, existingCategories = [], scrapeState = {}) => {
    // 构建已有分类提示段落
    const categoryHint = existingCategories.length > 0
        ? `\n\n已有分类列表：[${existingCategories.map(c => `"${c}"`).join(', ')}]。\n请优先从已有分类中选择最匹配的一个；只有当没有合适的已有分类时，才可以创建新分类（2-4个字）。`
        : '';

    const fetchStatus = scrapeState.fetchStatus || 'unknown';
    const fetchError = scrapeState.fetchError || '';
    const contentText = scrapeState.contentText || '';
    const searchEvidence = scrapeState.searchEvidence || '';
    const structuredEvidence = scrapeState.structuredEvidence || '';
    const categoryHintValue = scrapeState.categoryHint || '';
    const tagHints = Array.isArray(scrapeState.tagHints) ? scrapeState.tagHints.filter(Boolean) : [];
    const similarHints = scrapeState.similarHints || {};
    const similarCategories = Array.isArray(similarHints.categories) ? similarHints.categories.filter(Boolean) : [];
    const similarTags = Array.isArray(similarHints.tags) ? similarHints.tags.filter(Boolean) : [];
    const similarHint = similarTags.length || similarCategories.length
        ? `\n\n相似书签中常用分类：[${similarCategories.map(c => `"${c}"`).join(', ')}]；常用标签：[${similarTags.map(t => `"${t}"`).join(', ')}]。\n请优先复用这些标签和分类，只有明显不匹配时再生成新标签。`
        : '';
    const siteHint = structuredEvidence || categoryHintValue || tagHints.length
        ? `\n\n站点结构强证据：${structuredEvidence || '无'}${categoryHintValue ? `\n建议分类：${categoryHintValue}` : ''}${tagHints.length ? `\n建议标签：[${tagHints.map(t => `"${t}"`).join(', ')}]` : ''}\n如果站点结构强证据与搜索摘要冲突，优先相信站点结构强证据。`
        : '';

    return `你是一个网页内容分析助手。
请分析该网页信息：URL="${url}", 原始标题="${title || ''}", 原始描述="${desc || ''}", 正文摘要="${contentText}", 搜索摘要="${searchEvidence}", 抓取状态="${fetchStatus}", 抓取错误="${fetchError}"。${siteHint}${categoryHint}${similarHint}

硬性规则：
- 如果抓取状态是 blocked 或 failed，这只是系统状态，不是网页内容。
- 站点结构强证据优先于搜索摘要；搜索摘要只可作为辅助证据。
- 页面正文/元数据优先于搜索摘要；搜索摘要只可作为辅助证据。
- 如果标题、描述、正文或搜索摘要是英文，最终 description 必须翻译/概括成自然中文。
- 禁止把“Cloudflare、反爬、无法自动获取、请手动填写、解析失败、暂无描述、未命名页面、access denied、captcha”等词写入 title、description、category 或 tags。
- 信息不足时，只能基于 URL、域名和路径做保守推断；无法判断则 description 为空。
- 信息不足、抓取失败或只基于 URL 推断时，必须返回 "confidence": "low" 和 "needsReview": true。

要求输出严格的 JSON 格式（不要包含 markdown 代码块标记），包含以下字段：
1. title: 精简优化后的中文标题（15字内）。
2. description: 核心内容摘要（30字内中文）。
3. category: 根据网页内容智能判断一个最合适的分类名称（2-4个字，如：AI工具、前端开发、视觉设计、投资理财、烹饪美食、独立游戏、学术论文等）。
4. tags: 1-5个标签数组，根据内容自由生成最相关的标签。
5. confidence: "high"、"medium" 或 "low"。
6. needsReview: 布尔值。

JSON 示例：{"title": "...", "description": "...", "category": "AI工具", "tags": ["AI", "图像生成", "创作"], "confidence": "medium", "needsReview": false}`;
};

/**
 * 解析 AI 返回的 JSON 文本
 */
function parseAiJson(text) {
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return null;
    const data = JSON.parse(match[0]);
    if (!Array.isArray(data.tags)) data.tags = [];
    return data;
}

async function tryGemini(prompt) {
    const key = process.env.GEMINI_API_KEY;
    if (!key) return null;
    const genAI = new GoogleGenerativeAI(key);
    const model = genAI.getGenerativeModel({ model: 'gemini-2.0-flash-lite' });
    const result = await model.generateContent(prompt);
    return parseAiJson(result.response.text());
}

async function tryDeepSeek(prompt) {
    const key = process.env.DEEPSEEK_API_KEY;
    if (!key) return null;
    const resp = await axios.post('https://api.deepseek.com/chat/completions', {
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.3
    }, {
        headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
        timeout: TIMING.SCREENSHOT_TIMEOUT
    });
    return parseAiJson(resp.data.choices[0].message.content);
}

async function tryXAI(prompt) {
    const key = process.env.XAI_API_KEY;
    if (!key) return null;
    const resp = await axios.post('https://api.x.ai/v1/chat/completions', {
        model: 'grok-3-mini-fast',
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.3
    }, {
        headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
        timeout: TIMING.SCREENSHOT_TIMEOUT
    });
    return parseAiJson(resp.data.choices[0].message.content);
}

async function tryOpenAI(prompt) {
    const key = process.env.OPENAI_API_KEY;
    const base = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
    const model = resolveOpenAICompatibleModel(base);
    if (!key) return null;
    const resp = await axios.post(`${base}/chat/completions`, {
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.3
    }, {
        headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
        timeout: TIMING.SCREENSHOT_TIMEOUT
    });
    return parseAiJson(resp.data.choices[0].message.content);
}

module.exports = { AI_PROMPT, parseAiJson, tryGemini, tryDeepSeek, tryXAI, tryOpenAI };
