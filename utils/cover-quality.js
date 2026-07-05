// ─── 封面缩略图路径工具 ─────────────────────────────────────────

function getCoverThumbPath(coverUrl) {
    const value = String(coverUrl || '').trim();
    if (!value || !value.startsWith('/covers/')) return '';
    return value.replace(/\.webp$/i, '.thumb.webp');
}

function assessCoverQuality() {
    return {
        coverQuality: 'ok',
        coverQualityReason: ''
    };
}

module.exports = {
    assessCoverQuality,
    getCoverThumbPath
};
