import { ProjectsGridSkeleton } from '@/app/w/[slug]/_components/projects-grid-skeleton';
import { WorkspaceShell } from '@/app/w/[slug]/_components/workspace-shell';

/**
 * Suspense fallback for the legacy `/projects` route.
 *
 * `/projects` is a server component that resolves the caller's workspace via
 * Convex and then redirects to `/w/<slug>/projects`. On a soft client
 * navigation that server work blocks the transition with no visual feedback —
 * if Convex is briefly slow the click would appear to do nothing for up to the
 * 10s fetch timeout. This fallback paints immediately, in the same sidebar
 * shell and grid skeleton as the dashboard, so the handoff does not jump.
 */
export default function ProjectsLoading() {
    return (
        <WorkspaceShell>
            <div className="flex h-full w-full flex-col items-center py-4">
                <ProjectsGridSkeleton />
            </div>
        </WorkspaceShell>
    );
}
