// ─── API 访问控制 ─────────────────────────────────────────────────────────

const MODES = new Set(['open', 'public', 'private', 'family']);

function getAccessMode() {
    const raw = String(process.env.ZENMARK_ACCESS_MODE || '').trim().toLowerCase();
    if (MODES.has(raw)) return raw;
    if (process.env.ZENMARK_ACCESS_TOKEN) return 'private';
    return 'open';
}

function getAccessToken() {
    return String(process.env.ZENMARK_ACCESS_TOKEN || '').trim();
}

function getRequestToken(req) {
    const auth = req.get('authorization') || '';
    const bearer = auth.match(/^Bearer\s+(.+)$/i);
    if (bearer) return bearer[1].trim();
    return String(req.get('x-zenmark-token') || req.query?.access_token || '').trim();
}

function hasValidToken(req) {
    const expected = getAccessToken();
    return !!expected && getRequestToken(req) === expected;
}

function getPublicAccessStatus(req = null) {
    const mode = getAccessMode();
    const tokenConfigured = !!getAccessToken();
    const familyWriteLocked = req?.familyContext?.setupRequired === false;
    return {
        mode,
        tokenConfigured,
        authenticated: req ? hasValidToken(req) : false,
        familyAuthenticated: !!req?.familyContext?.authenticated,
        activeLibraryId: req?.familyContext?.libraryId || 'library-family-default',
        readRequiresAuth: mode === 'private',
        writeRequiresAuth: familyWriteLocked || mode === 'public' || mode === 'private' || mode === 'family'
    };
}

function apiAccessControl(req, res, next) {
    const mode = getAccessMode();
    const isRead = ['GET', 'HEAD', 'OPTIONS'].includes(req.method);

    if (!isRead && req.familyContext?.setupRequired === false && !req.familyContext?.authenticated) {
        return res.status(401).json({
            success: false,
            error: 'family member login required'
        });
    }

    if (mode === 'open') return next();

    if (mode === 'family') {
        if (isRead) return next();
        if (req.familyContext?.authenticated) return next();
        return res.status(401).json({
            success: false,
            error: 'family member login required'
        });
    }

    const needsAuth = mode === 'private' || !isRead;
    if (!needsAuth) return next();

    if (!getAccessToken()) {
        return res.status(503).json({
            success: false,
            error: '当前访问模式需要配置 ZENMARK_ACCESS_TOKEN'
        });
    }

    if (!hasValidToken(req)) {
        return res.status(401).json({
            success: false,
            error: '需要访问令牌'
        });
    }

    next();
}

module.exports = {
    getAccessMode,
    getPublicAccessStatus,
    apiAccessControl,
    hasValidToken
};
