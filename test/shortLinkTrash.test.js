import { describe, it, expect } from 'vitest';
import { createApp } from '../src/app/createApp.jsx';
import { MemoryKVAdapter } from '../src/adapters/kv/memoryKv.js';

const PASSWORD = 'test-trash-password';
const TRASH_TTL_SECONDS = 30 * 24 * 60 * 60;

const createTestApp = (overrides = {}) => {
    const runtime = {
        kv: overrides.kv ?? new MemoryKVAdapter(),
        assetFetcher: null,
        logger: console,
        config: {
            configTtlSeconds: 60,
            shortLinkTtlSeconds: null,
            ...(overrides.config || {}),
            trashPassword: overrides.trashPassword !== undefined ? overrides.trashPassword : PASSWORD
        }
    };
    return createApp(runtime);
};

const authHeaders = { 'X-Trash-Password': PASSWORD };

async function createShortLink(app, code) {
    const res = await app.request('http://localhost/shorten-v2', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'http://localhost/clash?config=https%3A%2F%2Fexample.com%2Fsub', shortCode: code })
    });
    expect(res.status).toBe(200);
    return await res.text();
}

async function trashList(app, headers = authHeaders) {
    const res = await app.request('http://localhost/shorten-v2/trash', { headers });
    expect(res.status).toBe(200);
    return await res.json();
}

async function activeList(app, headers = authHeaders) {
    const res = await app.request('http://localhost/shorten-v2/list', { headers });
    expect(res.status).toBe(200);
    return await res.json();
}

describe('short link trash', () => {
    it('moves a deleted short link to trash with a 30-day expiry', async () => {
        const app = createTestApp();
        await createShortLink(app, 'abc1234');

        const res = await app.request('http://localhost/shorten-v2/abc1234', {
            method: 'DELETE',
            headers: authHeaders
        });
        expect(res.status).toBe(200);

        // Original link no longer resolves.
        expect((await app.request('http://localhost/c/abc1234')).status).toBe(404);

        const trash = await trashList(app);
        expect(trash).toHaveLength(1);
        expect(trash[0].code).toBe('abc1234');
        const now = Math.floor(Date.now() / 1000);
        expect(trash[0].expiresAt).toBeGreaterThan(now);
        expect(trash[0].expiresAt).toBeLessThanOrEqual(now + TRASH_TTL_SECONDS);
        expect(trash[0].expiresAt).toBeGreaterThanOrEqual(now + TRASH_TTL_SECONDS - 5);
    });

    it('restores a trashed short link within 30 days', async () => {
        const app = createTestApp();
        await createShortLink(app, 'abc1234');
        await app.request('http://localhost/shorten-v2/abc1234', { method: 'DELETE', headers: authHeaders });

        const res = await app.request('http://localhost/shorten-v2/abc1234/restore', {
            method: 'POST',
            headers: authHeaders
        });
        expect(res.status).toBe(200);

        // Link resolves again and is out of the trash.
        expect((await app.request('http://localhost/c/abc1234')).status).toBe(302);
        expect(await trashList(app)).toHaveLength(0);
        expect((await activeList(app)).map((item) => item.code)).toContain('abc1234');
    });

    it('lists trashed short links', async () => {
        const app = createTestApp();
        await createShortLink(app, 'aaa1111');
        await createShortLink(app, 'bbb2222');
        await app.request('http://localhost/shorten-v2/aaa1111', { method: 'DELETE', headers: authHeaders });
        await app.request('http://localhost/shorten-v2/bbb2222', { method: 'DELETE', headers: authHeaders });

        const trash = await trashList(app);
        expect(trash.map((item) => item.code).sort()).toEqual(['aaa1111', 'bbb2222']);
    });

    it('permanently deletes a short link from trash', async () => {
        const app = createTestApp();
        await createShortLink(app, 'abc1234');
        await app.request('http://localhost/shorten-v2/abc1234', { method: 'DELETE', headers: authHeaders });

        const res = await app.request('http://localhost/shorten-v2/trash/abc1234', {
            method: 'DELETE',
            headers: authHeaders
        });
        expect(res.status).toBe(200);
        expect(await trashList(app)).toHaveLength(0);

        // Gone for good: restore no longer works.
        const restore = await app.request('http://localhost/shorten-v2/abc1234/restore', {
            method: 'POST',
            headers: authHeaders
        });
        expect(restore.status).toBe(404);
    });

    it('returns 404 when trashing or restoring a missing short link', async () => {
        const app = createTestApp();

        const trashRes = await app.request('http://localhost/shorten-v2/nope123', {
            method: 'DELETE',
            headers: authHeaders
        });
        expect(trashRes.status).toBe(404);
        expect(await trashRes.text()).toBe('Short URL not found');

        const restoreRes = await app.request('http://localhost/shorten-v2/nope123/restore', {
            method: 'POST',
            headers: authHeaders
        });
        expect(restoreRes.status).toBe(404);
        expect(await restoreRes.text()).toBe('Short URL not found');
    });

    it('lists active short links without trash keys', async () => {
        const app = createTestApp();
        await createShortLink(app, 'aaa1111');
        await createShortLink(app, 'bbb2222');

        expect((await activeList(app)).map((item) => item.code).sort()).toEqual(['aaa1111', 'bbb2222']);

        await app.request('http://localhost/shorten-v2/aaa1111', { method: 'DELETE', headers: authHeaders });
        expect((await activeList(app)).map((item) => item.code)).toEqual(['bbb2222']);
        expect((await trashList(app)).map((item) => item.code)).toEqual(['aaa1111']);
    });

    it('permanently deletes an active short link without trashing it', async () => {
        const app = createTestApp();
        await createShortLink(app, 'abc1234');

        const res = await app.request('http://localhost/shorten-v2/abc1234/permanent', {
            method: 'DELETE',
            headers: authHeaders
        });
        expect(res.status).toBe(200);
        expect((await app.request('http://localhost/c/abc1234')).status).toBe(404);
        expect(await activeList(app)).toHaveLength(0);
        expect(await trashList(app)).toHaveLength(0);
    });

    it('rejects trash endpoints when no password is configured', async () => {
        const app = createTestApp({ trashPassword: null });

        for (const [path, init] of [
            ['http://localhost/shorten-v2/trash', {}],
            ['http://localhost/shorten-v2/list', {}],
            ['http://localhost/shorten-v2/abc1234', { method: 'DELETE' }],
            ['http://localhost/shorten-v2/abc1234/restore', { method: 'POST' }],
            ['http://localhost/shorten-v2/trash/abc1234', { method: 'DELETE' }],
            ['http://localhost/shorten-v2/abc1234/permanent', { method: 'DELETE' }]
        ]) {
            const res = await app.request(path, init);
            expect(res.status).toBe(401);
            expect(await res.text()).toBe('Trash password is not configured');
        }
    });

    it('rejects wrong or missing passwords', async () => {
        const app = createTestApp();
        await createShortLink(app, 'abc1234');

        const noPassword = await app.request('http://localhost/shorten-v2/trash');
        expect(noPassword.status).toBe(401);

        const wrongPassword = await app.request('http://localhost/shorten-v2/trash', {
            headers: { 'X-Trash-Password': 'wrong' }
        });
        expect(wrongPassword.status).toBe(401);

        const wrongDelete = await app.request('http://localhost/shorten-v2/abc1234', {
            method: 'DELETE',
            headers: { 'X-Trash-Password': 'wrong' }
        });
        expect(wrongDelete.status).toBe(401);
        // Nothing was trashed by the rejected request.
        expect((await app.request('http://localhost/c/abc1234')).status).toBe(302);
    });

    it('renders the management panel with a password prompt on the home page', async () => {
        const app = createTestApp();
        const res = await app.request('http://localhost/');
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).toContain('管理短链');
        expect(html).toContain('现有转换');
        expect(html).toContain('回收站');
        expect(html).toContain('trashPassword');
        expect(html).toContain('loadActiveLinks');
        expect(html).toContain('restoreTrashItem');
    });

    it('records a creation date for new short links and keeps it through trash/restore', async () => {
        const kv = new MemoryKVAdapter();
        const app = createTestApp({ kv });
        const before = Math.floor(Date.now() / 1000);
        await createShortLink(app, 'abc1234');
        const after = Math.floor(Date.now() / 1000);

        const listed = await activeList(app);
        expect(listed).toHaveLength(1);
        expect(listed[0].code).toBe('abc1234');
        expect(listed[0].createdAt).toBeGreaterThanOrEqual(before);
        expect(listed[0].createdAt).toBeLessThanOrEqual(after);

        // Trash keeps the creation date, and restore brings it back.
        await app.request('http://localhost/shorten-v2/abc1234', { method: 'DELETE', headers: authHeaders });
        const trashed = await trashList(app);
        expect(trashed[0].createdAt).toBe(listed[0].createdAt);
        await app.request('http://localhost/shorten-v2/abc1234/restore', { method: 'POST', headers: authHeaders });
        expect((await activeList(app))[0].createdAt).toBe(listed[0].createdAt);

        // Permanent delete also drops the meta key.
        await app.request('http://localhost/shorten-v2/abc1234/permanent', { method: 'DELETE', headers: authHeaders });
        expect(await kv.get('meta:abc1234')).toBeNull();
    });

    it('lists null creation dates for links created before this existed', async () => {
        const kv = new MemoryKVAdapter();
        const app = createTestApp({ kv });
        // Direct KV write, no meta key — like a pre-existing short link.
        await kv.put('oldlink', 'http://localhost/clash?config=https%3A%2F%2Fexample.com%2Fsub');

        const listed = await activeList(app);
        expect(listed).toHaveLength(1);
        expect(listed[0].code).toBe('oldlink');
        expect(listed[0].createdAt).toBeNull();
    });

    it('accepts the password from the query parameter or request body', async () => {
        const app = createTestApp();
        await createShortLink(app, 'abc1234');

        const viaQuery = await app.request(`http://localhost/shorten-v2/trash?password=${PASSWORD}`);
        expect(viaQuery.status).toBe(200);

        const viaBody = await app.request('http://localhost/shorten-v2/abc1234/restore', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: PASSWORD })
        });
        // Nothing in trash yet, so restore is a 404 — but auth passed.
        expect(viaBody.status).toBe(404);
        expect(await viaBody.text()).toBe('Short URL not found');
    });
});
