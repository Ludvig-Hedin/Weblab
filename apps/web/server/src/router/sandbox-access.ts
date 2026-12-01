import { TRPCError } from '@trpc/server';

import type { Context } from './context';

/**
 * Per-project authorization for cloud sandbox calls.
 *
 * Every file, command and setup call names a sandbox id. Before it reaches
 * the Vercel Sandbox SDK (which holds Weblab's own credentials and can reach
 * any sandbox in the Weblab Vercel project), the server asks Convex whether
 * the verified Clerk user may read or change that sandbox
 * (`POST <convex site>/sandbox-access/v1/authorize`, `convex/sandboxAccess.ts`).
 * Convex maps sandbox → branch → project and applies the existing
 * workspace/project roles: reading needs `project.view`, changing needs
 * `project.update`.
 *
 * Fails closed: no secret, no Convex URL, a network error, a timeout or any
 * unexpected answer all refuse. An unknown sandbox id and another
 * workspace's sandbox get the same refusal.
 */

export type SandboxAccess = 'read' | 'write';

export type SandboxAuthorizer = (
    clerkUserId: string,
    sandboxId: string,
    access: SandboxAccess,
) => Promise<boolean>;

export const SANDBOX_ACCESS_DENIED_MESSAGE = 'You do not have access to this site.';

interface AuthorizerOptions {
    siteUrl: string | undefined;
    secret: string | undefined;
    fetchImpl?: typeof fetch;
    now?: () => number;
    /** How long one answer is reused for the same user, sandbox and access. */
    ttlMs?: number;
    timeoutMs?: number;
}

export function createConvexSandboxAuthorizer(options: AuthorizerOptions): SandboxAuthorizer {
    const fetchImpl = options.fetchImpl ?? fetch;
    const now = options.now ?? Date.now;
    const ttlMs = options.ttlMs ?? 5_000;
    const timeoutMs = options.timeoutMs ?? 5_000;
    const cache = new Map<string, { allowed: boolean; expiresAt: number }>();
    const endpoint = options.siteUrl
        ? `${options.siteUrl.replace(/\/$/, '')}/sandbox-access/v1/authorize`
        : null;

    return async (clerkUserId, sandboxId, access) => {
        if (!endpoint || !options.secret) return false;
        const key = `${clerkUserId}\u0000${sandboxId}\u0000${access}`;
        const cached = cache.get(key);
        if (cached && cached.expiresAt > now()) return cached.allowed;
        cache.delete(key);
        try {
            const response = await fetchImpl(endpoint, {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${options.secret}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ clerkUserId, sandboxId, access }),
                signal: AbortSignal.timeout(timeoutMs),
            });
            if (response.status !== 200) return false;
            const body: unknown = await response.json();
            const allowed =
                !!body && typeof body === 'object' && (body as { allowed?: unknown }).allowed === true;
            if (cache.size > 5_000) cache.clear();
            cache.set(key, { allowed, expiresAt: now() + ttlMs });
            return allowed;
        } catch {
            return false;
        }
    };
}

function convexSiteUrlFromEnv(): string | undefined {
    const site = process.env.CONVEX_SITE_URL;
    if (site) return site;
    const cloud = process.env.CONVEX_URL ?? process.env.NEXT_PUBLIC_CONVEX_URL;
    return cloud?.replace(/\.convex\.cloud\/?$/, '.convex.site');
}

let authorizer: SandboxAuthorizer | null = null;

function currentAuthorizer(): SandboxAuthorizer {
    authorizer ??= createConvexSandboxAuthorizer({
        siteUrl: convexSiteUrlFromEnv(),
        secret: process.env.WEBLAB_SANDBOX_SERVER_SECRET,
    });
    return authorizer;
}

/** Tests only: replace the Convex-backed authorizer. */
export function setSandboxAuthorizerForTests(next: SandboxAuthorizer | null): void {
    authorizer = next;
}

/**
 * Throw unless the signed-in caller may use `sandboxId` for `access`.
 * Signed out → UNAUTHORIZED; everything else that is not allowed → FORBIDDEN
 * with one fixed message.
 */
export async function requireSandboxAccess(
    ctx: Pick<Context, 'userId'>,
    sandboxId: string,
    access: SandboxAccess,
): Promise<string> {
    if (!ctx.userId) {
        throw new TRPCError({
            code: 'UNAUTHORIZED',
            message: 'UNAUTHORIZED: a valid Clerk session token is required.',
        });
    }
    const allowed = await currentAuthorizer()(ctx.userId, sandboxId, access);
    if (!allowed) {
        throw new TRPCError({ code: 'FORBIDDEN', message: SANDBOX_ACCESS_DENIED_MESSAGE });
    }
    return ctx.userId;
}
