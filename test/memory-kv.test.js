import { describe, expect, it, vi, afterEach } from 'vitest';
import { MemoryKVAdapter } from '../src/adapters/kv/memoryKv.js';

describe('MemoryKVAdapter', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it('keeps values with TTLs beyond the setTimeout limit', async () => {
        vi.useFakeTimers();
        const kv = new MemoryKVAdapter();
        await kv.put('k', 'v', { expirationTtl: 60 * 60 * 24 * 30 });

        // 2^31-1 ms overflow used to fire the expiration immediately
        await vi.advanceTimersByTimeAsync(60 * 1000);
        expect(await kv.get('k')).toBe('v');
    });

    it('expires values after their TTL', async () => {
        vi.useFakeTimers();
        const kv = new MemoryKVAdapter();
        await kv.put('k', 'v', { expirationTtl: 60 });

        await vi.advanceTimersByTimeAsync(61 * 1000);
        expect(await kv.get('k')).toBeNull();
    });

    it('keeps values without TTL indefinitely', async () => {
        vi.useFakeTimers();
        const kv = new MemoryKVAdapter();
        await kv.put('k', 'v');

        await vi.advanceTimersByTimeAsync(60 * 60 * 24 * 31 * 1000);
        expect(await kv.get('k')).toBe('v');
    });

    it('lists keys by prefix with expirations', async () => {
        const kv = new MemoryKVAdapter();
        await kv.put('trash:abc', 'v1', { expirationTtl: 3600 });
        await kv.put('trash:def', 'v2');
        await kv.put('live', 'v3');

        const trash = await kv.list('trash:');
        expect(trash.map((entry) => entry.name).sort()).toEqual(['trash:abc', 'trash:def']);
        const abc = trash.find((entry) => entry.name === 'trash:abc');
        expect(abc.expiration).toBeGreaterThan(Math.floor(Date.now() / 1000));
        expect(trash.find((entry) => entry.name === 'trash:def').expiration).toBeNull();

        const all = await kv.list('');
        expect(all).toHaveLength(3);
    });

    it('excludes expired keys from list', async () => {
        vi.useFakeTimers();
        const kv = new MemoryKVAdapter();
        await kv.put('trash:old', 'v', { expirationTtl: 60 });
        await kv.put('trash:new', 'v');

        await vi.advanceTimersByTimeAsync(61 * 1000);
        const trash = await kv.list('trash:');
        expect(trash.map((entry) => entry.name)).toEqual(['trash:new']);
    });
});
