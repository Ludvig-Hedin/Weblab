/** `exp` (epoch ms) of a JWT, or null when it cannot be read. Not verified. */
export function tokenExpiry(token: string | null): number | null {
    const payload = token?.split('.')[1];
    if (!payload) return null;
    try {
        const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: unknown };
        return typeof json.exp === 'number' ? json.exp * 1000 : null;
    } catch {
        return null;
    }
}
