import { describe, expect, test } from 'bun:test';

import { createCheckpointClient, runCheckpointSweep } from './checkpoint';

function deps(overrides: Partial<Parameters<typeof runCheckpointSweep>[0]> = {}) {
    const calls: string[] = [];
    return {
        calls,
        deps: {
            takeDue: () => ['sbx_a'],
            retryLater: (id: string) => void calls.push(`retry:${id}`),
            begin: async (id: string) => {
                calls.push(`begin:${id}`);
                return true;
            },
            setSaving: (id: string, saving: boolean) => void calls.push(`saving:${id}:${saving}`),
            snapshot: async (id: string) => {
                calls.push(`snapshot:${id}`);
                return 'snap_new';
            },
            record: async (id: string, snap: string) => {
                calls.push(`record:${id}:${snap}`);
                return { recorded: true, supersededSnapshotId: 'snap_old' };
            },
            abort: async (id: string) => void calls.push(`abort:${id}`),
            deleteSnapshot: async (snap: string) => void calls.push(`delete:${snap}`),
            forget: (id: string) => void calls.push(`forget:${id}`),
            log: () => undefined,
            ...overrides,
        },
    };
}

describe('checkpoint sweep', () => {
    test('marks the branch, blocks writes, snapshots, records, then deletes only the superseded checkpoint', async () => {
        const { calls, deps: d } = deps();
        expect(await runCheckpointSweep(d)).toEqual([{ sandboxId: 'sbx_a', outcome: 'recorded' }]);
        expect(calls).toEqual([
            'begin:sbx_a',
            'saving:sbx_a:true',
            'snapshot:sbx_a',
            'saving:sbx_a:false',
            'forget:sbx_a',
            'record:sbx_a:snap_new',
            'delete:snap_old',
        ]);
    });

    test('never snapshots a sandbox Convex does not confirm as a Weblab site', async () => {
        const { calls, deps: d } = deps({ begin: async () => false });
        expect((await runCheckpointSweep(d))[0]!.outcome).toBe('not-allowed');
        expect(calls).toEqual(['forget:sbx_a']);
    });

    test('a failed snapshot clears the mark and is retried; nothing is deleted', async () => {
        const { calls, deps: d } = deps({
            snapshot: async () => {
                throw new Error('busy');
            },
        });
        expect((await runCheckpointSweep(d))[0]!.outcome).toBe('snapshot-failed');
        expect(calls).toEqual(['begin:sbx_a', 'saving:sbx_a:true', 'saving:sbx_a:false', 'abort:sbx_a', 'retry:sbx_a']);
    });

    test('an unreachable Convex is retried before anything is snapshotted', async () => {
        const { calls, deps: d } = deps({
            begin: async () => {
                throw new Error('convex down');
            },
        });
        expect((await runCheckpointSweep(d))[0]!.outcome).toBe('begin-failed');
        expect(calls).toEqual(['retry:sbx_a']);
    });

    test('if recording fails or is refused, both snapshots are kept', async () => {
        const failing = deps({
            record: async () => {
                throw new Error('convex down');
            },
        });
        expect((await runCheckpointSweep(failing.deps))[0]!.outcome).toBe('record-failed');
        expect(failing.calls.filter((c) => c.startsWith('delete'))).toEqual([]);
        const refused = deps({ record: async () => ({ recorded: false }) });
        expect((await runCheckpointSweep(refused.deps))[0]!.outcome).toBe('not-recorded');
        expect(refused.calls.filter((c) => c.startsWith('delete'))).toEqual([]);
        expect(refused.calls).toContain('abort:sbx_a');
    });
});

describe('checkpoint client', () => {
    test('sends each phase with the server secret and reads the answers', async () => {
        const seen: Array<{ url: string; auth: string | null; body: unknown }> = [];
        const answers: Record<string, unknown> = {
            begin: { ok: true },
            record: { recorded: true, supersededSnapshotId: 'snap_old' },
            abort: { cleared: true },
        };
        const fetchImpl = (async (url: string, init: RequestInit) => {
            const body = JSON.parse(String(init.body)) as { phase: string };
            seen.push({ url, auth: new Headers(init.headers).get('authorization'), body });
            return Response.json(answers[body.phase]);
        }) as unknown as typeof fetch;
        const client = createCheckpointClient({ siteUrl: 'https://x.convex.site/', secret: 's'.repeat(40), fetchImpl });
        expect(await client.begin('sbx_a')).toBe(true);
        expect(await client.record('sbx_a', 'snap_new')).toEqual({ recorded: true, supersededSnapshotId: 'snap_old' });
        await client.abort('sbx_a');
        expect(seen.map((s) => s.body)).toEqual([
            { phase: 'begin', sandboxId: 'sbx_a' },
            { phase: 'record', sandboxId: 'sbx_a', snapshotId: 'snap_new' },
            { phase: 'abort', sandboxId: 'sbx_a' },
        ]);
        expect(new Set(seen.map((s) => s.url))).toEqual(new Set(['https://x.convex.site/sandbox-access/v1/checkpoint']));
        expect(seen.every((s) => s.auth === `Bearer ${'s'.repeat(40)}`)).toBe(true);
    });

    test('refuses to run unconfigured and rejects non-200 answers', async () => {
        await expect(createCheckpointClient({ siteUrl: undefined, secret: 'x' }).begin('a')).rejects.toThrow('not configured');
        const fetchImpl = (async () => new Response('no', { status: 401 })) as unknown as typeof fetch;
        await expect(createCheckpointClient({ siteUrl: 'https://x', secret: 's'.repeat(40), fetchImpl }).begin('a')).rejects.toThrow('401');
    });
});
