import { generateWebPath } from '../utils.js';
import { MissingDependencyError } from './errors.js';

// Trash keys live in the same KV store; the TTL is the recycle bin's
// retention window, so expired trash disappears without a cleanup job.
// Meta keys hold a link's creation date (epoch seconds). KV list() only
// returns name/expiration, so the date has to live in its own key; links
// created before this existed simply have no meta key (createdAt null).
const TRASH_PREFIX = 'trash:';
const META_PREFIX = 'meta:';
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
        // Meta key shares the link's TTL so it never outlives the link.
        await kv.put(`${META_PREFIX}${shortCode}`, String(Math.floor(Date.now() / 1000)), putOptions);
        return shortCode;
    }

    async readCreatedAt(code) {
        const kv = this.ensureKv();
        const raw = await kv.get(`${META_PREFIX}${code}`);
        const ts = raw === null || raw === undefined ? NaN : parseInt(raw, 10);
        return Number.isFinite(ts) ? ts : null;
    }

    async resolveShortCode(code) {
        const kv = this.ensureKv();
        return kv.get(code);
    }

    async listShortLinks() {
        const kv = this.ensureKv();
        const entries = await kv.list('');
        // Trash and meta keys live in the same store; only live short links belong here.
        const codes = entries
            .filter(({ name }) => !name.startsWith(TRASH_PREFIX) && !name.startsWith(META_PREFIX))
            .map(({ name }) => name);
        return Promise.all(codes.map(async (code) => ({
            code,
            createdAt: await this.readCreatedAt(code)
        })));
    }

    async deleteShortLink(code) {
        const kv = this.ensureKv();
        await kv.delete(code);
        await kv.delete(`${META_PREFIX}${code}`);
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
        return Promise.all(entries.map(async ({ name, expiration }) => {
            const code = name.slice(TRASH_PREFIX.length);
            return {
                code,
                expiresAt: expiration,
                createdAt: await this.readCreatedAt(code)
            };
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
        await kv.delete(`${META_PREFIX}${code}`);
        return true;
    }
}
