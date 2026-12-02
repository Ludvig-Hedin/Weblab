import { describe, expect, test } from 'bun:test';

import {
    CHECKPOINT_LEAD_MS,
    createKeepAlive,
    extensionNeeded,
    IDLE_AFTER_MS,
    MIN_EXTEND_INTERVAL_MS,
    TARGET_REMAINING_MS,
} from './keep-alive';

const MIN = 60_000;

function fakeSandbox(createdAt: number, timeout: number, opts: { failExtend?: boolean; slow?: boolean } = {}) {
    const extensions: number[] = [];
    let release: (() => void) | null = null;
    return {
        extensions,
        release: () => release?.(),
        handle: {
            createdAt: new Date(createdAt),
            timeout,
            extendTimeout: async (ms: number) => {
                if (opts.slow) await new Promise<void>((r) => (release = r));
                if (opts.failExtend) throw new Error('sandbox is stopped');
                extensions.push(ms);
            },
        },
    };
}

describe('keep-alive policy', () => {
    test('tops remaining life up to the target, never beyond it', () => {
        expect(extensionNeeded(20 * MIN, 0)).toBe(0);
        expect(extensionNeeded(10 * MIN, 0)).toBe(2 * MIN);
        expect(extensionNeeded(1 * MIN, 0)).toBe(11 * MIN);
        expect(extensionNeeded(TARGET_REMAINING_MS - 10_000, 0)).toBe(0);
        expect(extensionNeeded(0, 5)).toBe(0);
    });

    test('an open editor keeps the sandbox about 12 minutes ahead', async () => {
        let now = 0;
        const tracker = createKeepAlive(() => now);
        const sb = fakeSandbox(0, 20 * MIN);
        for (now = 4 * MIN; now <= 60 * MIN; now += 4 * MIN) await tracker.beat('sbx', sb.handle);
        const total = 20 * MIN + sb.extensions.reduce((a, b) => a + b, 0);
        expect(total - 60 * MIN).toBeGreaterThanOrEqual(TARGET_REMAINING_MS - 4 * MIN);
        expect(total - 60 * MIN).toBeLessThanOrEqual(TARGET_REMAINING_MS);
    });

    test('concurrent beats share one extension (no burst amplification)', async () => {
        const now = 19 * MIN;
        const tracker = createKeepAlive(() => now);
        const sb = fakeSandbox(0, 20 * MIN, { slow: true });
        const beats = Array.from({ length: 50 }, () => tracker.beat('sbx', sb.handle));
        sb.release();
        const results = await Promise.all(beats);
        expect(sb.extensions).toEqual([11 * MIN]);
        expect(new Set(results)).toEqual(new Set([11 * MIN]));
    });

    test('floods within a minute and stale handles never extend twice', async () => {
        let now = 15 * MIN;
        const tracker = createKeepAlive(() => now);
        const sb = fakeSandbox(0, 20 * MIN);
        await tracker.beat('sbx', sb.handle);
        for (let i = 0; i < 50; i++) {
            now += 500;
            await tracker.beat('sbx', sb.handle);
        }
        expect(sb.extensions).toEqual([7 * MIN]);
        now += MIN_EXTEND_INTERVAL_MS;
        await tracker.beat('sbx', sb.handle);
        expect(sb.extensions.length).toBe(2);
        expect(sb.extensions[1]!).toBeLessThan(2 * MIN);
    });

    test('a refused extension is not retried within the minute', async () => {
        let now = 19 * MIN;
        const tracker = createKeepAlive(() => now);
        const sb = fakeSandbox(0, 20 * MIN, { failExtend: true });
        expect(await tracker.beat('sbx', sb.handle)).toBe(0);
        let calls = 0;
        const counting = { ...sb.handle, extendTimeout: async () => void calls++ };
        now += 1000;
        await tracker.beat('sbx', counting);
        expect(calls).toBe(0);
    });
});

describe('checkpoint before a sandbox lapses', () => {
    test('an idle sandbox with unsaved work is due shortly before its end', () => {
        let now = 0;
        const tracker = createKeepAlive(() => now);
        const sb = fakeSandbox(0, 20 * MIN);
        tracker.noteWrite('sbx', sb.handle);
        now = 20 * MIN - CHECKPOINT_LEAD_MS - 1000;
        expect(tracker.takeDueCheckpoints()).toEqual([]);
        now = 20 * MIN - CHECKPOINT_LEAD_MS + 1000;
        expect(tracker.takeDueCheckpoints()).toEqual(['sbx']);
        expect(tracker.takeDueCheckpoints()).toEqual([]); // taken once
    });

    test('an open editor is not checkpointed; a view-only sandbox never is', async () => {
        let now = 0;
        const tracker = createKeepAlive(() => now);
        const sb = fakeSandbox(0, 20 * MIN);
        tracker.noteWrite('open', sb.handle);
        tracker.noteWrite('quiet', sb.handle);
        now = 18 * MIN;
        await tracker.beat('open', sb.handle); // extended to ~30 min
        const viewOnly = fakeSandbox(0, 20 * MIN);
        await tracker.beat('view', viewOnly.handle);
        now = 18 * MIN + 30_000;
        // Only the dirty, idle one is saved; the open one was extended and the
        // view-only one has nothing new to keep.
        expect(tracker.takeDueCheckpoints()).toEqual(['quiet']);
    });

    test('a sandbox Vercel will not extend is saved even while open', async () => {
        let now = 0;
        const tracker = createKeepAlive(() => now);
        const sb = fakeSandbox(0, 20 * MIN, { failExtend: true });
        tracker.noteWrite('sbx', sb.handle);
        now = 17 * MIN + 30_000;
        await tracker.beat('sbx', sb.handle); // refused: at max length
        expect(tracker.takeDueCheckpoints()).toEqual(['sbx']);
    });

    test('a failed checkpoint goes back for another try while time is left', () => {
        let now = 0;
        const tracker = createKeepAlive(() => now);
        const sb = fakeSandbox(0, 20 * MIN);
        tracker.noteWrite('sbx', sb.handle);
        now = 20 * MIN - 2 * MIN; // idle since IDLE_AFTER_MS ago and close to the end
        expect(now).toBeGreaterThan(IDLE_AFTER_MS);
        expect(tracker.takeDueCheckpoints()).toEqual(['sbx']);
        tracker.restore('sbx');
        now += 1000;
        expect(tracker.takeDueCheckpoints()).toEqual(['sbx']);
    });
});

describe('after a sandbox server restart', () => {
    test('a sandbox older than the process is treated as holding unsaved work', async () => {
        let now = 30 * MIN; // process starts at 30 min
        const tracker = createKeepAlive(() => now);
        const older = fakeSandbox(20 * MIN, 20 * MIN); // created before the restart
        const newer = fakeSandbox(31 * MIN, 20 * MIN);
        now = 31 * MIN;
        await tracker.beat('older', older.handle);
        await tracker.beat('newer', newer.handle);
        now = 41 * MIN; // both idle for 10 min; older (extended to 43) is near its end
        expect(tracker.takeDueCheckpoints()).toEqual(['older']);
    });

    test('running sandboxes seeded at startup are saved before they lapse', () => {
        let now = 0;
        const tracker = createKeepAlive(() => now);
        tracker.seed('sbx', { createdAt: new Date(0), timeout: 20 * MIN });
        now = 18 * MIN;
        expect(tracker.takeDueCheckpoints()).toEqual(['sbx']);
    });

    test('writes are refused only while a sandbox is being saved', () => {
        const tracker = createKeepAlive(() => 0);
        expect(tracker.isSaving('sbx')).toBe(false);
        tracker.setSaving('sbx', true);
        expect(tracker.isSaving('sbx')).toBe(true);
        tracker.forget('sbx');
        expect(tracker.isSaving('sbx')).toBe(false);
    });
});
