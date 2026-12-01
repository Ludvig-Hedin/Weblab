'use client';

import type * as React from 'react';
import type { ToasterProps } from 'sonner';
import { useTheme } from 'next-themes';
import { Toaster as Sonner, toast } from 'sonner';

const Toaster = ({ ...props }: ToasterProps) => {
    const { theme = 'system' } = useTheme();

    return (
        <Sonner
            position="bottom-left"
            theme={theme as ToasterProps['theme']}
            className="toaster group"
            // House look: popover surface, hairline edge, 12px corners, 14px text.
            style={
                {
                    '--normal-bg': 'var(--popover)',
                    '--normal-text': 'var(--popover-foreground)',
                    '--normal-border': 'var(--border-popover)',
                    '--border-radius': '12px',
                    fontFamily: 'inherit',
                } as React.CSSProperties
            }
            toastOptions={{ className: 'text-sm shadow-overlay' }}
            {...props}
            data-oid="795332f9dc"
        />
    );
};

export { Toaster, toast };
