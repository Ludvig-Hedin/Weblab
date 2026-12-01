'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';

import { APP_NAME } from '@weblab/constants';
import { Card, CardDescription, CardHeader, CardTitle } from '@weblab/ui/card';
import { Icons } from '@weblab/ui/icons';

import { WorkspaceShell } from '@/app/w/[slug]/_components/workspace-shell';
import { useGetBackground } from '@/hooks/use-get-background';

const Page = () => {
    const t = useTranslations('projects.importPage');
    const router = useRouter();
    const handleCardClick = (type: 'local' | 'github' | 'figma') => {
        router.push(`/projects/import/${type}`);
    };
    const backgroundUrl = useGetBackground('create');

    return (
        <WorkspaceShell>
            <div
                className="flex h-full w-full flex-col"
                style={{
                    backgroundSize: 'cover',
                    backgroundPosition: 'center',
                    backgroundImage: `url(${backgroundUrl})`,
                }}
            >
                <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col items-stretch justify-center gap-4 overflow-y-auto p-4 select-none sm:flex-row sm:items-center sm:gap-6 sm:p-6">
                    <Card
                        className={`bg-background/80 border-foreground-tertiary/50 hover:bg-background min-h-40 w-full cursor-pointer border-[0.5px] backdrop-blur-xl transition-colors duration-150 sm:h-64`}
                        onClick={() => handleCardClick('local')}
                        tabIndex={0}
                        role="button"
                        aria-label="Import local project"
                    >
                        <CardHeader className="flex h-full flex-col justify-between">
                            <div className="bg-primary/10 flex h-12 w-12 items-center justify-center rounded-lg select-none">
                                <Icons.Upload className="text-primary h-6 w-6" />
                            </div>
                            <div className="space-y-2">
                                <CardTitle className="text-title3">{t('localTitle')}</CardTitle>
                                <CardDescription className="text-sm text-balance">
                                    {t('localDescription', { appName: APP_NAME })}
                                </CardDescription>
                            </div>
                        </CardHeader>
                    </Card>
                    <Card
                        className={
                            'bg-background/80 border-foreground-tertiary/50 hover:bg-background min-h-40 w-full cursor-pointer border-[0.5px] backdrop-blur-xl transition-colors duration-150 sm:h-64'
                        }
                        onClick={() => handleCardClick('github')}
                        tabIndex={0}
                        role="button"
                        aria-label="Connect to GitHub"
                    >
                        <CardHeader className="flex h-full flex-col justify-between">
                            <div className="bg-primary/10 flex h-12 w-12 items-center justify-center rounded-lg select-none">
                                <Icons.GitHubLogo className="text-primary h-6 w-6" />
                            </div>
                            <div className="space-y-2">
                                <CardTitle className="text-title3">{t('githubTitle')}</CardTitle>
                                <CardDescription className="text-sm text-balance">
                                    {t('githubDescription')}
                                </CardDescription>
                            </div>
                        </CardHeader>
                    </Card>
                    <Card
                        className="bg-background/80 border-foreground-tertiary/50 hover:bg-background min-h-40 w-full cursor-pointer border-[0.5px] backdrop-blur-xl transition-colors duration-150 sm:h-64"
                        onClick={() => handleCardClick('figma')}
                        tabIndex={0}
                        role="button"
                        aria-label="Import from Figma"
                    >
                        <CardHeader className="flex h-full flex-col justify-between">
                            <div className="bg-primary/10 flex h-12 w-12 items-center justify-center rounded-lg select-none">
                                <Icons.Figma className="text-primary h-6 w-6" />
                            </div>
                            <div className="space-y-2">
                                <CardTitle className="text-title3">{t('figmaTitle')}</CardTitle>
                                <CardDescription className="text-sm text-balance">
                                    {t('figmaDescription', { appName: APP_NAME })}
                                </CardDescription>
                            </div>
                        </CardHeader>
                    </Card>
                </div>
            </div>
        </WorkspaceShell>
    );
};

export default Page;
