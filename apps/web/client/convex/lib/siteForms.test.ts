import { describe, expect, it } from 'bun:test';

import {
    bearerToken,
    clientAddress,
    escapeHtml,
    evaluateRateLimit,
    HONEYPOT_FIELD,
    isSiteId,
    MAX_FIELD_VALUE,
    MIN_ELAPSED_MS,
    newSecret,
    newSiteId,
    normalizeEmail,
    pageLabel,
    parseSubmission,
    RATE_LIMITS,
    renderSubmissionEmail,
    renderVerifyEmail,
    sha256Hex,
} from './siteForms';

const SITE = 'fs_abcdefghij0123456789';
const ok = (fields: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    elapsed: 8000,
    fields,
    form: 'contact',
    page: '/',
    site: SITE,
    ...extra,
});

describe('parseSubmission', () => {
    it('accepts a normal Form block submission and finds the reply address', () => {
        const parsed = parseSubmission(
            ok({ email: 'Ada@Example.com ', message: 'Hej\r\nthere', name: 'Ada' }),
        );
        expect(parsed.kind).toBe('ok');
        if (parsed.kind !== 'ok') return;
        expect(parsed.replyTo).toBe('ada@example.com');
        expect(parsed.fields.find((f) => f.name === 'message')?.value).toBe('Hej\nthere');
        expect(parsed.form).toBe('contact');
    });

    it('treats a filled honeypot as spam, even with valid fields', () => {
        const parsed = parseSubmission(ok({ [HONEYPOT_FIELD]: 'http://spam', name: 'Bot' }));
        expect(parsed).toEqual({ kind: 'spam', reason: 'honeypot' });
    });

    it('ignores an empty honeypot and never mails it', () => {
        const parsed = parseSubmission(ok({ [HONEYPOT_FIELD]: '', name: 'Ada' }));
        expect(parsed.kind === 'ok' && parsed.fields.map((f) => f.name)).toEqual(['name']);
    });

    it('treats a submit faster than a person can type as spam', () => {
        expect(parseSubmission(ok({ name: 'x' }, { elapsed: MIN_ELAPSED_MS - 1 }))).toEqual({
            kind: 'spam',
            reason: 'too-fast',
        });
        expect(parseSubmission(ok({ name: 'x' }, { elapsed: 'soon' })).kind).toBe('spam');
    });

    it('refuses unknown sites, empty forms, odd names, non-text and oversized values', () => {
        expect(parseSubmission(ok({ name: 'x' }, { site: 'nope' })).kind).toBe('invalid');
        expect(parseSubmission(ok({ name: '   ' })).kind).toBe('invalid');
        expect(parseSubmission(ok({ '<script>': 'x' })).kind).toBe('invalid');
        expect(parseSubmission(ok({ name: { nested: true } })).kind).toBe('invalid');
        expect(parseSubmission(ok({ name: 'a'.repeat(MAX_FIELD_VALUE + 1) })).kind).toBe('invalid');
        const many = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`f${i}`, 'x']));
        expect(parseSubmission(ok(many)).kind).toBe('invalid');
        expect(parseSubmission(null).kind).toBe('invalid');
        expect(parseSubmission([]).kind).toBe('invalid');
    });

    it('strips control characters', () => {
        const parsed = parseSubmission(ok({ name: 'A\u0000d\u0007a' }));
        expect(parsed.kind === 'ok' && parsed.fields[0]?.value).toBe('Ada');
    });
});

describe('evaluateRateLimit', () => {
    it('allows the limit per window, then refuses with a retry time', () => {
        const { limit, windowMs } = RATE_LIMITS.submitVisitor;
        let bucket = null as null | { windowStart: number; count: number };
        for (let i = 0; i < limit; i++) {
            const decision = evaluateRateLimit(bucket, 1000 + i, 'submitVisitor');
            expect(decision.allowed).toBe(true);
            bucket = decision.next;
        }
        const refused = evaluateRateLimit(bucket, 2000, 'submitVisitor');
        expect(refused.allowed).toBe(false);
        expect(refused.next).toEqual(bucket!);
        expect(refused.retryAfterSeconds).toBe(Math.ceil((1000 + windowMs - 2000) / 1000));
    });

    it('starts a fresh window after the old one ends', () => {
        const full = { count: 999, windowStart: 0 };
        const decision = evaluateRateLimit(full, RATE_LIMITS.submitSite.windowMs, 'submitSite');
        expect(decision).toEqual({
            allowed: true,
            next: { count: 1, windowStart: RATE_LIMITS.submitSite.windowMs },
            retryAfterSeconds: 0,
        });
    });

    it('does not trust a window that starts in the future', () => {
        const decision = evaluateRateLimit({ count: 99, windowStart: 5000 }, 10, 'verifyRecipient');
        expect(decision.allowed).toBe(true);
        expect(decision.next).toEqual({ count: 1, windowStart: 10 });
    });

    it('caps confirmation emails per address at three a day', () => {
        expect(RATE_LIMITS.verifyRecipient.limit).toBe(3);
        expect(RATE_LIMITS.verifyRecipient.windowMs).toBe(24 * 60 * 60 * 1000);
    });
});

describe('email rendering', () => {
    it('escapes every visitor-supplied value in the HTML', () => {
        const mail = renderSubmissionEmail({
            fields: [{ name: 'message', value: '<img src=x onerror=alert(1)>' }],
            form: '<b>contact</b>',
            where: 'site.test/',
        });
        expect(mail.html).not.toContain('<img');
        expect(mail.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
        expect(mail.html).not.toContain('<b>contact</b>');
        expect(mail.text).toContain('<img src=x onerror=alert(1)>');
    });

    it('keeps the subject on one line and labels fields readably', () => {
        const mail = renderSubmissionEmail({
            fields: [{ name: 'message', value: 'hi' }],
            form: 'con\ntact',
            where: 'site.test',
        });
        expect(mail.subject).toBe('New form submission: con tact on site.test');
        expect(mail.html).toContain('>Message</td>');
    });

    it('keeps the confirmation email fixed apart from the link', () => {
        const mail = renderVerifyEmail('https://x.convex.site/forms/v1/confirm?token=a"b');
        expect(mail.subject).toBe('Confirm form emails for your website');
        expect(mail.html).toContain('token=a&quot;b');
    });

    it('labels the page by origin host and path only', () => {
        expect(pageLabel('https://northwind.test', '/contact')).toBe('northwind.test/contact');
        expect(pageLabel('https://northwind.test', '/')).toBe('northwind.test');
        expect(pageLabel('javascript:alert(1)', '/x')).toBe('/x');
        expect(pageLabel(null, 'not-a-path')).toBe('your website');
        expect(escapeHtml(`"'&`)).toBe('&quot;&#39;&amp;');
    });
});

describe('identifiers and secrets', () => {
    it('makes public site ids and 256-bit secrets', async () => {
        const id = newSiteId();
        expect(isSiteId(id)).toBe(true);
        expect(newSecret()).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(newSecret()).not.toBe(newSecret());
        expect(await sha256Hex('abc')).toBe(
            'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
        );
    });

    it('reads bearer tokens and client addresses strictly', () => {
        const token = 'a'.repeat(43);
        expect(bearerToken(`Bearer ${token}`)).toBe(token);
        expect(bearerToken('Bearer short')).toBeNull();
        expect(bearerToken(null)).toBeNull();
        // The left entries come from the client; only the proxy's own entry counts.
        expect(clientAddress(new Headers({ 'x-forwarded-for': '6.6.6.6, 1.2.3.4' }))).toBe('1.2.3.4');
        expect(clientAddress(new Headers({ 'x-real-ip': '1.2.3.4' }))).toBe('1.2.3.4');
        expect(clientAddress(new Headers())).toBeNull();
    });

    it('normalizes one email address and refuses lists or display names', () => {
        expect(normalizeEmail(' Ludvig@LudvigHedin.com ')).toBe('ludvig@ludvighedin.com');
        expect(normalizeEmail('a@b.co, c@d.co')).toBeNull();
        expect(normalizeEmail('Ada <ada@x.io>')).toBeNull();
        expect(normalizeEmail('no-at-sign')).toBeNull();
        expect(normalizeEmail(42)).toBeNull();
    });
});
