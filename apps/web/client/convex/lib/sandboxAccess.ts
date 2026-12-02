import type { Capability } from './auth';

/**
 * Who may use a cloud project's sandbox through the editor's sandbox server
 * (`apps/web/server`, file and command calls keyed by sandbox id).
 *
 * The roles are the existing project/workspace capability matrix
 * (`lib/auth.ts`): reading files needs `project.view`, anything that changes
 * the sandbox (write, delete, mkdir, commands, dev-server setup) needs
 * `project.update`. Owners, admins, managers and editors can save; reviewers
 * and viewers can open but not save; non-members get nothing.
 */
export type SandboxAccess = 'read' | 'write';

export const SANDBOX_ACCESS_CAPABILITY: Readonly<Record<SandboxAccess, Capability>> = {
    read: 'project.view',
    write: 'project.update',
};

/** Vercel sandbox ids are short opaque tokens; anything else is refused early. */
export function isPlausibleSandboxId(sandboxId: string): boolean {
    return sandboxId.length > 0 && sandboxId.length <= 128 && /^[A-Za-z0-9_-]+$/.test(sandboxId);
}

/**
 * Decide from the branches that claim this sandbox id and the caller's
 * capabilities on their project. Exactly one plain cloud branch must claim
 * it. Refused, with the same answer each time so the caller learns nothing
 * about other projects:
 * - an unknown id, or one claimed by more than one branch;
 * - a local branch;
 * - a cloud-editor branch (its sandbox is fed from checked Convex storage,
 *   has its own roles and runs the preview gateway; it is never reachable
 *   through the sandbox server);
 * - a branch whose stored runtime is not a plain Vercel sandbox;
 * - a missing capability.
 */
export function sandboxAccessAllowed(input: {
    claims: ReadonlyArray<{ runtimeType: string; runtimeMetadata?: unknown }>;
    cloudEditorManaged?: boolean;
    capabilities: readonly Capability[];
    access: SandboxAccess;
}): boolean {
    if (input.claims.length !== 1) return false;
    if (input.cloudEditorManaged) return false;
    const claim = input.claims[0]!;
    if (claim.runtimeType !== 'cloud') return false;
    const cloud =
        claim.runtimeMetadata && typeof claim.runtimeMetadata === 'object'
            ? ((claim.runtimeMetadata as Record<string, unknown>).cloud as Record<string, unknown> | undefined)
            : undefined;
    if (!cloud || cloud.provider !== 'vercel_sandbox') return false;
    if (cloud.sourceVersion !== undefined) return false;
    return input.capabilities.includes(SANDBOX_ACCESS_CAPABILITY[input.access]);
}

export interface SandboxAccessRequest {
    clerkUserId: string;
    sandboxId: string;
    access: SandboxAccess;
}

/** Strict body check for the server-to-server endpoint. */
export function readSandboxAccessRequest(body: unknown): SandboxAccessRequest | null {
    if (!body || typeof body !== 'object') return null;
    const { clerkUserId, sandboxId, access } = body as Record<string, unknown>;
    if (typeof clerkUserId !== 'string' || clerkUserId.length === 0 || clerkUserId.length > 256) return null;
    if (typeof sandboxId !== 'string' || sandboxId.length > 256) return null;
    if (access !== 'read' && access !== 'write') return null;
    return { clerkUserId, sandboxId, access };
}

/**
 * Constant-time Bearer check. A missing or short secret on the deployment
 * refuses everything (never "no secret means open").
 */
export function sandboxServerSecretMatches(
    authorizationHeader: string | null,
    expected: string | undefined,
): boolean {
    if (!expected || expected.length < 32) return false;
    const provided = /^Bearer\s+(.+)$/i.exec(authorizationHeader ?? '')?.[1]?.trim() ?? '';
    if (provided.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0;
}

/**
 * `runtimeMetadata.cloud` (sandbox id, snapshot, provider, port, dev command,
 * preview URL) is written only by provisioning and restore. Public updates
 * may change other runtime fields, but the stored `cloud` subtree always wins:
 * a client-sent snapshot id would let an editor restore another project's
 * snapshot into their own sandbox.
 */
export function keepServerOwnedRuntime(existing: unknown, incoming: unknown): unknown {
    const stored = existing && typeof existing === 'object' ? (existing as Record<string, unknown>).cloud : undefined;
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
        return stored === undefined ? incoming : { cloud: stored };
    }
    const { cloud: _ignored, ...rest } = incoming as Record<string, unknown>;
    return stored === undefined ? rest : { ...rest, cloud: stored };
}

export type SandboxCheckpointRequest =
    | { phase: 'begin'; sandboxId: string }
    | { phase: 'record'; sandboxId: string; snapshotId: string }
    | { phase: 'abort'; sandboxId: string };

/** Strict body check for `POST /sandbox-access/v1/checkpoint`. */
export function readCheckpointRequest(body: unknown): SandboxCheckpointRequest | null {
    if (!body || typeof body !== 'object') return null;
    const { phase, sandboxId, snapshotId } = body as Record<string, unknown>;
    if (typeof sandboxId !== 'string' || !isPlausibleSandboxId(sandboxId)) return null;
    if (phase === 'begin' || phase === 'abort') return { phase, sandboxId };
    if (phase !== 'record') return null;
    if (typeof snapshotId !== 'string' || !isPlausibleSandboxId(snapshotId)) return null;
    return { phase, sandboxId, snapshotId };
}

/** How long a checkpoint may hold the branch before the mark is ignored. */
export const CHECKPOINT_MARK_MS = 5 * 60 * 1000;

function vercelCloud(runtimeMetadata: unknown): { metadata: Record<string, unknown>; cloud: Record<string, unknown> } | null {
    if (!runtimeMetadata || typeof runtimeMetadata !== 'object' || Array.isArray(runtimeMetadata)) return null;
    const metadata = runtimeMetadata as Record<string, unknown>;
    const cloud = metadata.cloud;
    if (!cloud || typeof cloud !== 'object' || Array.isArray(cloud)) return null;
    if ((cloud as Record<string, unknown>).provider !== 'vercel_sandbox') return null;
    return { metadata, cloud: cloud as Record<string, unknown> };
}

/** Is a checkpoint of this branch's sandbox under way right now? Restore waits for it. */
export function checkpointInProgress(runtimeMetadata: unknown, now: number): boolean {
    const found = vercelCloud(runtimeMetadata);
    const until = found?.cloud.checkpointingUntil;
    return typeof until === 'number' && until > now;
}

/** Metadata with the "checkpoint under way" mark set until `until`, or null. */
export function withCheckpointMark(runtimeMetadata: unknown, until: number): Record<string, unknown> | null {
    const found = vercelCloud(runtimeMetadata);
    if (!found) return null;
    return { ...found.metadata, cloud: { ...found.cloud, checkpointingUntil: until } };
}

/** Metadata without the mark (after an aborted checkpoint), or null when there is none. */
export function withoutCheckpointMark(runtimeMetadata: unknown): Record<string, unknown> | null {
    const found = vercelCloud(runtimeMetadata);
    if (!found || found.cloud.checkpointingUntil === undefined) return null;
    const { checkpointingUntil: _cleared, ...cloud } = found.cloud;
    return { ...found.metadata, cloud };
}

/**
 * The branch's runtime metadata with its Vercel Sandbox snapshot replaced by a
 * newer checkpoint, or null when the branch is not a Vercel Sandbox cloud
 * branch (nothing to record).
 */
export function withCheckpointSnapshot(runtimeMetadata: unknown, snapshotId: string): Record<string, unknown> | null {
    const found = vercelCloud(runtimeMetadata);
    if (!found) return null;
    const { checkpointingUntil: _cleared, ...cloud } = found.cloud;
    return { ...found.metadata, cloud: { ...cloud, snapshotId, snapshotIsCheckpoint: true } };
}

/**
 * The snapshot a new checkpoint replaces, when it is safe to delete: an
 * earlier checkpoint of this branch. Shared snapshots (the blank template a
 * project was created from) are never returned.
 */
export function supersededCheckpoint(runtimeMetadata: unknown, nextSnapshotId: string): string | null {
    if (!runtimeMetadata || typeof runtimeMetadata !== 'object') return null;
    const cloud = (runtimeMetadata as Record<string, unknown>).cloud;
    if (!cloud || typeof cloud !== 'object') return null;
    const { snapshotId, snapshotIsCheckpoint } = cloud as Record<string, unknown>;
    if (snapshotIsCheckpoint !== true || typeof snapshotId !== 'string' || snapshotId === nextSnapshotId) return null;
    return snapshotId;
}
