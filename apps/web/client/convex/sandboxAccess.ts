import { v } from 'convex/values';

import { internal } from './_generated/api';
import type { MutationCtx } from './_generated/server';
import { httpAction, internalMutation, internalQuery } from './_generated/server';
import { getCapabilitiesForUser, getUserByClerkIdSafe } from './lib/permissions';
import {
    CHECKPOINT_MARK_MS,
    checkpointInProgress,
    isPlausibleSandboxId,
    readCheckpointRequest,
    readSandboxAccessRequest,
    sandboxAccessAllowed,
    sandboxServerSecretMatches,
    supersededCheckpoint,
    withCheckpointMark,
    withCheckpointSnapshot,
    withoutCheckpointMark,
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
 * Checkpoints: before letting an idle sandbox lapse, the sandbox server
 * (`apps/web/server/src/sandbox/checkpoint.ts`) saves it as a snapshot, so
 * restore resumes the latest work instead of the creation snapshot.
 *
 * Three steps, all server to server (shared secret):
 * - `begin` marks the branch as checkpointing (restore waits while the mark
 *   is set) and confirms this sandbox belongs to exactly one Vercel cloud
 *   branch that is not managed by the cloud editor. Nothing else is ever
 *   snapshotted.
 * - `record` moves the branch to the new snapshot and clears the mark.
 * - `abort` clears the mark after a failed snapshot.
 */
async function claimedVercelBranch(ctx: MutationCtx, sandboxId: string) {
    if (!isPlausibleSandboxId(sandboxId)) return null;
    const claims = await ctx.db
        .query('branches')
        .withIndex('by_sandbox', (q) => q.eq('sandboxId', sandboxId))
        .take(2);
    const claim = claims.length === 1 ? claims[0] : undefined;
    if (!claim || claim.runtimeType !== 'cloud') return null;
    const cloudEditorState = await ctx.db
        .query('cloudEditorStates')
        .withIndex('by_branchId', (q) => q.eq('branchId', claim._id))
        .first();
    if (cloudEditorState) return null;
    return claim;
}

export const _beginCheckpoint = internalMutation({
    args: { sandboxId: v.string() },
    returns: v.object({ ok: v.boolean() }),
    handler: async (ctx, args) => {
        const claim = await claimedVercelBranch(ctx, args.sandboxId);
        if (!claim) return { ok: false };
        const now = Date.now();
        // One checkpoint at a time per branch.
        if (checkpointInProgress(claim.runtimeMetadata, now)) return { ok: false };
        const marked = withCheckpointMark(claim.runtimeMetadata, now + CHECKPOINT_MARK_MS);
        if (!marked) return { ok: false };
        await ctx.db.patch(claim._id, { runtimeMetadata: marked, updatedAt: now });
        return { ok: true };
    },
});

export const _recordCheckpoint = internalMutation({
    args: { sandboxId: v.string(), snapshotId: v.string() },
    returns: v.object({ recorded: v.boolean(), supersededSnapshotId: v.optional(v.string()) }),
    handler: async (ctx, args) => {
        if (!isPlausibleSandboxId(args.snapshotId)) return { recorded: false };
        const claim = await claimedVercelBranch(ctx, args.sandboxId);
        if (!claim) return { recorded: false };
        const next = withCheckpointSnapshot(claim.runtimeMetadata, args.snapshotId);
        if (!next) return { recorded: false };
        const superseded = supersededCheckpoint(claim.runtimeMetadata, args.snapshotId);
        await ctx.db.patch(claim._id, { runtimeMetadata: next, updatedAt: Date.now() });
        return superseded ? { recorded: true, supersededSnapshotId: superseded } : { recorded: true };
    },
});

export const _abortCheckpoint = internalMutation({
    args: { sandboxId: v.string() },
    returns: v.object({ cleared: v.boolean() }),
    handler: async (ctx, args) => {
        const claim = await claimedVercelBranch(ctx, args.sandboxId);
        const cleared = claim ? withoutCheckpointMark(claim.runtimeMetadata) : null;
        if (!claim || !cleared) return { cleared: false };
        await ctx.db.patch(claim._id, { runtimeMetadata: cleared, updatedAt: Date.now() });
        return { cleared: true };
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
    if (parsed.phase === 'begin') {
        return json(await ctx.runMutation(internal.sandboxAccess._beginCheckpoint, { sandboxId: parsed.sandboxId }), 200);
    }
    if (parsed.phase === 'abort') {
        return json(await ctx.runMutation(internal.sandboxAccess._abortCheckpoint, { sandboxId: parsed.sandboxId }), 200);
    }
    return json(
        await ctx.runMutation(internal.sandboxAccess._recordCheckpoint, {
            sandboxId: parsed.sandboxId,
            snapshotId: parsed.snapshotId,
        }),
        200,
    );
});
