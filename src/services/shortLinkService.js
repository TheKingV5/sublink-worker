import { generateWebPath } from '../utils.js';
import { MissingDependencyError } from './errors.js';

// Trash keys live in the same KV store; the TTL is the recycle bin's
// retention window, so expired trash disappears without a cleanup job.
const TRASH_PREFIX = 'trash:';
const TRASH_TTL_SECONDS = 30 * 24 * 60 * 60;

export class ShortLinkService {
    constructor(kv, options = {}) {
        this.kv = kv;
        this.options = options;
    }

    ensureKv() {
        if (!this.kv) {
            throw new MissingDependencyError('Short link service requires a KV store');
        }
        return this.kv;
    }

    async createShortLink(queryString, providedCode) {
        const kv = this.ensureKv();
        const shortCode = providedCode || generateWebPath();
        const ttl = this.options.shortLinkTtlSeconds;
        const putOptions = ttl ? { expirationTtl: ttl } : undefined;
        await kv.put(shortCode, queryString, putOptions);
        return shortCode;
    }

    async resolveShortCode(code) {
        const kv = this.ensureKv();
        return kv.get(code);
    }

    async listShortLinks() {
        const kv = this.ensureKv();
        const entries = await kv.list('');
        // Trash keys live in the same store; only live short links belong here.
        return entries
            .filter(({ name }) => !name.startsWith(TRASH_PREFIX))
            .map(({ name }) => ({ code: name }));
    }

    async deleteShortLink(code) {
        const kv = this.ensureKv();
        await kv.delete(code);
        return true;
    }

    async trashShortLink(code) {
        const kv = this.ensureKv();
        const value = await kv.get(code);
        if (value === null || value === undefined) return false;
        await kv.put(`${TRASH_PREFIX}${code}`, value, { expirationTtl: TRASH_TTL_SECONDS });
        await kv.delete(code);
        return true;
    }

    async listTrash() {
        const kv = this.ensureKv();
        const entries = await kv.list(TRASH_PREFIX);
        return entries.map(({ name, expiration }) => ({
            code: name.slice(TRASH_PREFIX.length),
            expiresAt: expiration
        }));
    }

    async restoreShortLink(code) {
        const kv = this.ensureKv();
        const value = await kv.get(`${TRASH_PREFIX}${code}`);
        if (value === null || value === undefined) return false;
        // Restored links come back without a TTL, like freshly created ones.
        await kv.put(code, value);
        await kv.delete(`${TRASH_PREFIX}${code}`);
        return true;
    }

    async deleteFromTrash(code) {
        const kv = this.ensureKv();
        await kv.delete(`${TRASH_PREFIX}${code}`);
        return true;
    }
}
