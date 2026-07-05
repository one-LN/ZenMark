const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs').promises;
const crypto = require('crypto');

const router = express.Router();

let sharp;
try { sharp = require('sharp'); } catch { sharp = null; }

const DATA_DIR = path.join(__dirname, '..', 'data');
const STORE_FILE = path.join(DATA_DIR, 'desktop-backgrounds.json');
const BACKGROUNDS_DIR = path.join(__dirname, '..', 'public', 'backgrounds');
const PUBLIC_PREFIX = '/backgrounds';

const PRESETS = [
  { id: 'preset:mountain', type: 'preset', label: '星野山脊', cssId: 'mountain' },
  { id: 'preset:aurora', type: 'preset', label: '极光湖面', cssId: 'aurora' },
  { id: 'preset:dawn', type: 'preset', label: '晨雾书房', cssId: 'dawn' },
  { id: 'preset:graphite', type: 'preset', label: '石墨深空', cssId: 'graphite' }
];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!String(file.mimetype || '').startsWith('image/')) return cb(new Error('请选择图片文件'));
    cb(null, true);
  }
});
const MIME_EXTENSIONS = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif'
};

async function ensureStore() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.mkdir(BACKGROUNDS_DIR, { recursive: true });
}

async function readStore() {
  await ensureStore();
  try {
    const raw = await fs.readFile(STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    const store = {
      active: parsed.active || PRESETS[0].id,
      items: Array.isArray(parsed.items) ? parsed.items.filter((item) => item && item.id && item.url) : []
    };
    await cleanupOrphanBackgroundFiles(store.items);
    return store;
  } catch {
    return { active: PRESETS[0].id, items: [] };
  }
}

async function writeStore(store) {
  await ensureStore();
  await fs.writeFile(STORE_FILE, JSON.stringify({
    active: store.active || PRESETS[0].id,
    items: Array.isArray(store.items) ? store.items : []
  }, null, 2));
  await cleanupOrphanBackgroundFiles(store.items);
}

function allItems(store) {
  return [...PRESETS, ...(Array.isArray(store.items) ? store.items : [])];
}

function findItem(store, id) {
  return allItems(store).find((item) => String(item.id) === String(id));
}

function safeUploadedFilename(item) {
  const filename = path.basename(String(item?.filename || ''));
  if (!filename || filename.includes('..')) return '';
  return filename;
}

async function removeBackgroundFile(item) {
  const filename = safeUploadedFilename(item);
  if (!filename) return;
  await fs.unlink(path.join(BACKGROUNDS_DIR, filename)).catch(() => {});
}

async function cleanupOrphanBackgroundFiles(items = []) {
  await ensureStore();
  const keep = new Set(items.map(safeUploadedFilename).filter(Boolean));
  let files = [];
  try {
    files = await fs.readdir(BACKGROUNDS_DIR);
  } catch {
    return;
  }
  await Promise.all(files.map(async (file) => {
    if (!/^bg-[a-z0-9-]+\.(webp|jpg|jpeg|png|gif|avif)$/i.test(file)) return;
    if (keep.has(file)) return;
    await fs.unlink(path.join(BACKGROUNDS_DIR, file)).catch(() => {});
  }));
}

async function saveBackgroundImage(buffer, mimetype = '') {
  await ensureStore();
  const id = 'bg-' + Date.now().toString(36) + '-' + crypto.randomBytes(4).toString('hex');
  const ext = sharp ? '.webp' : (MIME_EXTENSIONS[String(mimetype || '').toLowerCase()] || '.img');
  const filename = id + ext;
  const filepath = path.join(BACKGROUNDS_DIR, filename);
  if (sharp) {
    await sharp(buffer)
      .rotate()
      .resize(1920, 1080, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 84 })
      .toFile(filepath);
  } else {
    await fs.writeFile(filepath, buffer);
  }
  return { id, filename, url: PUBLIC_PREFIX + '/' + filename };
}

router.get('/', async (req, res) => {
  try {
    const store = await readStore();
    const active = findItem(store, store.active) ? store.active : PRESETS[0].id;
    if (active !== store.active) {
      store.active = active;
      await writeStore(store);
    }
    res.json({ success: true, active, presets: PRESETS, items: allItems(store) });
  } catch (error) {
    console.error('[Backgrounds] List error:', error.message);
    res.status(500).json({ success: false, error: '读取背景图库失败' });
  }
});

router.post('/upload', upload.single('background'), async (req, res) => {
  try {
    if (!req.file?.buffer) return res.status(400).json({ success: false, error: '请选择要上传的背景图片' });
    const store = await readStore();
    const saved = await saveBackgroundImage(req.file.buffer, req.file.mimetype);
    const now = new Date().toISOString();
    const item = {
      id: saved.id,
      type: 'uploaded',
      label: String(req.body?.label || req.file.originalname || '自定义背景').replace(/.[^.]+$/, '').slice(0, 40) || '自定义背景',
      url: saved.url,
      filename: saved.filename,
      createdAt: now,
      updatedAt: now
    };
    store.items.unshift(item);
    store.active = item.id;
    await writeStore(store);
    res.status(201).json({ success: true, item, active: store.active, items: allItems(store) });
  } catch (error) {
    console.error('[Backgrounds] Upload error:', error.message);
    res.status(500).json({ success: false, error: error.message || '上传背景图片失败' });
  }
});

router.post('/active', async (req, res) => {
  try {
    const id = String(req.body?.id || '').trim();
    const store = await readStore();
    const item = findItem(store, id);
    if (!item) return res.status(404).json({ success: false, error: '背景图片不存在' });
    store.active = id;
    await writeStore(store);
    res.json({ success: true, active: id, item, items: allItems(store) });
  } catch (error) {
    console.error('[Backgrounds] Active error:', error.message);
    res.status(500).json({ success: false, error: '切换背景图片失败' });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    const store = await readStore();
    const item = store.items.find((entry) => String(entry.id) === id);
    if (!item) return res.status(404).json({ success: false, error: '只能删除已上传的背景图片' });
    await removeBackgroundFile(item);
    store.items = store.items.filter((entry) => String(entry.id) !== id);
    if (store.active === id) store.active = PRESETS[0].id;
    await writeStore(store);
    res.json({ success: true, active: store.active, deleted: id, items: allItems(store) });
  } catch (error) {
    console.error('[Backgrounds] Delete error:', error.message);
    res.status(500).json({ success: false, error: '删除背景图片失败' });
  }
});

module.exports = router;
