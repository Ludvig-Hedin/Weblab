import { describe, expect, test } from 'bun:test';

import { DEFAULT_TIMEOUT_MS, DEFAULT_VCPUS, timeoutMsFrom, vcpuCountFrom } from './limits';
import { stopLateSandbox, withTimeout } from './sdk-timeout';

describe('cloud sandbox limits', () => {
    test('default to 2 vCPUs and 20 minutes', () => {
        expect(DEFAULT_VCPUS).toBe(2);
        expect(DEFAULT_TIMEOUT_MS).toBe(20 * 60 * 1000);
        expect(vcpuCountFrom(undefined)).toBe(2);
        expect(timeoutMsFrom(undefined, undefined)).toBe(20 * 60 * 1000);
    });

    test('accept valid overrides and ignore typos', () => {
        expect(vcpuCountFrom('4')).toBe(4);
        expect(vcpuCountFrom('1')).toBe(1);
        for (const raw of ['', ' ', '0', '9', 'abc', '-2']) expect(vcpuCountFrom(raw)).toBe(2);
        expect(vcpuCountFrom('2.9')).toBe(2);
        expect(timeoutMsFrom(undefined, '600000')).toBe(600_000);
        expect(timeoutMsFrom(300_000, '600000')).toBe(300_000);
        for (const raw of ['', '0', '-5', 'x']) expect(timeoutMsFrom(undefined, raw)).toBe(DEFAULT_TIMEOUT_MS);
        expect(timeoutMsFrom(-1, undefined)).toBe(DEFAULT_TIMEOUT_MS);
        expect(timeoutMsFrom(Number.NaN, undefined)).toBe(DEFAULT_TIMEOUT_MS);
    });
});

describe('withTimeout', () => {
    test('passes a fast result through and never stops it', async () => {
        const stopped: string[] = [];
        const value = await withTimeout(Promise.resolve('vm'), 50, 'create', (v) => stopped.push(v));
        expect(value).toBe('vm');
        await new Promise((r) => setTimeout(r, 10));
        expect(stopped).toEqual([]);
    });

    test('rejects on timeout and stops a result that arrives late', async () => {
        const stopped: string[] = [];
        let resolve!: (v: string) => void;
        const slow = new Promise<string>((r) => (resolve = r));
        await expect(withTimeout(slow, 20, 'Sandbox.create', (v) => stopped.push(v))).rejects.toThrow('timed out');
        resolve('late-vm');
        await new Promise((r) => setTimeout(r, 10));
        expect(stopped).toEqual(['late-vm']);
    });

    test('a late failure and a failing cleanup are both contained', async () => {
        const errors: unknown[] = [];
        let reject!: (e: Error) => void;
        const slow = new Promise<string>((_, r) => (reject = r));
        await expect(withTimeout(slow, 10, 'get', () => undefined)).rejects.toThrow('timed out');
        reject(new Error('late failure'));
        let resolve!: (v: string) => void;
        const slow2 = new Promise<string>((r) => (resolve = r));
        await expect(
            withTimeout(slow2, 10, 'create', () => {
                throw new Error('stop failed');
            }, (e) => errors.push(e)),
        ).rejects.toThrow('timed out');
        resolve('vm');
        await new Promise((r) => setTimeout(r, 10));
        expect(errors).toHaveLength(1);
    });

    test('stopLateSandbox stops without waiting', async () => {
        const calls: unknown[] = [];
        await stopLateSandbox({ stop: async (opts) => { calls.push(opts); } });
        expect(calls).toEqual([{ blocking: false }]);
    });
});
