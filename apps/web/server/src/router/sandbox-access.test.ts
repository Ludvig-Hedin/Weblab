import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';

// The Vercel Sandbox SDK is never reached in these tests: every sandbox
// function records its call so a refusal can be proven to stop before it.
const reached: string[] = [];
mock.module('../sandbox', () => ({
    fileList: async (id: string) => { reached.push(`fileList:${id}`); return []; },
    fileRead: async (id: string) => { reached.push(`fileRead:${id}`); return { content: 'x' }; },
    fileStat: async (id: string) => { reached.push(`fileStat:${id}`); return { type: 'file' }; },
    fileWrite: async (id: string) => { reached.push(`fileWrite:${id}`); return { success: true }; },
    fileDelete: async (id: string) => { reached.push(`fileDelete:${id}`); },
    fileMkdir: async (id: string) => { reached.push(`fileMkdir:${id}`); },
    commandRun: async (id: string) => { reached.push(`commandRun:${id}`); return { output: '', exitCode: 0 }; },
    setup: async (id: string) => { reached.push(`setup:${id}`); },
    keepAlive: async (id: string) => { reached.push(`keepAlive:${id}`); return { extendedByMs: 0 }; },
    evictSandbox: () => {},
}));

const { appRouter } = await import('./index');
const {
    createConvexSandboxAuthorizer,
    SANDBOX_ACCESS_DENIED_MESSAGE,
    setSandboxAuthorizerForTests,
} = await import('./sandbox-access');

// Who may do what, as Convex would answer (see convex/lib/sandboxAccess.test.ts
// for the role matrix itself).
const OWNED = 'sbx_owned123';
const grants: Record<string, Record<string, Array<'read' | 'write'>>> = {
    user_owner: { [OWNED]: ['read', 'write'] },
    user_member: { [OWNED]: ['read', 'write'] },
    user_viewer: { [OWNED]: ['read'] },
};

beforeEach(() => {
    reached.length = 0;
    setSandboxAuthorizerForTests(async (user, sandboxId, access) =>
        (grants[user]?.[sandboxId] ?? []).includes(access),
    );
});
afterEach(() => setSandboxAuthorizerForTests(null));

const caller = (userId: string | null, tokenExpiresAt: number | null = Date.now() + 60_000) =>
    appRouter.createCaller({ userId, tokenExpiresAt } as unknown as Parameters<typeof appRouter.createCaller>[0]);

async function expectRefused(promise: Promise<unknown>, code: 'FORBIDDEN' | 'UNAUTHORIZED') {
    const error = await promise.then(() => null, (e: unknown) => e as { code?: string; message?: string });
    expect(error).not.toBeNull();
    expect(error?.code).toBe(code);
    if (code === 'FORBIDDEN') expect(error?.message).toBe(SANDBOX_ACCESS_DENIED_MESSAGE);
}

describe('sandbox calls check project access on the server', () => {
    it('lets the owner read and save', async () => {
        const c = caller('user_owner');
        const read: unknown = await c.sandbox.fileRead({ sandboxId: OWNED, path: 'app/page.tsx' });
        const written: unknown = await c.sandbox.fileWrite({ sandboxId: OWNED, path: 'app/page.tsx', content: 'y' });
        expect(read).toEqual({ content: 'x' });
        expect(written).toEqual({ success: true });
        expect(reached).toEqual([`fileRead:${OWNED}`, `fileWrite:${OWNED}`]);
    });

    it('lets another workspace member with an edit role save', async () => {
        const c = caller('user_member');
        await c.sandbox.fileWrite({ sandboxId: OWNED, path: 'a.ts', content: 'y' });
        await c.sandbox.commandRun({ sandboxId: OWNED, command: 'ls' });
        expect(reached).toEqual([`fileWrite:${OWNED}`, `commandRun:${OWNED}`]);
    });

    it('lets a viewer open but never save, delete, run commands or set up', async () => {
        const c = caller('user_viewer');
        await c.sandbox.fileList({ sandboxId: OWNED, path: '.' });
        await c.sandbox.fileStat({ sandboxId: OWNED, path: 'a.ts' });
        await expectRefused(c.sandbox.fileWrite({ sandboxId: OWNED, path: 'a.ts', content: 'y' }), 'FORBIDDEN');
        await expectRefused(c.sandbox.fileDelete({ sandboxId: OWNED, path: 'a.ts' }), 'FORBIDDEN');
        await expectRefused(c.sandbox.fileMkdir({ sandboxId: OWNED, path: 'dir' }), 'FORBIDDEN');
        await expectRefused(c.sandbox.commandRun({ sandboxId: OWNED, command: 'cat .env' }), 'FORBIDDEN');
        await expectRefused(c.sandbox.setup({ sandboxId: OWNED, devCommand: 'sh -c x' }), 'FORBIDDEN');
        expect(reached).toEqual([`fileList:${OWNED}`, `fileStat:${OWNED}`]);
    });

    it('refuses a non-member on every call, before the sandbox is reached', async () => {
        const c = caller('user_outsider');
        await expectRefused(c.sandbox.fileRead({ sandboxId: OWNED, path: 'a.ts' }), 'FORBIDDEN');
        await expectRefused(c.sandbox.fileList({ sandboxId: OWNED, path: '.' }), 'FORBIDDEN');
        await expectRefused(c.sandbox.fileWrite({ sandboxId: OWNED, path: 'a.ts', content: 'y' }), 'FORBIDDEN');
        await expectRefused(c.sandbox.commandRun({ sandboxId: OWNED, command: 'id' }), 'FORBIDDEN');
        expect(reached).toEqual([]);
    });

    it('lets a viewer keep an open preview alive, and refuses an outsider', async () => {
        await caller('user_viewer').sandbox.keepAlive({ sandboxId: OWNED });
        await expectRefused(caller('user_outsider').sandbox.keepAlive({ sandboxId: OWNED }), 'FORBIDDEN');
        await expectRefused(caller(null).sandbox.keepAlive({ sandboxId: OWNED }), 'UNAUTHORIZED');
        expect(reached).toEqual([`keepAlive:${OWNED}`]);
    });

    it('refuses a signed-out caller as UNAUTHORIZED', async () => {
        const c = caller(null);
        await expectRefused(c.sandbox.fileRead({ sandboxId: OWNED, path: 'a.ts' }), 'UNAUTHORIZED');
        await expectRefused(c.sandbox.fileWrite({ sandboxId: OWNED, path: 'a.ts', content: 'y' }), 'UNAUTHORIZED');
        expect(reached).toEqual([]);
    });

    it('refuses a connection whose token has expired, even for the owner', async () => {
        const c = caller('user_owner', Date.now() - 1);
        await expectRefused(c.sandbox.fileRead({ sandboxId: OWNED, path: 'a.ts' }), 'UNAUTHORIZED');
        await expectRefused(caller('user_owner', null).sandbox.fileRead({ sandboxId: OWNED, path: 'a.ts' }), 'UNAUTHORIZED');
        expect(reached).toEqual([]);
    });

    it('gives a forged sandbox id the same refusal as a foreign one', async () => {
        const c = caller('user_owner');
        await expectRefused(c.sandbox.fileRead({ sandboxId: 'sbx_forged000', path: 'a.ts' }), 'FORBIDDEN');
        await expectRefused(c.sandbox.fileRead({ sandboxId: 'sbx_someoneelse', path: 'a.ts' }), 'FORBIDDEN');
        expect(reached).toEqual([]);
    });

    it('keeps the unused lifecycle calls closed', async () => {
        const c = caller('user_owner');
        const error = await c.sandbox.create('x').then(() => null, (e: { code?: string }) => e);
        expect(error?.code).toBe('NOT_IMPLEMENTED');
    });
});

describe('Convex-backed authorizer', () => {
    const secret = 'k'.repeat(48);
    const site = 'https://example-deployment.convex.site';

    function fakeFetch(answer: (body: { clerkUserId: string; sandboxId: string; access: string }) => Response | Promise<Response>) {
        const calls: Array<{ url: string; auth: string | null; body: { clerkUserId: string; sandboxId: string; access: string } }> = [];
        const impl = (async (url: string, init: RequestInit) => {
            const body = JSON.parse(String(init.body));
            calls.push({ url, auth: new Headers(init.headers).get('authorization'), body });
            return answer(body);
        }) as unknown as typeof fetch;
        return { impl, calls };
    }

    it('sends only the verified user, the sandbox id and the access kind with the server secret', async () => {
        const f = fakeFetch(() => Response.json({ allowed: true }));
        const authorize = createConvexSandboxAuthorizer({ siteUrl: site, secret, fetchImpl: f.impl });
        expect(await authorize('user_owner', OWNED, 'write')).toBe(true);
        expect(f.calls).toEqual([{
            url: `${site}/sandbox-access/v1/authorize`,
            auth: `Bearer ${secret}`,
            body: { clerkUserId: 'user_owner', sandboxId: OWNED, access: 'write' },
        }]);
    });

    it('fails closed without a secret or URL, on errors, timeouts and odd answers', async () => {
        const ok = fakeFetch(() => Response.json({ allowed: true }));
        expect(await createConvexSandboxAuthorizer({ siteUrl: site, secret: undefined, fetchImpl: ok.impl })('u', OWNED, 'read')).toBe(false);
        expect(await createConvexSandboxAuthorizer({ siteUrl: undefined, secret, fetchImpl: ok.impl })('u', OWNED, 'read')).toBe(false);
        expect(ok.calls).toEqual([]);
        for (const answer of [
            () => new Response('nope', { status: 500 }),
            () => new Response('{"allowed":true}', { status: 401 }),
            () => Response.json({ allowed: 'true' }),
            () => Response.json({}),
            () => new Response('not json', { status: 200 }),
            () => { throw new Error('network down'); },
        ]) {
            const f = fakeFetch(answer as () => Response);
            expect(await createConvexSandboxAuthorizer({ siteUrl: site, secret, fetchImpl: f.impl })('u', OWNED, 'read')).toBe(false);
        }
    });

    it('limits how many uncached checks one user can make', async () => {
        let now = 0;
        const f = fakeFetch(() => Response.json({ allowed: false }));
        const authorize = createConvexSandboxAuthorizer({ siteUrl: site, secret, fetchImpl: f.impl, now: () => now, missLimit: 3, missWindowMs: 10_000 });
        for (let i = 0; i < 5; i++) await authorize('u', `sbx_random${i}`, 'read');
        expect(f.calls.length).toBe(3);
        await authorize('someone-else', 'sbx_x', 'read');
        expect(f.calls.length).toBe(4);
        now += 11_000;
        await authorize('u', 'sbx_later', 'read');
        expect(f.calls.length).toBe(5);
    });

    it('reuses an answer for a few seconds, then asks again', async () => {
        let allowed = true;
        let now = 1_000;
        const f = fakeFetch(() => Response.json({ allowed }));
        const authorize = createConvexSandboxAuthorizer({ siteUrl: site, secret, fetchImpl: f.impl, now: () => now, ttlMs: 5_000 });
        expect(await authorize('u', OWNED, 'write')).toBe(true);
        allowed = false; // removed from the workspace
        now += 4_000;
        expect(await authorize('u', OWNED, 'write')).toBe(true);
        now += 2_000;
        expect(await authorize('u', OWNED, 'write')).toBe(false);
        expect(f.calls.length).toBe(2);
        // read and write are separate answers
        expect(await authorize('u', OWNED, 'read')).toBe(false);
        expect(f.calls.length).toBe(3);
    });
});
