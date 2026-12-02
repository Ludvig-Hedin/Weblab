/**
 * Size and lifetime of Weblab's cloud sandboxes.
 *
 * Kept small on purpose (owner, 2026-12-02: the Vercel team must stay under a
 * $30 monthly cap). A sandbox is billed for reserved memory for as long as it
 * runs, so the defaults are 2 vCPUs and a 20-minute life. While a designer has
 * the editor open, the sandbox server extends it in short steps
 * (`apps/web/server/src/sandbox/keep-alive.ts`); when the tab closes or goes
 * idle the sandbox stops on its own, and the next open restores the snapshot.
 *
 * Deployments can still override both with `WEBLAB_VERCEL_VCPUS` and
 * `VERCEL_SANDBOX_TIMEOUT_MS`.
 */

export const DEFAULT_VCPUS = 2;
export const DEFAULT_TIMEOUT_MS = 20 * 60 * 1000;

/** vCPUs from `WEBLAB_VERCEL_VCPUS`, clamped to Vercel's 1-8, else the default. */
export function vcpuCountFrom(raw: string | undefined): number {
    const value = Number(raw);
    if (raw !== undefined && raw.trim() !== '' && Number.isFinite(value) && value >= 1 && value <= 8) {
        return Math.floor(value);
    }
    return DEFAULT_VCPUS;
}

/** Sandbox lifetime: a positive explicit value, else the env value, else the default. */
export function timeoutMsFrom(input: number | null | undefined, envRaw: string | undefined): number {
    if (typeof input === 'number' && Number.isFinite(input) && input > 0) return input;
    const fromEnv = Number(envRaw);
    if (envRaw !== undefined && envRaw.trim() !== '' && Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv;
    return DEFAULT_TIMEOUT_MS;
}
