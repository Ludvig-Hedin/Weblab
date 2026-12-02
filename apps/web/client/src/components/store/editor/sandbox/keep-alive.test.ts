import { afterEach, describe, expect, test } from 'bun:test';

import { IDLE_AFTER_MS, shouldSendHeartbeat, startSandboxKeepAlive } from './keep-alive';

describe('editor heartbeat policy', () => {
    test('beats only while the tab is visible and was used recently', () => {
        expect(shouldSendHeartbeat({ visible: true, now: 1000, lastActiveAt: 0 })).toBe(true);
        expect(shouldSendHeartbeat({ visible: false, now: 1000, lastActiveAt: 0 })).toBe(false);
        expect(shouldSendHeartbeat({ visible: true, now: IDLE_AFTER_MS, lastActiveAt: 0 })).toBe(false);
        expect(shouldSendHeartbeat({ visible: true, now: IDLE_AFTER_MS - 1, lastActiveAt: 0 })).toBe(true);
    });
});

describe('startSandboxKeepAlive', () => {
    const g = globalThis as unknown as { window?: unknown; document?: unknown };
    const saved = { window: g.window, document: g.document };
    afterEach(() => {
        g.window = saved.window;
        g.document = saved.document;
    });

    test('is a no-op outside the browser', () => {
        g.window = undefined;
        g.document = undefined;
        const stop = startSandboxKeepAlive(async () => undefined);
        expect(typeof stop).toBe('function');
        stop();
    });

    test('sends on the interval while active, stops when idle, hidden or stopped', () => {
        let now = 0;
        let tick: (() => void) | null = null;
        const listeners = new Map<string, () => void>();
        const doc = {
            visibilityState: 'visible',
            activeElement: null as null | { tagName: string },
            addEventListener: (e: string, f: () => void) => listeners.set(`doc:${e}`, f),
            removeEventListener: (e: string) => listeners.delete(`doc:${e}`),
        };
        g.document = doc;
        g.window = {
            addEventListener: (e: string, f: () => void) => listeners.set(e, f),
            removeEventListener: (e: string) => listeners.delete(e),
            setInterval: (f: () => void) => {
                tick = f;
                return 1;
            },
            clearInterval: () => {
                tick = null;
            },
        };
        let sent = 0;
        const stop = startSandboxKeepAlive(async () => void sent++, { now: () => now, idleMs: 10_000 });
        expect(sent).toBe(1); // beats at once on open
        sent = 0;
        now = 5_000;
        tick!();
        expect(sent).toBe(1);
        now = 20_000; // idle for 20 s > 10 s
        tick!();
        expect(sent).toBe(1);
        listeners.get('pointerdown')!();
        tick!();
        expect(sent).toBe(2);
        doc.visibilityState = 'hidden';
        tick!();
        expect(sent).toBe(2);
        doc.visibilityState = 'visible';
        listeners.get('doc:visibilitychange')!(); // coming back beats at once
        expect(sent).toBe(3);
        now = 60_000; // idle for a long time, but working inside the preview
        doc.activeElement = { tagName: 'IFRAME' };
        tick!();
        expect(sent).toBe(4);
        stop();
        expect(tick).toBeNull();
        expect(listeners.size).toBe(0);
    });
});
