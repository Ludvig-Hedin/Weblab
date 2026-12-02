/**
 * Defense-in-depth for sandbox file ops: callers pass project-relative paths,
 * so reject absolute paths and `..` traversal. Without this, an imported folder
 * (or any compromised caller) could read, write or delete outside the project
 * root (e.g. `../../etc/...`). Every file read and write in `./index` calls it
 * before reaching the Vercel Sandbox SDK.
 */
export function assertSafeSandboxPath(path: string): void {
    if (path.startsWith('/') || path.split('/').some((seg) => seg === '..')) {
        throw new Error(`Unsafe sandbox path rejected: ${path}`);
    }
}
