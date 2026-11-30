import { defineTable } from 'convex/server';
import { v } from 'convex/values';

// Weblab Forms (F-856): published Studio sites send their Form block here and
// Weblab emails each submission to the address the site owner confirmed.
// Secrets are stored only as SHA-256 hashes; the public `siteId` is the only
// value that ever goes into a site's code. Submissions are not stored: only
// counts and the email provider's message id, for support.
export const siteFormTables = {
    siteForms: defineTable({
        siteId: v.string(),
        manageTokenHash: v.string(),
        recipient: v.string(),
        recipientVerified: v.boolean(),
        /** True once any address was confirmed; such a setup is never pruned. */
        everVerified: v.optional(v.boolean()),
        verifyTokenHash: v.optional(v.string()),
        verifyExpiresAt: v.optional(v.number()),
        verifySentAt: v.optional(v.number()),
        disabledAt: v.optional(v.number()),
        createdAt: v.number(),
        submissionCount: v.number(),
        lastSubmissionAt: v.optional(v.number()),
        lastEmailId: v.optional(v.string()),
        lastFailureAt: v.optional(v.number()),
    })
        .index('by_site', ['siteId'])
        .index('by_manage_token', ['manageTokenHash'])
        .index('by_verify_token', ['verifyTokenHash'])
        .index('by_never_confirmed', ['everVerified', 'verifyExpiresAt']),
    siteFormRateBuckets: defineTable({
        key: v.string(),
        windowStart: v.number(),
        count: v.number(),
    })
        .index('by_key', ['key'])
        .index('by_window', ['windowStart']),
};
