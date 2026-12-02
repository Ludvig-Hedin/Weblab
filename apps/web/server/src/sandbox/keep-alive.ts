/**
 * Keep a cloud sandbox running only while someone has it open.
 *
 * Sandboxes start with a short life (20 minutes, `limits.ts` in
 * `@weblab/code-provider`). The open editor sends a heartbeat every few
 * minutes while its tab is visible and in use; each heartbeat tops the
 * sandbox's remaining life back up to `TARGET_REMAINING_MS`. When the tab
 * closes or goes idle the heartbeats stop and the sandbox stops on its own
 * within that window; the next open restores it from its snapshot.
 */

/** How much life an open editor keeps ahead of it. */
export const TARGET_REMAINING_MS = 12 * 60 * 1000;
/** At most one extension per sandbox per minute, whatever the client sends. */
export const MIN_EXTEND_INTERVAL_MS = 60 * 1000;
/** Vercel refuses tiny extensions; below this, skip. */
const MIN_EXTENSION_MS = 30 * 1000;

/** How long to extend by now so `TARGET_REMAINING_MS` is left, or 0. */
export function extensionNeeded(expiresAt: number, now: number, target = TARGET_REMAINING_MS): number {
    if (!Number.isFinite(expiresAt) || expiresAt <= now) return 0; // stopped: restore handles it
    const missing = target - (expiresAt - now);
    return missing >= MIN_EXTENSION_MS ? Math.ceil(missing) : 0;
}

interface Tracked {
    expiresAt: number;
    lastExtendAt: number;
}

export interface KeepAliveHandle {
    createdAt: Date;
    timeout: number;
    extendTimeout: (duration: number) => Promise<unknown>;
}

/**
 * Per-process tracker. `expiresAt` is learned from the handle and advanced
 * locally after each extension, so a stale cached handle cannot make us
 * extend twice.
 */
export function createKeepAlive(now: () => number = Date.now) {
    const tracked = new Map<string, Tracked>();
    return async function keepAlive(
        sandboxId: string,
        handle: KeepAliveHandle,
    ): Promise<{ extendedByMs: number; expiresAt: number }> {
        const t = now();
        const fromHandle = handle.createdAt.getTime() + handle.timeout;
        const known = tracked.get(sandboxId);
        const expiresAt = Math.max(known?.expiresAt ?? 0, fromHandle);
        if (known && t - known.lastExtendAt < MIN_EXTEND_INTERVAL_MS) {
            return { extendedByMs: 0, expiresAt };
        }
        const extendBy = extensionNeeded(expiresAt, t);
        if (extendBy === 0) {
            tracked.set(sandboxId, { expiresAt, lastExtendAt: known?.lastExtendAt ?? 0 });
            return { extendedByMs: 0, expiresAt };
        }
        await handle.extendTimeout(extendBy);
        const next = { expiresAt: expiresAt + extendBy, lastExtendAt: t };
        if (tracked.size > 5_000) tracked.clear();
        tracked.set(sandboxId, next);
        return { extendedByMs: extendBy, expiresAt: next.expiresAt };
    };
}
