import { useEffect, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { useTranslations } from 'next-intl';

import { EditorAttributes } from '@weblab/constants';
import { HotkeyLabel } from '@weblab/ui/hotkey-label';
import { Icons } from '@weblab/ui/icons';
import { Input } from '@weblab/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@weblab/ui/popover';
import { Tooltip, TooltipContent, TooltipPortal, TooltipTrigger } from '@weblab/ui/tooltip';
import { cn } from '@weblab/ui/utils';

import { Hotkey } from '@/components/hotkey';
import { useEditorEngine } from '@/components/store/editor';
import { transKeys } from '@/i18n/keys';

/**
 * Zoom presets menu (type a value, in, out, fit, 100%, 200%).
 * `toolbar` renders a small chevron next to the bottom toolbar's zoom value;
 * the left rail used to show a second "56%" button for the same menu.
 */
export const ZoomControls = observer(
    ({ placement = 'toolbar' }: { placement?: 'toolbar' | 'rail' }) => {
        const editorEngine = useEditorEngine();
        const scale = editorEngine.canvas.scale;
        const t = useTranslations();

        const [inputValue, setInputValue] = useState(`${Math.round(scale * 100)}%`);
        const [isDropdownOpen, setIsDropdownOpen] = useState(false);

        useEffect(() => {
            setInputValue(`${Math.round(scale * 100)}%`);
        }, [editorEngine.canvas.scale]);

        const ZOOM_SENSITIVITY = 0.5;
        const MIN_ZOOM = 0.1;
        const MAX_ZOOM = 3;

        const handleZoom = (factor: number) => {
            const container = document.getElementById(EditorAttributes.CANVAS_CONTAINER_ID);
            if (container == null) {
                return;
            }

            const zoomFactor = factor * ZOOM_SENSITIVITY;
            const newScale = scale * (1 + zoomFactor);
            const lintedScale = clampZoom(newScale);
            editorEngine.canvas.scale = lintedScale;
        };

        function clampZoom(scale: number) {
            return Math.min(Math.max(scale, MIN_ZOOM), MAX_ZOOM);
        }

        const handleZoomToFit = () => {
            const container = document.getElementById(EditorAttributes.CANVAS_CONTAINER_ID);
            if (!container) {
                console.warn('No container found');
                return;
            }

            const viewport = container.parentElement;
            if (!viewport) {
                console.warn('No viewport found');
                return;
            }

            const iframe = container.querySelector('iframe');
            if (!iframe) {
                console.warn('No iframe found');
                return;
            }

            const iframeStyle = window.getComputedStyle(iframe);
            const contentWidth = parseInt(iframeStyle.width, 10) || iframe.offsetWidth;
            const contentHeight = parseInt(iframeStyle.height, 10) || iframe.offsetHeight;

            const viewportRect = viewport.getBoundingClientRect();
            const availableWidth = viewportRect.width;
            const availableHeight = viewportRect.height;

            if (
                contentWidth <= 0 ||
                contentHeight <= 0 ||
                availableWidth <= 0 ||
                availableHeight <= 0
            ) {
                console.warn('Invalid dimensions');
                return;
            }

            const scaleX = availableWidth / contentWidth;
            const scaleY = availableHeight / contentHeight;
            const newScale = Math.min(scaleX, scaleY) * 0.9;

            if (!isFinite(newScale) || newScale <= 0) {
                console.warn('Invalid scale');
                return;
            }

            editorEngine.canvas.scale = newScale;

            const scaledWidth = contentWidth * newScale;
            const scaledHeight = contentHeight * newScale;

            const newPosition = {
                x: (availableWidth - scaledWidth) / 2,
                y: (availableHeight - scaledHeight) / 2,
            };

            editorEngine.canvas.position = newPosition;
        };

        const handleCustomZoom = (value: string) => {
            value = value.trim();
            const isZoom = /^[0-9]+%?$/.test(value);
            if (isZoom) {
                const numericValue = parseInt(value.replace('%', ''));
                if (!isNaN(numericValue)) {
                    const newScale = numericValue / 100;
                    const clampedScale = clampZoom(newScale);
                    editorEngine.canvas.scale = clampedScale;
                }
            }
        };

        return (
            <Popover open={isDropdownOpen} onOpenChange={setIsDropdownOpen}>
                <Tooltip>
                    <TooltipTrigger asChild>
                        <PopoverTrigger
                            className="flex h-full w-full items-center justify-center"
                            asChild
                        >
                            {placement === 'toolbar' ? (
                                <button
                                    aria-label={t(transKeys.editor.zoom.level)}
                                    className="text-foreground-secondary hover:bg-background-bar-active hover:text-foreground-primary flex h-9 w-6 items-center justify-center rounded-md transition-colors duration-150"
                                >
                                    <Icons.ChevronDown className="h-4 w-4" />
                                </button>
                            ) : (
                                <button className="text-mini text-foreground-tertiary hover:bg-background-bar-active hover:text-foreground-primary flex h-10 w-10 items-center justify-center rounded-md">
                                    <span>{Math.round(scale * 100)}%</span>
                                </button>
                            )}
                        </PopoverTrigger>
                    </TooltipTrigger>
                    <TooltipPortal>
                        <TooltipContent side={placement === 'toolbar' ? 'top' : 'right'}>
                            {t(transKeys.editor.zoom.level)}
                        </TooltipContent>
                    </TooltipPortal>
                </Tooltip>
                <PopoverContent
                    side={placement === 'toolbar' ? 'top' : 'right'}
                    sideOffset={placement === 'toolbar' ? 20 : 4}
                    className={cn(
                        'bg-popover border-border-popover flex w-42 min-w-42 flex-col rounded-xl border p-1',
                        placement === 'rail' && 'ml-5',
                    )}
                >
                    <Input
                        value={inputValue}
                        onChange={(e) => setInputValue(e.target.value)}
                        onKeyDown={(e: { key: string }) => {
                            if (e.key === 'Enter') {
                                handleCustomZoom(inputValue);
                            }
                        }}
                        className="mb-1 h-7 rounded-sm px-2 text-left"
                        size="xs"
                        autoFocus
                    />
                    <button
                        onClick={() => handleZoom(1)}
                        className="hover:bg-accent w-full rounded-sm px-2 py-1.5 text-left"
                    >
                        <HotkeyLabel
                            className="text-small w-full justify-between"
                            hotkey={Hotkey.ZOOM_IN}
                        />
                    </button>
                    <button
                        onClick={() => handleZoom(-1)}
                        className="hover:bg-accent w-full rounded-sm px-2 py-1.5 text-left"
                    >
                        <HotkeyLabel
                            className="text-small w-full justify-between"
                            hotkey={Hotkey.ZOOM_OUT}
                        />
                    </button>
                    <button
                        onClick={handleZoomToFit}
                        className="hover:bg-accent w-full rounded-sm px-2 py-1.5 text-left"
                    >
                        <HotkeyLabel
                            className="text-small w-full justify-between"
                            hotkey={Hotkey.ZOOM_FIT}
                        />
                    </button>
                    <button
                        onClick={() => (editorEngine.canvas.scale = 1)}
                        className="hover:bg-accent w-full rounded-sm px-2 py-1.5 text-left"
                    >
                        <span className="text-small flex-grow">
                            {t(transKeys.editor.zoom.reset)}
                        </span>
                    </button>
                    <button
                        onClick={() => (editorEngine.canvas.scale = 2)}
                        className="hover:bg-accent w-full rounded-sm px-2 py-1.5 text-left"
                    >
                        <span className="text-small flex-grow">
                            {t(transKeys.editor.zoom.double)}
                        </span>
                    </button>
                </PopoverContent>
            </Popover>
        );
    },
);
