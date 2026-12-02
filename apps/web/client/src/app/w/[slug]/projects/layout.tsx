import type { ReactNode } from 'react';

import { WorkspaceShell } from '../_components/workspace-shell';

/**
 * The sidebar shell lives in the layout so it stays mounted while `loading.tsx`
 * hands over to the page — no sidebar flash between skeleton and list.
 */
export default function WorkspaceProjectsLayout({ children }: { children: ReactNode }) {
    return <WorkspaceShell>{children}</WorkspaceShell>;
}
