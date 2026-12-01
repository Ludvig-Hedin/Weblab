'use client';

import type { ReactNode } from 'react';
import { useState } from 'react';
import { ChevronDown, Pencil, Plus, Sparkles, X } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@weblab/ui/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@weblab/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@weblab/ui/popover';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@weblab/ui/tooltip';
import { cn } from '@weblab/ui/utils';

import { FIELD_BASE_CLASSES } from './constants';

export interface NamedStyleOption {
    /** Stable identifier (e.g. text-style name or effect id). */
    name: string;
    /** Visible label (e.g. "Heading 1", "Card shadow"). */
    label: string;
    /** Optional preview hint (e.g. resolved font-size, blur radius). */
    preview?: string;
}

export interface StyleChipPickerProps {
    /** Currently selected option (matches `option.name`); empty string = none. */
    value: string;
    /** All choices the user can pick from. */
    options: readonly NamedStyleOption[];
    /** Friendly name of the picker — used in the empty-state CTA ("Add Effect"). */
    kind: string;
    /** Apply a named style. */
    onApply: (name: string) => void;
    /** Detach the named style — restores per-prop control via the Custom expander. */
    onDetach: () => void;
    /** Toggle the Custom expander beneath this chip. */
    onToggleCustom: () => void;
    /** Whether the Custom expander is currently open. */
    customOpen: boolean;
    /**
     * Optional — when set, the empty-state dropdown offers a "Create {kind}"
     * action (jumps to the Brand tab manager) instead of a dead-end label.
     */
    onCreate?: () => void;
    /**
     * When true the picker is inert — for surfaces whose saved-style registry
     * isn't built yet (Effects). Shows a muted "coming soon" chip; the Custom
     * expander toggle still works so raw controls stay reachable.
     */
    comingSoon?: boolean;
    /** Popover content for editing the applied style. Shows an edit button on hover. */
    renderEdit?: (close: () => void) => ReactNode;
}

/**
 * Style chip + dropdown — the named-style mode of the Figma-driven Effects
 * and Text sections. When a style is applied the trigger reads as a chip with
 * the style name + an `x` to detach. When nothing is applied the trigger
 * reads as an empty CTA ("Add <kind>") that opens the picker; if the project
 * has no saved styles yet, the dropdown offers a "Create <kind>" action
 * (when `onCreate` is wired) rather than a dead end.
 *
 * The Custom expander toggle is a sibling button so users can drop into raw
 * CSS controls without leaving the chip mode.
 */
export function StyleChipPicker({
    value,
    options,
    kind,
    onApply,
    onDetach,
    onToggleCustom,
    customOpen,
    onCreate,
    comingSoon = false,
    renderEdit,
}: StyleChipPickerProps) {
    const t = useTranslations('editor.stylePanel.controls.styleChipPicker');
    const selected = options.find((option) => option.name === value);
    const [editOpen, setEditOpen] = useState(false);
    // Edit and detach show on hover, on keyboard focus, and while their popover is open.
    const hoverAction =
        'opacity-0 group-hover/chip:opacity-100 group-focus-within/chip:opacity-100 data-[state=open]:opacity-100';
    return (
        <div className="group/chip flex min-w-0 flex-1 items-center gap-1.5">
            {comingSoon ? (
                <TooltipProvider delayDuration={400}>
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <div
                                className={cn(
                                    FIELD_BASE_CLASSES,
                                    'text-foreground-tertiary min-w-0 cursor-default justify-start gap-2 shadow-none',
                                )}
                            >
                                <Sparkles className="size-3 shrink-0" />
                                <span className="flex-1 truncate text-left">
                                    {t('comingSoon', { kind })}
                                </span>
                            </div>
                        </TooltipTrigger>
                        <TooltipContent side="top">
                            {t('comingSoonTooltip', { kind: kind.toLowerCase() })}
                        </TooltipContent>
                    </Tooltip>
                </TooltipProvider>
            ) : (
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <Button
                            variant="outline"
                            aria-label={selected ? t('changeKind', { kind }) : t('addKind', { kind })}
                            className={cn(
                                FIELD_BASE_CLASSES,
                                // Buttons don't shrink by default; let the field give way
                                // so the toggle next to it stays inside the panel.
                                'w-auto min-w-0 flex-1 shrink justify-start gap-2 shadow-none',
                            )}
                        >
                            {selected ? (
                                <>
                                    <span className="bg-foreground-brand/15 text-foreground-brand flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px]">
                                        <Sparkles className="size-2.5" />
                                    </span>
                                    <span className="min-w-0 flex-1 truncate text-left">
                                        {selected.label}
                                    </span>
                                    {selected.preview && (
                                        <span className="text-foreground-tertiary text-micro shrink-0 truncate">
                                            {selected.preview}
                                        </span>
                                    )}
                                </>
                            ) : (
                                <>
                                    <Sparkles className="text-foreground-tertiary size-3 shrink-0" />
                                    <span className="text-foreground-secondary flex-1 text-left">
                                        {t('addKind', { kind })}
                                    </span>
                                </>
                            )}
                            <ChevronDown className="text-muted-foreground size-3 shrink-0" />
                        </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-[220px]">
                        {options.length === 0 ? (
                            <>
                                <DropdownMenuLabel className="text-foreground-tertiary text-mini font-normal">
                                    {t('noKindsYet', { kind: kind.toLowerCase() })}
                                </DropdownMenuLabel>
                                {onCreate && (
                                    <DropdownMenuItem onSelect={onCreate} className="gap-2">
                                        <Plus className="size-3.5 shrink-0" />
                                        {t('createKind', { kind: kind.toLowerCase() })}
                                    </DropdownMenuItem>
                                )}
                            </>
                        ) : (
                            options.map((option) => (
                                <DropdownMenuItem
                                    key={option.name}
                                    onSelect={() => onApply(option.name)}
                                    className="flex items-center justify-between gap-2"
                                >
                                    <span className="truncate">{option.label}</span>
                                    {option.preview && (
                                        <span className="text-foreground-tertiary text-micro shrink-0 truncate">
                                            {option.preview}
                                        </span>
                                    )}
                                </DropdownMenuItem>
                            ))
                        )}
                        {selected && (
                            <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onSelect={onDetach}>{t('detach')}</DropdownMenuItem>
                            </>
                        )}
                    </DropdownMenuContent>
                </DropdownMenu>
            )}
            {selected && renderEdit && (
                <Popover open={editOpen} onOpenChange={setEditOpen}>
                    <PopoverTrigger asChild>
                        <button
                            type="button"
                            aria-label={t('edit', { kind: kind.toLowerCase() })}
                            title={t('edit', { kind: kind.toLowerCase() })}
                            className={cn(
                                'text-foreground-tertiary hover:bg-foreground/5 hover:text-foreground-primary flex h-5 w-5 shrink-0 items-center justify-center rounded-xs transition-all',
                                hoverAction,
                            )}
                        >
                            <Pencil className="size-3" />
                        </button>
                    </PopoverTrigger>
                    <PopoverContent align="end" className="w-[280px] p-0">
                        {renderEdit(() => setEditOpen(false))}
                    </PopoverContent>
                </Popover>
            )}
            {selected && (
                <button
                    type="button"
                    onClick={onDetach}
                    aria-label={t('detachKind', { kind: kind.toLowerCase() })}
                    title={t('detachKind', { kind: kind.toLowerCase() })}
                    className={cn(
                        'text-foreground-tertiary hover:bg-foreground/5 hover:text-foreground-primary flex h-5 w-5 shrink-0 items-center justify-center rounded-xs transition-all',
                        hoverAction,
                    )}
                >
                    <X className="size-3" />
                </button>
            )}
            <button
                type="button"
                onClick={onToggleCustom}
                aria-label={customOpen ? 'Hide custom controls' : 'Show custom controls'}
                aria-pressed={customOpen}
                className={cn(
                    'text-foreground-tertiary hover:bg-foreground/5 hover:text-foreground-primary flex h-5 w-5 shrink-0 items-center justify-center rounded-xs transition-all duration-150',
                    customOpen ? 'bg-foreground/10 text-foreground-primary rotate-180' : 'rotate-0',
                )}
            >
                <ChevronDown className="size-3" />
            </button>
        </div>
    );
}
