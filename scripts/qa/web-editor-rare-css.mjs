#!/usr/bin/env node
/**
 * Live QA for the web editor's rare-CSS style sections (Effects, Transitions,
 * Transforms, Cursor, rotate/flip). Launches the desktop shell against a local
 * web client on the DEV backend, signs in with the Clerk test account, opens a
 * disposable local Next.js + Tailwind v4 site, edits the page heading and
 * checks the canvas DOM, the saved source, a reload and Undo.
 *
 * Usage (web client on BASE_URL first; Linux needs xvfb-run):
 *   BASE_URL=http://localhost:3000 PROJECT_DIR=/path/to/test-site WIDTH=1440 THEME=light \
 *     node scripts/qa/web-editor-rare-css.mjs
 *
 * DEV ONLY: `+clerk_test` emails verify with OTP 424242 on pk_test keys.
 * PROJECT_DIR must be a throwaway site; the editor writes to a private copy.
 */
import { _electron as electron, chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const PROJECT_DIR = process.env.PROJECT_DIR;
const WIDTH = Number(process.env.WIDTH ?? 1440);
const HEIGHT = Number(process.env.HEIGHT ?? 900);
const THEME = process.env.THEME ?? 'light';
const OUT_DIR = process.env.OUT_DIR ?? path.join(process.env.TMPDIR ?? '/tmp', 'weblab-rare-css-qa');
const QA_EMAIL = process.env.QA_EMAIL ?? 'weblab.qa+clerk_test@example.com';
const QA_OTP = process.env.QA_OTP ?? '424242';
const PHASES = (process.env.PHASES ?? 'open,prepare,install,preview,edit,undo,redo,reload,control').split(',');
const desktopDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../apps/desktop');
const tag = `${WIDTH}-${THEME}`;

if (!PROJECT_DIR) {
    console.error('PROJECT_DIR is required');
    process.exit(2);
}
await mkdir(OUT_DIR, { recursive: true });

const t0 = Date.now();
const timeline = [];
const log = (...a) => console.log(`[rare-css ${tag}]`, ...a);
const mark = (name, data) => {
    timeline.push({ t: Number(((Date.now() - t0) / 1000).toFixed(1)), name, ...(data ? { data } : {}) });
    log(name, data ? JSON.stringify(data) : '');
};
const consoleErrors = [];
const checks = [];
const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok, detail });
    log(ok ? 'PASS' : 'FAIL', name, detail ? JSON.stringify(detail) : '');
};

const app = await electron.launch({
    args: ['--no-sandbox', desktopDir],
    env: { ...process.env, NEXT_PUBLIC_SITE_URL: BASE_URL },
    timeout: 90_000,
    ...(process.env.RECORD === '1'
        ? { recordVideo: { dir: path.join(OUT_DIR, `video-${tag}`), size: { width: WIDTH, height: HEIGHT } } }
        : {}),
});
await app.evaluate(({ dialog, nativeTheme }, { dir, theme }) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    nativeTheme.themeSource = theme;
}, { dir: PROJECT_DIR, theme: THEME });

// Development builds also open a DevTools window; drive the app window.
async function appWindow() {
    for (let i = 0; i < 120; i++) {
        const hrefs = await app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows().map((w) => w.webContents.getURL()));
        if (i % 10 === 0) log('windows', JSON.stringify(hrefs), app.windows().length);
        if (hrefs.some((h) => h.startsWith(BASE_URL) || h.startsWith('chrome-error:'))) {
            for (const w of app.windows()) {
                if (w.url().startsWith('devtools:')) continue;
                if (w.url().startsWith('chrome-error:')) await w.goto(`${BASE_URL}/sign-in?native=1`, { waitUntil: 'commit' });
                return w;
            }
        }
        await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`no app window; windows: ${app.windows().map((w) => w.url()).join(' | ')}`);
}
const page = await appWindow();
await app.evaluate(({ BrowserWindow }, { w, h }) => {
    for (const win of BrowserWindow.getAllWindows()) {
        // The test navigates away from editors it reopens; skip the
        // "leave this page?" guard instead of racing its dialog.
        win.webContents.on('will-prevent-unload', (event) => event.preventDefault());
        win.webContents.closeDevTools();
        win.setContentSize(w, h);
    }
}, { w: WIDTH, h: HEIGHT });
page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 400));
});
page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message.slice(0, 400)}\n    ${(err.stack ?? '').split('\n').slice(1, 9).join('\n    ')}`));
page.on('dialog', (dialog) => {
    mark('dialog', { type: dialog.type(), message: dialog.message().slice(0, 200) });
    dialog.accept().catch(() => {});
});

async function shot(name) {
    const file = path.join(OUT_DIR, `${tag}-${name}.png`);
    await page.screenshot({ path: file }).catch(() => {});
}

async function clickButton(name, timeout = 60_000) {
    await page.getByRole('button', { name }).first().click({ timeout });
}

function canvasFrame() {
    return page.frames().find((f) => f !== page.mainFrame() && /^https?:\/\/(localhost|127\.0\.0\.1):\d+/.test(f.url()) && !f.url().startsWith(BASE_URL));
}

async function waitHeading(timeout = 180_000) {
    // Several frames show the page (Desktop, Tablet, Phone); edit in the widest.
    const end = Date.now() + timeout;
    while (Date.now() < end) {
        let best = null;
        let bestWidth = 0;
        for (const f of page.frames()) {
            if (f === page.mainFrame() || !/^https?:\/\/(localhost|127\.0\.0\.1):\d+/.test(f.url()) || f.url().startsWith(BASE_URL)) continue;
            const width = await f.evaluate(() => (document.querySelector('h1') ? window.innerWidth : 0)).catch(() => 0);
            if (width > bestWidth) {
                best = f;
                bestWidth = width;
            }
        }
        if (best) return best;
        await page.waitForTimeout(1500);
    }
    throw new Error(`canvas heading never appeared; frames: ${page.frames().map((f) => f.url()).join(' | ')}`);
}

async function selectHeading() {
    const f = await waitHeading();
    await page.waitForTimeout(1500);
    // The canvas draws the frame scaled, so map the heading's rect through
    // the iframe's on-screen size.
    const frameEl = await f.frameElement();
    const frameBox = await frameEl.boundingBox();
    const inner = await f.evaluate(() => {
        const r = document.querySelector('h1').getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height, vw: window.innerWidth };
    });
    const scale = frameBox.width / inner.vw;
    // Centre: a rotated heading keeps its centre, its edges move.
    await page.mouse.click(frameBox.x + (inner.x + inner.w / 2) * scale, frameBox.y + (inner.y + inner.h / 2) * scale);
    await page.waitForTimeout(1200);
    return f;
}

/** Rows in the style panel that are wider than the panel (layout overflow). */
async function panelOverflow() {
    return page.evaluate(() => {
        const viewports = [...document.querySelectorAll('[data-radix-scroll-area-viewport]')];
        const vp = viewports.find((v) => v.textContent?.includes('Effects') && v.getBoundingClientRect().left > window.innerWidth / 2);
        if (!vp) return { found: false };
        const vr = vp.getBoundingClientRect();
        const inner = vp.firstElementChild;
        const wide = [...vp.querySelectorAll('*')]
            .filter((el) => el.getBoundingClientRect().right > vr.right + 0.5 && el.getBoundingClientRect().width > 0)
            .slice(0, 8)
            .map((el) => ({ tag: el.tagName, cls: String(el.className).slice(0, 90), w: Math.round(el.getBoundingClientRect().width), text: (el.textContent || '').slice(0, 30) }));
        return { found: true, viewport: Math.round(vr.width), content: inner ? Math.round(inner.getBoundingClientRect().width) : null, display: inner ? getComputedStyle(inner).display : null, wide };
    });
}

// A save reloads the local preview, which drops the selection; select the
// heading again before the next control.
async function reselect() {
    await page.waitForTimeout(2000);
    if (await page.getByText('Select an element to edit its style properties').isVisible().catch(() => false)) {
        await selectHeading();
    }
}

function sectionOf(title) {
    return page.getByRole('button', { name: title, exact: true }).first().locator('xpath=ancestor::*[@data-state][2]');
}

async function pickOption(scope, triggerText, optionName) {
    const trigger = scope.getByRole('combobox').filter({ hasText: triggerText }).first();
    await trigger.scrollIntoViewIfNeeded();
    await trigger.click();
    await page.getByRole('option', { name: optionName, exact: true }).first().click();
    await page.waitForTimeout(2500);
}

async function headingState() {
    // The canvas iframe can reload after a save; read through a fresh handle.
    for (let attempt = 0; ; attempt++) {
        const f = await waitHeading();
        try {
            return await readHeading(f);
        } catch (err) {
            if (attempt >= 4) throw err;
            await page.waitForTimeout(1500);
        }
    }
}

async function readHeading(f) {
    return f.locator('h1').first().evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
            className: el.className,
            rotate: cs.rotate,
            transform: cs.transform,
            filter: cs.filter,
            transitionDuration: cs.transitionDuration,
            cursor: cs.cursor,
        };
    });
}

async function openSection(title) {
    const trigger = page.getByRole('button', { name: new RegExp(`^${title}$`) }).first();
    await trigger.scrollIntoViewIfNeeded();
    if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
    await page.waitForTimeout(400);
}

async function commitInput(locator, value) {
    await locator.scrollIntoViewIfNeeded();
    await locator.click();
    await locator.fill(value);
    await locator.press('Enter');
    await page.waitForTimeout(2500);
}

function privatePageSource() {
    // The editor writes to its private working copy of PROJECT_DIR, never to PROJECT_DIR itself.
    // Newest first: each "Open folder" makes a fresh private copy.
    const out = execFileSync('sh', ['-c', `grep -rl --include=page.tsx "Northwind Studio" / 2>/dev/null | grep -v "^${PROJECT_DIR}" | grep -v node_modules | grep -v "/.next/" | xargs -r ls -t | head -5`], { encoding: 'utf8' });
    return out.split('\n').filter(Boolean);
}

async function sourceHeadingClass() {
    const files = privatePageSource();
    for (const file of files) {
        const src = await readFile(file, 'utf8');
        const match = src.match(/<h1 className="([^"]*)"/);
        if (match) return { file, className: match[1] };
    }
    return { file: files[0] ?? null, className: null };
}

const runners = {
    async open() {
        mark('app window', { url: page.url() });
        if (!page.url().startsWith(`${BASE_URL}/sign-in`)) {
            await page.goto(`${BASE_URL}/sign-in?native=1`, { waitUntil: 'commit', timeout: 120_000 });
        }
        await page.waitForTimeout(5000);
        await shot('0-sign-in');
        mark('sign-in page', { url: page.url() });
        if (!/\/projects/.test(page.url())) {
            // The desktop shell signs in through the system browser and a
            // weblab:// deep link. Capture the browser hand-off, finish it in a
            // headless browser with the test account, and deliver the link.
            await app.evaluate(({ shell }) => {
                globalThis.__weblabOpened = [];
                shell.openExternal = async (url) => { globalThis.__weblabOpened.push(url); };
            });
            await page.locator('input[type="email"]').first().fill(QA_EMAIL, { timeout: 120_000 });
            await page.keyboard.press('Enter');
            let handoff = null;
            for (let i = 0; i < 60 && !handoff; i++) {
                await page.waitForTimeout(500);
                handoff = (await app.evaluate(() => globalThis.__weblabOpened ?? []))[0] ?? null;
            }
            if (!handoff) throw new Error('desktop sign-in did not hand off to the browser');
            mark('browser hand-off', { url: handoff.replace(/state=[a-f0-9]+/, 'state=…') });
            const browser = await chromium.launch({ headless: true });
            const bpage = await browser.newPage();
            const deepLink = new Promise((resolve) => {
                bpage.on('request', (r) => { if (r.url().startsWith('weblab://')) resolve(r.url()); });
                bpage.on('framenavigated', (f) => { if (f.url().startsWith('weblab://')) resolve(f.url()); });
            });
            await bpage.goto(handoff, { waitUntil: 'domcontentloaded', timeout: 120_000 });
            const email = bpage.locator('input[type="email"]').first();
            await email.waitFor({ state: 'visible', timeout: 60_000 }).catch(async (err) => {
                await bpage.screenshot({ path: path.join(OUT_DIR, `${tag}-browser-sign-in-failed.png`) }).catch(() => {});
                mark('browser sign-in page', { url: bpage.url() });
                throw err;
            });
            await email.fill(QA_EMAIL);
            await email.press('Enter');
            const otp = bpage.locator('input[data-input-otp="true"]').first();
            await otp.waitFor({ state: 'visible', timeout: 60_000 }).catch(async (err) => {
                await bpage.screenshot({ path: path.join(OUT_DIR, `${tag}-browser-sign-in-failed.png`) }).catch(() => {});
                mark('browser sign-in stuck', { url: bpage.url() });
                throw err;
            });
            await otp.fill(QA_OTP);
            const verify = bpage.getByRole('button', { name: /^Verify$/ });
            if (await verify.count()) await verify.first().click().catch(() => {});
            const link = await Promise.race([deepLink, new Promise((_, rej) => setTimeout(() => rej(new Error('no weblab:// link from the browser')), 90_000))]);
            await browser.close();
            mark('deep link received');
            await app.evaluate(({ app: electronApp }, url) => electronApp.emit('second-instance', {}, ['weblab', url], process.cwd()), link);
            await page.waitForURL(/\/projects/, { timeout: 120_000 });
        }
        mark('signed in');
        await page.waitForTimeout(3000);
        if (await page.getByText('Choose your workspace').isVisible().catch(() => false)) {
            await page.getByText('Advanced', { exact: true }).first().click();
            await page.waitForTimeout(3000);
            mark('workspace: Advanced');
        }
        await shot('0c-projects');
        const openFolder = page.getByText('Open folder', { exact: true }).first();
        if (!(await openFolder.isVisible().catch(() => false))) {
            // A reopened editor asks before leaving; the dialog is accepted above.
            for (let attempt = 0; attempt < 3; attempt++) {
                const ok = await page.goto(`${BASE_URL}/projects/new`, { waitUntil: 'commit', timeout: 120_000 })
                    .then(() => true).catch(() => false);
                await page.waitForTimeout(2000);
                if (ok && page.url().includes('/projects/new')) break;
            }
            await page.waitForTimeout(4000);
            await shot('0d-new-project');
        }
        await openFolder.click({ timeout: 60_000 });
        await page.waitForURL(/\/project\//, { timeout: 180_000 });
        await page.waitForTimeout(8000);
        mark('editor open', { url: page.url() });
    },
    async prepare() {
        const review = page.getByRole('button', { name: 'Review preparation' });
        if (!(await review.count())) return mark('no preparation needed');
        await review.first().click();
        await page.getByRole('button', { name: 'Apply reviewed changes' }).waitFor({ timeout: 120_000 });
        await clickButton('Apply reviewed changes');
        await page.waitForTimeout(5000);
        mark('prepared');
    },
    async install() {
        const install = page.getByRole('button', { name: 'Install dependencies' });
        if (!(await install.count())) return mark('dependencies already installed');
        await install.first().click();
        await page.getByText('Dependencies installed in the private copy').waitFor({ timeout: 600_000 });
        mark('dependencies installed');
    },
    async preview() {
        const start = page.getByRole('button', { name: 'Start preview' });
        if (await start.count()) await start.first().click();
        await waitHeading(300_000);
        mark('preview ready');
    },
    async edit() {
        const f = await selectHeading();
        const tagName = await page.getByText('Northwind Studio').count();
        mark('heading selected', { canvasMatches: tagName });
        await shot('1-selected');
        const before = await headingState(f);
        mark('before', before);

        await openSection('Transforms');
        await sectionOf('Transforms').getByRole('slider').nth(1).focus();
        await page.keyboard.press('PageUp');
        await page.waitForTimeout(2500);
        mark('rotate slider +10');
        await shot('2-transforms');

        await reselect();
        await openSection('Transitions');
        await commitInput(page.getByLabel('Transition duration').first(), '300');
        mark('transition 300ms');
        await shot('3-transitions');

        await reselect();
        await openSection('Effects');
        const filter = page.getByPlaceholder('blur(4px) brightness(0.9)').first();
        if (!(await filter.isVisible().catch(() => false))) {
            await sectionOf('Effects').getByRole('button', { name: /^Custom/ }).first().click().catch(() => {});
            await page.waitForTimeout(400);
        }
        await commitInput(filter, 'blur(1px)');
        mark('filter blur(1px)');
        await shot('4-effects');
        const overflow = await panelOverflow();
        mark('panel overflow after effects', overflow);
        check('style panel keeps its width', overflow.found && overflow.content <= overflow.viewport && overflow.wide.length === 0, overflow);

        await reselect();
        await openSection('Cursor');
        await pickOption(sectionOf('Cursor'), 'Type', 'Grab');
        mark('cursor grab');
        await shot('5-cursor');

        const after = await headingState(f);
        mark('canvas after edits', after);
        check('canvas rotate is 10deg', after.rotate === '10deg', after.rotate);
        check('canvas transition is 0.3s', after.transitionDuration === '0.3s', after.transitionDuration);
        check('canvas filter is blur(1px)', after.filter === 'blur(1px)', after.filter);
        check('canvas cursor is grab', after.cursor === 'grab', after.cursor);

        await page.waitForTimeout(4000);
        const source = await sourceHeadingClass();
        mark('saved source', source);
        const cls = source.className ?? '';
        check('source has rotate-[10deg]', /rotate-\[10deg\]/.test(cls), cls);
        check('source has duration-300', /\bduration-300\b/.test(cls), cls);
        check('source has blur-[1px]', /blur-\[1px\]/.test(cls), cls);
        check('source has [cursor:grab]', /\[cursor:grab\]/.test(cls), cls);
        const original = await readFile(path.join(PROJECT_DIR, 'app/page.tsx'), 'utf8');
        check('original folder untouched', !/rotate|duration-300|blur|cursor/.test(original));
    },
    async reload() {
        await page.reload();
        await page.waitForTimeout(5000);
        const f = await selectHeading();
        const state = await headingState(f);
        mark('after reload', state);
        check('reload keeps rotate', state.rotate === '10deg', state.rotate);
        check('reload keeps transition', state.transitionDuration === '0.3s', state.transitionDuration);
        check('reload keeps filter', state.filter === 'blur(1px)', state.filter);
        check('reload keeps cursor', state.cursor === 'grab', state.cursor);
        await openSection('Transitions');
        const duration = await page.getByLabel('Transition duration').first().inputValue().catch(() => null);
        check('panel reads duration back', /300/.test(duration ?? ''), duration);
        await openSection('Cursor');
        const cursorText = await sectionOf('Cursor').getByRole('combobox').filter({ hasText: 'Type' }).first().innerText().catch(() => '');
        check('panel reads cursor back', /Grab/.test(cursorText), cursorText);
        await shot('6-after-reload');
    },
    async undo() {
        for (let i = 0; i < 4; i++) {
            await page.getByRole('button', { name: /^Undo/ }).first().click({ timeout: 5_000 })
                .catch(() => page.keyboard.press('Control+z'));
            await page.waitForTimeout(2500);
        }
        await page.waitForTimeout(3000);
        const source = await sourceHeadingClass();
        mark('source after undo', source);
        check('undo restores the original classes', source.className === 'text-5xl font-semibold tracking-tight', source.className);
        await shot('6-after-undo');
        await openSection('Transitions').catch(() => {});
        const durationAfterUndo = await page.getByLabel('Transition duration').first().inputValue().catch(() => null);
        mark('panel duration after undo', { durationAfterUndo });
        check('panel shows the undone duration', !/300/.test(durationAfterUndo ?? ''), durationAfterUndo);
    },
    async control() {
        // Same undo read-back check on an older control (Layout padding), to
        // tell whether a stale panel after undo is specific to these sections.
        await selectHeading();
        await openSection('Layout');
        const paddingInput = page.getByLabel('Vertical padding').first();
        await commitInput(paddingInput, '24');
        await reselect();
        const paddingSet = await paddingInput.inputValue().catch(() => null);
        mark('control padding set', { paddingSet });
        await page.getByRole('button', { name: /^Undo/ }).first().click({ timeout: 5_000 }).catch(() => page.keyboard.press('Control+z'));
        await page.waitForTimeout(5000);
        const paddingAfterUndo = await paddingInput.inputValue().catch(() => null);
        const sourceAfter = await sourceHeadingClass();
        mark('control padding after undo', { paddingAfterUndo, source: sourceAfter.className });
        await shot('7-control-padding-undo');
    },
    async redo() {
        for (let i = 0; i < 4; i++) {
            await page.getByRole('button', { name: /^Redo/ }).first().click({ timeout: 5_000 })
                .catch(() => page.keyboard.press('Control+Shift+z'));
            await page.waitForTimeout(2500);
        }
        await page.waitForTimeout(3000);
        const source = await sourceHeadingClass();
        mark('source after redo', source);
        const cls = source.className ?? '';
        check('redo brings all four edits back', /rotate-\[10deg\]/.test(cls) && /duration-300/.test(cls) && /blur-\[1px\]/.test(cls) && /\[cursor:grab\]/.test(cls), cls);
    },
};

// Frame-grab recording (Playwright's recordVideo stalls the Electron window).
// Frames are joined into an mp4 with ffmpeg afterwards.
let recording = null;
let frameNo = 0;
async function startRecording() {
    if (process.env.RECORD !== 'frames') return;
    const dir = path.join(OUT_DIR, `frames-${tag}`);
    await mkdir(dir, { recursive: true });
    let busy = false;
    recording = setInterval(() => {
        if (busy) return;
        busy = true;
        const file = path.join(dir, `${String(frameNo++).padStart(5, '0')}.jpg`);
        page.screenshot({ path: file, type: 'jpeg', quality: 80 }).catch(() => {}).finally(() => { busy = false; });
    }, 250);
}

let failed = null;
for (const phase of PHASES) {
    if (phase === 'edit') await startRecording();
    try {
        await runners[phase]();
    } catch (err) {
        failed = `${phase}: ${err.message.split('\n')[0]}`;
        await shot(`${phase}-failed`);
        break;
    }
}

if (recording) clearInterval(recording);
await writeFile(path.join(OUT_DIR, `${tag}-console-errors.txt`), consoleErrors.join('\n'));
await writeFile(path.join(OUT_DIR, `${tag}-timeline.json`), JSON.stringify({ timeline, checks }, null, 2));
const failedChecks = checks.filter((c) => !c.ok).length;
log(`checks ${checks.length - failedChecks}/${checks.length}, console errors ${consoleErrors.length}`);
log(failed ? `FAILED ${failed}` : 'DONE');
await app.close();
process.exit(failed || failedChecks ? 1 : 0);
