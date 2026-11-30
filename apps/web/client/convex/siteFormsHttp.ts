import { internal } from './_generated/api';
import { httpAction } from './_generated/server';
import {
    bearerToken,
    clientAddress,
    escapeHtml,
    FORMS_API_VERSION,
    isSiteId,
    MAX_BODY_BYTES,
    newSecret,
    newSiteId,
    normalizeEmail,
    pageLabel,
    parseSubmission,
    renderSubmissionEmail,
    renderVerifyEmail,
    sha256Hex,
} from './lib/siteForms';

// HTTP routes for Weblab Forms (F-856), registered in `http.ts`.
//
// - Sites (published by Weblab Studio) POST submissions to `/forms/v1/submit`
//   from any origin, so that route answers CORS.
// - Studio manages a site's form settings with a bearer token it keeps in its
//   own profile, never in the site's code.
// - Email goes out through Resend. Required env (Convex deployment):
//   RESEND_API_KEY, WEBLAB_FORMS_FROM_EMAIL (falls back to RESEND_FROM_EMAIL).
//   Optional: WEBLAB_FORMS_IP_SALT.

export const FORMS_PREFIX = `/forms/${FORMS_API_VERSION}`;

const CORS = {
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Max-Age': '86400',
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), {
        headers: { 'Cache-Control': 'no-store', 'Content-Type': 'application/json', ...extra },
        status,
    });
}

function page(title: string, message: string, extra = '', status = 200): Response {
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title></head><body style="margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 -apple-system,Segoe UI,sans-serif;background:#f7f6f3;color:#1c1a17"><main style="max-width:420px;padding:32px"><h1 style="font-size:22px;margin:0 0 8px">${escapeHtml(title)}</h1><p style="margin:0 0 20px;color:#5c5a55">${escapeHtml(message)}</p>${extra}</main></body></html>`;
    return new Response(html, {
        headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/html; charset=utf-8' },
        status,
    });
}

async function readJson(request: Request): Promise<unknown> {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) {
        return null;
    }
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

async function visitorKey(request: Request): Promise<string> {
    const address = clientAddress(request.headers);
    if (!address) {
        return 'unknown';
    }
    const salt = process.env.WEBLAB_FORMS_IP_SALT ?? 'weblab-forms';
    return (await sha256Hex(`${salt}:${address}`)).slice(0, 32);
}

type Mail = { to: string; subject: string; text: string; html: string; replyTo?: string | null };

/** Sends one email. Returns the provider id, or null when it failed. */
async function sendMail(mail: Mail): Promise<string | null> {
    const key = process.env.RESEND_API_KEY;
    const from = process.env.WEBLAB_FORMS_FROM_EMAIL ?? process.env.RESEND_FROM_EMAIL;
    if (!key || !from) {
        return null;
    }
    try {
        const response = await fetch('https://api.resend.com/emails', {
            body: JSON.stringify({
                from,
                html: mail.html,
                subject: mail.subject,
                text: mail.text,
                to: [mail.to],
                ...(mail.replyTo ? { reply_to: mail.replyTo } : {}),
            }),
            headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
            method: 'POST',
        });
        if (!response.ok) {
            return null;
        }
        const data = (await response.json()) as { id?: unknown };
        return typeof data.id === 'string' ? data.id : null;
    } catch {
        return null;
    }
}

function confirmLink(token: string): string {
    const base = process.env.CONVEX_SITE_URL ?? '';
    return `${base}${FORMS_PREFIX}/confirm?token=${encodeURIComponent(token)}`;
}

const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;

/** POST /forms/v1/sites — Studio turns forms on for a site. */
export const registerSite = httpAction(async (ctx, request) => {
    const body = (await readJson(request)) as { recipient?: unknown } | null;
    const recipient = normalizeEmail(body?.recipient);
    if (!recipient) {
        return json({ ok: false, reason: 'Enter one email address.' }, 400);
    }
    const siteId = newSiteId();
    const manageToken = newSecret();
    const verifyToken = newSecret();
    const result = await ctx.runMutation(internal.siteForms._register, {
        manageTokenHash: await sha256Hex(manageToken),
        now: Date.now(),
        recipient,
        recipientHash: await sha256Hex(recipient),
        siteId,
        verifyTokenHash: await sha256Hex(verifyToken),
        visitor: await visitorKey(request),
    });
    if (!result.ok) {
        return json({ ok: false, reason: result.reason }, result.status);
    }
    const sent = result.sendConfirmation
        ? await sendMail({ to: recipient, ...renderVerifyEmail(confirmLink(verifyToken)) })
        : null;
    const status = await ctx.runQuery(internal.siteForms._status, {
        manageTokenHash: await sha256Hex(manageToken),
    });
    return json({ confirmationSent: Boolean(sent), manageToken, ok: true, status }, 201);
});

async function managed(request: Request): Promise<string | null> {
    const token = bearerToken(request.headers.get('Authorization'));
    return token ? sha256Hex(token) : null;
}

/** GET /forms/v1/sites — the site's form settings, for Studio. */
export const siteStatus = httpAction(async (ctx, request) => {
    const manageTokenHash = await managed(request);
    const status = manageTokenHash
        ? await ctx.runQuery(internal.siteForms._status, { manageTokenHash })
        : null;
    return status ? json({ ok: true, status }) : json({ ok: false, reason: 'Not found.' }, 404);
});

/** POST /forms/v1/sites/recipient — change the address, or resend the confirmation. */
export const setRecipient = httpAction(async (ctx, request) => {
    const manageTokenHash = await managed(request);
    const body = (await readJson(request)) as { recipient?: unknown } | null;
    const recipient = normalizeEmail(body?.recipient);
    if (!manageTokenHash) {
        return json({ ok: false, reason: 'Not found.' }, 404);
    }
    if (!recipient) {
        return json({ ok: false, reason: 'Enter one email address.' }, 400);
    }
    const verifyToken = newSecret();
    const result = await ctx.runMutation(internal.siteForms._setRecipient, {
        manageTokenHash,
        now: Date.now(),
        recipient,
        recipientHash: await sha256Hex(recipient),
        verifyTokenHash: await sha256Hex(verifyToken),
    });
    if (!result.ok) {
        return json({ ok: false, reason: result.reason }, result.status);
    }
    const sent = result.sendConfirmation
        ? await sendMail({ to: recipient, ...renderVerifyEmail(confirmLink(verifyToken)) })
        : null;
    const status = await ctx.runQuery(internal.siteForms._status, { manageTokenHash });
    return json({ confirmationSent: Boolean(sent), ok: true, status, unchanged: result.unchanged });
});

/** POST /forms/v1/sites/disabled — pause or resume sending. */
export const setDisabled = httpAction(async (ctx, request) => {
    const manageTokenHash = await managed(request);
    const body = (await readJson(request)) as { disabled?: unknown } | null;
    if (!manageTokenHash || typeof body?.disabled !== 'boolean') {
        return json({ ok: false, reason: 'Not found.' }, 404);
    }
    const status = await ctx.runMutation(internal.siteForms._setDisabled, {
        disabled: body.disabled,
        manageTokenHash,
        now: Date.now(),
    });
    return status ? json({ ok: true, status }) : json({ ok: false, reason: 'Not found.' }, 404);
});

/**
 * GET /forms/v1/confirm — a page with one button. Confirming is a POST so a
 * mail scanner that opens links cannot switch a form on by itself.
 */
export const confirmPage = httpAction(async (_ctx, request) => {
    const token = new URL(request.url).searchParams.get('token') ?? '';
    if (!TOKEN.test(token)) {
        return page('This link is not valid', 'Ask for a new confirmation email.', '', 400);
    }
    const form = `<form method="post" action="${escapeHtml(`${FORMS_PREFIX}/confirm`)}"><input type="hidden" name="token" value="${escapeHtml(token)}"><button type="submit" style="font:inherit;padding:10px 16px;border:0;border-radius:6px;background:#1c1a17;color:#fff;cursor:pointer">Confirm form emails</button></form>`;
    return page(
        'Get this website’s form messages?',
        'A website made with Weblab wants to email its form messages to this address.',
        form,
    );
});

/** POST /forms/v1/confirm */
export const confirm = httpAction(async (ctx, request) => {
    const text = (await request.text()).slice(0, 1024);
    const token = new URLSearchParams(text).get('token') ?? '';
    const result = TOKEN.test(token)
        ? await ctx.runMutation(internal.siteForms._verify, {
              now: Date.now(),
              verifyTokenHash: await sha256Hex(token),
          })
        : { ok: false };
    return result.ok
        ? page('Confirmed', 'Form messages from the website will now come to this address.')
        : page('This link has expired', 'Ask for a new confirmation email.', '', 400);
});

export const submitPreflight = httpAction(async () => new Response(null, { headers: CORS, status: 204 }));

/** POST /forms/v1/submit — a visitor sends the site's Form block. */
export const submit = httpAction(async (ctx, request) => {
    const parsed = parseSubmission(await readJson(request));
    if (parsed.kind === 'spam') {
        // Looks sent, so a bot learns nothing. Nothing is emailed.
        return json({ ok: true }, 200, CORS);
    }
    if (parsed.kind === 'invalid') {
        return json({ ok: false, reason: parsed.reason }, 400, CORS);
    }
    if (!isSiteId(parsed.site)) {
        return json({ ok: false, reason: 'This form is not connected.' }, 404, CORS);
    }
    const accepted = await ctx.runMutation(internal.siteForms._acceptSubmission, {
        now: Date.now(),
        siteId: parsed.site,
        visitor: await visitorKey(request),
    });
    if (!accepted.ok) {
        const retry = 'retryAfterSeconds' in accepted && accepted.retryAfterSeconds;
        return json({ ok: false, reason: accepted.reason }, accepted.status, {
            ...CORS,
            ...(retry ? { 'Retry-After': String(retry) } : {}),
        });
    }
    const where = pageLabel(request.headers.get('Origin'), parsed.page);
    const emailId = await sendMail({
        replyTo: parsed.replyTo,
        to: accepted.recipient,
        ...renderSubmissionEmail({ fields: parsed.fields, form: parsed.form, where }),
    });
    await ctx.runMutation(internal.siteForms._recordSubmission, {
        emailId: emailId ?? undefined,
        failed: !emailId,
        now: Date.now(),
        siteId: parsed.site,
    });
    return emailId
        ? json({ ok: true }, 200, CORS)
        : json({ ok: false, reason: 'The message could not be sent. Try again.' }, 502, CORS);
});
