import { describe, expect, test } from 'bun:test';

import { createCheckpointRecorder, runCheckpointSweep } from './checkpoint';

function deps(overrides: Partial<Parameters<typeof runCheckpointSweep>[0]> = {}) {
    const calls: string[] = [];
    return {
        calls,
        deps: {
            takeDue: () => ['sbx_a'],
            retryLater: (id: string) => void calls.push(`retry:${id}`),
            snapshot: async (id: string) => {
                calls.push(`snapshot:${id}`);
                return 'snap_new';
            },
            record: async (id: string, snap: string) => {
                calls.push(`record:${id}:${snap}`);
                return { recorded: true, supersededSnapshotId: 'snap_old' };
            },
            deleteSnapshot: async (snap: string) => void calls.push(`delete:${snap}`),
            forget: (id: string) => void calls.push(`forget:${id}`),
            log: () => undefined,
            ...overrides,
        },
    };
}

describe('checkpoint sweep', () => {
    test('snapshots, records, then deletes only the superseded checkpoint', async () => {
        const { calls, deps: d } = deps();
        expect(await runCheckpointSweep(d)).toEqual([{ sandboxId: 'sbx_a', outcome: 'recorded' }]);
        expect(calls).toEqual(['snapshot:sbx_a', 'forget:sbx_a', 'record:sbx_a:snap_new', 'delete:snap_old']);
    });

    test('a failed snapshot is retried next sweep; nothing is deleted', async () => {
        const { calls, deps: d } = deps({
            snapshot: async () => {
                throw new Error('busy');
            },
        });
        expect((await runCheckpointSweep(d))[0]!.outcome).toBe('snapshot-failed');
        expect(calls).toEqual(['retry:sbx_a']);
    });

    test('if recording fails the new snapshot is kept and the old one too', async () => {
        const { calls, deps: d } = deps({
            record: async () => {
                throw new Error('convex down');
            },
        });
        expect((await runCheckpointSweep(d))[0]!.outcome).toBe('record-failed');
        expect(calls.filter((c) => c.startsWith('delete'))).toEqual([]);
    });

    test('a refused record deletes nothing', async () => {
        const { calls, deps: d } = deps({ record: async () => ({ recorded: false }) });
        expect((await runCheckpointSweep(d))[0]!.outcome).toBe('not-recorded');
        expect(calls.filter((c) => c.startsWith('delete'))).toEqual([]);
    });
});

describe('checkpoint recorder', () => {
    test('posts only ids with the server secret and reads the answer', async () => {
        const seen: Array<{ url: string; auth: string | null; body: unknown }> = [];
        const fetchImpl = (async (url: string, init: RequestInit) => {
            seen.push({ url, auth: new Headers(init.headers).get('authorization'), body: JSON.parse(String(init.body)) });
            return Response.json({ recorded: true, supersededSnapshotId: 'snap_old' });
        }) as unknown as typeof fetch;
        const record = createCheckpointRecorder({ siteUrl: 'https://x.convex.site/', secret: 's'.repeat(40), fetchImpl });
        expect(await record('sbx_a', 'snap_new')).toEqual({ recorded: true, supersededSnapshotId: 'snap_old' });
        expect(seen).toEqual([{
            url: 'https://x.convex.site/sandbox-access/v1/checkpoint',
            auth: `Bearer ${'s'.repeat(40)}`,
            body: { sandboxId: 'sbx_a', snapshotId: 'snap_new' },
        }]);
    });

    test('refuses to run unconfigured and rejects non-200 answers', async () => {
        await expect(createCheckpointRecorder({ siteUrl: undefined, secret: 'x' })('a', 'b')).rejects.toThrow('not configured');
        const fetchImpl = (async () => new Response('no', { status: 401 })) as unknown as typeof fetch;
        await expect(createCheckpointRecorder({ siteUrl: 'https://x', secret: 's'.repeat(40), fetchImpl })('a', 'b')).rejects.toThrow('401');
    });
});
