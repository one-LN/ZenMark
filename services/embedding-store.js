// ─── Optional bookmark embedding store ───────────────────────────────────
const fs = require('fs').promises;
const path = require('path');
const { generateEmbeddingFromText } = require('./inference-client');

const DATA_DIR = path.join(__dirname, '..', 'data');
const EMBEDDING_PATH = path.join(DATA_DIR, 'bookmark-embeddings.json');
const EMBEDDING_TMP_PATH = path.join(DATA_DIR, 'bookmark-embeddings.tmp.json');
const SIMILARITY_MIN_SCORE = Number(process.env.EMBEDDING_SIMILARITY_MIN || 0.74);

let loaded = false;
let embeddings = {};
let writeChain = Promise.resolve();

async function ensureLoaded() {
    if (loaded) return;
    await fs.mkdir(DATA_DIR, { recursive: true });
    try {
        const raw = await fs.readFile(EMBEDDING_PATH, 'utf8');
        const parsed = JSON.parse(raw);
        embeddings = parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        embeddings = {};
        await persist();
    }
    loaded = true;
}

async function save() {
    await fs.writeFile(EMBEDDING_TMP_PATH, JSON.stringify(embeddings, null, 2), 'utf8');
    await fs.rename(EMBEDDING_TMP_PATH, EMBEDDING_PATH);
}

async function persist() {
    writeChain = writeChain.then(save, save);
    return writeChain;
}

function buildEmbeddingText(bookmark = {}) {
    return [
        bookmark.title,
        bookmark.description,
        bookmark.category,
        Array.isArray(bookmark.tags) ? bookmark.tags.join(' ') : '',
        bookmark.siteName,
        bookmark.url
    ].filter(Boolean).join('\n').slice(0, 4000);
}

function cosineSimilarity(a = [], b = []) {
    const length = Math.min(a.length, b.length);
    if (!length) return 0;
    let dot = 0;
    let aNorm = 0;
    let bNorm = 0;
    for (let i = 0; i < length; i += 1) {
        const av = Number(a[i]) || 0;
        const bv = Number(b[i]) || 0;
        dot += av * bv;
        aNorm += av * av;
        bNorm += bv * bv;
    }
    if (!aNorm || !bNorm) return 0;
    return dot / (Math.sqrt(aNorm) * Math.sqrt(bNorm));
}

async function updateBookmarkEmbedding(bookmark = {}) {
    await ensureLoaded();
    if (!bookmark.id) return { skipped: true, reason: 'missing_id' };
    const text = buildEmbeddingText(bookmark);
    if (!text) return { skipped: true, reason: 'empty_text' };

    const result = await generateEmbeddingFromText(text);
    if (!result?.embedding) {
        return { skipped: true, reason: 'provider_unavailable' };
    }

    embeddings[String(bookmark.id)] = {
        id: String(bookmark.id),
        model: result.model || '',
        provider: result.provider || '',
        updatedAt: new Date().toISOString(),
        textHash: String(text.length),
        vector: result.embedding
    };
    await persist();
    return { success: true, provider: result.provider, model: result.model };
}

async function findSimilarBookmarks(bookmark = {}, allBookmarks = [], options = {}) {
    await ensureLoaded();
    const limit = Math.max(1, Math.min(20, parseInt(options.limit, 10) || 5));
    const text = buildEmbeddingText(bookmark);
    if (!text) return [];

    let queryVector = embeddings[String(bookmark.id)]?.vector || null;
    if (!queryVector) {
        const result = await generateEmbeddingFromText(text);
        queryVector = result?.embedding || null;
    }
    if (!queryVector) return [];

    const byId = new Map((allBookmarks || []).map((item) => [String(item.id || ''), item]));
    return Object.values(embeddings)
        .filter((entry) => entry?.id && entry.id !== String(bookmark.id || '') && Array.isArray(entry.vector))
        .map((entry) => ({
            id: entry.id,
            score: cosineSimilarity(queryVector, entry.vector),
            bookmark: byId.get(String(entry.id))
        }))
        .filter((item) => item.bookmark && item.score >= SIMILARITY_MIN_SCORE)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
}

function buildSimilarHints(matches = []) {
    const tagSet = new Set();
    const categorySet = new Set();
    matches.forEach(({ bookmark }) => {
        if (!bookmark) return;
        if (bookmark.category) categorySet.add(bookmark.category);
        (Array.isArray(bookmark.tags) ? bookmark.tags : []).forEach((tag) => tagSet.add(tag));
    });
    return {
        categories: [...categorySet].slice(0, 8),
        tags: [...tagSet].slice(0, 20)
    };
}

async function initEmbeddingStore() {
    await ensureLoaded();
}

async function getEmbeddingStats() {
    await ensureLoaded();
    return {
        path: EMBEDDING_PATH,
        count: Object.keys(embeddings).length,
        enabled: Boolean(process.env.OPENAI_API_KEY)
    };
}

module.exports = {
    EMBEDDING_PATH,
    initEmbeddingStore,
    buildEmbeddingText,
    updateBookmarkEmbedding,
    findSimilarBookmarks,
    buildSimilarHints,
    getEmbeddingStats
};
