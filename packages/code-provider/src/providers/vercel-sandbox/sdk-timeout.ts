/**
 * Race a Vercel SDK call against a timeout so a stalled call never hangs the
 * editor; callers retry on rejection.
 *
 * Losing the race only rejects locally: the SDK request keeps going. For a
 * `Sandbox.create`, a slow-but-successful call would leave a paid VM running
 * until its own timeout. `onLateResult` receives such a late result so the
 * caller can stop it; errors from that cleanup are swallowed (and reported to
 * `onCleanupError`) because nobody is waiting on them any more.
 */
export async function withTimeout<T>(
    promise: Promise<T>,
    ms: number,
    label: string,
    onLateResult?: (value: T) => Promise<unknown> | unknown,
    onCleanupError: (error: unknown) => void = (error) =>
        console.warn(`[VercelSandbox] stopping a late ${label} failed`, error),
): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    if (onLateResult) {
        promise.then(
            async (value) => {
                if (!timedOut) return;
                try {
                    await onLateResult(value);
                } catch (error) {
                    onCleanupError(error);
                }
            },
            () => undefined,
        );
    }
    try {
        return await Promise.race([
            promise,
            new Promise<T>((_, reject) => {
                timer = setTimeout(() => {
                    timedOut = true;
                    reject(new Error(`[VercelSandbox] ${label} timed out after ${ms}ms`));
                }, ms);
            }),
        ]);
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/** Stop a sandbox that arrived after its caller gave up (see `withTimeout`). */
export function stopLateSandbox(sandbox: { stop: (opts?: { blocking?: boolean }) => Promise<unknown> }) {
    return sandbox.stop({ blocking: false });
}
