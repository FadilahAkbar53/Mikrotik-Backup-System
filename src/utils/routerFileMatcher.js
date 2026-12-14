const path = require('path');

const GENERIC_WORDS = new Set(['backup', 'rsc', 'router', 'server', 'mikrotik']);

function normalizeSlug(text) {
    return String(text || '')
        .toLowerCase()
        .replace(/[_\s]+/g, '-')
        .replace(/[^\w\-]+/g, '')
        .replace(/\-\-+/g, '-')
        .replace(/^-+/, '')
        .replace(/-+$/, '');
}

function extractTokens(slug) {
    return slug.split('-').filter(t => t.length >= 3 && !GENERIC_WORDS.has(t));
}

/**
 * Determine whether a backup filename legitimately belongs to `currentRouter`,
 * or actually matches a different router in `otherRouters`.
 * Returns the matched foreign router object `{ id, name }` if mismatched, or `null` if valid.
 */
function findForeignRouterMatch(fileNameOrPath, currentRouter, otherRouters = []) {
    const baseName = path.basename(fileNameOrPath || '');
    const nameWithoutExt = path.parse(baseName).name.replace(/^\d{8}_\d{6}_/, '');
    const cleanBaseName = normalizeSlug(nameWithoutExt);
    const fileBaseSlug = cleanBaseName.replace(/-(backup|rsc)$/, '');
    const currentSlug = normalizeSlug(currentRouter?.name || '');

    const currentTokens = extractTokens(currentSlug);
    const fileTokens = extractTokens(fileBaseSlug);
    const commonWithCurrent = currentTokens.filter(t => fileTokens.includes(t));

    const belongsToCurrentRouter =
        (currentSlug.length >= 3 && cleanBaseName.includes(currentSlug)) ||
        (fileBaseSlug.length >= 3 && currentSlug.includes(fileBaseSlug)) ||
        (commonWithCurrent.length > 0 && commonWithCurrent.length >= Math.min(fileTokens.length, currentTokens.length) * 0.5);

    if (belongsToCurrentRouter) {
        return null;
    }

    let matchedOther = null;
    let highestScore = 0;
    const currentScore = commonWithCurrent.length * 10;

    for (const r of otherRouters) {
        const otherSlug = normalizeSlug(r.name || '');
        if (otherSlug.length < 3) continue;

        const otherTokens = extractTokens(otherSlug);
        const commonTokens = otherTokens.filter(t => fileTokens.includes(t));

        let score = 0;
        if (otherSlug === fileBaseSlug || cleanBaseName === `${otherSlug}-backup` || cleanBaseName === `${otherSlug}-rsc`) {
            score = 100;
        } else if (
            fileBaseSlug === otherSlug ||
            (fileBaseSlug.length >= 4 && otherSlug.length >= 4 && (fileBaseSlug.startsWith(otherSlug) || otherSlug.startsWith(fileBaseSlug)))
        ) {
            score = 70 + Math.min(otherSlug.length, fileBaseSlug.length);
        } else if (commonTokens.length > 0) {
            score = commonTokens.length * 10;
        }

        if (score >= 40 && score > highestScore && score > currentScore + 20) {
            highestScore = score;
            matchedOther = r;
        }
    }

    return matchedOther;
}

module.exports = {
    normalizeSlug,
    extractTokens,
    findForeignRouterMatch
};
