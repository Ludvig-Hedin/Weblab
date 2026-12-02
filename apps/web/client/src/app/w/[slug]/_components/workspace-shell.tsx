'use client';

import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { api } from '@convex/_generated/api';
import { useQuery } from 'convex/react';
import { useTranslations } from 'next-intl';

import type { WorkspaceKind, WorkspaceRole } from '@weblab/models';
import { BrandLogo } from '@weblab/ui/brand';
import { Button } from '@weblab/ui/button';
import { Icons } from '@weblab/ui/icons';
import { Sheet, SheetContent, SheetTitle } from '@weblab/ui/sheet';
import { cn } from '@weblab/ui/utils';

import type { ActiveWorkspace } from './workspace-context';
import { CurrentUserAvatar } from '@/components/ui/avatar-dropdown';
import { Routes } from '@/utils/constants';
import {
    LAST_WORKSPACE_SLUG_COOKIE,
    useActiveWorkspaceMaybe,
    WorkspaceProvider,
} from './workspace-context';
import { WorkspaceSwitcher } from './workspace-switcher';

/** How many recent projects the sidebar lists (same as the old top-bar menu). */
const RECENT_PROJECTS_LIMIT = 12;

function NavRow({
    href,
    icon,
    label,
    active,
    onNavigate,
}: {
    href: string;
    icon: ReactNode;
    label: string;
    active: boolean;
    onNavigate?: () => void;
}) {
    return (
        <Link
            href={href}
            onClick={onNavigate}
            aria-current={active ? 'page' : undefined}
            className={cn(
                'flex h-8 items-center gap-2.5 rounded-[10px] px-2.5 text-sm transition-colors duration-150',
                '[&_svg]:size-4 [&_svg]:shrink-0',
                active
                    ? 'bg-background-sidebar-active text-foreground font-medium'
                    : 'text-foreground-secondary hover:bg-background-hover/60 hover:text-foreground',
            )}
        >
            {icon}
            <span className="truncate">{label}</span>
        </Link>
    );
}

function RecentProjects({ onNavigate }: { onNavigate?: () => void }) {
    const t = useTranslations('projectsTopBar') as (
        key: string,
        values?: Record<string, string>,
    ) => string;
    const projects = useQuery(api.projects.list, { limit: RECENT_PROJECTS_LIMIT });

    if (projects === undefined) {
        return (
            <div className="flex flex-col gap-1 px-2.5 py-1" aria-hidden>
                {[0, 1, 2].map((i) => (
                    <div key={i} className="bg-background-secondary h-4 w-3/4 rounded-sm" />
                ))}
            </div>
        );
    }

    if (projects.length === 0) {
        return (
            <Link
                href={Routes.NEW_PROJECT}
                onClick={onNavigate}
                className="text-foreground-secondary hover:text-foreground hover:bg-background-hover/60 flex h-8 items-center gap-2.5 rounded-[10px] px-2.5 text-sm transition-colors duration-150"
            >
                <Icons.FilePlus className="size-4 shrink-0" />
                <span className="truncate">{t('createFirst')}</span>
            </Link>
        );
    }

    return (
        <div className="flex flex-col">
            {projects.map((project) => (
                <Link
                    key={project._id}
                    href={`${Routes.PROJECT}/${project._id}`}
                    onClick={onNavigate}
                    className="text-foreground-secondary hover:text-foreground hover:bg-background-hover/60 flex h-8 items-center rounded-[10px] px-2.5 text-sm transition-colors duration-150"
                >
                    <span className="truncate">{project.name}</span>
                </Link>
            ))}
        </div>
    );
}

function readLastWorkspaceSlug(): string | null {
    if (typeof document === 'undefined') return null;
    const hit = document.cookie
        .split('; ')
        .find((c) => c.startsWith(`${LAST_WORKSPACE_SLUG_COOKIE}=`));
    return hit ? decodeURIComponent(hit.split('=').slice(1).join('=')) : null;
}

/**
 * Pages outside `/w/[slug]` (Templates) have no active workspace. Fall back to
 * the last workspace the user was in (same rule as the legacy `/projects`
 * redirect), else the first one, so the sidebar shows the same rows everywhere.
 */
function useSidebarWorkspace(): {
    workspace: ActiveWorkspace | null;
    pending: boolean;
    inherited: boolean;
} {
    const active = useActiveWorkspaceMaybe();
    const list = useQuery(api.workspaces.list, active ? 'skip' : {});
    if (active) return { workspace: active, pending: false, inherited: true };
    if (list === undefined) return { workspace: null, pending: true, inherited: false };
    const lastSlug = readLastWorkspaceSlug();
    const ws = list.find((w) => w.slug === lastSlug) ?? list[0];
    if (!ws) return { workspace: null, pending: false, inherited: false };
    return {
        workspace: {
            id: ws._id,
            slug: ws.slug,
            name: ws.name,
            kind: ws.kind as WorkspaceKind,
            avatarUrl: ws.avatarUrl ?? null,
            viewerRole: ws.viewerRole as WorkspaceRole,
        },
        pending: false,
        inherited: false,
    };
}

function SidebarBody({ onNavigate }: { onNavigate?: () => void }) {
    const t = useTranslations('projectsTopBar');
    const pathname = usePathname();
    const { workspace, pending, inherited } = useSidebarWorkspace();
    const base = workspace ? `/w/${workspace.slug}` : '';
    const projectsHref = workspace ? `${base}/projects` : Routes.PROJECTS;
    // `/settings` resolves the workspace server-side, so the row can render before the
    // workspace is known (no row popping in while the sidebar loads).
    const settingsHref = workspace ? `${base}/settings/general` : '/settings';

    return (
        <div className="flex h-full min-h-0 flex-col">
            {/* Window-drag strip in the desktop app; plain header on the web. */}
            <div className="desktop-drag-region flex h-12 shrink-0 items-center px-4">
                <Link href={Routes.HOME} className="flex items-center" onClick={onNavigate}>
                    <BrandLogo className="h-4" />
                </Link>
            </div>

            {workspace ? (
                <div className="px-2 pb-2 [&_button]:w-full [&_button]:max-w-none [&_button]:justify-between [&_button]:px-2.5">
                    {inherited ? (
                        <WorkspaceSwitcher />
                    ) : (
                        <WorkspaceProvider workspace={workspace}>
                            <WorkspaceSwitcher />
                        </WorkspaceProvider>
                    )}
                </div>
            ) : pending ? (
                <div className="px-2 pb-2" aria-hidden>
                    <div className="bg-background-secondary h-9 rounded-lg" />
                </div>
            ) : null}

            <nav className="flex flex-col gap-0.5 px-2">
                <NavRow
                    href={projectsHref}
                    icon={<Icons.LayoutMasonry />}
                    label={t('projects')}
                    onNavigate={onNavigate}
                    active={pathname === projectsHref}
                />
                <NavRow
                    href={Routes.MARKETPLACE}
                    icon={<Icons.Component />}
                    label={t('marketplace')}
                    onNavigate={onNavigate}
                    active={pathname.startsWith(Routes.MARKETPLACE)}
                />
                <NavRow
                    href={settingsHref}
                    icon={<Icons.Gear />}
                    label={t('settings')}
                    onNavigate={onNavigate}
                    active={pathname.startsWith(`${base}/settings`)}
                />
            </nav>

            <div className="mt-5 flex min-h-0 flex-1 flex-col px-2">
                <p className="text-foreground-tertiary px-2.5 pb-1 text-xs">{t('recent')}</p>
                <div className="min-h-0 flex-1 overflow-y-auto">
                    <RecentProjects onNavigate={onNavigate} />
                </div>
            </div>

            <div className="flex shrink-0 items-center gap-2 px-4 py-3">
                <CurrentUserAvatar className="h-8 w-8" />
            </div>
        </div>
    );
}

/**
 * App shell for the dashboard (projects, settings): a flat sidebar on desktop,
 * a sheet behind a menu button on phones. Same destinations as the old top bar.
 */
export function WorkspaceShell({ children }: { children: ReactNode }) {
    const t = useTranslations('projectsTopBar');
    const [open, setOpen] = useState(false);
    const pathname = usePathname();

    // Close the phone sheet when the route changes.
    useEffect(() => setOpen(false), [pathname]);

    return (
        <div className="bg-background flex h-screen w-screen overflow-hidden">
            <aside className="hidden w-60 shrink-0 md:block">
                <SidebarBody />
            </aside>

            <div className="flex min-w-0 flex-1 flex-col">
                {/* Phone header */}
                <div className="desktop-drag-region flex h-12 shrink-0 items-center gap-2 px-3 md:hidden">
                    <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t('openMenu')}
                        onClick={() => setOpen(true)}
                    >
                        <Icons.SidebarLeftExpand />
                    </Button>
                    <Link href={Routes.HOME} className="flex items-center">
                        <BrandLogo className="h-4" />
                    </Link>
                </div>
                <main className="min-h-0 min-w-0 flex-1">{children}</main>
            </div>

            <Sheet open={open} onOpenChange={setOpen}>
                <SheetContent
                    side="left"
                    className="w-72 gap-0 p-0"
                    // Focus the sheet itself, not the workspace switcher: focusing
                    // the switcher popped its tooltip over the Projects row.
                    onOpenAutoFocus={(e) => {
                        e.preventDefault();
                        (e.currentTarget as HTMLElement | null)?.focus();
                    }}
                >
                    <SheetTitle className="sr-only">{t('projects')}</SheetTitle>
                    <SidebarBody onNavigate={() => setOpen(false)} />
                </SheetContent>
            </Sheet>
        </div>
    );
}
