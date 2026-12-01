'use client';

import { WorkspaceShell } from '@/app/w/[slug]/_components/workspace-shell';
import { CreateManagerProvider } from '@/components/store/create';
import { ExternalTemplates } from '../_components/templates/external-templates';
import { EXTERNAL_TEMPLATES } from '../_components/templates/template-data';

const MarketplacePage = () => {
    return (
        <CreateManagerProvider>
            <WorkspaceShell>
                <div className="flex h-full w-full justify-center overflow-x-hidden overflow-y-auto">
                    <div className="mx-auto w-full max-w-6xl px-6 py-10">
                        <ExternalTemplates
                            templates={EXTERNAL_TEMPLATES}
                            title="Templates"
                            titleSize="page"
                            description="Start from a proven Next.js template — preview live, or open the details for source and related options."
                        />
                    </div>
                </div>
            </WorkspaceShell>
        </CreateManagerProvider>
    );
};

export default MarketplacePage;
