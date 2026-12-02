#!/usr/bin/env node
/**
 * Live QA for the "Start blank" entry (web dashboard, DEV backend only).
 *
 * Signed in as the Clerk test owner: /projects/new shows "Start blank
 * project" where Convex reports blank cloud projects as available; a click
 * creates a blank cloud site and opens the editor with the preview loaded.
 * Run at desktop (1440) and phone (390) widths, light and dark.
 *
 * Built on scripts/qa/web-editor-cloud-saving.mjs (same sign-in). Its
 * original description follows.
 *
 * Live QA for safe cloud saving (web editor, DEV backend only).
 *
 * Owner (Clerk test account): sign in, Start blank → cloud project opens and
 * the preview loads; set the starter heading's text colour; check the canvas DOM
 * and the saved file (read back through the sandbox server as the owner);
 * reload; Undo. Outsider (a second Clerk test account, own workspace): the
 * editor refuses the owner's project, and direct sandbox-server and Convex
 * requests with the outsider's token are refused; a signed-out request too.
 *
 * Usage (web client on BASE_URL with its sandbox server on SANDBOX_WS):
 *   BASE_URL=http://localhost:3000 SANDBOX_WS=ws://localhost:8081/trpc \
 *   CONVEX_URL=https://<dev>.convex.cloud THEME=light \
 *     node scripts/qa/web-editor-cloud-saving.mjs
 *
 * DEV ONLY: `+clerk_test` emails verify with OTP 424242 on pk_test keys.
 */
import { chromium } from 'playwright';
import { createTRPCClient, createWSClient, wsLink } from '@trpc/client';
import superjson from 'superjson';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { stopSandboxes } from './lib/stop-sandboxes.mjs';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const SANDBOX_WS = process.env.SANDBOX_WS ?? 'ws://localhost:8081/trpc';
const CONVEX_URL = process.env.CONVEX_URL;
const WIDTH = Number(process.env.WIDTH ?? 1440);
const HEIGHT = Number(process.env.HEIGHT ?? 900);
const THEME = process.env.THEME ?? 'light';
const OUT_DIR = process.env.OUT_DIR ?? path.join(process.env.TMPDIR ?? '/tmp', 'weblab-start-blank-qa');
const OWNER = process.env.QA_EMAIL ?? 'weblab.qa+clerk_test@example.com';
const OUTSIDER = process.env.QA_OUTSIDER_EMAIL ?? 'weblab.qa.outsider+clerk_test@example.com';
const OTP = '424242';
const COLOR = '1E40AF';
// The blank cloud starter page shows this heading.
const TARGET_TEXT = 'Hello from Weblab';
const tag = `${WIDTH}-${THEME}`;
if (!CONVEX_URL) throw new Error('CONVEX_URL is required');
await mkdir(OUT_DIR, { recursive: true });

const t0 = Date.now();
const timeline = [];
const checks = [];
const log = (...a) => console.log(`[start-blank ${tag}]`, ...a);
const mark = (name, data) => {
    timeline.push({ t: Number(((Date.now() - t0) / 1000).toFixed(1)), name, ...(data ? { data } : {}) });
    log(name, data ? JSON.stringify(data).slice(0, 400) : '');
};
const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok, detail });
    log(ok ? 'PASS' : 'FAIL', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 300));
};

const browser = await chromium.launch({ headless: true });
const consoleErrors = [];
const openSessions = [];

async function newSession(label) {
    const context = await browser.newContext({
        viewport: { width: WIDTH, height: HEIGHT },
        colorScheme: THEME,
        recordVideo: { dir: path.join(OUT_DIR, `video-${tag}-${label}`), size: { width: WIDTH, height: HEIGHT } },
    });
    const page = await context.newPage();
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`${label}: ${m.text().slice(0, 300)}`); });
    page.on('pageerror', (e) => consoleErrors.push(`${label} pageerror: ${e.message.slice(0, 300)}`));
    page.on('dialog', (d) => d.accept().catch(() => {}));
    openSessions.push({ label, context, page });
    return { context, page };
}

const shot = (page, name) => page.screenshot({ path: path.join(OUT_DIR, `${tag}-${name}.png`) }).catch(() => {});

async function signIn(page, email, label) {
    await page.goto(`${BASE_URL}/sign-in`, { waitUntil: 'domcontentloaded', timeout: 240_000 });
    await page.waitForTimeout(2500);
    if (!/\/projects|\/w\//.test(page.url())) {
        await page.locator('input[type="email"]').first().fill(email, { timeout: 120_000 });
        await page.keyboard.press('Enter');
        const otp = page.locator('input[data-input-otp="true"]').first();
        const ok = await otp.waitFor({ state: 'visible', timeout: 30_000 }).then(() => true, () => false);
        if (!ok) {
            // First use of this test identity: create it through sign-up.
            mark(`${label}: no account yet, signing up`);
            await page.goto(`${BASE_URL}/sign-up`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
            await page.locator('input[type="email"]').first().fill(email, { timeout: 60_000 });
            await page.keyboard.press('Enter');
            await otp.waitFor({ state: 'visible', timeout: 60_000 });
        }
        await otp.fill(OTP);
        const verify = page.getByRole('button', { name: /^Verify$/ });
        if (await verify.count()) await verify.first().click().catch(() => {});
        await page.waitForURL((u) => !/sign-(in|up)/.test(u.pathname), { timeout: 120_000 });
    }
    await page.waitForTimeout(3000);
    if (await page.getByText('Choose your workspace').isVisible().catch(() => false)) {
        await page.getByText('Advanced', { exact: true }).first().click();
        await page.waitForTimeout(3000);
    }
    mark(`${label}: signed in`, { url: page.url() });
}

/** The signed-in user's Convex-template Clerk token, as the editor uses it. */
async function convexToken(page) {
    for (let i = 0; i < 30; i++) {
        const token = await page.evaluate(async () => {
            const clerk = window.Clerk;
            return clerk?.session ? clerk.session.getToken({ template: 'convex' }) : null;
        }).catch(() => null);
        if (token) return token;
        await page.waitForTimeout(1000);
    }
    return null;
}

async function convexQuery(token, fn, args) {
    const res = await fetch(`${CONVEX_URL}/api/query`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ path: fn, args, format: 'json' }),
    });
    return res.json();
}

function sandboxClient(token) {
    const wsClient = createWSClient({
        url: SANDBOX_WS,
        connectionParams: async () => ({ token: token ?? '' }),
        WebSocket: globalThis.WebSocket,
    });
    const client = createTRPCClient({ links: [wsLink({ client: wsClient, transformer: superjson })] });
    return { client, close: () => wsClient.close() };
}

async function outcome(promise) {
    try {
        const value = await promise;
        return { ok: true, value };
    } catch (e) {
        return { ok: false, code: e?.data?.code ?? e?.code ?? null, message: String(e?.message ?? e).slice(0, 200) };
    }
}

function canvasFrame(page) {
    return page.frames().find((f) => f !== page.mainFrame() && /vercel\.run|vercel\.app|sandbox/.test(f.url()));
}

async function waitPreview(page, timeout = 420_000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
        const f = canvasFrame(page);
        if (f && (await f.getByText(TARGET_TEXT).count().catch(() => 0)) > 0) return f;
        await page.waitForTimeout(3000);
    }
    throw new Error(`preview never loaded; frames: ${page.frames().map((f) => f.url()).join(' | ')}`);
}

async function selectHeading(page) {
    const f = await waitPreview(page);
    await page.waitForTimeout(1500);
    const frameBox = await (await f.frameElement()).boundingBox();
    const inner = await f.getByText(TARGET_TEXT).first().evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2, vw: window.innerWidth };
    });
    const scale = frameBox.width / inner.vw;
    await page.mouse.click(frameBox.x + inner.x * scale, frameBox.y + inner.y * scale);
    await page.waitForTimeout(1500);
    return f;
}

async function headingStyle(page) {
    for (let i = 0; i < 5; i++) {
        const f = await waitPreview(page);
        try {
            return await f.getByText(TARGET_TEXT).first().evaluate((el) => ({
                tag: el.tagName,
                className: el.className,
                color: getComputedStyle(el).color,
            }));
        } catch {
            await page.waitForTimeout(1500);
        }
    }
    return null;
}

/** The starter page's source file (src/app or app router root). */
async function pageFile(client, sandboxId) {
    for (const candidate of ['src/app/page.tsx', 'app/page.tsx', 'src/app/page.jsx', 'app/page.jsx']) {
        const r = await outcome(client.sandbox.fileRead.query({ sandboxId, path: candidate }));
        if (r.ok && JSON.stringify(r.value).includes(TARGET_TEXT)) return candidate;
    }
    return 'app/page.tsx';
}


let failed = null;
let projectId = null;
let siteSandboxId = null;
try {
    const owner = await newSession('owner');
    const p = owner.page;
    await signIn(p, OWNER, 'owner');
    const token = await convexToken(p);
    const available = await convexQuery(token, 'projects:cloudBlankAvailable', {});
    check('Convex reports blank cloud projects available on DEV', available.status === 'success' && available.value === true, available);

    await p.goto(`${BASE_URL}/projects/new`, { waitUntil: 'domcontentloaded', timeout: 300_000 });
    const button = p.getByRole('button', { name: 'Start blank project' }).first();
    const shown = await button.waitFor({ state: 'visible', timeout: 120_000 }).then(() => true, () => false);
    await p.waitForTimeout(1500);
    await shot(p, '1-new-project');
    check('"Start blank project" shows on the new-project page', shown);
    const box = await button.boundingBox().catch(() => null);
    check('the entry fits the screen width', !!box && box.x >= 0 && box.x + box.width <= WIDTH, box);

    if (process.env.SHOW_ONLY === '1') {
        // Creating a site needs Vercel Sandbox allowance; this mode proves the
        // entry and its layout only.
        await button.hover().catch(() => {});
        await p.waitForTimeout(800);
        await shot(p, '1b-hover');
        throw new Error('SHOW_ONLY: stopped before creating a site');
    }
    await button.click();
    await p.waitForTimeout(1200);
    await shot(p, '2-creating');
    await p.waitForURL(/\/project\/[a-z0-9]+/, { timeout: 300_000 });
    projectId = /\/project\/([a-z0-9]+)/.exec(p.url())[1];
    mark('editor opened', { projectId });
    check('a click creates a blank cloud site and opens the editor', !!projectId);
    await waitPreview(p);
    await p.waitForTimeout(1500);
    await shot(p, '3-editor-preview');
    check('the preview loads the starter page', true);

    const branches = await convexQuery(token, 'branches:getByProjectId', { projectId });
    siteSandboxId = branches?.value?.[0]?.sandboxId ?? branches?.value?.[0]?.branch?.sandboxId ?? null;
    const runtime = branches?.value?.[0]?.runtimeMetadata ?? branches?.value?.[0]?.branch?.runtimeMetadata;
    check('the new site is a cloud (Vercel Sandbox) project', branches.status === 'success' && !!(branches?.value?.[0]?.sandboxId ?? branches?.value?.[0]?.branch?.sandboxId), runtime?.runtime ?? null);
    await owner.context.close();
} catch (err) {
    failed = err.message.split('\n')[0];
    log('FAILED', failed);
    for (const s of openSessions) {
        await s.page.screenshot({ path: path.join(OUT_DIR, `${tag}-failed-${s.label}.png`) }).catch(() => {});
    }
}
for (const s of openSessions) await s.context.close().catch(() => {});
// Stop the test site now instead of letting it idle until its timeout.
await stopSandboxes([siteSandboxId], log);
await writeFile(path.join(OUT_DIR, `${tag}-timeline.json`), JSON.stringify({ projectId, timeline, checks }, null, 2));
await writeFile(path.join(OUT_DIR, `${tag}-console-errors.txt`), consoleErrors.join('\n'));
await browser.close();
const bad = checks.filter((c) => !c.ok).length;
log(`checks ${checks.length - bad}/${checks.length}${failed ? `, FAILED ${failed}` : ''}`);
process.exit(failed || bad ? 1 : 0);
