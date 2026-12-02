import { describe, expect, test } from 'bun:test';

import { createKeepAlive, extensionNeeded, MIN_EXTEND_INTERVAL_MS, TARGET_REMAINING_MS } from './keep-alive';

const MIN = 60_000;

function fakeSandbox(createdAt: number, timeout: number) {
    const extensions: number[] = [];
    return {
        extensions,
        handle: {
            createdAt: new Date(createdAt),
            timeout,
            extendTimeout: async (ms: number) => {
                extensions.push(ms);
            },
        },
    };
}

describe('keep-alive policy', () => {
    test('tops remaining life up to the target, never beyond it', () => {
        expect(extensionNeeded(20 * MIN, 0)).toBe(0); // 20 min left > 12
        expect(extensionNeeded(10 * MIN, 0)).toBe(2 * MIN);
        expect(extensionNeeded(1 * MIN, 0)).toBe(11 * MIN);
        expect(extensionNeeded(TARGET_REMAINING_MS - 10_000, 0)).toBe(0); // too small to bother
        expect(extensionNeeded(0, 5)).toBe(0); // already stopped
    });

    test('an open editor keeps the sandbox about 12 minutes ahead', async () => {
        let now = 0;
        const keepAlive = createKeepAlive(() => now);
        const sb = fakeSandbox(0, 20 * MIN);
        // Heartbeats every 4 minutes for an hour.
        for (now = 4 * MIN; now <= 60 * MIN; now += 4 * MIN) await keepAlive('sbx', sb.handle);
        const total = 20 * MIN + sb.extensions.reduce((a, b) => a + b, 0);
        const lastBeat = 60 * MIN;
        expect(total - lastBeat).toBeGreaterThanOrEqual(TARGET_REMAINING_MS - 4 * MIN);
        expect(total - lastBeat).toBeLessThanOrEqual(TARGET_REMAINING_MS);
    });

    test('stops being extended once heartbeats stop', async () => {
        let now = 8 * MIN;
        const keepAlive = createKeepAlive(() => now);
        const sb = fakeSandbox(0, 20 * MIN);
        await keepAlive('sbx', sb.handle); // 12 min left: nothing to do
        expect(sb.extensions).toEqual([]);
    });

    test('ignores heartbeat floods and a stale cached handle', async () => {
        let now = 15 * MIN;
        const keepAlive = createKeepAlive(() => now);
        const sb = fakeSandbox(0, 20 * MIN);
        await keepAlive('sbx', sb.handle);
        expect(sb.extensions).toEqual([7 * MIN]);
        for (let i = 0; i < 50; i++) {
            now += 500;
            await keepAlive('sbx', sb.handle); // same stale handle, within a minute
        }
        expect(sb.extensions).toHaveLength(1);
        now += MIN_EXTEND_INTERVAL_MS;
        await keepAlive('sbx', sb.handle);
        // Stale handle still says 20 min, but we remember the extension.
        expect(sb.extensions.length).toBeLessThanOrEqual(2);
        expect(sb.extensions[1] ?? 0).toBeLessThan(2 * MIN);
    });
});
