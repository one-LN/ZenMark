// ─── 统一 AI 推理客户端 ───────────────────────────────────────────────────
const axios = require('axios');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { TIMING } = require('../utils/constants');
const { AI_PROMPT } = require('./ai');
const {
    cleanVisibleText,
    cleanTags,
    isUsefulText,
    normalizeConfidence,
    normalizeFetchStatus
} = require('../utils/content-quality');
const { normalizeCategory, normalizeTags } = require('../utils/synonyms');

const DEFAULT_TEMPERATURE = 0.3;
const ANYROUTER_DEFAULT_MODEL = 'gemini-2.5-flash-lite';
const OPENAI_DEFAULT_MODEL = 'gpt-4o-mini';

function parseJsonObject(input) {
    if (!input) return null;
    if (typeof input === 'object') return input;

    const text = String(input)
        .trim()
        .replace(/^```(?:json)?/i, '')
        .replace(/```$/i, '')
        .trim();

    try {
        return JSON.parse(text);
    } catch {
        const match = text.match(/\{[\s\S]*\}/);
        if (!match) return null;
        return JSON.parse(match[0]);
    }
}

function booleanFrom(value, fallback = false) {
    if (typeof value === 'boolean') return value;
    if (value === undefined || value === null || value === '') return fallback;
    return ['1', 'true', 'yes', 'on', '是'].includes(String(value).trim().toLowerCase());
}

function coerceTags(tags) {
    if (Array.isArray(tags)) return tags;
    if (typeof tags === 'string') {
        return tags.split(/[,\s，、]+/).filter(Boolean);
    }
    return [];
}

function validateBookmarkMetadata(data, context = {}) {
    if (!data || typeof data !== 'object') {
        throw new Error('AI result is not an object');
    }

    const fetchStatus = normalizeFetchStatus(context.fetchStatus || context.scrapeState?.fetchStatus, 'unknown');
    const usefulInput = isUsefulText(context.title) || isUsefulText(context.description);
    const hasSearchEvidence = isUsefulText(context.searchEvidence || context.scrapeState?.searchEvidence);
    const hasStructuredEvidence = isUsefulText(context.structuredEvidence || context.scrapeState?.structuredEvidence) ||
        isUsefulText(context.categoryHint || context.scrapeState?.categoryHint);
    const lowTrustInput = ['blocked', 'failed'].includes(fetchStatus) ||
        (fetchStatus === 'partial' && !usefulInput && !hasSearchEvidence && !hasStructuredEvidence);

    const normalized = {
        title: cleanVisibleText(data.title, 100),
        description: cleanVisibleText(data.description, 500),
        category: cleanVisibleText(data.category, 50),
        tags: normalizeTags(cleanTags(coerceTags(data.tags))).slice(0, 5),
        confidence: normalizeConfidence(data.confidence, lowTrustInput ? 'low' : 'medium'),
        needsReview: booleanFrom(data.needsReview, lowTrustInput)
    };

    if (normalized.category) normalized.category = normalizeCategory(normalized.category);

    if (lowTrustInput) {
        normalized.confidence = 'low';
        normalized.needsReview = true;
    }
    if (hasSearchEvidence && ['blocked', 'failed'].includes(fetchStatus)) {
        normalized.confidence = 'low';
        normalized.needsReview = true;
    }
    if (
        fetchStatus === 'partial' &&
        (usefulInput || hasSearchEvidence || hasStructuredEvidence) &&
        (normalized.description || normalized.category || normalized.tags.length > 0)
    ) {
        normalized.confidence = normalized.confidence === 'high' ? 'high' : 'medium';
        normalized.needsReview = false;
    }

    const hasUsefulOutput = normalized.title ||
        normalized.description ||
        normalized.category ||
        normalized.tags.length > 0;

    if (!hasUsefulOutput) {
        throw new Error('AI result has no useful bookmark metadata');
    }

    return normalized;
}

function validateSimilarPairs(data) {
    if (!data || typeof data !== 'object') {
        throw new Error('AI result is not an object');
    }

    const rawPairs = Array.isArray(data.similar_pairs) ? data.similar_pairs : [];
    const similarPairs = rawPairs.map((pair) => ({
        from: cleanVisibleText(pair?.from, 30),
        to: cleanVisibleText(pair?.to, 30),
        reason: cleanVisibleText(pair?.reason, 160)
    })).filter((pair) => pair.from && pair.to && pair.from !== pair.to);

    return { similar_pairs: similarPairs };
}

function buildRetryPrompt(prompt, reason) {
    return `${prompt}

上一次输出无法通过系统校验，原因：${reason}。
请重新输出严格 JSON：不要包含 Markdown、注释、额外解释；字段类型必须正确，且不得包含抓取失败或反爬状态文案。`;
}

function providerList() {
    const openAIBaseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
    return [
        {
            name: getOpenAICompatibleProviderName(openAIBaseUrl),
            enabled: () => Boolean(process.env.OPENAI_API_KEY),
            infer: (prompt, options = {}) => openAICompatibleRequest({
                key: process.env.OPENAI_API_KEY,
                baseUrl: openAIBaseUrl,
                model: resolveOpenAICompatibleModel(openAIBaseUrl),
                prompt,
                options
            })
        },
        {
            name: 'xAI',
            enabled: () => Boolean(process.env.XAI_API_KEY),
            infer: (prompt, options = {}) => openAICompatibleRequest({
                key: process.env.XAI_API_KEY,
                baseUrl: process.env.XAI_BASE_URL || 'https://api.x.ai/v1',
                model: process.env.XAI_MODEL || 'grok-3-mini-fast',
                prompt,
                options
            })
        },
        {
            name: 'Gemini',
            enabled: () => Boolean(process.env.GEMINI_API_KEY),
            infer: async (prompt, options = {}) => {
                const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
                const model = genAI.getGenerativeModel({
                    model: process.env.GEMINI_MODEL || 'gemini-2.0-flash-lite',
                    generationConfig: {
                        temperature: options.temperature ?? DEFAULT_TEMPERATURE,
                        ...(options.jsonMode === false ? {} : { responseMimeType: 'application/json' })
                    }
                });
                const result = await model.generateContent(prompt);
                return result.response.text();
            }
        },
        {
            name: 'DeepSeek',
            enabled: () => Boolean(process.env.DEEPSEEK_API_KEY),
            infer: (prompt, options = {}) => openAICompatibleRequest({
                key: process.env.DEEPSEEK_API_KEY,
                baseUrl: process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com',
                model: process.env.DEEPSEEK_MODEL || 'deepseek-chat',
                prompt,
                options
            })
        }
    ];
}

function isAnyRouterBase(baseUrl = '') {
    return String(baseUrl).toLowerCase().includes('anyrouter.top');
}

function getOpenAICompatibleProviderName(baseUrl = '') {
    return isAnyRouterBase(baseUrl) ? 'AnyRouter' : 'OpenAI';
}

function resolveOpenAICompatibleModel(baseUrl = '') {
    if (process.env.OPENAI_MODEL) return process.env.OPENAI_MODEL;
    return isAnyRouterBase(baseUrl) ? ANYROUTER_DEFAULT_MODEL : OPENAI_DEFAULT_MODEL;
}

async function openAICompatibleRequest({ key, baseUrl, model, prompt, options = {} }) {
    const body = {
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature: options.temperature ?? DEFAULT_TEMPERATURE
    };

    if (options.jsonMode !== false) {
        body.response_format = { type: 'json_object' };
    }

    const resp = await axios.post(`${baseUrl.replace(/\/$/, '')}/chat/completions`, body, {
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        timeout: options.timeout || TIMING.SCREENSHOT_TIMEOUT
    });

    return resp.data?.choices?.[0]?.message?.content || '';
}

async function inferFromText(prompt, options = {}) {
    const validate = typeof options.validate === 'function'
        ? options.validate
        : (data) => data;
    const attempts = options.retry === false ? 1 : 2;
    let triedProvider = false;

    for (const provider of providerList()) {
        if (!provider.enabled()) continue;
        triedProvider = true;

        let currentPrompt = prompt;
        for (let attempt = 1; attempt <= attempts; attempt += 1) {
            try {
                const raw = await provider.infer(currentPrompt, options);
                const parsed = parseJsonObject(raw);
                if (!parsed) throw new Error('AI response is not JSON');
                const data = validate(parsed);
                return { provider: provider.name, data, raw };
            } catch (err) {
                if (attempt < attempts) {
                    currentPrompt = buildRetryPrompt(prompt, err.message);
                    continue;
                }
                console.warn(`[Inference] ${provider.name} failed:`, err.message);
            }
        }
    }

    if (!triedProvider) {
        console.log('[Inference] No AI provider keys configured');
    }
    return null;
}

async function inferBookmarkMetadata(input = {}, options = {}) {
    const prompt = options.prompt || AI_PROMPT(
        input.url,
        input.title,
        input.description,
        input.existingCategories,
        input.scrapeState || input
    );

    return inferFromText(prompt, {
        ...options,
        jsonMode: true,
        validate: (data) => validateBookmarkMetadata(data, {
            ...input,
            ...(input.scrapeState || {})
        })
    });
}

async function generateEmbeddingFromText(text, options = {}) {
    const key = process.env.OPENAI_API_KEY;
    if (!key || !text) return null;

    const baseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
    const model = options.model || process.env.OPENAI_EMBEDDING_MODEL || 'text-embedding-3-small';
    const resp = await axios.post(`${baseUrl.replace(/\/$/, '')}/embeddings`, {
        model,
        input: String(text).slice(0, 8000)
    }, {
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        timeout: options.timeout || TIMING.SCREENSHOT_TIMEOUT
    });

    const embedding = resp.data?.data?.[0]?.embedding;
    return Array.isArray(embedding)
        ? { provider: 'OpenAI', model, embedding }
        : null;
}

module.exports = {
    inferFromText,
    inferBookmarkMetadata,
    generateEmbeddingFromText,
    parseJsonObject,
    validateBookmarkMetadata,
    validateSimilarPairs
};
