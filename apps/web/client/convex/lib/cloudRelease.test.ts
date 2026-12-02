import { afterEach, describe, expect, test } from 'bun:test';

import { cloudSandboxReleaseEnabled } from './cloudRelease';

const original = process.env.WEBLAB_CLOUD_SANDBOX_ENABLED;
afterEach(() => {
    if (original === undefined) delete process.env.WEBLAB_CLOUD_SANDBOX_ENABLED;
    else process.env.WEBLAB_CLOUD_SANDBOX_ENABLED = original;
});

describe('cloud sandbox release check', () => {
    test('is on only for the exact value "true"', () => {
        delete process.env.WEBLAB_CLOUD_SANDBOX_ENABLED;
        expect(cloudSandboxReleaseEnabled()).toBe(false);
        for (const value of ['', 'false', '1', 'TRUE', 'yes']) {
            process.env.WEBLAB_CLOUD_SANDBOX_ENABLED = value;
            expect(cloudSandboxReleaseEnabled()).toBe(false);
        }
        process.env.WEBLAB_CLOUD_SANDBOX_ENABLED = 'true';
        expect(cloudSandboxReleaseEnabled()).toBe(true);
    });
});
