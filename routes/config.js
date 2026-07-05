// ─── 配置信息路由 ─────────────────────────────────────────────────────────
const express = require('express');
const router = express.Router();
const { SCREENSHOT_SERVICES } = require('../services/screenshot');

// GET /api/config/screenshot — 获取截图服务配置
router.get('/screenshot', (req, res) => {
    const currentService = process.env.SCREENSHOT_SERVICE || 'auto';
    const availableServices = [];

    if (SCREENSHOT_SERVICES.hqapi.enabled()) {
        availableServices.push({ id: 'hqapi', name: 'HQAPI', description: '高质量截图服务' });
    }
    if (SCREENSHOT_SERVICES.thumbnail.enabled()) {
        availableServices.push({ id: 'thumbnail', name: 'Thumbnail.ws', description: '快速截图服务' });
    }
    availableServices.push({ id: 'google', name: 'Google PageSpeed', description: '免费但较慢' });
    availableServices.push({ id: 'none', name: '禁用截图', description: '仅使用网站自带封面' });

    res.json({
        current: currentService,
        available: availableServices,
        env: {
            hqapi: !!process.env.HQAPI_KEY,
            thumbnail: !!process.env.THUMBNAIL_KEY,
            google: true
        }
    });
});

module.exports = router;
