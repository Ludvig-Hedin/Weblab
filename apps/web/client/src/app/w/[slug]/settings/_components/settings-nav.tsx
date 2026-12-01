'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { cn } from '@weblab/ui/utils';

interface SettingsNavProps {
    slug: string;
    canUpdate: boolean;
    canManageMembers: boolean;
    canInvite: boolean;
}

export function SettingsNav({ slug, canUpdate, canManageMembers, canInvite }: SettingsNavProps) {
    const pathname = usePathname();
    const base = `/w/${slug}/settings`;

    const items: { label: string; href: string; visible: boolean }[] = [
        { label: 'General', href: `${base}/general`, visible: true },
        { label: 'Members', href: `${base}/members`, visible: canManageMembers },
        { label: 'Invitations', href: `${base}/invitations`, visible: canInvite },
        // TODO: move to a workspace-scoped /w/[slug]/settings/billing route once
        // workspace-level subscriptions land. For now this points at the global
        // pricing page so users can reach billing from settings.
        { label: 'Billing', href: '/pricing', visible: true },
    ];

    return (
        <nav className="-mx-4 flex shrink-0 gap-1 overflow-x-auto px-4 md:mx-0 md:w-44 md:flex-col md:gap-0.5 md:overflow-visible md:px-0">
            {items
                .filter((i) => i.visible)
                .map((item) => {
                    const active = pathname === item.href;
                    return (
                        <Link
                            key={item.href}
                            href={item.href}
                            aria-current={active ? 'page' : undefined}
                            className={cn(
                                'flex h-8 shrink-0 items-center rounded-md px-2.5 text-sm whitespace-nowrap transition-colors duration-150',
                                active
                                    ? 'bg-background-sidebar-active text-foreground font-medium'
                                    : 'text-foreground-secondary hover:text-foreground hover:bg-background-hover/60',
                            )}
                        >
                            {item.label}
                        </Link>
                    );
                })}
            {!canUpdate && (
                <p className="text-foreground-tertiary flex h-8 shrink-0 items-center px-2.5 text-xs md:mt-4">
                    View-only access
                </p>
            )}
        </nav>
    );
}
