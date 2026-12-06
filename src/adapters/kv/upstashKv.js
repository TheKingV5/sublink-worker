export class UpstashKVAdapter {
    constructor({ url, token }) {
        if (!url || !token) {
            throw new Error('Upstash KV adapter requires KV_REST_API_URL and KV_REST_API_TOKEN');
        }
        this.url = url.replace(/\/$/, '');
        this.token = token;
    }

    async get(key) {
        const result = await this.execute(['GET', key]);
        return result ?? null;
    }

    async put(key, value, options = {}) {
        const command = ['SET', key, value];
        if (options.expirationTtl) {
            command.push('EX', String(Math.floor(options.expirationTtl)));
        }
        await this.execute(command);
    }

    async delete(key) {
        await this.execute(['DEL', key]);
    }

    async list(prefix = '') {
        const keys = [];
        let cursor = '0';
        do {
            const [nextCursor, batch] = await this.execute(['SCAN', cursor, 'MATCH', `${prefix}*`, 'COUNT', 100]);
            keys.push(...batch);
            cursor = nextCursor;
        } while (cursor !== '0');
        const result = [];
        for (const key of keys) {
            const ttl = await this.execute(['TTL', key]);
            result.push({
                name: key,
                // TTL <= 0 means no expiry (or already gone); only positive TTLs map to an expiration.
                expiration: ttl > 0 ? Math.floor(Date.now() / 1000) + ttl : null
            });
        }
        return result;
    }

    async execute(command) {
        const response = await fetch(this.url, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${this.token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(command)
        });

        if (!response.ok) {
            throw new Error(`Upstash request failed with status ${response.status}`);
        }

        const payload = await response.json();
        if (payload.error) {
            throw new Error(`Upstash error: ${payload.error}`);
        }
        return payload.result;
    }
}
