/**
 * Save an idle sandbox's work before it lapses (see keep-alive.ts).
 *
 * Every `CHECKPOINT_SWEEP_MS` the sandbox server takes the sandboxes that
 * are close to their end, may hold unsaved work, and have no open editor (or
 * cannot be extended any more). For each it asks Convex to mark the branch as
 * checkpointing (`begin`: restore waits, and only a Weblab site branch is
 * ever snapshotted), refuses writes to it, takes a snapshot (which also stops
 * the sandbox), records the snapshot on the branch (`record`) and deletes the
 * earlier checkpoint it replaces. A failed snapshot clears the mark (`abort`)
 * and is retried while time is left. After a server restart, running
 * sandboxes are re-learned from Vercel and treated as holding unsaved work.
 */

export const CHECKPOINT_SWEEP_MS = 60 * 1000;

export interface CheckpointClient {
    /** Mark the branch as checkpointing; false = not a Weblab site we may snapshot, or one in progress. */
    begin: (sandboxId: string) => Promise<boolean>;
    record: (sandboxId: string, snapshotId: string) => Promise<{ recorded: boolean; supersededSnapshotId?: string }>;
    abort: (sandboxId: string) => Promise<void>;
}

export interface CheckpointDeps extends CheckpointClient {
    takeDue: () => string[];
    retryLater: (sandboxId: string) => void;
    /** Writes to this sandbox are refused while it is being saved. */
    setSaving: (sandboxId: string, saving: boolean) => void;
    snapshot: (sandboxId: string) => Promise<string>;
    deleteSnapshot: (snapshotId: string) => Promise<void>;
    forget: (sandboxId: string) => void;
    log?: (message: string, detail?: unknown) => void;
}

/** One sweep. Returns what happened per sandbox, for tests and logs. */
export async function runCheckpointSweep(deps: CheckpointDeps): Promise<Array<{ sandboxId: string; outcome: string }>> {
    const log = deps.log ?? ((message, detail) => console.info(`[checkpoint] ${message}`, detail ?? ''));
    const results: Array<{ sandboxId: string; outcome: string }> = [];
    for (const sandboxId of deps.takeDue()) {
        let allowed = false;
        try {
            allowed = await deps.begin(sandboxId);
        } catch (error) {
            deps.retryLater(sandboxId);
            log('could not start a checkpoint', { sandboxId, error: String(error) });
            results.push({ sandboxId, outcome: 'begin-failed' });
            continue;
        }
        if (!allowed) {
            // Not a Weblab site branch (or already being saved): never snapshot it.
            deps.forget(sandboxId);
            results.push({ sandboxId, outcome: 'not-allowed' });
            continue;
        }
        deps.setSaving(sandboxId, true);
        let snapshotId: string;
        try {
            snapshotId = await deps.snapshot(sandboxId);
        } catch (error) {
            deps.setSaving(sandboxId, false);
            await deps.abort(sandboxId).catch(() => undefined);
            deps.retryLater(sandboxId);
            log('snapshot failed', { sandboxId, error: String(error) });
            results.push({ sandboxId, outcome: 'snapshot-failed' });
            continue;
        }
        deps.setSaving(sandboxId, false);
        deps.forget(sandboxId);
        try {
            const recorded = await deps.record(sandboxId, snapshotId);
            if (!recorded.recorded) {
                log('checkpoint not recorded; the snapshot is kept', { sandboxId, snapshotId });
                await deps.abort(sandboxId).catch(() => undefined);
                results.push({ sandboxId, outcome: 'not-recorded' });
                continue;
            }
            if (recorded.supersededSnapshotId) {
                await deps.deleteSnapshot(recorded.supersededSnapshotId).catch((error) =>
                    log('could not delete the previous checkpoint', { snapshotId: recorded.supersededSnapshotId, error: String(error) }),
                );
            }
            results.push({ sandboxId, outcome: 'recorded' });
        } catch (error) {
            // The mark expires on its own (CHECKPOINT_MARK_MS) so restore is
            // never blocked for long; the snapshot is kept for recovery.
            log('recording the checkpoint failed; the snapshot is kept', { sandboxId, snapshotId, error: String(error) });
            results.push({ sandboxId, outcome: 'record-failed' });
        }
    }
    return results;
}

/** The three checkpoint calls to Convex, with the sandbox server secret. */
export function createCheckpointClient(options: {
    siteUrl: string | undefined;
    secret: string | undefined;
    fetchImpl?: typeof fetch;
}): CheckpointClient {
    const fetchImpl = options.fetchImpl ?? fetch;
    const endpoint = options.siteUrl
        ? `${options.siteUrl.replace(/\/$/, '')}/sandbox-access/v1/checkpoint`
        : null;
    const call = async (body: Record<string, string>): Promise<Record<string, unknown>> => {
        if (!endpoint || !options.secret) throw new Error('checkpoint client is not configured');
        const response = await fetchImpl(endpoint, {
            method: 'POST',
            headers: { authorization: `Bearer ${options.secret}`, 'content-type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(10_000),
        });
        if (response.status !== 200) throw new Error(`checkpoint endpoint answered ${response.status}`);
        return (await response.json()) as Record<string, unknown>;
    };
    return {
        begin: async (sandboxId) => (await call({ phase: 'begin', sandboxId })).ok === true,
        record: async (sandboxId, snapshotId) => {
            const body = await call({ phase: 'record', sandboxId, snapshotId });
            return {
                recorded: body.recorded === true,
                ...(typeof body.supersededSnapshotId === 'string' ? { supersededSnapshotId: body.supersededSnapshotId } : {}),
            };
        },
        abort: async (sandboxId) => {
            await call({ phase: 'abort', sandboxId });
        },
    };
}
