#!/usr/bin/env node
/**
 * Live QA for safe cloud saving (web editor, DEV backend only).
 *
 * Owner (Clerk test account): sign in, Start blank → cloud project opens and
 * the preview loads; set the page's background colour; check the canvas DOM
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

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const SANDBOX_WS = process.env.SANDBOX_WS ?? 'ws://localhost:8081/trpc';
const CONVEX_URL = process.env.CONVEX_URL;
const WIDTH = Number(process.env.WIDTH ?? 1440);
const HEIGHT = Number(process.env.HEIGHT ?? 900);
const THEME = process.env.THEME ?? 'light';
const OUT_DIR = process.env.OUT_DIR ?? path.join(process.env.TMPDIR ?? '/tmp', 'weblab-cloud-saving-qa');
const OWNER = process.env.QA_EMAIL ?? 'weblab.qa+clerk_test@example.com';
const OUTSIDER = process.env.QA_OUTSIDER_EMAIL ?? 'weblab.qa.outsider+clerk_test@example.com';
const OTP = '424242';
const COLOR = '1E40AF';
const tag = `${WIDTH}-${THEME}`;
if (!CONVEX_URL) throw new Error('CONVEX_URL is required');
await mkdir(OUT_DIR, { recursive: true });

const t0 = Date.now();
const timeline = [];
const checks = [];
const log = (...a) => console.log(`[cloud-saving ${tag}]`, ...a);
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
const convexToken = (page) => page.evaluate(async () => {
    const clerk = window.Clerk;
    return clerk?.session ? clerk.session.getToken({ template: 'convex' }) : null;
});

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
        if (f && (await f.locator('main').count().catch(() => 0)) > 0) return f;
        await page.waitForTimeout(3000);
    }
    throw new Error(`preview never loaded; frames: ${page.frames().map((f) => f.url()).join(' | ')}`);
}

async function selectMain(page) {
    const f = await waitPreview(page);
    await page.waitForTimeout(1500);
    const frameBox = await (await f.frameElement()).boundingBox();
    const vw = await f.evaluate(() => window.innerWidth);
    const scale = frameBox.width / vw;
    await page.mouse.click(frameBox.x + 200 * scale, frameBox.y + 120 * scale);
    await page.waitForTimeout(1500);
    return f;
}

async function mainBackground(page) {
    for (let i = 0; i < 5; i++) {
        const f = await waitPreview(page);
        try {
            return await f.locator('main').first().evaluate((el) => ({ className: el.className, bg: getComputedStyle(el).backgroundColor }));
        } catch {
            await page.waitForTimeout(1500);
        }
    }
    return null;
}

let failed = null;
let projectId = null;
let sandboxId = null;
let ownerToken = null;
try {
    // ── Owner ────────────────────────────────────────────────────────────
    const owner = await newSession('owner');
    const p = owner.page;
    await signIn(p, OWNER, 'owner');
    await p.goto(`${BASE_URL}/projects/new`, { waitUntil: 'commit', timeout: 180_000 });
    await p.waitForTimeout(4000);
    await shot(p, '1-new-project');
    await p.getByText('Start blank', { exact: true }).first().click({ timeout: 120_000 });
    await p.waitForTimeout(2000);
    await shot(p, '2-start-blank');
    // A stack picker may follow; keep the default Next.js, cloud.
    for (const name of [/^Next\.?js/i, /^Cloud/i, /^Create/i, /^Continue/i]) {
        const b = p.getByRole('button', { name }).first();
        if (await b.isVisible().catch(() => false)) { await b.click().catch(() => {}); await p.waitForTimeout(1500); }
    }
    await p.waitForURL(/\/project\/[a-z0-9]+/, { timeout: 300_000 });
    projectId = /\/project\/([a-z0-9]+)/.exec(p.url())[1];
    mark('blank cloud project created', { projectId });
    await waitPreview(p);
    mark('preview loaded');
    await shot(p, '3-preview-loaded');
    check('blank cloud project opens and the preview loads', true);

    ownerToken = await convexToken(p);
    const branches = await convexQuery(ownerToken, 'branches:getByProjectId', { projectId });
    sandboxId = branches?.value?.[0]?.sandboxId ?? branches?.value?.[0]?.branch?.sandboxId ?? null;
    mark('owner branch', { sandboxId, status: branches.status });
    check('owner can read their branch', branches.status === 'success' && !!sandboxId);

    await selectMain(p);
    await p.getByRole('button', { name: 'Background', exact: true }).first().scrollIntoViewIfNeeded().catch(() => {});
    const bgTrigger = p.getByRole('button', { name: 'Background', exact: true }).first();
    if ((await bgTrigger.getAttribute('aria-expanded').catch(() => 'true')) !== 'true') await bgTrigger.click().catch(() => {});
    await p.getByRole('radio', { name: 'Solid' }).first().click({ timeout: 10_000 }).catch(() => p.getByLabel('Solid').first().click());
    await p.waitForTimeout(2500);
    const hex = p.getByLabel('Hex value').first();
    await hex.click();
    await hex.fill(COLOR);
    await hex.press('Enter');
    await p.waitForTimeout(6000);
    await shot(p, '4-background-set');
    const after = await mainBackground(p);
    mark('canvas after edit', after);
    check('canvas shows the new background', after?.bg === 'rgb(30, 64, 175)', after);

    const sc = sandboxClient(ownerToken);
    const saved = await outcome(sc.client.sandbox.fileRead.query({ sandboxId, path: 'src/app/page.tsx' }));
    const savedText = JSON.stringify(saved.value ?? saved).slice(0, 600);
    mark('owner reads saved file', { ok: saved.ok, file: savedText });
    check('saved file has the background class', saved.ok && /bg-\[#1e40af\]|bg-\[#1E40AF\]/i.test(savedText), savedText);

    await p.reload({ waitUntil: 'commit' });
    await p.waitForTimeout(5000);
    const reloaded = await mainBackground(p);
    check('reload keeps the background', reloaded?.bg === 'rgb(30, 64, 175)', reloaded);
    await shot(p, '5-after-reload');

    await selectMain(p);
    await p.getByRole('button', { name: /^Undo/ }).first().click({ timeout: 10_000 }).catch(() => p.keyboard.press('Control+z'));
    await p.waitForTimeout(8000);
    const undone = await outcome(sc.client.sandbox.fileRead.query({ sandboxId, path: 'src/app/page.tsx' }));
    const undoneText = JSON.stringify(undone.value ?? undone).slice(0, 600);
    check('Undo removes the class from the saved file', undone.ok && !/1e40af/i.test(undoneText), undoneText);
    const afterUndo = await mainBackground(p);
    check('canvas after Undo has no blue background', afterUndo?.bg !== 'rgb(30, 64, 175)', afterUndo);
    await shot(p, '6-after-undo');
    sc.close();
    await owner.context.close();

    // ── Outsider ─────────────────────────────────────────────────────────
    const outsider = await newSession('outsider');
    const q = outsider.page;
    await signIn(q, OUTSIDER, 'outsider');
    await q.goto(`${BASE_URL}/project/${projectId}`, { waitUntil: 'commit', timeout: 180_000 });
    await q.waitForTimeout(12_000);
    await shot(q, '7-outsider-editor');
    const outsiderBody = (await q.locator('body').innerText().catch(() => '')).slice(0, 400);
    const outsiderFrame = canvasFrame(q);
    mark('outsider opens the owner project', { url: q.url(), text: outsiderBody, canvas: !!outsiderFrame });
    check('editor does not show the owner project to an outsider', !outsiderFrame, { url: q.url() });

    const outsiderToken = await convexToken(q);
    const viaConvex = await convexQuery(outsiderToken, 'branches:getByProjectId', { projectId });
    check('Convex refuses the outsider', viaConvex.status === 'error', viaConvex.errorMessage?.slice(0, 120));
    const oc = sandboxClient(outsiderToken);
    const read = await outcome(oc.client.sandbox.fileRead.query({ sandboxId, path: 'src/app/page.tsx' }));
    const write = await outcome(oc.client.sandbox.fileWrite.mutate({ sandboxId, path: 'src/app/page.tsx', content: 'pwned' }));
    const cmd = await outcome(oc.client.sandbox.commandRun.mutate({ sandboxId, command: 'cat src/app/page.tsx' }));
    const forged = await outcome(oc.client.sandbox.fileRead.query({ sandboxId: 'sbx_forged0000', path: 'src/app/page.tsx' }));
    mark('outsider direct requests', { read, write, cmd, forged });
    check('sandbox server refuses outsider read', !read.ok && read.code === 'FORBIDDEN', read);
    check('sandbox server refuses outsider write', !write.ok && write.code === 'FORBIDDEN', write);
    check('sandbox server refuses outsider command', !cmd.ok && cmd.code === 'FORBIDDEN', cmd);
    check('forged sandbox id gets the same refusal', !forged.ok && forged.code === 'FORBIDDEN' && forged.message === read.message, forged);
    oc.close();
    await outsider.context.close();

    const anon = sandboxClient(null);
    const anonRead = await outcome(anon.client.sandbox.fileRead.query({ sandboxId, path: 'src/app/page.tsx' }));
    check('signed-out request is refused', !anonRead.ok && anonRead.code === 'UNAUTHORIZED', anonRead);
    anon.close();

    // The owner's file is untouched by the outsider's attempts.
    const oc2 = sandboxClient(ownerToken);
    const final = await outcome(oc2.client.sandbox.fileRead.query({ sandboxId, path: 'src/app/page.tsx' }));
    check('owner file unchanged by the outsider', final.ok && !JSON.stringify(final.value).includes('pwned'));
    oc2.close();
} catch (err) {
    failed = err.message.split('\n')[0];
    log('FAILED', failed);
}

await writeFile(path.join(OUT_DIR, `${tag}-timeline.json`), JSON.stringify({ projectId, sandboxId, timeline, checks }, null, 2));
await writeFile(path.join(OUT_DIR, `${tag}-console-errors.txt`), consoleErrors.join('\n'));
await browser.close();
const bad = checks.filter((c) => !c.ok).length;
log(`checks ${checks.length - bad}/${checks.length}${failed ? `, FAILED ${failed}` : ''}`);
process.exit(failed || bad ? 1 : 0);
