import { describe, expect, it } from 'bun:test';

import { tokenExpiry } from './sandbox-token';

const jwt = (payload: object) =>
    `x.${btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.y`;

describe('sandbox server token expiry', () => {
    it('reads exp as epoch milliseconds', () => {
        expect(tokenExpiry(jwt({ exp: 1_700_000_000 }))).toBe(1_700_000_000_000);
    });
    it('returns null for missing or unreadable tokens', () => {
        expect(tokenExpiry(null)).toBeNull();
        expect(tokenExpiry('')).toBeNull();
        expect(tokenExpiry('a.b.c')).toBeNull();
        expect(tokenExpiry(jwt({ sub: 'x' }))).toBeNull();
    });
});
