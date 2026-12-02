'use client';

import { usePathname } from 'next/navigation';

import { ProjectsGridSkeleton } from './[slug]/_components/projects-grid-skeleton';
import { WorkspaceShell } from './[slug]/_components/workspace-shell';

/**
 * Shown while `/w/[slug]/layout` resolves the workspace on the server (for
 * example right after the `/projects` redirect). Without it the page went
 * blank for ~2s between the redirect skeleton and the dashboard skeleton.
 * The sidebar stays; the main area mirrors the page that is coming.
 */
export default function WorkspaceSegmentLoading() {
    const pathname = usePathname();
    const showsProjects = !pathname.includes('/settings');
    return (
        <WorkspaceShell>
            {showsProjects ? (
                <div className="flex h-full w-full flex-col items-center py-4">
                    <ProjectsGridSkeleton />
                </div>
            ) : null}
        </WorkspaceShell>
    );
}
