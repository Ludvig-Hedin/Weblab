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
const PHASES = (process.env.PHASES ?? 'open,prepare,install,preview,edit,reload,undo').split(',');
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
        win.webContents.closeDevTools();
        win.setContentSize(w, h);
    }
}, { w: WIDTH, h: HEIGHT });
page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 400));
});
page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message.slice(0, 400)}`));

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
    const end = Date.now() + timeout;
    while (Date.now() < end) {
        const f = canvasFrame();
        if (f && (await f.locator('h1').count().catch(() => 0)) > 0) return f;
        await page.waitForTimeout(1500);
    }
    throw new Error(`canvas heading never appeared; frames: ${page.frames().map((f) => f.url()).join(' | ')}`);
}

async function selectHeading() {
    const f = await waitHeading();
    await page.waitForTimeout(1500);
    const box = await f.locator('h1').first().boundingBox();
    await page.mouse.click(box.x + Math.min(40, box.width / 2), box.y + box.height / 2);
    await page.waitForTimeout(1200);
    return f;
}

async function headingState(f) {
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
    const out = execFileSync('sh', ['-c', `grep -rl --include=page.tsx "Northwind Studio" / 2>/dev/null | grep -v "^${PROJECT_DIR}" | grep -v node_modules | grep -v "/.next/" | head -5`], { encoding: 'utf8' });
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
            await email.waitFor({ state: 'visible', timeout: 60_000 });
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
        await clickButton('Open folder', 120_000);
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
        mark('heading selected');
        await shot('1-selected');
        const before = await headingState(f);
        mark('before', before);

        await openSection('Position');
        await commitInput(page.getByLabel('Rotation').first(), '12');
        mark('rotation 12deg');

        await openSection('Transitions');
        await commitInput(page.getByLabel('Transition duration').first(), '300');
        mark('transition 300ms');
        await shot('2-transitions');

        await openSection('Effects');
        const filter = page.getByPlaceholder('blur(4px) brightness(0.9)').first();
        if (!(await filter.isVisible().catch(() => false))) {
            await page.getByRole('button', { name: /^Custom/ }).first().click().catch(() => {});
            await page.waitForTimeout(400);
        }
        await commitInput(filter, 'blur(1px)');
        mark('filter blur(1px)');
        await shot('3-effects');

        await openSection('Cursor');
        await shot('4-cursor');

        const after = await headingState(f);
        mark('canvas after edits', after);
        check('canvas rotate is 12deg', after.rotate === '12deg', after.rotate);
        check('canvas transition is 0.3s', after.transitionDuration === '0.3s', after.transitionDuration);
        check('canvas filter is blur(1px)', after.filter === 'blur(1px)', after.filter);

        await page.waitForTimeout(4000);
        const source = await sourceHeadingClass();
        mark('saved source', source);
        check('source has rotate', /\[rotate:12deg\]/.test(source.className ?? ''), source.className);
        check('source has duration-300', /\bduration-300\b/.test(source.className ?? ''), source.className);
        check('source has blur(1px)', /blur-\[1px\]/.test(source.className ?? ''), source.className);
        const original = await readFile(path.join(PROJECT_DIR, 'app/page.tsx'), 'utf8');
        check('original folder untouched', !/rotate|duration-300|blur/.test(original));
    },
    async reload() {
        await page.reload();
        await page.waitForTimeout(5000);
        const f = await selectHeading();
        const state = await headingState(f);
        mark('after reload', state);
        check('reload keeps rotate', state.rotate === '12deg', state.rotate);
        check('reload keeps transition', state.transitionDuration === '0.3s', state.transitionDuration);
        check('reload keeps filter', state.filter === 'blur(1px)', state.filter);
        await openSection('Position');
        const rotation = await page.getByLabel('Rotation').first().inputValue().catch(() => null);
        check('panel reads rotation back', /^12/.test(rotation ?? ''), rotation);
        await openSection('Transitions');
        const duration = await page.getByLabel('Transition duration').first().inputValue().catch(() => null);
        check('panel reads duration back', /300/.test(duration ?? ''), duration);
        await shot('5-after-reload');
    },
    async undo() {
        const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
        for (let i = 0; i < 3; i++) {
            await page.getByRole('button', { name: /^Undo/ }).first().click({ timeout: 5000 }).catch(async () => {
                await page.mouse.click(WIDTH / 3, HEIGHT - 120);
                await page.keyboard.press(`${mod}+z`);
            });
            await page.waitForTimeout(2500);
        }
        await page.waitForTimeout(3000);
        const source = await sourceHeadingClass();
        mark('source after undo', source);
        check('undo removes rotate', !/rotate/.test(source.className ?? ''), source.className);
        check('undo removes duration', !/duration-300/.test(source.className ?? ''), source.className);
        check('undo removes blur', !/blur/.test(source.className ?? ''), source.className);
        await shot('6-after-undo');
    },
};

let failed = null;
for (const phase of PHASES) {
    try {
        await runners[phase]();
    } catch (err) {
        failed = `${phase}: ${err.message.split('\n')[0]}`;
        await shot(`${phase}-failed`);
        break;
    }
}

await writeFile(path.join(OUT_DIR, `${tag}-console-errors.txt`), consoleErrors.join('\n'));
await writeFile(path.join(OUT_DIR, `${tag}-timeline.json`), JSON.stringify({ timeline, checks }, null, 2));
const failedChecks = checks.filter((c) => !c.ok).length;
log(`checks ${checks.length - failedChecks}/${checks.length}, console errors ${consoleErrors.length}`);
log(failed ? `FAILED ${failed}` : 'DONE');
await app.close();
process.exit(failed || failedChecks ? 1 : 0);
