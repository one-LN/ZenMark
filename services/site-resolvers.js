// ─── 通用站点结构解析器：从 URL 提取强语义信号 ────────────────────────────
const { cleanVisibleText } = require('../utils/content-quality');

const ROUTE_MARKERS = new Set([
    'course', 'courses', 'lesson', 'lessons', 'lecture', 'lectures', 'chapter', 'chapters',
    'module', 'modules', 'unit', 'units', 'docs', 'doc', 'documentation', 'guide', 'guides',
    'reference', 'api', 'package', 'packages', 'pkg', 'project', 'projects', 'repo', 'repos',
    'blog', 'blogs', 'post', 'posts', 'article', 'articles', 'news', 'learn', 'tutorial',
    'tutorials', 'watch', 'video', 'videos'
]);

const SKIP_SEGMENTS = new Set([
    'www', 'app', 'web', 'learn', 'u', 'p', 'id', 'view', 'page', 'pages', 'topic'
]);

const KNOWN_TITLES = new Map([
    ['ai', 'AI'],
    ['api', 'API'],
    ['ui', 'UI'],
    ['ux', 'UX'],
    ['llm', 'LLM'],
    ['http', 'HTTP'],
    ['https', 'HTTPS'],
    ['json', 'JSON'],
    ['css', 'CSS'],
    ['html', 'HTML'],
    ['js', 'JS'],
    ['npm', 'npm'],
    ['github', 'GitHub'],
    ['deeplearning', 'DeepLearning.AI']
]);

const KNOWN_TOPIC_TRANSLATIONS = new Map([
    ['pretrained knowledge', '预训练知识'],
    ['prompt engineering', '提示工程'],
    ['prompting', '提示词'],
    ['machine learning', '机器学习'],
    ['deep learning', '深度学习'],
    ['large language model', '大语言模型'],
    ['payment intents', '支付意图'],
    ['getting started', '入门指南'],
    ['quick start', '快速开始'],
    ['introduction', '介绍']
]);

function safeDecode(value = '') {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

function wordsFromSlug(value = '') {
    return String(value || '')
        .replace(/\.[a-z0-9]+$/i, '')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/[-_+.%]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function titleWord(word = '') {
    const lower = word.toLowerCase();
    if (KNOWN_TITLES.has(lower)) return KNOWN_TITLES.get(lower);
    if (/^\d+$/.test(word)) return word;
    if (/^[a-z][a-z0-9]*$/i.test(word)) {
        return word.charAt(0).toUpperCase() + word.slice(1);
    }
    return word;
}

function titleFromSlug(value = '') {
    const text = wordsFromSlug(value);
    if (!text) return '';
    const translated = KNOWN_TOPIC_TRANSLATIONS.get(text.toLowerCase());
    if (translated) return translated;
    return text
        .split(' ')
        .map(titleWord)
        .join(' ')
        .replace(/\bFor\b/g, 'for')
        .replace(/\bAnd\b/g, 'and')
        .replace(/\bOf\b/g, 'of')
        .replace(/\bThe\b/g, 'the')
        .replace(/\bTo\b/g, 'to')
        .trim();
}

function siteNameFromHost(hostname = '') {
    const host = String(hostname || '').replace(/^www\./i, '').toLowerCase();
    if (!host) return '';
    const known = {
        'deeplearning.ai': 'DeepLearning.AI',
        'learn.deeplearning.ai': 'DeepLearning.AI',
        'github.com': 'GitHub',
        'npmjs.com': 'npm',
        'youtube.com': 'YouTube',
        'youtu.be': 'YouTube',
        'bilibili.com': 'Bilibili',
        'coursera.org': 'Coursera',
        'udemy.com': 'Udemy',
        'arxiv.org': 'arXiv'
    };
    if (known[host]) return known[host];
    const parts = host.split('.').filter(Boolean);
    const core = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
    return titleFromSlug(core || host);
}

function isLikelyOpaqueSegment(segment = '') {
    const value = String(segment || '');
    if (!value) return true;
    if (/^\d{4,}$/.test(value)) return true;
    if (/^[a-f0-9]{8,}$/i.test(value)) return true;
    if (/^[a-z0-9]{8,}$/i.test(value) && !/[aeiou]/i.test(value)) return true;
    if (/^[a-z0-9]{6,}$/i.test(value) && /\d/.test(value) && /[a-z]/i.test(value)) return true;
    if (/^[a-z0-9]{10,}$/i.test(value) && /\d/.test(value)) return true;
    return false;
}

function meaningfulSegments(parsed) {
    return parsed.pathname
        .split('/')
        .filter(Boolean)
        .map(safeDecode)
        .filter((segment) => {
            const lower = segment.toLowerCase();
            if (ROUTE_MARKERS.has(lower) || SKIP_SEGMENTS.has(lower)) return false;
            return !isLikelyOpaqueSegment(segment);
        });
}

function nextMeaningfulAfter(parts, markers) {
    const markerSet = new Set(Array.isArray(markers) ? markers : [markers]);
    for (let index = 0; index < parts.length; index += 1) {
        const lower = parts[index].toLowerCase();
        if (!markerSet.has(lower)) continue;
        for (let j = index + 1; j < parts.length; j += 1) {
            const candidate = parts[j];
            const candidateLower = candidate.toLowerCase();
            if (ROUTE_MARKERS.has(candidateLower) || SKIP_SEGMENTS.has(candidateLower)) continue;
            if (isLikelyOpaqueSegment(candidate)) continue;
            return candidate;
        }
    }
    return '';
}

function detectPageType(parts = []) {
    const lowers = parts.map((part) => part.toLowerCase());
    if (lowers.some((part) => ['lesson', 'lessons', 'lecture', 'lectures', 'chapter', 'chapters', 'module', 'modules', 'unit', 'units'].includes(part))) {
        return 'lesson';
    }
    if (lowers.some((part) => ['course', 'courses', 'learn', 'tutorial', 'tutorials'].includes(part))) {
        return 'course';
    }
    if (lowers.some((part) => ['docs', 'doc', 'documentation', 'guide', 'guides', 'reference', 'api'].includes(part))) {
        return 'docs';
    }
    if (lowers.some((part) => ['package', 'packages', 'pkg'].includes(part))) {
        return 'package';
    }
    if (lowers.some((part) => ['watch', 'video', 'videos'].includes(part))) {
        return 'video';
    }
    if (lowers.some((part) => ['blog', 'blogs', 'post', 'posts', 'article', 'articles', 'news'].includes(part))) {
        return 'article';
    }
    return lowers.length > 0 ? 'page' : 'home';
}

function inferHints(text = '', pageType = '') {
    const lower = text.toLowerCase();
    const tagHints = new Set();
    let categoryHint = '';

    if (/(^|\W)(ai|llm|prompts?|prompting|machine learning|deep learning|openai|chatgpt|人工智能|提示词|提示工程|大模型)(\W|$)/i.test(lower)) {
        categoryHint = 'AI';
        tagHints.add('AI');
        if (/(prompts?|prompting|提示词|提示工程)/i.test(lower)) tagHints.add('提示工程');
        if (/(llm|large language model|大模型|大语言模型)/i.test(lower)) tagHints.add('大模型');
        if (/(machine learning|deep learning|机器学习|深度学习)/i.test(lower)) tagHints.add('机器学习');
    }
    if (['docs', 'package'].includes(pageType) || /(api|sdk|github|npm|code|developer|docs|documentation|技术|开发)/i.test(lower)) {
        if (!categoryHint) categoryHint = '技术';
        const tags = pageType === 'package' ? ['开发', '软件包'] : ['文档', '开发'];
        tags.forEach((tag) => tagHints.add(tag));
    }
    if (['course', 'lesson'].includes(pageType) || /(course|lesson|tutorial|learn|课程|课时|教程|学习)/i.test(lower)) {
        if (!categoryHint) categoryHint = '学习';
        ['学习', '课程'].forEach((tag) => tagHints.add(tag));
    }
    if (['video'].includes(pageType) || /(video|watch|youtube|bilibili|视频)/i.test(lower)) {
        if (!categoryHint) categoryHint = '娱乐';
        tagHints.add('视频');
    }
    if (/(community|forum|social|社区|论坛|交流)/i.test(lower)) {
        if (!categoryHint) categoryHint = '娱乐';
        ['社区', '社交'].forEach((tag) => tagHints.add(tag));
    }
    return { categoryHint, tagHints: [...tagHints] };
}

function buildGenericDescription({ siteName, pageType, primaryTitle, secondaryTitle }) {
    if (!siteName || !primaryTitle) return '';
    if (pageType === 'lesson') {
        return `${siteName} 的 ${primaryTitle} 课程课时${secondaryTitle ? `，讲解${secondaryTitle}相关内容` : ''}。`;
    }
    if (pageType === 'course') return `${siteName} 的 ${primaryTitle} 在线课程页面。`;
    if (pageType === 'docs') return `${siteName} 的文档页面，介绍${primaryTitle}相关内容。`;
    if (pageType === 'package') return `${siteName} 的 ${primaryTitle} 软件包页面。`;
    if (pageType === 'video') return `${siteName} 的视频页面，主题是${primaryTitle}。`;
    if (pageType === 'article') return `${siteName} 的文章页面，主题是${primaryTitle}。`;
    return `${siteName} 的页面，主题是${primaryTitle}。`;
}

function resolveGenericSiteMetadata(parsed) {
    if (!parsed) return null;
    const host = parsed.hostname.replace(/^www\./i, '');
    const siteName = siteNameFromHost(parsed.hostname);
    const rawParts = parsed.pathname.split('/').filter(Boolean).map(safeDecode);
    const pageType = detectPageType(rawParts);
    const meaningful = meaningfulSegments(parsed);
    if (pageType === 'home' || meaningful.length === 0) return null;

    const courseSlug = nextMeaningfulAfter(rawParts, ['course', 'courses', 'learn', 'tutorial', 'tutorials']);
    const lessonSlug = nextMeaningfulAfter(rawParts, ['lesson', 'lessons', 'lecture', 'lectures', 'chapter', 'chapters', 'module', 'modules', 'unit', 'units']);
    const packageSlug = nextMeaningfulAfter(rawParts, ['package', 'packages', 'pkg']);
    const primarySlug = pageType === 'package'
        ? packageSlug || meaningful[meaningful.length - 1]
        : pageType === 'lesson'
        ? courseSlug || meaningful[0]
        : pageType === 'course'
        ? courseSlug || meaningful[0]
        : meaningful[meaningful.length - 1] || meaningful[0];
    const secondarySlug = pageType === 'lesson'
        ? lessonSlug || meaningful[meaningful.length - 1]
        : '';
    const primaryTitle = titleFromSlug(primarySlug);
    const secondaryTitle = titleFromSlug(secondarySlug);
    if (!primaryTitle) return null;

    const allText = [siteName, host, pageType, primaryTitle, secondaryTitle, ...meaningful].join(' ');
    const hints = inferHints(allText, pageType);
    const title = pageType === 'lesson' && secondaryTitle
        ? `${secondaryTitle} - ${primaryTitle}`
        : primaryTitle;
    const description = buildGenericDescription({ siteName, pageType, primaryTitle, secondaryTitle });
    let tagHints = [...hints.tagHints];
    if ((pageType === 'lesson' || pageType === 'course') && hints.categoryHint === 'AI') {
        tagHints = tagHints.filter((tag) => !['学习', '课程'].includes(tag));
    }
    if (secondaryTitle) tagHints.push(secondaryTitle);
    if (pageType === 'lesson' || pageType === 'course') tagHints.push('在线课程');
    tagHints = [...new Set(tagHints.filter(Boolean))];
    const structuredEvidence = [
        `站点：${siteName}`,
        `域名：${host}`,
        `页面类型：${pageType}`,
        primaryTitle ? `主题：${primaryTitle}` : '',
        secondaryTitle ? `子主题：${secondaryTitle}` : '',
        hints.categoryHint ? `建议分类：${hints.categoryHint}` : '',
        tagHints.length ? `建议标签：${tagHints.join(', ')}` : ''
    ].filter(Boolean).join('\n');

    return {
        title: cleanVisibleText(title, 100),
        description: cleanVisibleText(description, 500),
        contentText: cleanVisibleText(structuredEvidence, 1200),
        siteName,
        structuredEvidence,
        searchQueries: [...new Set([
            [primaryTitle, secondaryTitle, siteName].filter(Boolean).join(' '),
            [primaryTitle, siteName].filter(Boolean).join(' '),
            [host, primaryTitle].filter(Boolean).join(' ')
        ].filter(Boolean))],
        categoryHint: hints.categoryHint,
        tagHints
    };
}

function resolveSiteMetadata(urlOrParsed) {
    const parsed = typeof urlOrParsed === 'string'
        ? (() => {
            try {
                return new URL(urlOrParsed);
            } catch {
                return null;
            }
        })()
        : urlOrParsed;

    return resolveGenericSiteMetadata(parsed);
}

module.exports = {
    resolveSiteMetadata,
    resolveGenericSiteMetadata,
    titleFromSlug,
    siteNameFromHost
};
