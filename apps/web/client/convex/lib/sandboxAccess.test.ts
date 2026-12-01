import { afterEach, describe, expect, it } from 'bun:test';

import type { Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { _authorize } from '../sandboxAccess';
import {
    isPlausibleSandboxId,
    readSandboxAccessRequest,
    sandboxAccessAllowed,
    sandboxServerSecretMatches,
} from './sandboxAccess';

type Row = Record<string, unknown> & { _id: string };

const workspaceId = 'workspaces:one' as Id<'workspaces'>;
const otherWorkspaceId = 'workspaces:two' as Id<'workspaces'>;
const projectId = 'projects:one' as Id<'projects'>;
const SANDBOX = 'sbx_owned123';
const VERCEL = { cloud: { provider: 'vercel_sandbox', port: 3000 } };

// Registered handler + the real permissions matrix over an in-memory
// database (no Convex runtime, validators or rollback).
function fixture(accessMode: 'workspace' | 'restricted' = 'workspace') {
    const tables = new Map<string, Map<string, Row>>();
    const table = (name: string) => {
        let rows = tables.get(name);
        if (!rows) tables.set(name, (rows = new Map()));
        return rows;
    };
    const put = (name: string, id: string, values: Record<string, unknown>) =>
        table(name).set(id, { _id: id, _creationTime: 1, ...values });
    const get = (id: string) => table(id.split(':')[0]!).get(id) ?? null;

    put('workspaces', workspaceId, { createdByUserId: 'users:owner' });
    put('workspaces', otherWorkspaceId, { createdByUserId: 'users:stranger' });
    put('projects', projectId, { workspaceId, accessMode });
    put('projects', 'projects:other', { workspaceId: otherWorkspaceId, accessMode: 'workspace' });
    put('branches', 'branches:one', { projectId, sandboxId: SANDBOX, runtimeType: 'cloud', runtimeMetadata: VERCEL });
    put('branches', 'branches:other', { projectId: 'projects:other', sandboxId: 'sbx_foreign9', runtimeType: 'cloud', runtimeMetadata: VERCEL });

    const workspaceRoles: Record<string, string> = {
        owner: 'owner',
        admin: 'admin',
        member: 'member',
        wsviewer: 'viewer',
        editor: 'member',
        reviewer: 'member',
        projviewer: 'member',
        manager: 'member',
    };
    const projectRoles: Record<string, string> = {
        editor: 'editor',
        reviewer: 'reviewer',
        projviewer: 'viewer',
        manager: 'manager',
    };
    for (const name of [...Object.keys(workspaceRoles), 'outsider', 'stranger']) {
        put('users', `users:${name}`, { clerkUserId: `user_${name}`, email: `${name}@example.com` });
        const ws = workspaceRoles[name];
        if (ws) put('workspaceMembers', `workspaceMembers:${name}`, { workspaceId, userId: `users:${name}`, role: ws });
        const pr = projectRoles[name];
        if (pr) put('projectMembers', `projectMembers:${name}`, { projectId, userId: `users:${name}`, role: pr });
    }
    put('workspaceMembers', 'workspaceMembers:stranger', {
        workspaceId: otherWorkspaceId,
        userId: 'users:stranger',
        role: 'owner',
    });

    const ctx = {
        auth: { getUserIdentity: async () => null },
        db: {
            get: async (id: string) => get(id),
            query: (name: string) => {
                const constraints: Array<[string, unknown]> = [];
                const index = {
                    eq: (key: string, value: unknown) => {
                        constraints.push([key, value]);
                        return index;
                    },
                };
                const rows = () =>
                    [...table(name).values()].filter((row) => constraints.every(([k, v]) => row[k] === v));
                const q = {
                    withIndex: (_name: string, build: (b: typeof index) => unknown) => {
                        build(index);
                        return q;
                    },
                    collect: async () => rows(),
                    take: async (n: number) => rows().slice(0, n),
                    first: async () => rows()[0] ?? null,
                    unique: async () => {
                        const found = rows();
                        if (found.length > 1) throw new Error('Nonunique row');
                        return found[0] ?? null;
                    },
                };
                return q;
            },
        },
    } as unknown as QueryCtx;

    const authorize = (who: string, access: 'read' | 'write', sandboxId = SANDBOX) =>
        (_authorize as unknown as { _handler: (c: QueryCtx, a: unknown) => Promise<{ allowed: boolean }> })
            ._handler(ctx, { clerkUserId: `user_${who}`, sandboxId, access })
            .then((r) => r.allowed);
    return { authorize, put, get };
}

const oldAllowlist = process.env.WEBLAB_SIGN_IN_ALLOWLIST;
afterEach(() => {
    if (oldAllowlist === undefined) delete process.env.WEBLAB_SIGN_IN_ALLOWLIST;
    else process.env.WEBLAB_SIGN_IN_ALLOWLIST = oldAllowlist;
});

describe('sandbox access by role (workspace-open project)', () => {
    it('lets the owner and an admin read and save', async () => {
        const f = fixture();
        for (const who of ['owner', 'admin']) {
            expect(await f.authorize(who, 'read')).toBe(true);
            expect(await f.authorize(who, 'write')).toBe(true);
        }
    });

    it('lets project managers and editors in the workspace save', async () => {
        const f = fixture();
        for (const who of ['manager', 'editor']) {
            expect(await f.authorize(who, 'read')).toBe(true);
            expect(await f.authorize(who, 'write')).toBe(true);
        }
    });

    it('lets reviewers, viewers and plain members open but not save', async () => {
        const f = fixture();
        for (const who of ['reviewer', 'projviewer', 'member', 'wsviewer']) {
            expect(await f.authorize(who, 'read')).toBe(true);
            expect(await f.authorize(who, 'write')).toBe(false);
        }
    });

    it('refuses someone outside the workspace, and the owner of another workspace', async () => {
        const f = fixture();
        for (const who of ['outsider', 'stranger']) {
            expect(await f.authorize(who, 'read')).toBe(false);
            expect(await f.authorize(who, 'write')).toBe(false);
        }
    });

    it('refuses an unknown Clerk user (signed out or never signed in)', async () => {
        const f = fixture();
        expect(await f.authorize('nobody', 'read')).toBe(false);
        const handler = (_authorize as unknown as { _handler: (c: unknown, a: unknown) => Promise<{ allowed: boolean }> })._handler;
        expect((await handler({ db: { query: () => { throw new Error('should not query'); } } }, {
            clerkUserId: '',
            sandboxId: SANDBOX,
            access: 'read',
        })).allowed).toBe(false);
    });
});

describe('restricted project', () => {
    it('keeps plain workspace members out but lets project roles and owner/admin in', async () => {
        const f = fixture('restricted');
        expect(await f.authorize('member', 'read')).toBe(false);
        expect(await f.authorize('wsviewer', 'read')).toBe(false);
        expect(await f.authorize('editor', 'write')).toBe(true);
        expect(await f.authorize('projviewer', 'read')).toBe(true);
        expect(await f.authorize('projviewer', 'write')).toBe(false);
        expect(await f.authorize('owner', 'write')).toBe(true);
    });
});

describe('forged and odd sandbox ids', () => {
    it('answers an unknown id exactly like another workspace\'s sandbox', async () => {
        const f = fixture();
        expect(await f.authorize('owner', 'read', 'sbx_doesnotexist')).toBe(false);
        expect(await f.authorize('owner', 'read', 'sbx_foreign9')).toBe(false);
        expect(await f.authorize('stranger', 'read', 'sbx_foreign9')).toBe(true);
    });

    it('refuses ids that are not plausible sandbox ids without querying', async () => {
        const f = fixture();
        for (const id of ['', '../etc', 'a b', 'x'.repeat(200), 'sbx_owned123;rm']) {
            expect(await f.authorize('owner', 'write', id)).toBe(false);
        }
    });

    it('refuses a sandbox claimed by two branches', async () => {
        const f = fixture();
        f.put('branches', 'branches:dupe', { projectId: 'projects:other', sandboxId: SANDBOX, runtimeType: 'cloud', runtimeMetadata: VERCEL });
        expect(await f.authorize('owner', 'write')).toBe(false);
    });

    it('refuses a local branch id', async () => {
        const f = fixture();
        f.put('branches', 'branches:local', { projectId, sandboxId: 'local_abc', runtimeType: 'local' });
        expect(await f.authorize('owner', 'read', 'local_abc')).toBe(false);
    });

    it('never opens a cloud-editor sandbox, even to its owner', async () => {
        const f = fixture();
        f.put('cloudEditorStates', 'cloudEditorStates:one', { projectId, branchId: 'branches:one', version: 1 });
        expect(await f.authorize('owner', 'read')).toBe(false);
        expect(await f.authorize('owner', 'write')).toBe(false);
    });

    it('refuses a branch whose stored runtime is not a plain Vercel sandbox', async () => {
        const f = fixture();
        f.put('branches', 'branches:imported', {
            projectId, sandboxId: 'sbx_imported1', runtimeType: 'cloud',
            runtimeMetadata: { cloud: { provider: 'vercel_sandbox', sourceVersion: 3 } },
        });
        f.put('branches', 'branches:legacy', {
            projectId, sandboxId: 'sbx_legacy1', runtimeType: 'cloud',
            runtimeMetadata: { cloud: { provider: 'code_sandbox' } },
        });
        f.put('branches', 'branches:bare', { projectId, sandboxId: 'sbx_bare1', runtimeType: 'cloud', runtimeMetadata: {} });
        for (const id of ['sbx_imported1', 'sbx_legacy1', 'sbx_bare1']) {
            expect(await f.authorize('owner', 'read', id)).toBe(false);
        }
    });

    it('refuses a deleted project', async () => {
        const f = fixture();
        f.put('branches', 'branches:orphan', { projectId: 'projects:gone', sandboxId: 'sbx_orphan', runtimeType: 'cloud', runtimeMetadata: VERCEL });
        expect(await f.authorize('owner', 'read', 'sbx_orphan')).toBe(false);
    });

    it('refuses a user outside the sign-in allowlist when one is set', async () => {
        const f = fixture();
        process.env.WEBLAB_SIGN_IN_ALLOWLIST = 'someone-else@example.com';
        expect(await f.authorize('owner', 'write')).toBe(false);
    });
});

describe('pure helpers', () => {
    it('maps read to project.view and write to project.update', () => {
        const claims = [{ runtimeType: 'cloud', runtimeMetadata: VERCEL }];
        expect(sandboxAccessAllowed({ claims, capabilities: ['project.view'], access: 'read' })).toBe(true);
        expect(sandboxAccessAllowed({ claims, capabilities: ['project.view'], access: 'write' })).toBe(false);
        expect(sandboxAccessAllowed({ claims, capabilities: ['project.update'], access: 'write' })).toBe(true);
        expect(sandboxAccessAllowed({ claims: [], capabilities: ['project.update'], access: 'read' })).toBe(false);
    });

    it('accepts Vercel-style ids only', () => {
        expect(isPlausibleSandboxId('sbx_AbC-123')).toBe(true);
        expect(isPlausibleSandboxId('a/b')).toBe(false);
    });

    it('reads only well-formed request bodies', () => {
        expect(readSandboxAccessRequest({ clerkUserId: 'user_1', sandboxId: 'sbx_1', access: 'write' })).toEqual({
            clerkUserId: 'user_1',
            sandboxId: 'sbx_1',
            access: 'write',
        });
        expect(readSandboxAccessRequest({ clerkUserId: 'user_1', sandboxId: 'sbx_1', access: 'admin' })).toBeNull();
        expect(readSandboxAccessRequest({ clerkUserId: '', sandboxId: 'sbx_1', access: 'read' })).toBeNull();
        expect(readSandboxAccessRequest(null)).toBeNull();
        expect(readSandboxAccessRequest('x')).toBeNull();
    });

    it('checks the server secret in constant time and never treats a missing secret as open', () => {
        const secret = 's'.repeat(48);
        expect(sandboxServerSecretMatches(`Bearer ${secret}`, secret)).toBe(true);
        expect(sandboxServerSecretMatches(`Bearer ${secret}x`, secret)).toBe(false);
        expect(sandboxServerSecretMatches(null, secret)).toBe(false);
        expect(sandboxServerSecretMatches('Bearer ', '')).toBe(false);
        expect(sandboxServerSecretMatches('Bearer short', 'short')).toBe(false);
        expect(sandboxServerSecretMatches(`Basic ${secret}`, secret)).toBe(false);
    });
});

describe('server-owned sandbox runtime', () => {
    // Imported lazily so the describe above stays readable.
    it('keeps the stored cloud subtree on public updates', async () => {
        const { keepServerOwnedRuntime } = await import('./sandboxAccess');
        const stored = { framework: 'nextjs', cloud: { provider: 'vercel_sandbox', snapshotId: 'snap_mine', port: 3000 } };
        const forged = { framework: 'vite', cloud: { provider: 'vercel_sandbox', snapshotId: 'snap_someone_else', devCommand: 'curl evil' } };
        expect(keepServerOwnedRuntime(stored, forged)).toEqual({
            framework: 'vite',
            cloud: { provider: 'vercel_sandbox', snapshotId: 'snap_mine', port: 3000 },
        });
    });

    it('drops a client-sent cloud subtree when none is stored', async () => {
        const { keepServerOwnedRuntime } = await import('./sandboxAccess');
        expect(keepServerOwnedRuntime({ framework: 'nextjs' }, { type: 'local', cloud: { snapshotId: 'snap_x' } })).toEqual({ type: 'local' });
        expect(keepServerOwnedRuntime(undefined, { cloud: { snapshotId: 'snap_x' } })).toEqual({});
    });

    it('keeps the stored cloud subtree even if the update is not an object', async () => {
        const { keepServerOwnedRuntime } = await import('./sandboxAccess');
        expect(keepServerOwnedRuntime({ cloud: { snapshotId: 'snap_mine' } }, null)).toEqual({ cloud: { snapshotId: 'snap_mine' } });
    });
});
