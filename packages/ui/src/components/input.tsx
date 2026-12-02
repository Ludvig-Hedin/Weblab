import type { VariantProps } from 'class-variance-authority';
import * as React from 'react';
import { cva } from 'class-variance-authority';

import { cn } from '../utils';

const inputVariants = cva(
    'file:text-foreground placeholder:text-foreground-placeholder selection:bg-foreground-brand/20 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive hover:border-border-hover focus-visible:border-border-active flex w-full min-w-0 border transition-[color,background-color,border-color,box-shadow] duration-150 outline-none file:inline-flex file:border-0 file:bg-transparent file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50',
    {
        variants: {
            /**
             * Visual surface style.
             * - `primary` (default) — solid bg, clearly visible on any app surface.
             * - `ghost` — transparent bg, just a border; use for search/filter fields.
             */
            variant: {
                primary: 'border-border-input bg-background-input',
                ghost: 'border-border-input bg-transparent',
            },
            size: {
                // Corner matches height: 28 → 8px, 32 → 10px, 36/40 → 12px.
                xs: 'text-mini file:text-mini h-7 rounded-sm px-2.5 py-1 file:h-5',
                sm: 'text-small file:text-small h-8 rounded-md px-3 py-1 file:h-6',
                default: 'file:text-small h-9 rounded-lg px-3 py-1 text-sm file:h-7',
                lg: 'file:text-small h-10 rounded-lg px-3.5 py-2 text-sm file:h-8',
            },
        },
        defaultVariants: {
            variant: 'primary',
            size: 'default',
        },
    },
);

type InputProps = Omit<React.ComponentProps<'input'>, 'size'> & VariantProps<typeof inputVariants>;

// forwardRef so callers can reach the DOM input (focus management, focus-guard
// checks like the opacity toolbar's `document.activeElement === inputRef.current`).
// Without it a passed `ref` is silently dropped and `ref.current` stays null.
const Input = React.forwardRef<HTMLInputElement, InputProps>(
    ({ className, type, size, variant, ...props }, ref) => {
        return (
            <input
                ref={ref}
                type={type}
                data-slot="input"
                data-size={size ?? 'default'}
                data-variant={variant ?? 'primary'}
                className={cn(inputVariants({ size, variant }), className)}
                {...props}
                data-oid="eeefa768a4"
            />
        );
    },
);
Input.displayName = 'Input';

export { Input, inputVariants };
export type { InputProps };
