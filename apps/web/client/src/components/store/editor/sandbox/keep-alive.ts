/**
 * Editor → sandbox heartbeat, so a cloud sandbox runs only while someone is
 * actually using it (owner, 2026-12-02: keep Vercel under its monthly cap).
 *
 * Every `intervalMs` the open editor tells the sandbox server it is still
 * here, but only while the tab is visible and the designer touched it within
 * `idleMs`. The server tops the sandbox's life up to about 12 minutes
 * (`apps/web/server/src/sandbox/keep-alive.ts`). A closed, hidden or idle tab
 * sends nothing, so the sandbox stops on its own; the next open restores it.
 */

export const HEARTBEAT_INTERVAL_MS = 4 * 60 * 1000;
export const IDLE_AFTER_MS = 15 * 60 * 1000;

export function shouldSendHeartbeat(state: {
    visible: boolean;
    now: number;
    lastActiveAt: number;
    idleMs?: number;
}): boolean {
    return state.visible && state.now - state.lastActiveAt < (state.idleMs ?? IDLE_AFTER_MS);
}

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'pointermove'] as const;

/**
 * Start the heartbeat for one sandbox. Returns a stop function. Does nothing
 * outside a browser. `send` failures are ignored: a missed beat only means the
 * sandbox may stop a little earlier.
 */
export function startSandboxKeepAlive(
    send: () => Promise<unknown>,
    options: { intervalMs?: number; idleMs?: number; now?: () => number } = {},
): () => void {
    if (typeof window === 'undefined' || typeof document === 'undefined') return () => undefined;
    const now = options.now ?? Date.now;
    let lastActiveAt = now();
    const markActive = () => {
        lastActiveAt = now();
    };
    for (const event of ACTIVITY_EVENTS) window.addEventListener(event, markActive, { passive: true });
    const beat = () => {
        // Working inside the preview (interact mode, a focused iframe) sends
        // no events to this window; a focused iframe counts as activity.
        if (document.activeElement?.tagName === 'IFRAME') markActive();
        if (!shouldSendHeartbeat({
            visible: document.visibilityState === 'visible',
            now: now(),
            lastActiveAt,
            idleMs: options.idleMs,
        })) return;
        void send().catch(() => undefined);
    };
    // Coming back to a hidden tab counts as activity and beats at once, so a
    // sandbox close to its end is topped up before the designer edits.
    const onVisible = () => {
        if (document.visibilityState !== 'visible') return;
        markActive();
        beat();
    };
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(beat, options.intervalMs ?? HEARTBEAT_INTERVAL_MS);
    // Beat at once: a sandbox reopened close to its end is topped up before
    // the designer starts editing, not four minutes later.
    beat();
    return () => {
        window.clearInterval(timer);
        document.removeEventListener('visibilitychange', onVisible);
        for (const event of ACTIVITY_EVENTS) window.removeEventListener(event, markActive);
    };
}
