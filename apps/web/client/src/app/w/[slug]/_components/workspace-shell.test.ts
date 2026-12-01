import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'bun:test';

// The dashboard shell replaces the projects TopBar at the very top of the
// Electron desktop window. macOS launches with `titleBarStyle: 'hiddenInset'`
// (apps/desktop/main.js), so the window can ONLY be moved through
// `-webkit-app-region: drag` regions. The shared drag CSS in
// apps/web/client/src/app/layout.tsx marks any `.desktop-drag-region`
// container draggable (with 88px left padding for the traffic lights) and
// carves interactive descendants out as `no-drag`.
//
// If the shell's header rows drop the opt-in, the global drag-fallback strip
// blankets the top of the window and swallows clicks on the logo, workspace
// switcher and menu button. `-webkit-app-region` is not evaluated by JSDOM
// and CI has no Electron, so we pin the source contract instead.
const source = readFileSync(join(import.meta.dir, 'workspace-shell.tsx'), 'utf8');

describe('workspace shell — Electron drag opt-in', () => {
    it('marks the sidebar header row as a desktop drag region', () => {
        const sidebarHeader = /className="([^"]*\bh-12\b[^"]*\bpx-4\b[^"]*)"/.exec(source)?.[1] ?? '';
        expect(sidebarHeader).not.toBe('');
        expect(sidebarHeader).toContain('desktop-drag-region');
    });

    it('marks the phone header row as a desktop drag region', () => {
        const phoneHeader = /className="([^"]*\bmd:hidden\b[^"]*)"/.exec(source)?.[1] ?? '';
        expect(phoneHeader).not.toBe('');
        expect(phoneHeader).toContain('desktop-drag-region');
    });
});
