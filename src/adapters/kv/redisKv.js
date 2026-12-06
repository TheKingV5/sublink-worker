export class RedisKVAdapter {
    constructor(options = {}) {
        const { prefix, client, manageConnection = false } = options;
        if (!client) {
            throw new Error('Redis KV adapter requires an active Redis client instance');
        }
        this.prefix = prefix ? `${prefix}:` : '';
        this.client = client;
        this.manageConnection = manageConnection;
    }

    formatKey(key) {
        return `${this.prefix}${key}`;
    }

    async get(key) {
        const value = await this.client.get(this.formatKey(key));
        return value ?? null;
    }

    async put(key, value, options = {}) {
        const ttlSeconds = normalizeTtl(options.expirationTtl);
        const formattedKey = this.formatKey(key);
        if (typeof ttlSeconds === 'number') {
            await this.client.set(formattedKey, value, 'EX', ttlSeconds);
        } else {
            await this.client.set(formattedKey, value);
        }
    }

    async delete(key) {
        await this.client.del(this.formatKey(key));
    }

    async list(prefix = '') {
        const pattern = `${this.formatKey(prefix)}*`;
        const fullKeys = [];
        let cursor = '0';
        do {
            const [nextCursor, batch] = await this.client.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
            fullKeys.push(...batch);
            cursor = nextCursor;
        } while (cursor !== '0');
        const keys = [];
        for (const fullKey of fullKeys) {
            const ttl = await this.client.ttl(fullKey);
            keys.push({
                name: fullKey.slice(this.prefix.length),
                // TTL <= 0 means no expiry (or already gone); only positive TTLs map to an expiration.
                expiration: ttl > 0 ? Math.floor(Date.now() / 1000) + ttl : null
            });
        }
        return keys;
    }

    async disconnect() {
        if (this.manageConnection && this.client) {
            await this.client.quit();
        }
    }
}

function normalizeTtl(ttl) {
    if (!ttl && ttl !== 0) return null;
    const parsed = Math.floor(Number(ttl));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}
