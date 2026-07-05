const fs = require('fs').promises;
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const STORE_PATH = path.join(DATA_DIR, 'family-accounts.json');

const DEFAULT_FAMILY_ID = 'family-default';
const DEFAULT_LIBRARY_ID = 'library-family-default';
const DEFAULT_FAMILY_NAME = process.env.ZENMARK_FAMILY_NAME || 'ZenMark Family';
const DEFAULT_LIBRARY_NAME = 'Family Shared Bookmarks';
const SESSION_COOKIE = 'zenmark_family_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30;
const PASSWORD_ITERATIONS = 120000;
const PASSWORD_KEYLEN = 32;
const PASSWORD_DIGEST = 'sha256';
const EMAIL_CODE_TTL_MS = 1000 * 60 * 10;
const ROLE_ORDER = new Map([
    ['viewer', 1],
    ['member', 2],
    ['admin', 3],
    ['owner', 4]
]);

function nowIso() {
    return new Date().toISOString();
}

function makeId(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
}

function normalizeText(value, max = 120) {
    return String(value || '').trim().slice(0, max);
}

function normalizeUsername(value) {
    return normalizeText(value, 80).toLowerCase();
}

function normalizeEmail(value) {
    return normalizeText(value, 160).toLowerCase();
}

function isValidEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

function normalizeRole(value, fallback = 'member') {
    const role = normalizeText(value, 24).toLowerCase();
    return ROLE_ORDER.has(role) ? role : fallback;
}

function getActiveMembers(store = {}, familyId = DEFAULT_FAMILY_ID) {
    const targetFamilyId = String(familyId || DEFAULT_FAMILY_ID);
    return (Array.isArray(store.members) ? store.members : [])
        .filter((member) => member.familyId === targetFamilyId && member.status !== 'deleted');
}

function getPrimaryOwnerId(store = {}, familyId = DEFAULT_FAMILY_ID) {
    const members = getActiveMembers(store, familyId)
        .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
    return (
        members.find((member) => member.role === 'owner') ||
        members.find((member) => member.role === 'admin') ||
        members[0] ||
        {}
    ).id || '';
}

function hashSecret(value) {
    return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
    const hash = crypto.pbkdf2Sync(String(password || ''), salt, PASSWORD_ITERATIONS, PASSWORD_KEYLEN, PASSWORD_DIGEST).toString('hex');
    return { salt, hash, iterations: PASSWORD_ITERATIONS, digest: PASSWORD_DIGEST };
}

function verifyPassword(password, member = {}) {
    if (!member.passwordHash || !member.passwordSalt) return false;
    const iterations = Number(member.passwordIterations) || PASSWORD_ITERATIONS;
    const digest = member.passwordDigest || PASSWORD_DIGEST;
    const hash = crypto.pbkdf2Sync(String(password || ''), member.passwordSalt, iterations, PASSWORD_KEYLEN, digest).toString('hex');
    const expected = Buffer.from(member.passwordHash, 'hex');
    const actual = Buffer.from(hash, 'hex');
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

async function ensureDir() {
    await fs.mkdir(DATA_DIR, { recursive: true });
}

function normalizeInviteRecord(invite = {}) {
    const timestamp = nowIso();
    let uses = Math.max(0, Math.min(1, Number(invite.uses) || 0));
    let status = normalizeText(invite.status, 24).toLowerCase() || 'active';
    if (!['active', 'used', 'expired', 'revoked'].includes(status)) status = 'active';
    if (status === 'used' && uses < 1) uses = 1;
    if (status === 'active' && uses >= 1) status = 'used';
    if (status === 'active' && invite.expiresAt && new Date(invite.expiresAt).getTime() <= Date.now()) {
        status = 'expired';
    }
    return {
        ...invite,
        maxUses: 1,
        uses,
        status,
        updatedAt: invite.updatedAt || invite.createdAt || timestamp
    };
}

function isActiveFamilyInvite(invite = {}) {
    const normalized = normalizeInviteRecord(invite);
    return (
        normalized.status === 'active' &&
        Number(normalized.uses) < 1 &&
        (!normalized.expiresAt || new Date(normalized.expiresAt).getTime() > Date.now())
    );
}

function normalizeStore(raw = {}) {
    const timestamp = nowIso();
    const families = Array.isArray(raw.families) ? raw.families.filter(Boolean) : [];
    const libraries = Array.isArray(raw.libraries) ? raw.libraries.filter(Boolean) : [];
    const members = Array.isArray(raw.members) ? raw.members.filter(Boolean) : [];
    const sessions = Array.isArray(raw.sessions) ? raw.sessions.filter(Boolean) : [];
    const invites = Array.isArray(raw.invites) ? raw.invites.filter(Boolean).map(normalizeInviteRecord) : [];
    const emailVerifications = Array.isArray(raw.emailVerifications) ? raw.emailVerifications.filter(Boolean) : [];

    if (!families.some((family) => family.id === DEFAULT_FAMILY_ID)) {
        families.unshift({
            id: DEFAULT_FAMILY_ID,
            name: DEFAULT_FAMILY_NAME,
            defaultLibraryId: DEFAULT_LIBRARY_ID,
            createdAt: timestamp,
            updatedAt: timestamp
        });
    }

    if (!libraries.some((library) => library.id === DEFAULT_LIBRARY_ID)) {
        libraries.unshift({
            id: DEFAULT_LIBRARY_ID,
            familyId: DEFAULT_FAMILY_ID,
            name: DEFAULT_LIBRARY_NAME,
            type: 'family',
            createdAt: timestamp,
            updatedAt: timestamp
        });
    }

    return {
        version: 1,
        families,
        libraries,
        members,
        sessions,
        invites,
        emailVerifications
    };
}

async function readStore() {
    await ensureDir();
    try {
        const raw = await fs.readFile(STORE_PATH, 'utf8');
        return normalizeStore(JSON.parse(raw || '{}'));
    } catch {
        return normalizeStore({});
    }
}

async function writeStore(store) {
    await ensureDir();
    await fs.writeFile(STORE_PATH, JSON.stringify(normalizeStore(store), null, 2), 'utf8');
}

async function initFamilyStore() {
    const store = await readStore();
    await writeStore(store);
    return getFamilyStoreStatus(store);
}

function publicFamily(family = {}) {
    if (!family) return null;
    return {
        id: family.id || '',
        name: family.name || '',
        iconUrl: family.iconUrl || '',
        defaultLibraryId: family.defaultLibraryId || DEFAULT_LIBRARY_ID
    };
}

function publicLibrary(library = {}) {
    if (!library) return null;
    return {
        id: library.id || '',
        familyId: library.familyId || '',
        name: library.name || '',
        type: library.type || 'family'
    };
}

function publicMember(member = {}) {
    if (!member) return null;
    return {
        id: member.id || '',
        familyId: member.familyId || '',
        username: member.username || '',
        email: member.email || '',
        emailVerified: !!member.emailVerified,
        emailVerifiedAt: member.emailVerifiedAt || '',
        role: member.role || 'member',
        status: member.status || 'active',
        createdAt: member.createdAt || '',
        updatedAt: member.updatedAt || '',
        lastLoginAt: member.lastLoginAt || ''
    };
}

function publicInvite(invite = {}) {
    const normalized = normalizeInviteRecord(invite);
    return {
        id: normalized.id || '',
        familyId: normalized.familyId || '',
        role: normalized.role || 'member',
        status: normalized.status || 'active',
        maxUses: 1,
        uses: normalized.uses || 0,
        singleUse: true,
        expiresAt: normalized.expiresAt || '',
        createdAt: normalized.createdAt || '',
        updatedAt: normalized.updatedAt || '',
        createdBy: normalized.createdBy || ''
    };
}

function getFamilyStoreStatus(store) {
    const normalized = normalizeStore(store || {});
    return {
        enabled: true,
        path: STORE_PATH,
        familyCount: normalized.families.length,
        libraryCount: normalized.libraries.length,
        memberCount: normalized.members.length,
        setupRequired: normalized.members.filter((member) => member.status !== 'deleted').length === 0,
        defaultFamilyId: DEFAULT_FAMILY_ID,
        defaultLibraryId: DEFAULT_LIBRARY_ID
    };
}

function parseCookie(header = '') {
    return String(header || '').split(';').reduce((acc, part) => {
        const index = part.indexOf('=');
        if (index <= 0) return acc;
        const key = part.slice(0, index).trim();
        const value = part.slice(index + 1).trim();
        if (key) acc[key] = decodeURIComponent(value);
        return acc;
    }, {});
}

function getSessionTokenFromRequest(req) {
    const headerToken = req.get?.('x-zenmark-session') || req.get?.('x-zenmark-family-session') || '';
    if (headerToken) return String(headerToken).trim();
    const cookies = parseCookie(req.get?.('cookie') || '');
    return String(cookies[SESSION_COOKIE] || req.query?.family_session || '').trim();
}

function setSessionCookie(res, token) {
    const maxAge = Math.floor(SESSION_TTL_MS / 1000);
    const cookie = `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax`;
    res.setHeader('Set-Cookie', cookie);
}

function clearSessionCookie(res) {
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`);
}

function buildContext(store, member = null, session = null) {
    const familyId = member?.familyId || DEFAULT_FAMILY_ID;
    const family = store.families.find((item) => item.id === familyId) || store.families.find((item) => item.id === DEFAULT_FAMILY_ID);
    const libraryId = session?.libraryId || family?.defaultLibraryId || DEFAULT_LIBRARY_ID;
    const library = store.libraries.find((item) => item.id === libraryId) || store.libraries.find((item) => item.id === DEFAULT_LIBRARY_ID);
    const activeMembers = getActiveMembers(store, family?.id || DEFAULT_FAMILY_ID);
    return {
        authenticated: !!member,
        familyId: family?.id || DEFAULT_FAMILY_ID,
        libraryId: library?.id || DEFAULT_LIBRARY_ID,
        role: member?.role || 'guest',
        member: publicMember(member),
        family: publicFamily(family),
        library: publicLibrary(library),
        setupRequired: activeMembers.length === 0,
        memberCount: activeMembers.length,
        ownerMemberId: getPrimaryOwnerId(store, family?.id || DEFAULT_FAMILY_ID),
        sessionId: session?.id || '',
        sessionExpiresAt: session?.expiresAt || ''
    };
}

async function getRequestFamilyContext(req) {
    const store = await readStore();
    const token = getSessionTokenFromRequest(req);
    if (!token) return buildContext(store);

    const tokenHash = hashSecret(token);
    const session = store.sessions.find((item) => item.tokenHash === tokenHash);
    if (!session || new Date(session.expiresAt).getTime() <= Date.now()) {
        return buildContext(store);
    }

    const member = store.members.find((item) => item.id === session.memberId && item.status === 'active');
    if (!member) return buildContext(store);

    session.lastUsedAt = nowIso();
    await writeStore(store);
    return buildContext(store, member, session);
}

async function familyContextMiddleware(req, res, next) {
    try {
        req.familyContext = await getRequestFamilyContext(req);
        next();
    } catch (error) {
        next(error);
    }
}

function getRequestLibraryId(req) {
    return req?.familyContext?.libraryId || DEFAULT_LIBRARY_ID;
}

function getBookmarkLibraryId(bookmark = {}) {
    return String(bookmark.libraryId || DEFAULT_LIBRARY_ID);
}

function stampBookmarkLibrary(bookmark = {}, libraryId = DEFAULT_LIBRARY_ID) {
    return { ...bookmark, libraryId: String(libraryId || DEFAULT_LIBRARY_ID) };
}

function scopeBookmarksToLibrary(bookmarks = [], libraryId = DEFAULT_LIBRARY_ID) {
    const target = String(libraryId || DEFAULT_LIBRARY_ID);
    return (Array.isArray(bookmarks) ? bookmarks : []).filter((bookmark) => getBookmarkLibraryId(bookmark) === target);
}

function requireRole(context, role) {
    const current = ROLE_ORDER.get(context?.role || '') || 0;
    const required = ROLE_ORDER.get(role) || 0;
    return current >= required;
}

function isPrimaryOwnerContext(context = {}) {
    return !!context?.member?.id && context.member.id === context.ownerMemberId;
}

function requirePrimaryOwner(context = {}) {
    if (!isPrimaryOwnerContext(context)) {
        throw Object.assign(new Error('owner role required'), { status: 403 });
    }
}

async function getFamilyPermissionContext(req) {
    const store = await readStore();
    const context = req?.familyContext || {};
    const familyId = context.familyId || DEFAULT_FAMILY_ID;
    const activeMembers = getActiveMembers(store, familyId);
    const ownerMemberId = getPrimaryOwnerId(store, familyId);
    const memberId = context.member?.id || '';
    const role = context.role || 'guest';
    return {
        setupRequired: activeMembers.length === 0,
        hasMembers: activeMembers.length > 0,
        authenticated: !!context.authenticated,
        memberId,
        role,
        familyId,
        libraryId: context.libraryId || DEFAULT_LIBRARY_ID,
        ownerMemberId,
        isOwner: !!memberId && memberId === ownerMemberId,
        isAdmin: requireRole(context, 'admin')
    };
}

function getBookmarkOwnerId(bookmark = {}, permission = {}) {
    const explicitOwner = String(bookmark.createdBy || bookmark.ownerMemberId || bookmark.ownerId || '').trim();
    if (explicitOwner) return explicitOwner;
    return permission?.hasMembers ? String(permission.ownerMemberId || '') : '';
}

function canManageBookmark(bookmark = {}, permission = {}) {
    if (!permission?.hasMembers) return true;
    if (!permission.authenticated) return false;
    if (permission.isOwner) return true;
    const ownerId = getBookmarkOwnerId(bookmark, permission);
    return !!ownerId && ownerId === permission.memberId;
}

function requireFamilyBookmarkWrite(permission = {}) {
    if (!permission.hasMembers) return;
    if (permission.authenticated) return;
    throw Object.assign(new Error('family member login required'), { status: 401 });
}

function requireBookmarkManage(bookmark = {}, permission = {}) {
    requireFamilyBookmarkWrite(permission);
    if (!canManageBookmark(bookmark, permission)) {
        throw Object.assign(new Error('only the family owner or the bookmark creator can change this bookmark'), { status: 403 });
    }
}

function stampBookmarkOwner(bookmark = {}, permission = {}) {
    const timestamp = nowIso();
    const memberId = permission?.memberId || '';
    if (!memberId) return { ...bookmark };
    return {
        ...bookmark,
        createdBy: bookmark.createdBy || memberId,
        ownerMemberId: bookmark.ownerMemberId || bookmark.createdBy || memberId,
        updatedBy: memberId,
        ownerAssignedAt: bookmark.ownerAssignedAt || timestamp
    };
}

function getBookmarkPreferenceMap(bookmark = {}) {
    if (bookmark.memberStates && typeof bookmark.memberStates === 'object' && !Array.isArray(bookmark.memberStates)) {
        return bookmark.memberStates;
    }
    if (bookmark.userStates && typeof bookmark.userStates === 'object' && !Array.isArray(bookmark.userStates)) {
        return bookmark.userStates;
    }
    return {};
}

function getBookmarkPersonalState(bookmark = {}, permission = {}) {
    if (!permission?.hasMembers) {
        return {
            read: bookmark.read === true,
            starred: bookmark.starred === true,
            archived: bookmark.archived === true
        };
    }

    const memberId = permission.memberId || '';
    const memberState = memberId ? getBookmarkPreferenceMap(bookmark)[memberId] || {} : {};
    const useLegacyOwnerState = !!memberId && memberId === getBookmarkOwnerId(bookmark, permission);
    return {
        read: typeof memberState.read === 'boolean' ? memberState.read : (useLegacyOwnerState ? bookmark.read === true : false),
        starred: typeof memberState.starred === 'boolean' ? memberState.starred : (useLegacyOwnerState ? bookmark.starred === true : false),
        archived: typeof memberState.archived === 'boolean' ? memberState.archived : (useLegacyOwnerState ? bookmark.archived === true : false)
    };
}

function setBookmarkPersonalState(bookmark = {}, permission = {}, patch = {}) {
    if (!permission?.hasMembers) {
        if (patch.read !== undefined) bookmark.read = !!patch.read;
        if (patch.starred !== undefined) bookmark.starred = !!patch.starred;
        if (patch.archived !== undefined) bookmark.archived = !!patch.archived;
        return bookmark;
    }

    requireFamilyBookmarkWrite(permission);
    const memberId = permission.memberId || '';
    if (!memberId) throw Object.assign(new Error('family member login required'), { status: 401 });

    const timestamp = nowIso();
    const states = { ...getBookmarkPreferenceMap(bookmark) };
    const current = { ...(states[memberId] || {}) };
    if (patch.read !== undefined) current.read = !!patch.read;
    if (patch.starred !== undefined) current.starred = !!patch.starred;
    if (patch.archived !== undefined) current.archived = !!patch.archived;
    current.updatedAt = timestamp;
    states[memberId] = current;
    bookmark.memberStates = states;
    bookmark.updatedAt = timestamp;

    // Keep legacy fields aligned for the primary owner's old single-user flows.
    if (memberId === getBookmarkOwnerId(bookmark, permission)) {
        if (patch.read !== undefined) bookmark.read = !!patch.read;
        if (patch.starred !== undefined) bookmark.starred = !!patch.starred;
        if (patch.archived !== undefined) bookmark.archived = !!patch.archived;
    }
    return bookmark;
}

function toFamilyBookmarkView(bookmark = {}, permission = {}) {
    const ownerId = getBookmarkOwnerId(bookmark, permission);
    const personal = getBookmarkPersonalState(bookmark, permission);
    const manageable = canManageBookmark(bookmark, permission);
    const { memberStates, userStates, ...publicBookmark } = bookmark;
    return {
        ...publicBookmark,
        createdBy: bookmark.createdBy || ownerId,
        ownerMemberId: bookmark.ownerMemberId || ownerId,
        ownedByMe: !!permission.memberId && ownerId === permission.memberId,
        canEdit: manageable,
        canDelete: manageable,
        canManage: manageable,
        read: personal.read,
        starred: personal.starred,
        archived: personal.archived
    };
}

function toFamilyBookmarkViews(bookmarks = [], permission = {}) {
    return (Array.isArray(bookmarks) ? bookmarks : []).map((bookmark) => toFamilyBookmarkView(bookmark, permission));
}

async function createSession(store, member) {
    const token = crypto.randomBytes(32).toString('base64url');
    const timestamp = nowIso();
    const session = {
        id: makeId('session'),
        tokenHash: hashSecret(token),
        memberId: member.id,
        familyId: member.familyId,
        libraryId: DEFAULT_LIBRARY_ID,
        createdAt: timestamp,
        updatedAt: timestamp,
        lastUsedAt: timestamp,
        expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString()
    };
    store.sessions.push(session);
    return { token, session };
}

function makeEmailCode() {
    return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

function emailCodeHash(email, code) {
    return hashSecret(`${normalizeEmail(email)}:${String(code || '').trim()}`);
}

async function deliverEmailCode(email, code) {
    const smtpConfigured = !!process.env.ZENMARK_SMTP_HOST;
    if (!smtpConfigured) {
        return { delivery: 'local', devCode: code };
    }
    try {
        const nodemailer = require('nodemailer');
        const transporter = nodemailer.createTransport({
            host: process.env.ZENMARK_SMTP_HOST,
            port: Number(process.env.ZENMARK_SMTP_PORT) || 587,
            secure: String(process.env.ZENMARK_SMTP_SECURE || '').toLowerCase() === 'true',
            auth: process.env.ZENMARK_SMTP_USER ? {
                user: process.env.ZENMARK_SMTP_USER,
                pass: process.env.ZENMARK_SMTP_PASS || ''
            } : undefined
        });
        await transporter.sendMail({
            from: process.env.ZENMARK_SMTP_FROM || process.env.ZENMARK_SMTP_USER || 'ZenMark <no-reply@zenmark.local>',
            to: email,
            subject: 'ZenMark 邮箱验证码',
            text: `你的 ZenMark 邮箱验证码是：${code}\n\n验证码 10 分钟内有效。`,
            html: `<p>你的 ZenMark 邮箱验证码是：</p><p style="font-size:24px;font-weight:700;letter-spacing:4px">${code}</p><p>验证码 10 分钟内有效。</p>`
        });
        return { delivery: 'smtp' };
    } catch (error) {
        console.warn('[Family] email delivery fell back to local code:', error.message);
        return { delivery: 'local', devCode: code };
    }
}

async function requestEmailVerification({ email, purpose = 'signup' } = {}) {
    const cleanEmail = normalizeEmail(email);
    if (!cleanEmail || !isValidEmail(cleanEmail)) {
        throw Object.assign(new Error('valid email required'), { status: 400 });
    }

    const store = await readStore();
    ensureEmailAvailable(store, cleanEmail);
    const timestamp = nowIso();
    store.emailVerifications = (store.emailVerifications || []).filter((item) => {
        return item.status === 'active' && new Date(item.expiresAt).getTime() > Date.now();
    });

    const code = makeEmailCode();
    const record = {
        id: makeId('email'),
        email: cleanEmail,
        emailLower: cleanEmail,
        purpose: normalizeText(purpose, 40) || 'signup',
        codeHash: emailCodeHash(cleanEmail, code),
        status: 'active',
        createdAt: timestamp,
        updatedAt: timestamp,
        expiresAt: new Date(Date.now() + EMAIL_CODE_TTL_MS).toISOString()
    };
    store.emailVerifications.push(record);
    await writeStore(store);

    return {
        email: cleanEmail,
        expiresAt: record.expiresAt,
        ...(await deliverEmailCode(cleanEmail, code))
    };
}

function consumeEmailVerification(store, { email, code, purpose = 'signup' } = {}) {
    const cleanEmail = normalizeEmail(email);
    const cleanCode = normalizeText(code, 12);
    if (!cleanEmail || !isValidEmail(cleanEmail)) {
        throw Object.assign(new Error('valid email required'), { status: 400 });
    }
    if (!cleanCode) {
        throw Object.assign(new Error('email verification code required'), { status: 400 });
    }

    const now = Date.now();
    const expectedHash = emailCodeHash(cleanEmail, cleanCode);
    const record = (store.emailVerifications || [])
        .filter((item) => item.emailLower === cleanEmail && item.purpose === purpose && item.status === 'active')
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
        .find((item) => item.codeHash === expectedHash);

    if (!record || new Date(record.expiresAt).getTime() <= now) {
        throw Object.assign(new Error('email verification code is invalid or expired'), { status: 400 });
    }

    record.status = 'used';
    record.updatedAt = nowIso();
    return cleanEmail;
}

function ensureEmailAvailable(store, email) {
    const cleanEmail = normalizeEmail(email);
    if (store.members.some((member) => (
        member.emailLower === cleanEmail ||
        member.usernameLower === cleanEmail
    ) && member.status !== 'deleted')) {
        throw Object.assign(new Error('email already exists'), { status: 409 });
    }
}

function ensureUsernameAvailable(store, username) {
    const cleanUsername = normalizeUsername(username);
    if (store.members.some((member) => (
        member.usernameLower === cleanUsername ||
        member.emailLower === cleanUsername
    ) && member.status !== 'deleted')) {
        throw Object.assign(new Error('username already exists'), { status: 409 });
    }
}

function ensureUsernameAvailableForMember(store, username, memberId) {
    const cleanUsername = normalizeUsername(username);
    const targetId = String(memberId || '');
    if (store.members.some((member) => (
        member.id !== targetId &&
        member.status !== 'deleted' &&
        (member.usernameLower === cleanUsername || member.emailLower === cleanUsername)
    ))) {
        throw Object.assign(new Error('username already exists'), { status: 409 });
    }
}

function findActiveFamilyMember(store, familyId, memberId) {
    const targetId = String(memberId || '');
    return store.members.find((member) => (
        member.id === targetId &&
        member.familyId === familyId &&
        member.status !== 'deleted'
    ));
}

async function setupFirstFamilyOwner({ familyName, username, email, emailCode, password }) {
    const cleanUsername = normalizeUsername(username);
    if (!cleanUsername) throw Object.assign(new Error('username required'), { status: 400 });
    if (String(password || '').length < 6) throw Object.assign(new Error('password must be at least 6 characters'), { status: 400 });

    const store = await readStore();
    if (store.members.some((member) => member.status !== 'deleted')) {
        throw Object.assign(new Error('family account has already been set up'), { status: 409 });
    }
    const cleanEmail = consumeEmailVerification(store, { email, code: emailCode, purpose: 'setup' });
    ensureUsernameAvailable(store, cleanUsername);
    ensureEmailAvailable(store, cleanEmail);

    const timestamp = nowIso();
    const family = store.families.find((item) => item.id === DEFAULT_FAMILY_ID);
    if (familyName) {
        family.name = normalizeText(familyName, 80);
        family.updatedAt = timestamp;
    }

    const passwordData = hashPassword(password);
    const member = {
        id: makeId('member'),
        familyId: DEFAULT_FAMILY_ID,
        username: cleanUsername,
        usernameLower: cleanUsername,
        email: cleanEmail,
        emailLower: cleanEmail,
        emailVerified: true,
        emailVerifiedAt: timestamp,
        role: 'owner',
        status: 'active',
        passwordHash: passwordData.hash,
        passwordSalt: passwordData.salt,
        passwordIterations: passwordData.iterations,
        passwordDigest: passwordData.digest,
        createdAt: timestamp,
        updatedAt: timestamp,
        lastLoginAt: timestamp
    };
    store.members.push(member);
    const { token, session } = await createSession(store, member);
    await writeStore(store);
    return { token, context: buildContext(store, member, session) };
}

async function loginFamilyMember({ username, password }) {
    const cleanUsername = normalizeUsername(username);
    const store = await readStore();
    const member = store.members.find((item) => (
        item.usernameLower === cleanUsername ||
        item.emailLower === cleanUsername
    ) && item.status === 'active');
    if (!member || !verifyPassword(password, member)) {
        throw Object.assign(new Error('invalid username or password'), { status: 401 });
    }
    member.lastLoginAt = nowIso();
    member.updatedAt = member.lastLoginAt;
    const { token, session } = await createSession(store, member);
    await writeStore(store);
    return { token, context: buildContext(store, member, session) };
}

async function logoutFamilySession(req) {
    const token = getSessionTokenFromRequest(req);
    if (!token) return { success: true };
    const store = await readStore();
    const tokenHash = hashSecret(token);
    const before = store.sessions.length;
    store.sessions = store.sessions.filter((session) => session.tokenHash !== tokenHash);
    if (store.sessions.length !== before) await writeStore(store);
    return { success: true };
}

async function listFamilyMembers(context) {
    if (!context?.authenticated) throw Object.assign(new Error('family login required'), { status: 401 });
    const store = await readStore();
    return store.members
        .filter((member) => member.familyId === context.familyId && member.status !== 'deleted')
        .map(publicMember)
        .sort((a, b) => (ROLE_ORDER.get(b.role) || 0) - (ROLE_ORDER.get(a.role) || 0) || a.username.localeCompare(b.username));
}

async function updateFamilyMember(context, memberId, fields = {}) {
    requirePrimaryOwner(context);
    const store = await readStore();
    const member = findActiveFamilyMember(store, context.familyId, memberId);
    if (!member) throw Object.assign(new Error('member not found'), { status: 404 });

    const timestamp = nowIso();
    let changed = false;

    if (Object.prototype.hasOwnProperty.call(fields, 'username')) {
        const cleanUsername = normalizeUsername(fields.username);
        if (!cleanUsername) throw Object.assign(new Error('username required'), { status: 400 });
        ensureUsernameAvailableForMember(store, cleanUsername, member.id);
        member.username = cleanUsername;
        member.usernameLower = cleanUsername;
        changed = true;
    }

    if (Object.prototype.hasOwnProperty.call(fields, 'role')) {
        const nextRole = normalizeRole(fields.role, '');
        if (!['member', 'admin'].includes(nextRole)) {
            throw Object.assign(new Error('role can only be member or admin; use transfer owner separately'), { status: 400 });
        }
        if (member.id === context.ownerMemberId) {
            throw Object.assign(new Error('cannot change the current owner role here'), { status: 400 });
        }
        member.role = nextRole;
        changed = true;
    }

    if (!changed) throw Object.assign(new Error('nothing to update'), { status: 400 });
    member.updatedAt = timestamp;
    await writeStore(store);
    return publicMember(member);
}

async function deactivateFamilyMember(context, memberId) {
    requirePrimaryOwner(context);
    const store = await readStore();
    const member = findActiveFamilyMember(store, context.familyId, memberId);
    if (!member) throw Object.assign(new Error('member not found'), { status: 404 });
    if (member.id === context.ownerMemberId) {
        throw Object.assign(new Error('transfer ownership before removing the owner'), { status: 400 });
    }

    const timestamp = nowIso();
    member.status = 'deleted';
    member.updatedAt = timestamp;
    member.deletedAt = timestamp;
    member.deletedBy = context.member?.id || '';
    store.sessions = store.sessions.filter((session) => session.memberId !== member.id);
    await writeStore(store);
    return publicMember(member);
}

async function transferFamilyOwnership(context, targetMemberId) {
    requirePrimaryOwner(context);
    const store = await readStore();
    const currentOwner = findActiveFamilyMember(store, context.familyId, context.ownerMemberId);
    const nextOwner = findActiveFamilyMember(store, context.familyId, targetMemberId);
    if (!currentOwner) throw Object.assign(new Error('current owner not found'), { status: 404 });
    if (!nextOwner) throw Object.assign(new Error('target member not found'), { status: 404 });
    if (nextOwner.id === currentOwner.id) {
        throw Object.assign(new Error('target is already owner'), { status: 400 });
    }

    const timestamp = nowIso();
    currentOwner.role = 'admin';
    currentOwner.updatedAt = timestamp;
    nextOwner.role = 'owner';
    nextOwner.updatedAt = timestamp;
    nextOwner.ownerAssignedAt = timestamp;
    await writeStore(store);
    return {
        previousOwner: publicMember(currentOwner),
        owner: publicMember(nextOwner),
        context: buildContext(store, currentOwner)
    };
}

async function updateFamilyProfile(context, fields = {}) {
    if (!requireRole(context, 'admin')) throw Object.assign(new Error('admin role required'), { status: 403 });
    const store = await readStore();
    const family = store.families.find((item) => item.id === context.familyId);
    if (!family) throw Object.assign(new Error('family not found'), { status: 404 });

    const hasName = Object.prototype.hasOwnProperty.call(fields, 'name');
    const hasIcon = Object.prototype.hasOwnProperty.call(fields, 'iconUrl');
    if (!hasName && !hasIcon) {
        throw Object.assign(new Error('nothing to update'), { status: 400 });
    }

    if (hasName) {
        const cleanName = normalizeText(fields.name, 80);
        if (!cleanName) throw Object.assign(new Error('family name required'), { status: 400 });
        family.name = cleanName;
    }
    if (hasIcon) {
        family.iconUrl = normalizeText(fields.iconUrl, 300);
    }
    family.updatedAt = nowIso();
    await writeStore(store);
    return publicFamily(family);
}

async function createFamilyInvite(context, options = {}) {
    if (!requireRole(context, 'admin')) throw Object.assign(new Error('admin role required'), { status: 403 });
    const store = await readStore();
    const code = crypto.randomBytes(9).toString('base64url');
    const timestamp = nowIso();
    const expiresInDays = Math.max(1, Math.min(90, Number(options.expiresInDays) || 14));
    const invite = {
        id: makeId('invite'),
        familyId: context.familyId,
        codeHash: hashSecret(code),
        role: normalizeRole(options.role, 'member'),
        maxUses: 1,
        uses: 0,
        status: 'active',
        createdBy: context.member?.id || '',
        createdAt: timestamp,
        updatedAt: timestamp,
        expiresAt: new Date(Date.now() + expiresInDays * 86400000).toISOString()
    };
    store.invites.push(invite);
    await writeStore(store);
    return { code, invite: publicInvite(invite) };
}

async function listFamilyInvites(context) {
    if (!requireRole(context, 'admin')) throw Object.assign(new Error('admin role required'), { status: 403 });
    const store = await readStore();
    return store.invites
        .filter((invite) => invite.familyId === context.familyId && isActiveFamilyInvite(invite))
        .map(publicInvite)
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

async function revokeFamilyInvite(context, inviteId) {
    if (!requireRole(context, 'admin')) throw Object.assign(new Error('admin role required'), { status: 403 });
    const store = await readStore();
    const targetId = String(inviteId || '');
    const invite = store.invites.find((item) => item.id === targetId && item.familyId === context.familyId);
    if (!invite) throw Object.assign(new Error('invite not found'), { status: 404 });
    invite.status = 'revoked';
    invite.updatedAt = nowIso();
    invite.revokedBy = context.member?.id || '';
    invite.revokedAt = invite.updatedAt;
    await writeStore(store);
    return publicInvite(invite);
}

async function joinFamilyWithInvite({ code, username, email, emailCode, password }) {
    const cleanCode = normalizeText(code, 120);
    const cleanUsername = normalizeUsername(username);
    if (!cleanCode) throw Object.assign(new Error('invite code required'), { status: 400 });
    if (!cleanUsername) throw Object.assign(new Error('username required'), { status: 400 });
    if (String(password || '').length < 6) throw Object.assign(new Error('password must be at least 6 characters'), { status: 400 });

    const store = await readStore();
    ensureUsernameAvailable(store, cleanUsername);
    const cleanEmail = consumeEmailVerification(store, { email, code: emailCode, purpose: 'join' });
    ensureEmailAvailable(store, cleanEmail);

    const codeHash = hashSecret(cleanCode);
    const invite = store.invites.find((item) => item.codeHash === codeHash && item.status === 'active');
    if (!invite || new Date(invite.expiresAt).getTime() <= Date.now() || invite.uses >= invite.maxUses) {
        throw Object.assign(new Error('invite code is invalid or expired'), { status: 400 });
    }

    const timestamp = nowIso();
    const passwordData = hashPassword(password);
    const member = {
        id: makeId('member'),
        familyId: invite.familyId,
        username: cleanUsername,
        usernameLower: cleanUsername,
        email: cleanEmail,
        emailLower: cleanEmail,
        emailVerified: true,
        emailVerifiedAt: timestamp,
        role: normalizeRole(invite.role, 'member'),
        status: 'active',
        passwordHash: passwordData.hash,
        passwordSalt: passwordData.salt,
        passwordIterations: passwordData.iterations,
        passwordDigest: passwordData.digest,
        createdAt: timestamp,
        updatedAt: timestamp,
        lastLoginAt: timestamp
    };
    invite.uses += 1;
    invite.updatedAt = timestamp;
    if (invite.uses >= invite.maxUses) invite.status = 'used';
    store.members.push(member);
    const { token, session } = await createSession(store, member);
    await writeStore(store);
    return { token, context: buildContext(store, member, session) };
}

function getFamilyAccessStatus(context = {}) {
    return {
        familyAccounts: true,
        authenticated: !!context.authenticated,
        activeLibraryId: context.libraryId || DEFAULT_LIBRARY_ID,
        family: context.family || null,
        library: context.library || null,
        member: context.member || null,
        role: context.role || 'guest',
        setupRequired: context.setupRequired === true,
        memberCount: Number(context.memberCount) || 0,
        ownerMemberId: context.ownerMemberId || '',
        sessionExpiresAt: context.sessionExpiresAt || ''
    };
}

module.exports = {
    DEFAULT_FAMILY_ID,
    DEFAULT_LIBRARY_ID,
    STORE_PATH,
    SESSION_COOKIE,
    initFamilyStore,
    getFamilyStoreStatus,
    getRequestFamilyContext,
    familyContextMiddleware,
    getRequestLibraryId,
    getBookmarkLibraryId,
    stampBookmarkLibrary,
    scopeBookmarksToLibrary,
    requireRole,
    getFamilyPermissionContext,
    getBookmarkOwnerId,
    canManageBookmark,
    requireFamilyBookmarkWrite,
    requireBookmarkManage,
    stampBookmarkOwner,
    getBookmarkPersonalState,
    setBookmarkPersonalState,
    toFamilyBookmarkView,
    toFamilyBookmarkViews,
    setSessionCookie,
    clearSessionCookie,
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
    getFamilyAccessStatus
};
