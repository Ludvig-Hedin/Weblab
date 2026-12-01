// Direct browser → apps/web/server tRPC client. Bypasses the deleted
// Next.js forward router proxy — connects over native WebSocket to the
// Fastify sandbox server (port 8080 in dev; NEXT_PUBLIC_SANDBOX_SERVER_URL
// in prod).
//
// This is the ONLY remaining tRPC client in the codebase. Everything else
// went to Convex. apps/web/server keeps using tRPC because its workload
// (CodeSandbox/Vercel Sandbox SDK calls, long-lived sandbox file streams)
// doesn't fit Convex's request/response model.
//
// Auth: passes the Clerk JWT in WebSocket connection params. apps/web/server
// reads it from `connectionParams.token` and verifies via Clerk's JWKS.
//
// Usage from MobX class stores:
//   import { getSandboxServerClient } from '@/lib/sandbox-server-client';
//   const client = getSandboxServerClient();
//   await client.sandbox.fileRead.query({ sandboxId, path });

import { createTRPCClient, createWSClient, wsLink } from '@trpc/client';
import superjson from 'superjson';

import type { AppRouter } from '@weblab/web-server/src/router';

import { env } from '@/env';
import { tokenExpiry } from './sandbox-token';

let cachedClient: ReturnType<typeof createTRPCClient<AppRouter>> | null = null;
let cachedWsClient: ReturnType<typeof createWSClient> | null = null;
let cachedTokenFetcher: (() => Promise<string | null>) | null = null;
// The sandbox server verifies the token once per connection and refuses calls
// after it expires, so reconnect with a fresh token a little before that.
let connectionExpiresAt: number | null = null;
const RECONNECT_MARGIN_MS = 15_000;
const DRAIN_OLD_CONNECTION_MS = 120_000;

let resolveAuthReady: (() => void) | null = null;
const authReadyPromise = new Promise<void>((resolve) => {
    resolveAuthReady = resolve;
});

function markAuthReady(): void {
    resolveAuthReady?.();
}

async function waitForAuthReady(): Promise<void> {
    if (cachedTokenFetcher !== null) return;
    await Promise.race([
        authReadyPromise,
        new Promise<void>((resolve) => setTimeout(resolve, 5_000)),
    ]);
}

/**
 * Register a Clerk JWT fetcher so the WS connection carries auth. Called by
 * `<SandboxServerAuthBridge>` (mounted under ClerkProvider) on session change.
 */
export function setSandboxServerAuthFetcher(fetcher: (() => Promise<string | null>) | null): void {
    // Only a real fetcher resolves the auth gate. Marking ready on `null`
    // (Clerk not loaded yet / signed out) let the first WS connection go out
    // with an empty token and fail UNAUTHORIZED — see SandboxServerAuthBridge.
    if (cachedTokenFetcher === fetcher) {
        if (fetcher !== null) markAuthReady();
        return;
    }
    cachedTokenFetcher = fetcher;
    if (fetcher !== null) markAuthReady();
    if (cachedWsClient) {
        void cachedWsClient.close();
        cachedWsClient = null;
        cachedClient = null;
    }
}

function resolveServerUrl(): string {
    const explicit = env.NEXT_PUBLIC_SANDBOX_SERVER_URL;
    if (explicit) {
        // Convert http(s):// → ws(s):// if user passed a plain URL.
        return explicit.replace(/^http/, 'ws').replace(/\/$/, '') + '/trpc';
    }
    // Dev fallback — apps/web/server defaults to port 8080. The `/trpc` path
    // MUST match `editorServerConfig.prefix` (packages/rpc/src/trpc/config.ts) —
    // a mismatch here (it was `/api/trpc`) makes every WS upgrade 404, so the
    // editor never reaches the sandbox server and previews 502 forever.
    if (typeof window !== 'undefined') {
        const isSecure = window.location.protocol === 'https:';
        const host = window.location.hostname;
        return `${isSecure ? 'wss' : 'ws'}://${host}:8080/trpc`;
    }
    return 'ws://localhost:8080/trpc';
}

export function getSandboxServerClient() {
    if (cachedClient && connectionExpiresAt !== null && Date.now() > connectionExpiresAt - RECONNECT_MARGIN_MS) {
        // New calls go over a fresh connection. The old one stays open long
        // enough for calls already running on it (dev-server setup, installs)
        // to finish; the server authorized them before the token expired.
        const draining = cachedWsClient;
        setTimeout(() => void draining?.close(), DRAIN_OLD_CONNECTION_MS);
        cachedWsClient = null;
        cachedClient = null;
        connectionExpiresAt = null;
    }
    if (cachedClient) return cachedClient;
    const wsClient = createWSClient({
        url: resolveServerUrl(),
        // Re-fetch the token on every reconnect so a long-lived editor
        // session picks up a refreshed Clerk JWT without manual reconnect.
        connectionParams: async () => {
            await waitForAuthReady();
            const token = cachedTokenFetcher ? await cachedTokenFetcher() : null;
            connectionExpiresAt = tokenExpiry(token);
            return { token: token ?? '' };
        },
        // Reconnect with exponential backoff up to 30s. Editor sessions
        // should survive transient network blips without losing in-flight
        // file ops.
        retryDelayMs: (attempt: number) => Math.min(30_000, 500 * 2 ** attempt),
    });
    cachedWsClient = wsClient;
    cachedClient = createTRPCClient<AppRouter>({
        // superjson MUST match the server's transformer (apps/web/server
        // src/router/trpc.ts uses superjson). Mismatch → every response fails
        // with `TransformResultError: Unable to transform response from server`.
        links: [wsLink({ client: wsClient, transformer: superjson })],
    });
    return cachedClient;
}
