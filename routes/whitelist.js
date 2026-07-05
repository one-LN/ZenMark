// ─── 白名单路由 ────────────────────────────────────────────────────────────
// 白名单中的域名在链接检测时直接标记为 active，不发网络请求
const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs').promises;

const WHITELIST_FILE = path.join(__dirname, '../data/whitelist.json');

// 读取白名单
const readWhitelist = async () => {
    try {
        const raw = await fs.readFile(WHITELIST_FILE, 'utf8');
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
};

// 写入白名单
const writeWhitelist = async (list) => {
    await fs.writeFile(WHITELIST_FILE, JSON.stringify(list, null, 2), 'utf8');
};

// GET /api/whitelist — 获取白名单列表
router.get('/', async (req, res) => {
    try {
        const list = await readWhitelist();
        res.json({ success: true, whitelist: list });
    } catch (error) {
        console.error('[Whitelist GET] Error:', error.message);
        res.status(500).json({ error: '获取白名单失败' });
    }
});

// POST /api/whitelist — 添加域名
router.post('/', async (req, res) => {
    try {
        const { domain } = req.body;
        if (!domain || typeof domain !== 'string') {
            return res.status(400).json({ error: '域名不能为空' });
        }
        // 规范化域名（去除协议、路径、空格）
        const normalized = domain.trim().toLowerCase()
            .replace(/^https?:\/\//i, '')
            .replace(/\/.*$/, '');
        if (!normalized) {
            return res.status(400).json({ error: '域名格式无效' });
        }
        const list = await readWhitelist();
        if (list.includes(normalized)) {
            return res.json({ success: true, domain: normalized, message: '域名已在白名单中' });
        }
        list.push(normalized);
        await writeWhitelist(list);
        res.json({ success: true, domain: normalized, message: `已将 ${normalized} 加入白名单` });
    } catch (error) {
        console.error('[Whitelist POST] Error:', error.message);
        res.status(500).json({ error: '添加白名单失败' });
    }
});

// DELETE /api/whitelist/:domain — 移除域名
router.delete('/:domain', async (req, res) => {
    try {
        const domain = decodeURIComponent(req.params.domain).trim().toLowerCase();
        const list = await readWhitelist();
        const newList = list.filter(d => d !== domain);
        if (newList.length === list.length) {
            return res.status(404).json({ error: '域名不在白名单中' });
        }
        await writeWhitelist(newList);
        res.json({ success: true, message: `已移除 ${domain}` });
    } catch (error) {
        console.error('[Whitelist DELETE] Error:', error.message);
        res.status(500).json({ error: '移除白名单失败' });
    }
});

module.exports = { router, readWhitelist };
