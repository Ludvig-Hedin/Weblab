/**
 * Keep a cloud sandbox running only while someone has it open, and save its
 * work before it stops.
 *
 * Sandboxes start with a short life (20 minutes, `limits.ts` in
 * `@weblab/code-provider`). The open editor sends a heartbeat every few
 * minutes while its tab is visible and in use; each heartbeat tops the
 * sandbox's remaining life back up to `TARGET_REMAINING_MS`. When the tab
 * closes or goes idle the heartbeats stop and the sandbox runs out.
 *
 * Edits live only in the sandbox, and restore resumes the branch's snapshot.
 * So a sandbox that was written to since its last snapshot is checkpointed
 * (snapshot, which also stops it) shortly before it would lapse, and the new
 * snapshot id is recorded on the branch (`checkpoint.ts`). The next open then
 * restores the latest work.
 */

/** How much life an open editor keeps ahead of it. */
export const TARGET_REMAINING_MS = 12 * 60 * 1000;
/** At most one extension attempt per sandbox per minute, whatever the client sends. */
export const MIN_EXTEND_INTERVAL_MS = 60 * 1000;
/** Checkpoint this long before a sandbox would lapse. */
export const CHECKPOINT_LEAD_MS = 3 * 60 * 1000;
/** No heartbeat for this long means nobody is using it (beats come every 4 min). */
export const IDLE_AFTER_MS = 5 * 60 * 1000;
/** Vercel refuses tiny extensions; below this, skip. */
const MIN_EXTENSION_MS = 30 * 1000;
/** Bound the tracker; a sandbox server never has this many sandboxes open. */
const MAX_TRACKED = 5_000;

/** How long to extend by now so `TARGET_REMAINING_MS` is left, or 0. */
export function extensionNeeded(expiresAt: number, now: number, target = TARGET_REMAINING_MS): number {
    if (!Number.isFinite(expiresAt) || expiresAt <= now) return 0; // stopped: restore handles it
    const missing = target - (expiresAt - now);
    return missing >= MIN_EXTENSION_MS ? Math.ceil(missing) : 0;
}

export interface KeepAliveHandle {
    createdAt: Date;
    timeout: number;
    extendTimeout: (duration: number) => Promise<unknown>;
}

interface Tracked {
    expiresAt: number;
    lastBeatAt: number;
    lastExtendAttemptAt: number;
    /** Written to since its last snapshot: worth a checkpoint before it lapses. */
    dirty: boolean;
    /** Vercel refused to extend it (max session length, stopped): checkpoint even while open. */
    cannotExtend: boolean;
    inFlight: Promise<number> | null;
}

export interface KeepAliveTracker {
    /** Heartbeat from an open editor. Resolves to the extension applied (ms). */
    beat(sandboxId: string, handle: KeepAliveHandle): Promise<number>;
    /** A file, command or setup change landed: remember to checkpoint it. */
    noteWrite(sandboxId: string, handle: Pick<KeepAliveHandle, 'createdAt' | 'timeout'>): void;
    /** A running sandbox found at startup: it may hold work saved before a restart. */
    seed(sandboxId: string, handle: Pick<KeepAliveHandle, 'createdAt' | 'timeout'>): void;
    setSaving(sandboxId: string, saving: boolean): void;
    /** Writes are refused while a sandbox is being snapshotted. */
    isSaving(sandboxId: string): boolean;
    /** Sandboxes that should be checkpointed now (taken out of the tracker). */
    takeDueCheckpoints(): string[];
    /** Put a sandbox back after a failed checkpoint so it is retried. */
    restore(sandboxId: string): void;
    forget(sandboxId: string): void;
    size(): number;
}

export function createKeepAlive(now: () => number = Date.now): KeepAliveTracker {
    const tracked = new Map<string, Tracked>();
    const failed = new Map<string, Tracked>();
    const saving = new Set<string>();
    // A sandbox older than this process may hold edits written before a
    // restart, which this tracker never saw: treat it as unsaved.
    const startedAt = now();

    const entry = (sandboxId: string, handle: Pick<KeepAliveHandle, 'createdAt' | 'timeout'>): Tracked => {
        const fromHandle = handle.createdAt.getTime() + handle.timeout;
        let current = tracked.get(sandboxId);
        if (!current) {
            if (tracked.size >= MAX_TRACKED) {
                // Drop the entry closest to lapsing that has nothing to save.
                for (const [id, t] of tracked) {
                    if (!t.dirty) {
                        tracked.delete(id);
                        break;
                    }
                }
            }
            current = {
                expiresAt: fromHandle,
                lastBeatAt: 0,
                lastExtendAttemptAt: 0,
                dirty: handle.createdAt.getTime() < startedAt,
                cannotExtend: false,
                inFlight: null,
            };
            tracked.set(sandboxId, current);
        }
        // A stale cached handle never moves our own record backwards.
        current.expiresAt = Math.max(current.expiresAt, fromHandle);
        return current;
    };

    return {
        async beat(sandboxId, handle) {
            const t = now();
            const current = entry(sandboxId, handle);
            current.lastBeatAt = t;
            // One attempt at a time, and at most one per minute: concurrent
            // or flooded beats share the attempt instead of each extending.
            if (current.inFlight) return current.inFlight;
            if (t - current.lastExtendAttemptAt < MIN_EXTEND_INTERVAL_MS) return 0;
            const extendBy = extensionNeeded(current.expiresAt, t);
            if (extendBy === 0) return 0;
            current.lastExtendAttemptAt = t;
            current.inFlight = handle
                .extendTimeout(extendBy)
                .then(
                    () => {
                        current.expiresAt += extendBy;
                        current.cannotExtend = false;
                        return extendBy;
                    },
                    () => {
                        // Stopped, gone or at Vercel's maximum length: stop
                        // asking, and save the work before it ends.
                        current.cannotExtend = true;
                        return 0;
                    },
                )
                .finally(() => {
                    current.inFlight = null;
                });
            return current.inFlight;
        },

        noteWrite(sandboxId, handle) {
            entry(sandboxId, handle).dirty = true;
        },

        seed(sandboxId, handle) {
            entry(sandboxId, handle).dirty = true;
        },

        setSaving(sandboxId, isSaving) {
            if (isSaving) saving.add(sandboxId);
            else saving.delete(sandboxId);
        },

        isSaving(sandboxId) {
            return saving.has(sandboxId);
        },

        takeDueCheckpoints() {
            const t = now();
            const due: string[] = [];
            for (const [id, current] of tracked) {
                if (current.inFlight) continue;
                const closeToEnd = current.expiresAt - t <= CHECKPOINT_LEAD_MS;
                if (!closeToEnd) continue;
                if (current.expiresAt <= t) {
                    // Already lapsed: nothing left to snapshot.
                    tracked.delete(id);
                    continue;
                }
                const idle = t - current.lastBeatAt >= IDLE_AFTER_MS;
                if (!current.dirty) {
                    if (idle) tracked.delete(id);
                    continue;
                }
                if (idle || current.cannotExtend) {
                    due.push(id);
                    failed.set(id, current);
                    tracked.delete(id);
                }
            }
            return due;
        },

        restore(sandboxId) {
            const previous = failed.get(sandboxId);
            failed.delete(sandboxId);
            if (previous && previous.expiresAt > now()) tracked.set(sandboxId, previous);
        },

        forget(sandboxId) {
            tracked.delete(sandboxId);
            failed.delete(sandboxId);
            saving.delete(sandboxId);
        },

        size() {
            return tracked.size;
        },
    };
}
