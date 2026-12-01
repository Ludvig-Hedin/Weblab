import * as React from 'react';

import { cn } from '../utils';

function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
    return (
        <textarea
            data-slot="textarea"
            className={cn(
                'placeholder:text-foreground-placeholder aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive border-border-input bg-background-input hover:border-border-hover focus-visible:border-border-active flex field-sizing-content min-h-16 w-full rounded-lg border px-3 py-2 text-base transition-[color,background-color,border-color,box-shadow] duration-150 outline-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm',
                className,
            )}
            {...props}
            data-oid="bda2744393"
        />
    );
}

export { Textarea };
