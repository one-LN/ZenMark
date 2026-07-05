const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs').promises;
const router = express.Router();
const {
    initFamilyStore,
    getFamilyStoreStatus,
    getFamilyAccessStatus,
    setupFirstFamilyOwner,
    loginFamilyMember,
    logoutFamilySession,
    listFamilyMembers,
    updateFamilyMember,
    deactivateFamilyMember,
    transferFamilyOwnership,
    updateFamilyProfile,
    requestEmailVerification,
    createFamilyInvite,
    listFamilyInvites,
    revokeFamilyInvite,
    joinFamilyWithInvite,
    setSessionCookie,
    clearSessionCookie
} = require('../utils/family-store');
const { getAccessMode, hasValidToken } = require('../utils/access-control');
const { ICONS_DIR } = require('../utils/constants');

let sharp;
try {
    sharp = require('sharp');
} catch {
    sharp = null;
}

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 4 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (!String(file.mimetype || '').startsWith('image/')) {
            return cb(new Error('please upload an image file'));
        }
        cb(null, true);
    }
});

function handleAccountError(res, error) {
    const status = error.status || 500;
    res.status(status).json({
        success: false,
        error: error.message || 'account request failed'
    });
}

function requireLegacySetupToken(req, res) {
    const mode = getAccessMode();
    if (!['public', 'private'].includes(mode)) return true;
    if (hasValidToken(req)) return true;
    res.status(401).json({
        success: false,
        error: 'access token required to set up the first family owner'
    });
    return false;
}

function safeFamilyIconId(familyId) {
    return String(familyId || 'family').replace(/[^a-zA-Z0-9_-]/g, '_');
}

function extensionForMime(mimetype = '') {
    const value = String(mimetype || '').toLowerCase();
    if (value.includes('png')) return 'png';
    if (value.includes('webp')) return 'webp';
    if (value.includes('gif')) return 'gif';
    return 'jpg';
}

async function removeOldFamilyIconFiles(familyId) {
    try {
        const safeId = safeFamilyIconId(familyId);
        const files = await fs.readdir(ICONS_DIR);
        const oldFiles = files.filter((file) => file.startsWith(`${safeId}.family-icon.`));
        await Promise.all(oldFiles.map((file) => fs.unlink(path.join(ICONS_DIR, file)).catch(() => {})));
    } catch {}
}

async function saveFamilyIcon(familyId, file) {
    await fs.mkdir(ICONS_DIR, { recursive: true });
    await removeOldFamilyIconFiles(familyId);

    const safeId = safeFamilyIconId(familyId);
    const filename = sharp ? `${safeId}.family-icon.webp` : `${safeId}.family-icon.${extensionForMime(file.mimetype)}`;
    const filepath = path.join(ICONS_DIR, filename);

    if (!sharp) {
        await fs.writeFile(filepath, file.buffer);
    } else {
        await sharp(file.buffer)
            .resize(128, 128, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .webp({ quality: 86, alphaQuality: 92 })
            .toFile(filepath);
    }

    return `/icons/${filename}?v=${Date.now()}`;
}

router.get('/status', async (req, res) => {
    try {
        const store = await initFamilyStore();
        res.json({
            success: true,
            ...getFamilyAccessStatus(req.familyContext),
            setupRequired: store.setupRequired,
            store
        });
    } catch (error) {
        handleAccountError(res, error);
    }
});

router.post('/setup', async (req, res) => {
    try {
        if (!requireLegacySetupToken(req, res)) return;
        const result = await setupFirstFamilyOwner(req.body || {});
        setSessionCookie(res, result.token);
        res.status(201).json({
            success: true,
            sessionToken: result.token,
            ...getFamilyAccessStatus(result.context),
            setupRequired: false
        });
    } catch (error) {
        handleAccountError(res, error);
    }
});

router.post('/login', async (req, res) => {
    try {
        const result = await loginFamilyMember(req.body || {});
        setSessionCookie(res, result.token);
        res.json({
            success: true,
            sessionToken: result.token,
            ...getFamilyAccessStatus(result.context)
        });
    } catch (error) {
        handleAccountError(res, error);
    }
});

router.post('/email-code', async (req, res) => {
    try {
        const result = await requestEmailVerification(req.body || {});
        res.json({ success: true, ...result });
    } catch (error) {
        handleAccountError(res, error);
    }
});

router.post('/logout', async (req, res) => {
    try {
        await logoutFamilySession(req);
        clearSessionCookie(res);
        res.json({ success: true });
    } catch (error) {
        handleAccountError(res, error);
    }
});

router.put('/family', async (req, res) => {
    try {
        const family = await updateFamilyProfile(req.familyContext, {
            name: req.body?.name
        });
        res.json({
            success: true,
            family,
            ...getFamilyAccessStatus({ ...req.familyContext, family })
        });
    } catch (error) {
        handleAccountError(res, error);
    }
});

router.post('/family/icon', upload.single('icon'), async (req, res) => {
    try {
        if (!req.file?.buffer) {
            return res.status(400).json({ success: false, error: 'please choose an icon image' });
        }
        const iconUrl = await saveFamilyIcon(req.familyContext?.familyId, req.file);
        const family = await updateFamilyProfile(req.familyContext, { iconUrl });
        res.json({
            success: true,
            family,
            iconUrl,
            ...getFamilyAccessStatus({ ...req.familyContext, family })
        });
    } catch (error) {
        handleAccountError(res, error);
    }
});

router.get('/members', async (req, res) => {
    try {
        const members = await listFamilyMembers(req.familyContext);
        res.json({ success: true, members });
    } catch (error) {
        handleAccountError(res, error);
    }
});

router.patch('/members/:id', async (req, res) => {
    try {
        const member = await updateFamilyMember(req.familyContext, req.params.id, req.body || {});
        res.json({ success: true, member });
    } catch (error) {
        handleAccountError(res, error);
    }
});

router.delete('/members/:id', async (req, res) => {
    try {
        const member = await deactivateFamilyMember(req.familyContext, req.params.id);
        res.json({ success: true, member });
    } catch (error) {
        handleAccountError(res, error);
    }
});

router.post('/members/:id/transfer-owner', async (req, res) => {
    try {
        const result = await transferFamilyOwnership(req.familyContext, req.params.id);
        res.json({
            success: true,
            ...result,
            ...getFamilyAccessStatus(result.context)
        });
    } catch (error) {
        handleAccountError(res, error);
    }
});

router.get('/invites', async (req, res) => {
    try {
        const invites = await listFamilyInvites(req.familyContext);
        res.json({ success: true, invites });
    } catch (error) {
        handleAccountError(res, error);
    }
});

router.post('/invites', async (req, res) => {
    try {
        const result = await createFamilyInvite(req.familyContext, req.body || {});
        res.status(201).json({ success: true, ...result });
    } catch (error) {
        handleAccountError(res, error);
    }
});

async function handleRevokeInvite(req, res) {
    try {
        const inviteId = req.params.id || req.body?.id || req.body?.inviteId;
        const invite = await revokeFamilyInvite(req.familyContext, inviteId);
        res.json({ success: true, invite });
    } catch (error) {
        handleAccountError(res, error);
    }
}

router.post('/invites/revoke', handleRevokeInvite);
router.delete('/invites/:id', handleRevokeInvite);
router.post('/invites/:id/revoke', handleRevokeInvite);
router.delete('/invites/:id/revoke', handleRevokeInvite);

router.post('/join', async (req, res) => {
    try {
        const result = await joinFamilyWithInvite(req.body || {});
        setSessionCookie(res, result.token);
        res.status(201).json({
            success: true,
            sessionToken: result.token,
            ...getFamilyAccessStatus(result.context)
        });
    } catch (error) {
        handleAccountError(res, error);
    }
});

module.exports = router;
