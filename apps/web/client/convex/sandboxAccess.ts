import { v } from 'convex/values';

import { internal } from './_generated/api';
import { httpAction, internalMutation, internalQuery } from './_generated/server';
import { getCapabilitiesForUser, getUserByClerkIdSafe } from './lib/permissions';
import {
    isPlausibleSandboxId,
    readCheckpointRequest,
    readSandboxAccessRequest,
    sandboxAccessAllowed,
    sandboxServerSecretMatches,
    supersededCheckpoint,
    withCheckpointSnapshot,
} from './lib/sandboxAccess';
import { isAllowedByConvexAllowlist } from './lib/signInAllowlist';

/**
 * May this Clerk user read or change this cloud sandbox? The sandbox server
 * verified the Clerk token itself; it passes only the verified subject.
 *
 * Answers only `{ allowed }`: an unknown sandbox id, another workspace's
 * sandbox and a missing role look identical, so the answer never reveals
 * whether a project exists.
 */
export const _authorize = internalQuery({
    args: {
        clerkUserId: v.string(),
        sandboxId: v.string(),
        access: v.union(v.literal('read'), v.literal('write')),
    },
    returns: v.object({ allowed: v.boolean() }),
    handler: async (ctx, args) => {
        const denied = { allowed: false };
        if (!args.clerkUserId || !isPlausibleSandboxId(args.sandboxId)) return denied;
        const user = await getUserByClerkIdSafe(ctx, args.clerkUserId);
        if (!user || !isAllowedByConvexAllowlist(user.email)) return denied;

        // branches.sandboxId is written only by internal provisioning and
        // restore; public create/update paths refuse caller-supplied ids.
        const claims = await ctx.db
            .query('branches')
            .withIndex('by_sandbox', (q) => q.eq('sandboxId', args.sandboxId))
            .take(2);
        const claim = claims.length === 1 ? claims[0] : undefined;
        if (!claim) return denied;
        const cloudEditorState = await ctx.db
            .query('cloudEditorStates')
            .withIndex('by_branchId', (q) => q.eq('branchId', claim._id))
            .first();
        const capabilities = await getCapabilitiesForUser(ctx, user, { projectId: claim.projectId });
        return {
            allowed: sandboxAccessAllowed({
                claims,
                cloudEditorManaged: cloudEditorState !== null,
                capabilities,
                access: args.access,
            }),
        };
    },
});

/**
 * `POST /sandbox-access/v1/authorize` — server to server only. The sandbox
 * server (`apps/web/server`) sends `Authorization: Bearer
 * $WEBLAB_SANDBOX_SERVER_SECRET` and `{ clerkUserId, sandboxId, access }`.
 * Without the secret configured on this deployment every request is refused.
 */
export const authorizeHttp = httpAction(async (ctx, request) => {
    const json = (body: unknown, status: number) =>
        new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
        });
    if (!sandboxServerSecretMatches(request.headers.get('authorization'), process.env.WEBLAB_SANDBOX_SERVER_SECRET)) {
        return json({ error: 'unauthorized' }, 401);
    }
    let body: unknown;
    try {
        body = await request.json();
    } catch {
        return json({ error: 'bad request' }, 400);
    }
    const parsed = readSandboxAccessRequest(body);
    if (!parsed) return json({ error: 'bad request' }, 400);
    const result = await ctx.runQuery(internal.sandboxAccess._authorize, parsed);
    return json(result, 200);
});

/**
 * Record a checkpoint the sandbox server took just before letting an idle
 * sandbox stop (`apps/web/server/src/sandbox/checkpoint.ts`). Restore resumes
 * `runtimeMetadata.cloud.snapshotId`, so without this every edit made since
 * the project was created would be lost when the sandbox lapses.
 *
 * Only the sandbox server can call it (shared secret). It only ever moves the
 * snapshot of the single branch that claims this sandbox, and never for a
 * cloud-editor branch, a local branch or a non-Vercel runtime.
 */
export const _recordCheckpoint = internalMutation({
    args: { sandboxId: v.string(), snapshotId: v.string() },
    returns: v.object({ recorded: v.boolean(), supersededSnapshotId: v.optional(v.string()) }),
    handler: async (ctx, args) => {
        const notRecorded = { recorded: false };
        if (!isPlausibleSandboxId(args.sandboxId) || !isPlausibleSandboxId(args.snapshotId)) return notRecorded;
        const claims = await ctx.db
            .query('branches')
            .withIndex('by_sandbox', (q) => q.eq('sandboxId', args.sandboxId))
            .take(2);
        const claim = claims.length === 1 ? claims[0] : undefined;
        if (!claim || claim.runtimeType !== 'cloud') return notRecorded;
        const cloudEditorState = await ctx.db
            .query('cloudEditorStates')
            .withIndex('by_branchId', (q) => q.eq('branchId', claim._id))
            .first();
        if (cloudEditorState) return notRecorded;
        const next = withCheckpointSnapshot(claim.runtimeMetadata, args.snapshotId);
        if (!next) return notRecorded;
        const superseded = supersededCheckpoint(claim.runtimeMetadata, args.snapshotId);
        await ctx.db.patch(claim._id, { runtimeMetadata: next, updatedAt: Date.now() });
        return superseded ? { recorded: true, supersededSnapshotId: superseded } : { recorded: true };
    },
});

/** `POST /sandbox-access/v1/checkpoint` — sandbox server only, same secret as authorize. */
export const checkpointHttp = httpAction(async (ctx, request) => {
    const json = (body: unknown, status: number) =>
        new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
        });
    if (!sandboxServerSecretMatches(request.headers.get('authorization'), process.env.WEBLAB_SANDBOX_SERVER_SECRET)) {
        return json({ error: 'unauthorized' }, 401);
    }
    let body: unknown;
    try {
        body = await request.json();
    } catch {
        return json({ error: 'bad request' }, 400);
    }
    const parsed = readCheckpointRequest(body);
    if (!parsed) return json({ error: 'bad request' }, 400);
    const result = await ctx.runMutation(internal.sandboxAccess._recordCheckpoint, parsed);
    return json(result, 200);
});
