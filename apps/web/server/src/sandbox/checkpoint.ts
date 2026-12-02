/**
 * Save an idle sandbox's work before it lapses (see keep-alive.ts).
 *
 * Every `CHECKPOINT_SWEEP_MS` the sandbox server takes the sandboxes that
 * are close to their end, were written to since their last snapshot, and
 * have no open editor (or cannot be extended any more). For each it takes a
 * snapshot (which also stops the sandbox), records the snapshot on the branch
 * through Convex (`POST /sandbox-access/v1/checkpoint`, shared secret), and
 * deletes the earlier checkpoint it replaces. Restore then resumes the latest
 * work. If recording fails the new snapshot is kept, not deleted, and the
 * failure is logged; a sandbox server restart loses the tracker, so edits
 * after the last checkpoint survive only until that sandbox lapses.
 */

export const CHECKPOINT_SWEEP_MS = 60 * 1000;

export interface CheckpointDeps {
    takeDue: () => string[];
    retryLater: (sandboxId: string) => void;
    snapshot: (sandboxId: string) => Promise<string>;
    record: (sandboxId: string, snapshotId: string) => Promise<{ recorded: boolean; supersededSnapshotId?: string }>;
    deleteSnapshot: (snapshotId: string) => Promise<void>;
    forget: (sandboxId: string) => void;
    log?: (message: string, detail?: unknown) => void;
}

/** One sweep. Returns what happened per sandbox, for tests and logs. */
export async function runCheckpointSweep(deps: CheckpointDeps): Promise<Array<{ sandboxId: string; outcome: string }>> {
    const log = deps.log ?? ((message, detail) => console.info(`[checkpoint] ${message}`, detail ?? ''));
    const results: Array<{ sandboxId: string; outcome: string }> = [];
    for (const sandboxId of deps.takeDue()) {
        let snapshotId: string;
        try {
            snapshotId = await deps.snapshot(sandboxId);
        } catch (error) {
            // Still running and still close to its end: try again next sweep.
            deps.retryLater(sandboxId);
            log('snapshot failed', { sandboxId, error: String(error) });
            results.push({ sandboxId, outcome: 'snapshot-failed' });
            continue;
        }
        deps.forget(sandboxId);
        try {
            const recorded = await deps.record(sandboxId, snapshotId);
            if (!recorded.recorded) {
                log('checkpoint not recorded', { sandboxId, snapshotId });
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
            log('recording the checkpoint failed; the snapshot is kept', { sandboxId, snapshotId, error: String(error) });
            results.push({ sandboxId, outcome: 'record-failed' });
        }
    }
    return results;
}

/** POST the checkpoint to Convex with the sandbox server secret. */
export function createCheckpointRecorder(options: {
    siteUrl: string | undefined;
    secret: string | undefined;
    fetchImpl?: typeof fetch;
}) {
    const fetchImpl = options.fetchImpl ?? fetch;
    const endpoint = options.siteUrl
        ? `${options.siteUrl.replace(/\/$/, '')}/sandbox-access/v1/checkpoint`
        : null;
    return async (sandboxId: string, snapshotId: string) => {
        if (!endpoint || !options.secret) throw new Error('checkpoint recorder is not configured');
        const response = await fetchImpl(endpoint, {
            method: 'POST',
            headers: { authorization: `Bearer ${options.secret}`, 'content-type': 'application/json' },
            body: JSON.stringify({ sandboxId, snapshotId }),
            signal: AbortSignal.timeout(10_000),
        });
        if (response.status !== 200) throw new Error(`checkpoint endpoint answered ${response.status}`);
        const body = (await response.json()) as { recorded?: unknown; supersededSnapshotId?: unknown };
        return {
            recorded: body.recorded === true,
            ...(typeof body.supersededSnapshotId === 'string' ? { supersededSnapshotId: body.supersededSnapshotId } : {}),
        };
    };
}
