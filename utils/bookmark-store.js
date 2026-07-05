// ─── SQLite-backed bookmark store ─────────────────────────────────────────
const fs = require('fs');
const path = require('path');
const { DEFAULT_LIBRARY_ID } = require('./family-store');

const DATA_DIR = path.join(__dirname, '..', 'data');
const SQLITE_PATH = path.join(DATA_DIR, 'bookmarks.sqlite');

let DatabaseSync = null;
try {
    ({ DatabaseSync } = require('node:sqlite'));
} catch {
    DatabaseSync = null;
}

let db = null;
let sqliteAvailable = false;

function normalizeUrlForIndex(value = '') {
    try {
        const url = new URL(value);
        url.hash = '';
        url.hostname = url.hostname.toLowerCase();
        if (url.pathname !== '/') url.pathname = url.pathname.replace(/\/+$/, '');
        return url.toString();
    } catch {
        return String(value || '').trim().toLowerCase();
    }
}

function getHostname(value = '') {
    try {
        return new URL(value).hostname.toLowerCase();
    } catch {
        return '';
    }
}

function getBookmarkTimestamp(bookmark = {}, key) {
    const value = bookmark[key];
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

function prepareBookmarkRow(bookmark = {}, position = 0) {
    const tags = Array.isArray(bookmark.tags) ? bookmark.tags : [];
    const libraryId = String(bookmark.libraryId || DEFAULT_LIBRARY_ID);
    const json = JSON.stringify({ ...bookmark, libraryId });
    return {
        id: String(bookmark.id || ''),
        libraryId,
        position,
        url: String(bookmark.url || ''),
        normalizedUrl: normalizeUrlForIndex(bookmark.url || ''),
        hostname: getHostname(bookmark.url || ''),
        title: String(bookmark.title || ''),
        description: String(bookmark.description || ''),
        category: String(bookmark.category || ''),
        tagsText: tags.join('\n'),
        status: String(bookmark.status || 'unknown'),
        fetchStatus: String(bookmark.fetchStatus || 'unknown'),
        confidence: String(bookmark.confidence || 'medium'),
        needsReview: bookmark.needsReview === true ? 1 : 0,
        aiStatus: String(bookmark.aiStatus || ''),
        createdAt: getBookmarkTimestamp(bookmark, 'createdAt'),
        updatedAt: getBookmarkTimestamp(bookmark, 'updatedAt'),
        json
    };
}

function ensureColumn(database, table, column, definition) {
    const rows = database.prepare(`PRAGMA table_info(${table})`).all();
    if (rows.some((row) => row.name === column)) return;
    database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

function initSchema(database) {
    database.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        CREATE TABLE IF NOT EXISTS bookmarks (
            id TEXT PRIMARY KEY,
            library_id TEXT NOT NULL DEFAULT '${DEFAULT_LIBRARY_ID}',
            position INTEGER NOT NULL DEFAULT 0,
            url TEXT NOT NULL,
            normalized_url TEXT,
            hostname TEXT,
            title TEXT,
            description TEXT,
            category TEXT,
            tags_text TEXT,
            status TEXT,
            fetch_status TEXT,
            confidence TEXT,
            needs_review INTEGER NOT NULL DEFAULT 0,
            ai_status TEXT,
            created_at TEXT,
            updated_at TEXT,
            json TEXT NOT NULL
        );
    `);
    ensureColumn(database, 'bookmarks', 'library_id', `TEXT NOT NULL DEFAULT '${DEFAULT_LIBRARY_ID}'`);
    database.exec(`
        UPDATE bookmarks
        SET library_id = '${DEFAULT_LIBRARY_ID}'
        WHERE library_id IS NULL OR library_id = '';
        CREATE INDEX IF NOT EXISTS idx_bookmarks_library_id ON bookmarks(library_id);
        CREATE INDEX IF NOT EXISTS idx_bookmarks_position ON bookmarks(position);
        CREATE INDEX IF NOT EXISTS idx_bookmarks_normalized_url ON bookmarks(normalized_url);
        CREATE INDEX IF NOT EXISTS idx_bookmarks_hostname ON bookmarks(hostname);
        CREATE INDEX IF NOT EXISTS idx_bookmarks_category ON bookmarks(category);
        CREATE INDEX IF NOT EXISTS idx_bookmarks_status ON bookmarks(status);
        CREATE INDEX IF NOT EXISTS idx_bookmarks_fetch_status ON bookmarks(fetch_status);
        CREATE INDEX IF NOT EXISTS idx_bookmarks_ai_status ON bookmarks(ai_status);
        CREATE INDEX IF NOT EXISTS idx_bookmarks_needs_review ON bookmarks(needs_review);
        CREATE INDEX IF NOT EXISTS idx_bookmarks_created_at ON bookmarks(created_at);
    `);
}

function getDb() {
    if (!DatabaseSync) return null;
    if (db) return db;
    fs.mkdirSync(DATA_DIR, { recursive: true });
    db = new DatabaseSync(SQLITE_PATH);
    initSchema(db);
    sqliteAvailable = true;
    return db;
}

function insertRows(database, bookmarks = []) {
    const insert = database.prepare(`
        INSERT INTO bookmarks (
            id, library_id, position, url, normalized_url, hostname, title, description, category,
            tags_text, status, fetch_status, confidence, needs_review, ai_status,
            created_at, updated_at, json
        ) VALUES (
            @id, @libraryId, @position, @url, @normalizedUrl, @hostname, @title, @description, @category,
            @tagsText, @status, @fetchStatus, @confidence, @needsReview, @aiStatus,
            @createdAt, @updatedAt, @json
        )
    `);

    bookmarks.forEach((bookmark, index) => {
        const row = prepareBookmarkRow(bookmark, index);
        if (!row.id) return;
        insert.run(row);
    });
}

function importFromJsonIfEmpty(jsonBookmarks = []) {
    const database = getDb();
    if (!database) return false;
    const count = database.prepare('SELECT COUNT(*) AS count FROM bookmarks').get().count;
    if (count > 0 || !Array.isArray(jsonBookmarks) || jsonBookmarks.length === 0) return true;

    database.exec('BEGIN IMMEDIATE');
    try {
        insertRows(database, jsonBookmarks);
        database.exec('COMMIT');
    } catch (error) {
        database.exec('ROLLBACK');
        throw error;
    }
    return true;
}

function readAllBookmarks() {
    const database = getDb();
    if (!database) return null;
    const rows = database.prepare('SELECT library_id, json FROM bookmarks ORDER BY position ASC, created_at DESC').all();
    return rows.map((row) => {
        const bookmark = JSON.parse(row.json);
        return {
            ...bookmark,
            libraryId: bookmark.libraryId || row.library_id || DEFAULT_LIBRARY_ID
        };
    });
}

function writeAllBookmarks(bookmarks = []) {
    const database = getDb();
    if (!database) return false;
    database.exec('BEGIN IMMEDIATE');
    try {
        database.exec('DELETE FROM bookmarks');
        insertRows(database, Array.isArray(bookmarks) ? bookmarks : []);
        database.exec('COMMIT');
        return true;
    } catch (error) {
        database.exec('ROLLBACK');
        throw error;
    }
}

function getBookmarkStoreStatus() {
    const database = getDb();
    if (!database) {
        return {
            enabled: false,
            path: SQLITE_PATH,
            reason: 'node:sqlite unavailable'
        };
    }
    const count = database.prepare('SELECT COUNT(*) AS count FROM bookmarks').get().count;
    return {
        enabled: sqliteAvailable,
        path: SQLITE_PATH,
        count
    };
}

module.exports = {
    SQLITE_PATH,
    getDb,
    importFromJsonIfEmpty,
    readAllBookmarks,
    writeAllBookmarks,
    getBookmarkStoreStatus
};
