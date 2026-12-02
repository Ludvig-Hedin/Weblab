/**
 * Blank cloud projects (create, provision, restore, and the "Start blank"
 * entry in the browser app) are on only where the deployment sets
 * `WEBLAB_CLOUD_SANDBOX_ENABLED=true` (DEV today). Production stays off until
 * the owner releases it, so the button never shows where creating would fail.
 */
export function cloudSandboxReleaseEnabled(): boolean {
    return process.env.WEBLAB_CLOUD_SANDBOX_ENABLED === 'true';
}
