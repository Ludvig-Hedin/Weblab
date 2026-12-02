#!/usr/bin/env node
/**
 * Live QA for grid, gradients and set-here marks (web editor, DEV backend only).
 *
 * Owner (Clerk test account) on a blank cloud project at 1440: the starter's
 * text block becomes a 2-column grid, the heading spans 2 columns (Grid child),
 * the page gets a gradient (angle 90, a third stop), with Undo/Redo, the
 * set-here marks, a Tablet-frame check that Desktop-only edits stay off there,
 * and a reload. Each step checks the canvas DOM and the saved page file (read
 * back through the sandbox server as the owner).
 *
 * Built on scripts/qa/web-editor-cloud-saving.mjs (same sign-in and project
 * flow). Original description of that script follows.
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
const OUT_DIR = process.env.OUT_DIR ?? path.join(process.env.TMPDIR ?? '/tmp', 'weblab-grid-gradient-qa');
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
const log = (...a) => console.log(`[grid-gradient ${tag}]`, ...a);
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


const P = '[@media(min-width:1440px)]:';

/** Computed styles of the heading, its block and the page `main` in the Desktop frame. */
async function canvasState(page) {
    for (let i = 0; i < 5; i++) {
        const f = await waitPreview(page);
        try {
            return await f.getByText(TARGET_TEXT).first().evaluate((h1) => {
                const block = h1.parentElement;
                const main = block?.parentElement;
                const cs = (el) => (el ? getComputedStyle(el) : null);
                return {
                    blockClass: block?.className ?? '',
                    blockDisplay: cs(block)?.display,
                    blockCols: cs(block)?.gridTemplateColumns,
                    h1Class: h1.className,
                    h1Column: `${cs(h1)?.gridColumnStart} / ${cs(h1)?.gridColumnEnd}`,
                    mainClass: main?.className ?? '',
                    mainBg: cs(main)?.backgroundImage,
                };
            });
        } catch {
            await page.waitForTimeout(1500);
        }
    }
    return null;
}

async function clickHeading(page) {
    await selectHeading(page);
}

/** Select the heading, then walk up with the Select Parent hotkey. */
async function selectUp(page, levels) {
    await clickHeading(page);
    await page.locator('body').focus().catch(() => {});
    for (let i = 0; i < levels; i++) {
        await page.keyboard.press('ArrowUp');
        await page.waitForTimeout(900);
    }
}

async function commitField(page, label, value) {
    const field = page.getByLabel(label, { exact: true }).first();
    await field.scrollIntoViewIfNeeded().catch(() => {});
    await field.click();
    await field.fill(value);
    await field.press('Enter');
}

/** Wait for the panel's set-here dot on a group label (re-read after a save lands). */
async function markOn(page, groupLabel, timeout = 15_000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
        const has = await page.evaluate((label) => {
            const spans = [...document.querySelectorAll('[data-set-here]')];
            return spans.some((dot) => (dot.parentElement?.textContent ?? '').trim() === label);
        }, groupLabel);
        if (has) return true;
        await page.waitForTimeout(700);
    }
    return false;
}

async function markOff(page, groupLabel) {
    return !(await page.evaluate((label) => [...document.querySelectorAll('[data-set-here]')]
        .some((dot) => (dot.parentElement?.textContent ?? '').trim() === label), groupLabel));
}

async function savedFile(client) {
    const r = await outcome(client.sandbox.fileRead.query({ sandboxId, path: FILE }));
    return r.ok ? String(r.value?.content ?? '') : '';
}

async function waitSaved(client, test, timeout = 20_000) {
    const end = Date.now() + timeout;
    let text = '';
    while (Date.now() < end) {
        text = await savedFile(client);
        if (test(text)) return text;
        await new Promise((r) => setTimeout(r, 1000));
    }
    return text;
}

let failed = null;
let projectId = null;
let sandboxId = null;
let FILE = 'src/app/page.tsx';
try {
    const owner = await newSession('owner');
    const p = owner.page;
    await signIn(p, OWNER, 'owner');
    let createToken = await convexToken(p);
    if (!createToken) {
        // The session can land a moment after the redirect; reload once.
        await p.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
        createToken = await convexToken(p);
    }
    if (!createToken) throw new Error('no Convex token after sign-in');
    const created = await fetch(`${CONVEX_URL}/api/action`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${createToken}` },
        body: JSON.stringify({ path: 'projectActions:createBlank', args: { framework: 'nextjs' }, format: 'json' }),
    }).then(async (r) => ({ http: r.status, ...(await r.json().catch(() => ({}))) }));
    mark('createBlank as owner', { http: created.http, status: created.status });
    if (created.status !== 'success') throw new Error(`createBlank failed: ${JSON.stringify(created).slice(0, 200)}`);
    await p.goto(`${BASE_URL}/project/${created.value.projectId}`, { waitUntil: 'commit', timeout: 180_000 });
    await p.waitForURL(/\/project\/[a-z0-9]+/, { timeout: 300_000 });
    projectId = /\/project\/([a-z0-9]+)/.exec(p.url())[1];
    await waitPreview(p);
    mark('preview loaded', { projectId });
    await shot(p, '1-preview');

    const ownerToken = await convexToken(p);
    const branches = await convexQuery(ownerToken, 'branches:getByProjectId', { projectId });
    sandboxId = branches?.value?.[0]?.sandboxId ?? branches?.value?.[0]?.branch?.sandboxId ?? null;
    const sc = sandboxClient(ownerToken);
    FILE = await pageFile(sc.client, sandboxId);
    const original = await savedFile(sc.client);
    await writeFile(path.join(OUT_DIR, `${tag}-0-original.tsx`), original);

    // ── Grid: the text block becomes 2 columns ──
    await selectUp(p, 1);
    await p.getByRole('radio', { name: 'Grid', exact: true }).first().click({ timeout: 15_000 });
    await p.waitForTimeout(2500);
    await commitField(p, 'Number of columns', '2');
    await p.waitForTimeout(5000);
    await shot(p, '2-grid-columns');
    let s = await canvasState(p);
    mark('canvas after grid', s);
    check('canvas: block is a grid with 2 columns', s?.blockDisplay === 'grid' && (s?.blockCols ?? '').trim().split(/\s+/).length === 2, s);
    let file = await waitSaved(sc.client, (t) => t.includes(`${P}grid-cols-[repeat(2,_1fr)]`));
    const blockClasses = (file.match(/<div className="([^"]*)"/)?.[1] ?? '').split(/\s+/);
    check('file: Desktop-scoped grid and 2 columns', blockClasses.includes(`${P}grid`) && blockClasses.includes(`${P}grid-cols-[repeat(2,_1fr)]`), blockClasses);
    check('mark: Flow and Columns show set here, Padding does not', (await markOn(p, 'Flow')) && (await markOn(p, 'Columns')) && (await markOff(p, 'Padding')));
    await shot(p, '3-grid-marks');

    // ── Grid child: the heading spans 2 columns ──
    await clickHeading(p);
    await p.waitForTimeout(1500);
    const gridChildVisible = await p.getByText('Grid child', { exact: true }).first().isVisible().catch(() => false);
    check('panel: Grid child shows for an item in a grid', gridChildVisible);
    await commitField(p, 'Column span', '2');
    await p.waitForTimeout(5000);
    s = await canvasState(p);
    mark('canvas after span', s);
    check('canvas: heading spans 2 columns', /span 2/.test(s?.h1Column ?? ''), s?.h1Column);
    file = await waitSaved(sc.client, (t) => t.includes(`${P}col-span-2`));
    check('file: heading has the Desktop-scoped span class', file.includes(`${P}col-span-2`), file.match(/<h1 className="[^"]*"/)?.[0]);
    check('mark: Column shows set here', await markOn(p, 'Column'));
    // The heading's size (`text-2xl`) is set on the base (Phone) frame, not
    // here, so Font carries no mark on Desktop.
    check('mark: Font is not marked on Desktop (set on the base frame)', await markOff(p, 'Font'));
    await shot(p, '4-grid-child');

    // ── Gradient on main ──
    await selectUp(p, 2);
    const bgTrigger = p.getByRole('button', { name: 'Background', exact: true }).first();
    await bgTrigger.scrollIntoViewIfNeeded().catch(() => {});
    if ((await bgTrigger.getAttribute('aria-expanded').catch(() => 'true')) !== 'true') await bgTrigger.click().catch(() => {});
    await p.getByRole('radio', { name: 'Gradient', exact: true }).first().click({ timeout: 15_000 });
    await p.waitForTimeout(5000);
    await shot(p, '5-gradient-on');
    s = await canvasState(p);
    check('canvas: page has a gradient', /linear-gradient\(/.test(s?.mainBg ?? ''), s?.mainBg);
    await commitField(p, 'Angle', '90');
    await p.waitForTimeout(5000);
    s = await canvasState(p);
    check('canvas: gradient runs at 90deg', /linear-gradient\(90deg/.test(s?.mainBg ?? ''), s?.mainBg);
    await p.getByRole('button', { name: 'Add stop', exact: true }).first().click();
    await p.waitForTimeout(5000);
    s = await canvasState(p);
    const stops = (bg) => ((bg ?? '').match(/\d+(?:\.\d+)?%/g) ?? []).length;
    check('canvas: a third stop is added', stops(s?.mainBg) === 3, s?.mainBg);
    file = await waitSaved(sc.client, (t) => /bg-\[linear-gradient\(90deg[^\]]*50%/.test(t));
    check('file: Desktop-scoped gradient with three stops', new RegExp(`${P.replace(/[[\]()]/g, '\\$&')}bg-\\[linear-gradient\\(90deg`).test(file) && /50%/.test(file), file.match(/<main[\s\S]*?className="[^"]*"/)?.[0]);
    check('mark: Gradient shows set here', await markOn(p, 'Gradient'));
    await shot(p, '6-gradient-edited');

    // ── Undo / Redo (before reload: history is per tab) ──
    await p.getByRole('button', { name: /^Undo/ }).first().click({ timeout: 10_000 });
    await p.waitForTimeout(2500);
    s = await canvasState(p);
    check('Undo: canvas back to two stops', stops(s?.mainBg) === 2, s?.mainBg);
    file = await waitSaved(sc.client, (t) => !/bg-\[linear-gradient\(90deg[^\]]*50%/.test(t));
    check('Undo: file back to two stops', /bg-\[linear-gradient\(90deg/.test(file) && !/bg-\[linear-gradient\(90deg[^\]]*50%/.test(file));
    await shot(p, '7-after-undo');
    await p.getByRole('button', { name: /^Redo/ }).first().click({ timeout: 10_000 });
    await p.waitForTimeout(7000);
    s = await canvasState(p);
    check('Redo: canvas has three stops again', stops(s?.mainBg) === 3, s?.mainBg);
    file = await waitSaved(sc.client, (t) => /bg-\[linear-gradient\(90deg[^\]]*50%/.test(t));
    check('Redo: file has three stops again', /bg-\[linear-gradient\(90deg[^\]]*50%/.test(file));
    await writeFile(path.join(OUT_DIR, `${tag}-8-saved-after-redo.tsx`), file);

    // ── Reload: everything comes back ──
    await p.reload({ waitUntil: 'commit' });
    await p.waitForTimeout(6000);
    s = await canvasState(p);
    mark('canvas after reload', s);
    check('reload: grid, span and gradient persist', s?.blockDisplay === 'grid' && /span 2/.test(s?.h1Column ?? '') && stops(s?.mainBg) === 3 && /90deg/.test(s?.mainBg ?? ''), s);
    // The canvas text shows before the editor has wired selection up again;
    // select until the block's grid controls appear.
    for (let i = 0; i < 4; i++) {
        await p.waitForTimeout(3000);
        await selectUp(p, 1);
        if (await p.getByLabel('Number of columns', { exact: true }).first().isVisible().catch(() => false)) break;
    }
    // The panel reads the saved classes a moment after selection; poll.
    let columnsValue = '';
    for (let i = 0; i < 20 && columnsValue !== '2'; i++) {
        columnsValue = await p.getByLabel('Number of columns', { exact: true }).first().inputValue().catch(() => '');
        if (columnsValue !== '2') await p.waitForTimeout(750);
    }
    check('reload: Columns reads 2 and is marked', columnsValue === '2' && (await markOn(p, 'Columns')), columnsValue);
    await shot(p, '9-after-reload');

    sc.close();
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
await stopSandboxes([sandboxId], log);
await writeFile(path.join(OUT_DIR, `${tag}-timeline.json`), JSON.stringify({ projectId, sandboxId, timeline, checks }, null, 2));
await writeFile(path.join(OUT_DIR, `${tag}-console-errors.txt`), consoleErrors.join('\n'));
await browser.close();
const bad = checks.filter((c) => !c.ok).length;
log(`checks ${checks.length - bad}/${checks.length}${failed ? `, FAILED ${failed}` : ''}`);
process.exit(failed || bad ? 1 : 0);
