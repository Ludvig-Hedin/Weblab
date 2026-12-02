import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import * as sandbox from '../../sandbox';
import { requireSandboxAccess } from '../sandbox-access';
import { publicProcedure, router } from '../trpc';

// Editor → sandbox proxy. The browser `VercelBrowserProvider` calls these over
// the authed tRPC WS client (sandbox-server-client.ts). Every file, command and
// setup call checks project access first (`requireSandboxAccess`): reads need
// `project.view`, changes need `project.update` on the project whose branch
// owns the sandbox. Nothing reaches the Vercel Sandbox SDK before that check.

// Sandbox lifecycle (create, start, stop, status) runs in Convex
// (`projectActions.createBlank`, `restoreSandbox`, `checkSandboxLiveness`,
// each with its own capability check). These legacy procedures have no
// callers; they stay refused instead of returning fake data.
function lifecycleNotServedHere<T>(): T {
    throw new TRPCError({
        code: 'NOT_IMPLEMENTED',
        message: 'Sandbox lifecycle runs in the Weblab backend, not on this server.',
    });
}

const sandboxPath = z.object({ sandboxId: z.string(), path: z.string() });

export const sandboxRouter = router({
    create: publicProcedure.input(z.string()).mutation(() => lifecycleNotServedHere<string>()),
    start: publicProcedure.input(z.string()).mutation(() => lifecycleNotServedHere<string>()),
    stop: publicProcedure.input(z.string()).mutation(() => lifecycleNotServedHere<{
        success: boolean; message: string; timestamp: string;
    }>()),
    status: publicProcedure.input(z.string()).query(() => lifecycleNotServedHere<{
        id: string; status: string; details: { cpu: string; memory: string }; uptime: number;
    }>()),

    // ── Reads: project.view ────────────────────────────────────────────────
    fileList: publicProcedure.input(sandboxPath).query(async ({ input, ctx }) => {
        await requireSandboxAccess(ctx, input.sandboxId, 'read');
        return sandbox.fileList(input.sandboxId, input.path);
    }),
    fileRead: publicProcedure.input(sandboxPath).query(async ({ input, ctx }) => {
        await requireSandboxAccess(ctx, input.sandboxId, 'read');
        return sandbox.fileRead(input.sandboxId, input.path);
    }),
    // Heartbeat from an open editor tab. Anyone who may view the project may
    // keep its preview alive; extensions are capped per sandbox per minute.
    keepAlive: publicProcedure
        .input(z.object({ sandboxId: z.string() }))
        .mutation(async ({ input, ctx }) => {
            await requireSandboxAccess(ctx, input.sandboxId, 'read');
            return sandbox.keepAlive(input.sandboxId);
        }),
    fileStat: publicProcedure.input(sandboxPath).query(async ({ input, ctx }) => {
        await requireSandboxAccess(ctx, input.sandboxId, 'read');
        return sandbox.fileStat(input.sandboxId, input.path);
    }),

    // ── Changes: project.update ────────────────────────────────────────────
    fileWrite: publicProcedure
        .input(z.object({
            sandboxId: z.string(),
            path: z.string(),
            content: z.string(),
            overwrite: z.boolean().optional(),
            // 'base64' for binary import assets; defaults to utf8 text.
            encoding: z.enum(['utf8', 'base64']).optional(),
        }))
        .mutation(async ({ input, ctx }) => {
            await requireSandboxAccess(ctx, input.sandboxId, 'write');
            return sandbox.fileWrite(input.sandboxId, input.path, input.content, input.encoding);
        }),
    fileDelete: publicProcedure
        .input(z.object({ sandboxId: z.string(), path: z.string(), recursive: z.boolean().optional() }))
        .mutation(async ({ input, ctx }) => {
            await requireSandboxAccess(ctx, input.sandboxId, 'write');
            await sandbox.fileDelete(input.sandboxId, input.path, input.recursive);
            return { success: true };
        }),
    fileMkdir: publicProcedure.input(sandboxPath).mutation(async ({ input, ctx }) => {
        await requireSandboxAccess(ctx, input.sandboxId, 'write');
        await sandbox.fileMkdir(input.sandboxId, input.path);
        return { success: true };
    }),
    commandRun: publicProcedure
        .input(z.object({ sandboxId: z.string(), command: z.string() }))
        .mutation(async ({ input, ctx }) => {
            await requireSandboxAccess(ctx, input.sandboxId, 'write');
            const { output, exitCode } = await sandbox.commandRun(input.sandboxId, input.command);
            return { output, exitCode };
        }),
    setup: publicProcedure
        .input(z.object({
            sandboxId: z.string(),
            port: z.number().int().positive().max(65_535).optional(),
            devCommand: z.string().trim().min(1).optional(),
        }))
        .mutation(async ({ input, ctx }) => {
            await requireSandboxAccess(ctx, input.sandboxId, 'write');
            await sandbox.setup(input.sandboxId, { port: input.port, devCommand: input.devCommand });
            return { success: true };
        }),
});
