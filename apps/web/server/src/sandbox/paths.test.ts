import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { assertSafeSandboxPath } from './paths';

// Tested directly: the router tests replace `./index` with a mock
// (bun's mock.module is process-wide), so importing it here is order-dependent.
describe('sandbox paths stay inside the project', () => {
    for (const path of ['/proc/1/environ', '/tmp/weblab-preview-gateway.cjs', '../etc/passwd', 'src/../../etc']) {
        it(`refuses ${path}`, () => {
            expect(() => assertSafeSandboxPath(path)).toThrow('Unsafe sandbox path');
        });
    }

    it('allows project paths', () => {
        for (const path of ['src/app/page.tsx', 'package.json', '.', 'a/b..c/d']) {
            expect(() => assertSafeSandboxPath(path)).not.toThrow();
        }
    });

    it('guards every file read and write in the sandbox module', () => {
        const source = readFileSync(join(import.meta.dir, 'index.ts'), 'utf8');
        for (const fn of ['fileList', 'fileRead', 'fileStat', 'fileWrite', 'fileMkdir', 'fileDelete']) {
            const body = source.slice(source.indexOf(`export async function ${fn}(`));
            const end = body.indexOf('\nexport ', 1);
            expect(body.slice(0, end === -1 ? undefined : end)).toContain('assertSafeSandboxPath(path)');
        }
    });
});
