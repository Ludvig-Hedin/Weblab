/**
 * Stop the cloud sandboxes a QA run created, the moment the run ends.
 *
 * Every live proof script calls this in a `finally`, so a test site never
 * idles until its own timeout (owner, 2026-12-02: keep Vercel under the
 * monthly cap). Needs VERCEL_TEAM_ID, VERCEL_PROJECT_ID and VERCEL_TOKEN for
 * the team that hosts the sites; without them it says so and does nothing.
 */
import { Sandbox } from '@vercel/sandbox';

export async function stopSandboxes(sandboxIds, log = console.log) {
    const ids = [...new Set(sandboxIds.filter(Boolean))];
    if (ids.length === 0) return [];
    const teamId = process.env.VERCEL_TEAM_ID;
    const projectId = process.env.VERCEL_PROJECT_ID;
    const token = process.env.VERCEL_TOKEN;
    if (!teamId || !projectId || !token) {
        log('stop-sandboxes: no Vercel credentials, cannot stop', ids);
        return ids.map((id) => ({ id, stopped: false }));
    }
    const results = [];
    for (const sandboxId of ids) {
        try {
            const sandbox = await Sandbox.get({ sandboxId, teamId, projectId, token });
            await sandbox.stop();
            results.push({ id: sandboxId, stopped: true });
        } catch (error) {
            results.push({ id: sandboxId, stopped: false, error: String(error?.message ?? error).slice(0, 160) });
        }
    }
    log('stop-sandboxes', JSON.stringify(results));
    return results;
}
