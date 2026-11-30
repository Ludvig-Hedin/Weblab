// Pure rules for site form submissions (Weblab Studio "Go live", F-856).
//
// A published Studio site posts its Form block here. Weblab checks the
// submission (shape, size, honeypot, timing), counts it against fixed-window
// rate limits and emails it to the address the site owner confirmed. Nothing
// in this file touches the database or the network, so it is unit tested
// directly (`siteForms.test.ts`).

export const FORMS_API_VERSION = 'v1';

/** Hidden field the site script adds. People never see it; bots fill it. */
export const HONEYPOT_FIELD = '_wl_hp';
/** A person needs at least this long between page load and submit. */
export const MIN_ELAPSED_MS = 2_500;

export const MAX_FIELDS = 20;
export const MAX_FIELD_NAME = 40;
export const MAX_FIELD_VALUE = 5_000;
export const MAX_TOTAL_CHARS = 20_000;
export const MAX_BODY_BYTES = 64 * 1024;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Fixed-window limits. `key` prefixes make each bucket's scope readable. */
export const RATE_LIMITS = {
    /** One visitor on one site. */
    submitVisitor: { limit: 5, windowMs: 10 * MINUTE },
    /** All visitors on one site. */
    submitSite: { limit: 100, windowMs: HOUR },
    /** New form setups from one network. */
    registerVisitor: { limit: 10, windowMs: HOUR },
    /** Confirmation emails to one address. */
    verifyRecipient: { limit: 3, windowMs: DAY },
    /**
     * Confirmation emails overall: a ceiling on mail to new addresses. When
     * it is reached, setups still save and the email waits for "Send again",
     * so using up this bucket can't block anyone's form setup.
     */
    verifyGlobal: { limit: 500, windowMs: DAY },
} as const;

export type RateLimitName = keyof typeof RATE_LIMITS;

export type RateBucket = { windowStart: number; count: number };

export type RateDecision = {
    allowed: boolean;
    next: RateBucket;
    retryAfterSeconds: number;
};

/** One fixed window: counts this attempt only when it is allowed. */
export function evaluateRateLimit(
    bucket: RateBucket | null,
    now: number,
    name: RateLimitName,
): RateDecision {
    const { limit, windowMs } = RATE_LIMITS[name];
    const current =
        bucket && now - bucket.windowStart < windowMs && now >= bucket.windowStart
            ? bucket
            : { count: 0, windowStart: now };
    if (current.count >= limit) {
        return {
            allowed: false,
            next: current,
            retryAfterSeconds: Math.max(
                1,
                Math.ceil((current.windowStart + windowMs - now) / 1000),
            ),
        };
    }
    return {
        allowed: true,
        next: { count: current.count + 1, windowStart: current.windowStart },
        retryAfterSeconds: 0,
    };
}

const EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** A lowercased address, or null when it is not one plain email address. */
export function normalizeEmail(input: unknown): string | null {
    if (typeof input !== 'string') {
        return null;
    }
    const value = input.trim().toLowerCase();
    return value.length <= 254 && EMAIL.test(value) ? value : null;
}

const SITE_ID = /^fs_[a-z0-9]{20}$/;
const FIELD_NAME = /^[\p{L}\p{N} _.-]{1,40}$/u;
// Control characters other than tab and newlines never belong in a field.
// eslint-disable-next-line no-control-regex -- matching them is the point
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function isSiteId(value: unknown): value is string {
    return typeof value === 'string' && SITE_ID.test(value);
}

export type SubmissionField = { name: string; value: string };

export type ParsedSubmission =
    | { kind: 'invalid'; reason: string }
    | { kind: 'spam'; reason: 'honeypot' | 'too-fast' }
    | {
          kind: 'ok';
          site: string;
          form: string;
          page: string;
          fields: SubmissionField[];
          replyTo: string | null;
      };

function cleanText(value: string, max: number): string {
    return value.replace(CONTROL, '').replace(/\r\n?/g, '\n').trim().slice(0, max);
}

/**
 * Checks what the site script sent. Spam is reported separately from bad
 * input: the endpoint answers spam with a normal "sent" so a bot learns
 * nothing, and drops it without an email.
 */
export function parseSubmission(raw: unknown): ParsedSubmission {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { kind: 'invalid', reason: 'The form sent no data.' };
    }
    const body = raw as Record<string, unknown>;
    if (!isSiteId(body.site)) {
        return { kind: 'invalid', reason: 'This form is not connected.' };
    }
    const input = body.fields;
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return { kind: 'invalid', reason: 'The form sent no fields.' };
    }
    const entries = Object.entries(input as Record<string, unknown>);
    const trap = (input as Record<string, unknown>)[HONEYPOT_FIELD];
    if (typeof trap === 'string' && trap.trim() !== '') {
        return { kind: 'spam', reason: 'honeypot' };
    }
    const elapsed = Number(body.elapsed);
    if (!Number.isFinite(elapsed) || elapsed < MIN_ELAPSED_MS) {
        return { kind: 'spam', reason: 'too-fast' };
    }
    const fields: SubmissionField[] = [];
    let total = 0;
    for (const [rawName, rawValue] of entries) {
        if (rawName === HONEYPOT_FIELD) {
            continue;
        }
        if (fields.length >= MAX_FIELDS) {
            return { kind: 'invalid', reason: 'The form has too many fields.' };
        }
        const name = rawName.trim();
        if (!FIELD_NAME.test(name) || name.length > MAX_FIELD_NAME) {
            return { kind: 'invalid', reason: 'A field name is not allowed.' };
        }
        if (typeof rawValue !== 'string') {
            return { kind: 'invalid', reason: 'A field value is not text.' };
        }
        if (rawValue.length > MAX_FIELD_VALUE) {
            return { kind: 'invalid', reason: 'A field is too long.' };
        }
        const value = cleanText(rawValue, MAX_FIELD_VALUE);
        total += value.length;
        if (total > MAX_TOTAL_CHARS) {
            return { kind: 'invalid', reason: 'The message is too long.' };
        }
        fields.push({ name, value });
    }
    if (!fields.some((field) => field.value !== '')) {
        return { kind: 'invalid', reason: 'The form is empty.' };
    }
    const emailField = fields.find((field) => /^e-?mail$/i.test(field.name));
    return {
        fields,
        form: cleanText(typeof body.form === 'string' ? body.form : '', 60) || 'Form',
        kind: 'ok',
        page: cleanText(typeof body.page === 'string' ? body.page : '', 300),
        replyTo: emailField ? normalizeEmail(emailField.value) : null,
        site: body.site as string,
    };
}

const HTML_ESCAPES: Record<string, string> = {
    '"': '&quot;',
    '&': '&amp;',
    "'": '&#39;',
    '<': '&lt;',
    '>': '&gt;',
};

export function escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch] ?? ch);
}

/** Only an http(s) page address on the submitting site, for context. */
export function pageLabel(origin: string | null, page: string): string {
    let host = '';
    if (origin) {
        try {
            const url = new URL(origin);
            if (url.protocol === 'https:' || url.protocol === 'http:') {
                host = url.host;
            }
        } catch {
            host = '';
        }
    }
    const path = page.startsWith('/') && page !== '/' ? page : '';
    return `${host}${path}`.replace(/\s+/g, ' ') || 'your website';
}

export function renderSubmissionEmail(input: {
    fields: SubmissionField[];
    form: string;
    where: string;
}): { subject: string; text: string; html: string } {
    // One line: a newline in a subject makes the provider refuse the email.
    const subject = `New form submission: ${input.form} on ${input.where}`.replace(/\s+/g, ' ').slice(0, 180);
    const label = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);
    const text = [
        `${input.form} on ${input.where}`,
        '',
        ...input.fields.map((field) => `${label(field.name)}:\n${field.value || '(empty)'}\n`),
        '—',
        'Sent by Weblab Forms. Reply to answer the person directly when they gave an email address.',
    ].join('\n');
    const rows = input.fields
        .map(
            (field) =>
                `<tr><td style="padding:8px 12px 8px 0;vertical-align:top;color:#6b6b6b;white-space:nowrap">${escapeHtml(label(field.name))}</td><td style="padding:8px 0;white-space:pre-wrap">${escapeHtml(field.value || '(empty)')}</td></tr>`,
        )
        .join('');
    const html = `<div style="font:15px/1.5 -apple-system,Segoe UI,sans-serif;color:#1c1a17"><p style="margin:0 0 12px"><b>${escapeHtml(input.form)}</b> on ${escapeHtml(input.where)}</p><table style="border-collapse:collapse">${rows}</table><p style="margin:16px 0 0;color:#6b6b6b;font-size:13px">Sent by Weblab Forms. Reply to answer the person directly when they gave an email address.</p></div>`;
    return { html, subject, text };
}

/** Fixed text, so nobody can put their own words in an email to a stranger. */
export function renderVerifyEmail(link: string): {
    subject: string;
    text: string;
    html: string;
} {
    const subject = 'Confirm form emails for your website';
    const text = [
        'A website made with Weblab wants to send its form messages to this address.',
        '',
        `Confirm here: ${link}`,
        '',
        'Did not expect this? Ignore this email and nothing will be sent to you.',
    ].join('\n');
    const html = `<div style="font:15px/1.5 -apple-system,Segoe UI,sans-serif;color:#1c1a17"><p>A website made with Weblab wants to send its form messages to this address.</p><p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 16px;border-radius:6px;background:#1c1a17;color:#fff;text-decoration:none">Confirm form emails</a></p><p style="color:#6b6b6b;font-size:13px">Did not expect this? Ignore this email and nothing will be sent to you.</p></div>`;
    return { html, subject, text };
}

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** `fs_` plus 20 random characters: public, goes in the site's code. */
export function newSiteId(random: (n: number) => Uint8Array = randomBytes): string {
    const bytes = random(20);
    let id = 'fs_';
    for (const byte of bytes) {
        id += ALPHABET[byte % ALPHABET.length];
    }
    return id;
}

export function randomBytes(n: number): Uint8Array {
    const bytes = new Uint8Array(n);
    crypto.getRandomValues(bytes);
    return bytes;
}

/** A 256-bit secret as base64url. Only its hash is stored. */
export function newSecret(random: (n: number) => Uint8Array = randomBytes): string {
    const bytes = random(32);
    let binary = '';
    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256Hex(value: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const BEARER = /^Bearer\s+([A-Za-z0-9_-]{32,128})$/;

export function bearerToken(header: string | null): string | null {
    return header ? (BEARER.exec(header.trim())?.[1] ?? null) : null;
}

/**
 * The visitor's address as the hosting proxy recorded it: the right-most
 * X-Forwarded-For entry. Entries to its left come from the client and can be
 * made up, so they never pick a rate-limit bucket. Only ever stored hashed.
 */
export function clientAddress(headers: Headers): string | null {
    const forwarded = headers.get('x-forwarded-for');
    const last = forwarded?.split(',').at(-1)?.trim() || headers.get('x-real-ip')?.trim();
    return last ? last.slice(0, 64) : null;
}
