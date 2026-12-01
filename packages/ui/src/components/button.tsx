import type { VariantProps } from 'class-variance-authority';
import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva } from 'class-variance-authority';

import { cn } from '../utils';

function ButtonSpinner({ className }: { className?: string }) {
    return (
        <svg
            className={cn('size-4 animate-spin', className)}
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
        >
            <path d="M21 12a9 9 0 1 1-6.219-8.56" />
        </svg>
    );
}

/**
 * Button design tokens — single source of truth for geometry/typography
 * shared across every variant. Edit here once; all variants pick it up.
 *
 * House look (2026-12-01 design overhaul, 8pixel app reference):
 *   - Heights 28 / 32 / 36px; the corner matches the height (8 / 10 / 12px).
 *     `pill` stays fully round for marketing CTAs and chips.
 *   - Label weight 500, 14px on default/lg, 12–13px on the dense sizes.
 *   - Colours come from tokens only (no hex), so light/dark follow globals.css.
 *   - Hover changes the background only; a pressed button moves 1px down.
 *   - A secondary button has a soft fill OR a hairline outline, never both.
 *
 * Size scale (height / corner / font):
 *   - xs / compact → 24px, 8px, 12px — chips, tags, inline rows
 *   - sm           → 28px, 8px, 12px — toolbars, dense rows
 *   - default      → 36px, 12px, 14px — primary app use
 *   - lg           → 44px, 12px, 14px — hero/secondary CTA
 *   - pill         → 44px, fully round — marketing CTAs
 *   - toolbar      → 28px, 8px — editor chrome
 *   - icon{,xs,sm,lg} → square icon buttons matching adjacent text sizes
 *
 * Variant names are stable (callers depend on them):
 *   default (ink fill) · secondary (soft fill) · outline (hairline) · muted ·
 *   ghost · link · destructive · danger · accent (blue) · warning · chip
 */
const BUTTON_BASE =
    'aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive font-medium tracking-[-0.006em] inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg whitespace-nowrap transition-[color,background-color,border-color,opacity] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] outline-none active:translate-y-px disabled:pointer-events-none disabled:opacity-40 [&_svg]:pointer-events-none [&_svg]:shrink-0';

const buttonVariants = cva(BUTTON_BASE, {
    variants: {
        variant: {
            // Ink fill. `bg-primary` is bound in globals.css (@theme inline), so
            // dark mode resolves to the light ink without white-on-white.
            default: 'bg-primary text-primary-foreground hover:bg-primary/88',
            destructive:
                'bg-background-diff-removed text-foreground-diff-removed hover:bg-background-diff-removed/80',
            outline:
                'border-border text-foreground hover:bg-background-hover border bg-transparent',
            secondary: 'bg-background-secondary text-foreground hover:bg-background-tertiary',
            muted: 'bg-background-secondary text-foreground hover:bg-background-tertiary',
            ghost: 'text-foreground-secondary hover:text-foreground hover:bg-background-hover',
            link: 'text-foreground-brand px-0 underline-offset-4 hover:underline active:translate-y-0',
            // The one blue action.
            accent: 'bg-foreground-brand hover:bg-foreground-brand/90 text-white',
            chip: 'bg-background-secondary text-foreground-secondary hover:bg-background-tertiary rounded-sm',
            warning: 'bg-foreground-warning hover:bg-foreground-warning/90 text-white',
            danger: 'bg-background-diff-removed text-foreground-diff-removed hover:bg-background-diff-removed/80',
        },
        size: {
            // Heights + corner + padding + font scale together.
            default:
                "h-9 rounded-lg px-3.5 text-sm has-[>svg]:px-3 [&_svg:not([class*='size-'])]:size-4",
            sm: "text-mini h-7 rounded-sm px-2.5 has-[>svg]:px-2 [&_svg:not([class*='size-'])]:size-3.5",
            xs: "text-mini h-6 rounded-sm px-2 has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3",
            lg: "h-11 rounded-lg px-4 text-sm has-[>svg]:px-3.5 [&_svg:not([class*='size-'])]:size-[18px]",
            pill: "h-11 rounded-full px-5 text-sm has-[>svg]:px-4 [&_svg:not([class*='size-'])]:size-[18px]",
            icon: "size-9 rounded-lg [&_svg:not([class*='size-'])]:size-4",
            'icon-xs': "size-6 rounded-sm [&_svg:not([class*='size-'])]:size-3",
            'icon-sm': "size-7 rounded-sm [&_svg:not([class*='size-'])]:size-3.5",
            'icon-lg': "size-11 rounded-lg [&_svg:not([class*='size-'])]:size-[18px]",
            toolbar:
                "text-mini h-7 min-w-[28px] rounded-sm px-1.5 py-1.5 [&_svg:not([class*='size-'])]:size-3.5",
            compact:
                "text-mini h-6 rounded-sm px-2 has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3",
        },
    },
    defaultVariants: {
        variant: 'default',
        size: 'default',
    },
});

type ButtonProps = React.ComponentProps<'button'> &
    VariantProps<typeof buttonVariants> & {
        asChild?: boolean;
        loading?: boolean;
    };

function Button({
    className,
    variant,
    size,
    asChild = false,
    loading = false,
    disabled,
    children,
    ...props
}: ButtonProps) {
    const Comp = asChild ? Slot : 'button';
    // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- intentional: treat false || true as true
    const isDisabled = disabled || loading;

    return (
        <Comp
            data-slot="button"
            className={cn(buttonVariants({ variant, size, className }))}
            disabled={isDisabled}
            aria-busy={loading || undefined}
            {...props}
            data-oid="5ff2fb4f27"
        >
            {loading && !asChild ? (
                <>
                    <ButtonSpinner />
                    {children}
                </>
            ) : (
                children
            )}
        </Comp>
    );
}

export { Button, buttonVariants };
export type { ButtonProps };
