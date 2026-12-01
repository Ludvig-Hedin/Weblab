import { ProjectsGridSkeleton } from '../_components/projects-grid-skeleton';

/**
 * Suspense fallback for the workspace projects dashboard.
 *
 * Without it, a soft navigation here (from `/projects` or the navbar) shows no
 * feedback while the server segment resolves — which reads as "nothing
 * happened" when Convex is briefly slow. This skeleton mirrors the dashboard's
 * own in-page loading grid; the sidebar shell lives in layout.tsx, so it stays
 * put and the handoff to the real list is seamless.
 */
export default function WorkspaceProjectsLoading() {
    return (
        <div className="flex h-full w-full flex-col items-center py-4">
            <ProjectsGridSkeleton />
        </div>
    );
}
