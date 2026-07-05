// ─── 同义词表管理 ─────────────────────────────────────────────────────────
const fs = require('fs').promises;
const path = require('path');

const SYNONYMS_PATH = path.join(__dirname, '..', 'data', 'synonyms.json');

// 键：需要被合并的标签，值：合并后的标准标签
const SYNONYM_MAP = {
    // AI 相关
    '人工智能': 'AI',
    '机器学习': 'AI',
    '深度学习': 'AI',
    '大模型': 'AI',
    'LLM': 'AI',
    'GPT': 'AI',
    'ChatGPT': 'AI',
    'OpenAI': 'AI',
    'Claude': 'AI',
    'Gemini': 'AI',
    // 前端相关
    'Web开发': '前端',
    '网页': '前端',
    'HTML': '前端',
    'CSS': '前端',
    'JavaScript': '前端',
    'JS': '前端',
    'TypeScript': '前端',
    'TS': '前端',
    'React': '前端',
    'Vue': '前端',
    'Angular': '前端',
    // 后端相关
    '服务器端': '后端',
    'API': '后端',
    '数据库': '后端',
    'Node.js': '后端',
    'Python': '后端',
    'Java': '后端',
    'Go': '后端',
    // 设计相关
    'UI': '设计',
    'UX': '设计',
    '界面设计': '设计',
    '交互设计': '设计',
    // 工具相关
    '实用工具': '工具',
    '在线工具': '工具',
    // 学习相关
    '教程': '学习',
    '文档': '学习',
    '参考文档': '学习',
};

/**
 * 规范化标签：通过同义词表合并相似标签
 */
function normalizeTags(tags) {
    if (!Array.isArray(tags)) return [];
    const normalized = new Set();
    for (const tag of tags) {
        const trimmed = String(tag).trim();
        if (!trimmed) continue;
        const standard = SYNONYM_MAP[trimmed] || trimmed;
        normalized.add(standard);
    }
    return [...normalized];
}

/**
 * 读取持久化的同义词表
 */
async function loadSynonyms() {
    try {
        const content = await fs.readFile(SYNONYMS_PATH, 'utf-8');
        const data = JSON.parse(content);
        if (data && typeof data === 'object') {
            // 合并到内存中的 SYNONYM_MAP（预设值 + 持久化值）
            Object.assign(SYNONYM_MAP, data);
            console.log('[Synonyms] Loaded ' + Object.keys(data).length + ' synonym mappings from file');
        }
    } catch (err) {
        if (err.code === 'ENOENT') {
            console.log('[Synonyms] No existing synonyms file, using defaults');
        } else {
            console.error('[Synonyms] Failed to load:', err.message);
        }
    }
}

/**
 * 保存同义词表到文件
 */
async function saveSynonyms() {
    try {
        await fs.writeFile(SYNONYMS_PATH, JSON.stringify(SYNONYM_MAP, null, 2), 'utf-8');
    } catch (err) {
        console.error('[Synonyms] Failed to save:', err.message);
    }
}

// ─── 分类推断 ───────────────────────────────────────────────────────────────

const CATEGORY_MAP = {
    '开发': { category: '技术', tag: '开发' },
    'AI':   { category: 'AI', tag: 'AI' },
    '设计': { category: '设计', tag: '设计' },
    '金融': { category: '商业', tag: '金融' },
    '购物': { category: '商业', tag: '购物' },
    '健康': { category: '生活', tag: '健康' },
    '旅行': { category: '生活', tag: '旅行' },
    '美食': { category: '生活', tag: '美食' },
    '影音': { category: '娱乐', tag: '影音' },
    '游戏': { category: '娱乐', tag: '游戏' },
    '音乐': { category: '娱乐', tag: '音乐' },
    '社交': { category: '娱乐', tag: '社交' },
    '阅读': { category: '学习', tag: '阅读' },
    '资讯': { category: '学习', tag: '资讯' },
    '工具': { category: '技术', tag: '工具' },
};

/**
 * 根据 URL/标题/描述猜测分类和标签
 */
function guessCategory(url, title = '', desc = '') {
    const text = `${url} ${title} ${desc}`.toLowerCase();
    const rules = [
        { keywords: ['social', 'community', 'forum', 'discourse', 'bbs', 'facebook', 'instagram', 'linkedin', 'weibo', '微博', 'wechat', '微信', 'telegram', 'whatsapp', 'snapchat', 'pinterest', 'tumblr', 'mastodon', 'threads', 'clubhouse', '社交', '社区', '论坛', '交流', '互助'], fineCategory: '社交' },
        { keywords: ['github', 'gitlab', 'stackoverflow', 'npm', 'code', 'dev', 'api', 'sdk', 'programming', '开发', '编程', 'docker', 'kubernetes', 'rust', 'python', 'javascript', 'typescript', 'node', 'react', 'vue', 'angular', 'webpack', 'vite', 'nextjs', 'nuxt', 'svelte', 'deno', 'bun', 'golang', 'java', 'swift', 'kotlin', 'flutter', 'dart', 'c++', 'csharp', 'dotnet', '.net', 'php', 'laravel', 'django', 'rails', 'spring', 'maven', 'gradle', 'pip', 'cargo', 'homebrew', 'leetcode', 'codepen', 'jsfiddle', 'replit', 'vercel', 'netlify', 'heroku', 'aws', 'azure', 'gcp', 'terraform', 'ansible', 'jenkins', 'cicd', 'devops'], fineCategory: '开发' },
        { keywords: ['figma', 'dribbble', 'behance', 'design', 'sketch', 'ui', 'ux', '设计', '交互', 'font', 'color', 'icon', 'canva', 'adobe', 'photoshop', 'illustrator', 'framer', 'zeplin', 'invision', 'prototype', '原型', '视觉', 'css-tricks', 'tailwind', 'material design', 'ant design'], fineCategory: '设计' },
        { keywords: ['openai', 'chatgpt', 'claude', 'gemini', 'llm', 'gpt', 'machine learning', 'deep learning', 'ai', '人工智能', '大模型', 'huggingface', 'stable diffusion', 'midjourney', 'dall-e', 'copilot', 'langchain', 'vector', 'embedding', 'transformer', 'neural', 'pytorch', 'tensorflow', 'nvidia', 'cuda', 'rag', 'agent', 'prompt engineering', 'fine-tune', 'lora', 'ollama', 'llama', 'mistral', 'anthropic', 'cohere', 'perplexity'], fineCategory: 'AI' },
        { keywords: ['news', 'blog', 'medium', 'substack', 'rss', '新闻', '资讯', '头条', 'techcrunch', 'verge', 'arstechnica', 'hacker news', 'reddit', 'twitter', 'x.com', 'bbc', 'cnn', 'reuters', 'nytimes', 'wsj', 'economist', '36kr', '36氪', '虎嗅', 'ifanr', '少数派', 'sspai', 'infoq', 'wired', 'mashable', 'engadget'], fineCategory: '资讯' },
        { keywords: ['tool', 'app', 'utility', 'converter', 'generator', '工具', '在线', 'saas', 'notion', 'obsidian', 'trello', 'slack', 'discord', 'zoom', 'teams', 'airtable', 'zapier', 'ifttt', 'todoist', 'evernote', 'logseq', 'roam', 'craft', 'coda', 'clickup', 'asana', 'jira', 'linear', 'miro', 'excalidraw', 'diagrams', 'grammarly', '1password', 'bitwarden', 'raycast', 'alfred'], fineCategory: '工具' },
        { keywords: ['video', 'youtube', 'bilibili', 'netflix', 'twitch', '视频', '影视', 'movie', 'film', 'vimeo', 'tiktok', '抖音', '快手', 'hulu', 'disney+', 'hbo', 'imdb', 'douban.com/movie', '豆瓣电影', 'anime', '动漫', 'podcast', '播客', 'spotify', 'apple music'], fineCategory: '影音' },
        { keywords: ['book', 'read', 'wiki', 'learn', 'course', 'tutorial', '阅读', '学习', '教程', '文档', 'docs', 'documentation', 'mdn', 'w3schools', 'freecodecamp', 'coursera', 'udemy', 'edx', 'khan academy', '慕课', 'mooc', 'zhihu', '知乎', 'quora', 'wikipedia', 'arxiv', 'paper', '论文', 'kindle', 'goodreads', 'douban.com/book', '豆瓣读书', 'calibre', 'z-library', 'libgen'], fineCategory: '阅读' },
        { keywords: ['shop', 'store', 'buy', 'price', 'amazon', 'taobao', 'jd.com', '购物', '电商', '商城', 'ebay', 'aliexpress', '拼多多', 'pinduoduo', 'shopify', 'etsy', 'walmart', 'costco', '京东', '淘宝', '天猫', 'tmall', '小红书', '得物', 'dewu', 'deal', 'coupon', '优惠'], fineCategory: '购物' },
        { keywords: ['finance', 'invest', 'stock', 'crypto', 'bitcoin', 'eth', 'defi', 'nft', 'trading', '金融', '投资', '股票', '基金', '理财', 'binance', 'coinbase', 'bloomberg', 'yahoo finance', 'bank', '银行', '证券', 'fund', 'portfolio', '期货', '外汇', 'forex'], fineCategory: '金融' },
        { keywords: ['game', 'gaming', 'steam', 'playstation', 'xbox', 'nintendo', 'epic games', 'twitch', '游戏', 'esport', 'league of legends', 'valorant', 'minecraft', 'genshin', '原神', 'itch.io', 'unity', 'unreal', 'godot', 'roblox', 'indiedb'], fineCategory: '游戏' },
        { keywords: ['health', 'fitness', 'medical', 'doctor', '健康', '医疗', '健身', 'yoga', 'nutrition', '营养', 'mental health', 'wellness', 'workout', 'diet', 'webmd', 'mayo clinic', 'nhs', '丁香园', '丁香医生', 'keep', 'myfitnesspal'], fineCategory: '健康' },
        { keywords: ['travel', 'flight', 'hotel', 'airbnb', 'booking.com', 'tripadvisor', '旅行', '旅游', '酒店', '机票', '携程', 'ctrip', '飞猪', 'fliggy', '马蜂窝', 'lonely planet', 'expedia', 'agoda', 'hostel', '民宿', 'trip'], fineCategory: '旅行' },
        { keywords: ['food', 'recipe', 'cook', 'restaurant', '美食', '食谱', '菜谱', '做饭', '烹饪', '餐厅', 'yelp', '大众点评', 'dianping', 'meituan', '美团', '饿了么', 'eleme', 'doordash', 'ubereats'], fineCategory: '美食' },
        { keywords: ['music', 'soundcloud', 'bandcamp', 'spotify', 'apple music', 'netease music', '网易云', 'qq音乐', 'qqmusic', 'kugou', '酷狗', '音乐', 'lyrics', 'guitar', 'piano', 'midi', 'ableton', 'fl studio'], fineCategory: '音乐' },
    ];

    for (const rule of rules) {
        if (rule.keywords.some(kw => text.includes(kw))) {
            const mapping = CATEGORY_MAP[rule.fineCategory];
            if (mapping) {
                return { category: mapping.category, tags: [mapping.tag] };
            }
            return { category: '其他', tags: [rule.fineCategory] };
        }
    }
    return { category: '其他', tags: [] };
}

// ─── 分类同义词/合并映射表 ──────────────────────────────────────────────────
// 键：需要被合并的分类名，值：合并后的标准分类名
// 用于解决 AI 给出相似但不同名称的问题（如"视频平台"→"视频"）
const CATEGORY_MERGE_MAP = {
    // 视频/直播相关
    '视频平台': '视频',
    '直播平台': '视频',
    '流媒体': '视频',
    '影音娱乐': '视频',
    '视频搜索': '视频',
    '视频': '娱乐',
    '影音': '娱乐',
    // 社交相关
    '社交平台': '社交',
    '社区平台': '社交',
    '内容社区': '社交',
    '社区': '社交',
    '论坛': '社交',
    '交流社区': '社交',
    '技术社区': '社交',
    '社交': '娱乐',
    '音乐': '娱乐',
    // AI相关
    'AI工具': 'AI',
    'AI平台': 'AI',
    '人工智能': 'AI',
    'AI助手': 'AI',
    // 开发/技术相关
    '前端开发': '开发',
    '后端开发': '开发',
    '技术博客': '技术',
    '编程': '开发',
    '开发工具': '开发',
    '开发': '技术',
    // 设计相关
    '视觉设计': '设计',
    'UI设计': '设计',
    'UX设计': '设计',
    '界面设计': '设计',
    // 工具相关
    '在线工具': '工具',
    '效率工具': '工具',
    '生产力工具': '工具',
    '工具': '技术',
    // 学习/阅读相关
    '在线学习': '学习',
    '技术文档': '学习',
    '文档': '学习',
    '教程': '学习',
    '电子书': '阅读',
    '知识库': '学习',
    '阅读': '学习',
    // 资讯相关
    '科技资讯': '资讯',
    '新闻资讯': '资讯',
    '技术资讯': '资讯',
    '资讯': '学习',
    // 金融相关
    '投资理财': '金融',
    '加密货币': '金融',
    '股票': '金融',
    '金融': '商业',
    // 购物相关
    '电商购物': '购物',
    '电商平台': '购物',
    '购物': '商业',
    // 游戏相关
    '独立游戏': '游戏',
    '电子游戏': '游戏',
    '游戏平台': '游戏',
    '游戏': '娱乐',
    // 健康相关
    '医疗健康': '健康',
    '健康医疗': '健康',
    '健康': '生活',
    // 旅行相关
    '旅游攻略': '旅行',
    '出行': '旅行',
    '旅行': '生活',
    // 音乐相关
    '音乐平台': '音乐',
    '在线音乐': '音乐',
    // 美食相关
    '餐饮美食': '美食',
    '烹饪美食': '美食',
    '食谱': '美食',
    '美食': '生活',
};

/**
 * 规范化分类名：通过合并映射表将相似分类统一
 * 保持原样（不合并）如果没有匹配的映射
 */
function normalizeCategory(category) {
    if (!category || typeof category !== 'string') return category;
    let current = category.trim();
    const seen = new Set();
    while (CATEGORY_MERGE_MAP[current] && !seen.has(current)) {
        seen.add(current);
        current = CATEGORY_MERGE_MAP[current];
    }
    return current;
}

module.exports = { SYNONYM_MAP, normalizeTags, loadSynonyms, saveSynonyms, CATEGORY_MAP, guessCategory, CATEGORY_MERGE_MAP, normalizeCategory };
