import { describe, expect, it } from 'bun:test';

import { fileList, fileRead, fileStat, fileWrite } from './index';

// The path guard runs before any Vercel Sandbox call, so these never need
// credentials: a read outside the project fails the same way a write does.
describe('sandbox paths stay inside the project', () => {
    for (const path of ['/proc/1/environ', '/tmp/weblab-preview-gateway.cjs', '../etc/passwd', 'src/../../etc']) {
        it(`refuses ${path}`, async () => {
            await expect(fileRead('sbx_any', path)).rejects.toThrow('Unsafe sandbox path');
            await expect(fileList('sbx_any', path)).rejects.toThrow('Unsafe sandbox path');
            await expect(fileStat('sbx_any', path)).rejects.toThrow('Unsafe sandbox path');
            await expect(fileWrite('sbx_any', path, 'x')).rejects.toThrow('Unsafe sandbox path');
        });
    }
});
