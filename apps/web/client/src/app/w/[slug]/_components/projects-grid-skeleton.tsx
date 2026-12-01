import { Skeleton } from '@weblab/ui/skeleton';

/** The dashboard's grid skeleton, shared by the loading routes. */
export function ProjectsGridSkeleton() {
    return (
        <div className="mx-auto w-full max-w-6xl px-6 py-8">
            <div className="mb-6 flex flex-col gap-4">
                <div className="h-9 w-32">
                    <Skeleton className="h-full w-full rounded-md" />
                </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="flex flex-col gap-3 p-1.5">
                        <Skeleton className="aspect-[4/2.75] w-full rounded-xl" />
                        <div className="flex items-start justify-between gap-3 px-1">
                            <div className="flex flex-col gap-2">
                                <Skeleton className="h-4 w-32 rounded-sm" />
                                <Skeleton className="h-3 w-24 rounded-sm" />
                            </div>
                            <Skeleton className="h-3 w-12 rounded-sm" />
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}
