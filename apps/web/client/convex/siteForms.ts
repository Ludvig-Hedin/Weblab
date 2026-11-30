import { v } from 'convex/values';

import type { Doc } from './_generated/dataModel';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { internalMutation, internalQuery } from './_generated/server';
import { evaluateRateLimit, type RateLimitName } from './lib/siteForms';

// Database side of Weblab Forms (F-856). Only the HTTP routes in
// `siteFormsHttp.ts` call these; none is part of the public API.

const VERIFY_TTL_MS = 7 * 24 * 60 * 60 * 1000;

type Refusal = { ok: false; status: number; reason: string; retryAfterSeconds?: number };

/** Counts one attempt; returns a refusal when the window is full. */
async function spend(
    ctx: MutationCtx,
    name: RateLimitName,
    scope: string,
    now: number,
): Promise<Refusal | null> {
    const key = `${name}:${scope}`;
    const bucket = await ctx.db
        .query('siteFormRateBuckets')
        .withIndex('by_key', (q) => q.eq('key', key))
        .unique();
    const decision = evaluateRateLimit(bucket, now, name);
    if (!decision.allowed) {
        return {
            ok: false,
            reason: 'Too many attempts. Try again later.',
            retryAfterSeconds: decision.retryAfterSeconds,
            status: 429,
        };
    }
    if (bucket) {
        await ctx.db.patch(bucket._id, decision.next);
    } else {
        await ctx.db.insert('siteFormRateBuckets', { key, ...decision.next });
    }
    return null;
}

async function byManageToken(ctx: { db: QueryCtx['db'] }, manageTokenHash: string) {
    return ctx.db
        .query('siteForms')
        .withIndex('by_manage_token', (q) => q.eq('manageTokenHash', manageTokenHash))
        .unique();
}

export function publicStatus(site: Doc<'siteForms'>) {
    return {
        createdAt: site.createdAt,
        disabled: Boolean(site.disabledAt),
        lastFailureAt: site.lastFailureAt ?? null,
        lastSubmissionAt: site.lastSubmissionAt ?? null,
        recipient: site.recipient,
        recipientVerified: site.recipientVerified,
        siteId: site.siteId,
        submissionCount: site.submissionCount,
        verifySentAt: site.verifySentAt ?? null,
    };
}

export const _register = internalMutation({
    args: {
        siteId: v.string(),
        manageTokenHash: v.string(),
        verifyTokenHash: v.string(),
        recipient: v.string(),
        recipientHash: v.string(),
        visitor: v.string(),
        now: v.number(),
    },
    handler: async (ctx, args) => {
        const refused =
            (await spend(ctx, 'registerVisitor', args.visitor, args.now)) ??
            (await spend(ctx, 'verifyRecipient', args.recipientHash, args.now));
        if (refused) {
            return refused;
        }
        const clash = await ctx.db
            .query('siteForms')
            .withIndex('by_site', (q) => q.eq('siteId', args.siteId))
            .unique();
        if (clash) {
            return { ok: false as const, reason: 'Try again.', status: 409 };
        }
        const mailRefused = await spend(ctx, 'verifyGlobal', 'all', args.now);
        await ctx.db.insert('siteForms', {
            createdAt: args.now,
            everVerified: false,
            manageTokenHash: args.manageTokenHash,
            recipient: args.recipient,
            recipientVerified: false,
            siteId: args.siteId,
            submissionCount: 0,
            verifyExpiresAt: args.now + VERIFY_TTL_MS,
            verifySentAt: args.now,
            verifyTokenHash: args.verifyTokenHash,
        });
        return { ok: true as const, sendConfirmation: !mailRefused };
    },
});

export const _status = internalQuery({
    args: { manageTokenHash: v.string() },
    handler: async (ctx, { manageTokenHash }) => {
        const site = await byManageToken(ctx, manageTokenHash);
        return site ? publicStatus(site) : null;
    },
});

/**
 * New address (or the same one again, to resend): the site stops emailing
 * until the new address is confirmed.
 */
export const _setRecipient = internalMutation({
    args: {
        manageTokenHash: v.string(),
        recipient: v.string(),
        recipientHash: v.string(),
        verifyTokenHash: v.string(),
        now: v.number(),
    },
    handler: async (ctx, args) => {
        const site = await byManageToken(ctx, args.manageTokenHash);
        if (!site) {
            return { ok: false as const, reason: 'Forms are not set up for this site.', status: 404 };
        }
        if (site.recipient === args.recipient && site.recipientVerified) {
            // Saving the same confirmed address changes nothing.
            return { ok: true as const, sendConfirmation: false, unchanged: true };
        }
        const refused = await spend(ctx, 'verifyRecipient', args.recipientHash, args.now);
        if (refused) {
            return refused;
        }
        const mailRefused = await spend(ctx, 'verifyGlobal', 'all', args.now);
        // A paused form stays paused; only the address and its confirmation change.
        await ctx.db.patch(site._id, {
            recipient: args.recipient,
            recipientVerified: false,
            verifyExpiresAt: args.now + VERIFY_TTL_MS,
            verifySentAt: args.now,
            verifyTokenHash: args.verifyTokenHash,
        });
        return { ok: true as const, sendConfirmation: !mailRefused, unchanged: false };
    },
});

export const _setDisabled = internalMutation({
    args: { manageTokenHash: v.string(), disabled: v.boolean(), now: v.number() },
    handler: async (ctx, args) => {
        const site = await byManageToken(ctx, args.manageTokenHash);
        if (!site) {
            return null;
        }
        await ctx.db.patch(site._id, { disabledAt: args.disabled ? args.now : undefined });
        return publicStatus({ ...site, disabledAt: args.disabled ? args.now : undefined });
    },
});

export const _verify = internalMutation({
    args: { verifyTokenHash: v.string(), now: v.number() },
    handler: async (ctx, { verifyTokenHash, now }) => {
        const site = await ctx.db
            .query('siteForms')
            .withIndex('by_verify_token', (q) => q.eq('verifyTokenHash', verifyTokenHash))
            .unique();
        if (!site || (site.verifyExpiresAt ?? 0) < now) {
            return { ok: false as const };
        }
        await ctx.db.patch(site._id, {
            everVerified: true,
            recipientVerified: true,
            verifyExpiresAt: undefined,
            verifyTokenHash: undefined,
        });
        return { ok: true as const };
    },
});

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Daily cleanup: rate-limit windows older than two days, and form setups that
 * were never confirmed. Bounded per run; the next run continues.
 */
export const _prune = internalMutation({
    args: {},
    handler: async (ctx) => {
        const now = Date.now();
        let removed = 0;
        const stale = await ctx.db
            .query('siteFormRateBuckets')
            .withIndex('by_window', (q) => q.lt('windowStart', now - 2 * DAY_MS))
            .take(500);
        for (const bucket of stale) {
            await ctx.db.delete(bucket._id);
            removed += 1;
        }
        // Only setups that were never confirmed at all, whose last confirmation
        // link ran out more than 23 days ago (sent over 30 days ago). A site
        // that was confirmed once keeps its record even while a new address
        // waits for confirmation.
        const abandoned = await ctx.db
            .query('siteForms')
            .withIndex('by_never_confirmed', (q) =>
                q.eq('everVerified', false).lt('verifyExpiresAt', now - 23 * DAY_MS),
            )
            .take(500);
        for (const site of abandoned) {
            if (!site.recipientVerified && site.submissionCount === 0) {
                await ctx.db.delete(site._id);
                removed += 1;
            }
        }
        return removed;
    },
});

/** Counts a submission and returns where to send it, or why not. */
export const _acceptSubmission = internalMutation({
    args: { siteId: v.string(), visitor: v.string(), now: v.number() },
    handler: async (ctx, { siteId, visitor, now }) => {
        const site = await ctx.db
            .query('siteForms')
            .withIndex('by_site', (q) => q.eq('siteId', siteId))
            .unique();
        if (!site || site.disabledAt) {
            return { ok: false as const, reason: 'This form is not connected.', status: 404 };
        }
        if (!site.recipientVerified) {
            return {
                ok: false as const,
                reason: 'This form is not switched on yet.',
                status: 409,
            };
        }
        const refused =
            (await spend(ctx, 'submitVisitor', `${siteId}:${visitor}`, now)) ??
            (await spend(ctx, 'submitSite', siteId, now));
        if (refused) {
            return refused;
        }
        return { ok: true as const, recipient: site.recipient };
    },
});

export const _recordSubmission = internalMutation({
    args: {
        siteId: v.string(),
        now: v.number(),
        emailId: v.optional(v.string()),
        failed: v.boolean(),
    },
    handler: async (ctx, { siteId, now, emailId, failed }) => {
        const site = await ctx.db
            .query('siteForms')
            .withIndex('by_site', (q) => q.eq('siteId', siteId))
            .unique();
        if (!site) {
            return;
        }
        await ctx.db.patch(
            site._id,
            failed
                ? { lastFailureAt: now }
                : {
                      lastEmailId: emailId,
                      lastSubmissionAt: now,
                      submissionCount: site.submissionCount + 1,
                  },
        );
    },
});
