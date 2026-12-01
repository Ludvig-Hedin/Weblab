import { WorkspaceShell } from '@/app/w/[slug]/_components/workspace-shell';
import { ProjectChooserCards } from '../_components/project-chooser-cards';

const Page = () => (
    <WorkspaceShell>
        <div className="relative h-full overflow-y-auto">
            <div className="relative mx-auto flex w-full max-w-6xl flex-col items-center gap-8 px-6 py-10 select-none">
                <h1 className="text-foreground text-2xl font-semibold tracking-[-0.02em]">
                    Start a new project
                </h1>
                <ProjectChooserCards />
            </div>
        </div>
    </WorkspaceShell>
);

export default Page;
