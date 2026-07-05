// ─── AI 分析路由 ──────────────────────────────────────────────────────────
const express = require('express');
const router = express.Router();
const { isValidUrl } = require('../utils/helpers');
const { analyzeUrlMetadata } = require('../services/metadata-analysis');

// POST /api/extract — AI 分析网页元数据
// 统一推理层按优先级尝试：Gemini → xAI → DeepSeek → OpenAI → 关键词兜底
router.post('/', async (req, res) => {
    try {
        const { url } = req.body;
        if (!url || !isValidUrl(url)) {
            return res.status(400).json({ success: false, error: '请提供有效的 URL' });
        }

        const result = await analyzeUrlMetadata(url);
        return res.json({ success: true, data: result.data, provider: result.provider });
    } catch (error) {
        console.error("Extract Error:", error.message);
        res.status(500).json({ success: false, error: '服务器内部错误' });
    }
});

module.exports = router;
