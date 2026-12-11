import { PREFIX } from "../dom";
import { ROOT, Z } from "./const";

/*
 * Weblab Studio's approved editor frame (studio/frame.ts). Every rule is
 * scoped to the root's data-studio-frame attribute, which only the Studio
 * flavor sets, so the public editor is untouched.
 *
 * Panels are fixed at the approved 280 and 320 px. Motion runs 150 to 250 ms;
 * motion.css zeroes it under reduced motion, as for every other module.
 */
const P = PREFIX;
/** Studio's right panel width (`studio/frame.ts` RIGHT_W). */
const RIGHT_PANEL_W = 320;
const S = `${ROOT}[data-studio-frame]`;
/** The Webflow guide's Show me column. */
const WF_SHOW_W = 84;

export const css = `
${S} { font-size: 12px; }
${S} :is(.${P}-sf-btn, .${P}-sf-icon, .${P}-sf-seg-btn, .${P}-sf-rail-btn, .${P}-sf-zoom,
  .${P}-sf-path-btn, .${P}-sf-thumb, .${P}-sh-menu, .${P}-sh-seg-btn) {
  appearance: none; border: 0; background: none; margin: 0; padding: 0;
  font: inherit; color: inherit; cursor: pointer; line-height: 1;
}

/* Top bar */
${S} .${P}-sf-top {
  position: fixed; top: 0; left: 0; right: 0; height: 48px; z-index: ${Z};
  display: flex; align-items: center; gap: 12px; padding: 0 12px 0 12px;
  background: var(--ap-surface-panel); border-bottom: 1px solid var(--ap-border-default);
  pointer-events: auto;
}
${S} .${P}-sf-top-l { flex: 1 1 0; min-width: 0; display: flex; align-items: center; gap: 8px; }
${S} .${P}-sf-top-mid { flex: none; display: flex; align-items: center; gap: 8px; }
${S} .${P}-sf-top-r { flex: 1 1 0; display: flex; align-items: center; justify-content: flex-end; gap: 4px; }
${S} .${P}-sf-brand { width: 32px; height: 32px; display: grid; place-items: center; color: var(--ap-icon-primary); flex: none; }
${S} .${P}-sf-title { font-size: 14px; font-weight: 600; color: var(--ap-text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
${S} .${P}-sf-save { display: inline-flex; align-items: center; gap: 4px; margin-left: 4px; color: var(--ap-text-tertiary); white-space: nowrap; }
${S} .${P}-sf-save .${P}-ic { color: var(--ap-semantic-success); }
${S} .${P}-sf-save-pending { color: var(--ap-semantic-warning); }
${S} .${P}-sf-sep { width: 1px; height: 18px; background: var(--ap-border-default); margin: 0 4px; flex: none; }

${S} .${P}-sf-btn {
  height: 32px; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  padding: 0 12px; border-radius: 10px; font-size: 14px; font-weight: 500; white-space: nowrap;
  color: var(--ap-text-primary);
  transition: background-color 150ms var(--ap-studio-ease), color 150ms var(--ap-studio-ease);
}
${S} .${P}-sf-btn:hover { background: var(--ap-surface-hover); }
${S} .${P}-sf-btn[aria-pressed="true"], ${S} .${P}-sf-btn.${P}-sf-on { background: var(--ap-surface-active); }
${S} .${P}-sf-btn-outline { box-shadow: inset 0 0 0 1px var(--ap-border-default); }
${S} .${P}-sf-icon {
  width: 32px; height: 32px; display: grid; place-items: center; border-radius: 10px;
  color: var(--ap-icon-secondary);
  transition: background-color 150ms var(--ap-studio-ease), color 150ms var(--ap-studio-ease);
}
${S} .${P}-sf-icon:hover { background: var(--ap-surface-hover); color: var(--ap-icon-primary); }
${S} .${P}-sf-icon:disabled { opacity: 0.4; pointer-events: none; }

/* Inside the Mac app this bar is the window's only bar: it leaves room for
   the window buttons and drags the window, except where it has controls. */
${S}[data-studio-hostbar] .${P}-sf-top { padding-left: 84px; -webkit-app-region: drag; }
${S}[data-studio-hostbar] .${P}-sf-top :is(button, [role="radiogroup"]) { -webkit-app-region: no-drag; }
${S} .${P}-sf-sites { padding: 0 10px 0 6px; color: var(--ap-text-secondary); }
${S} .${P}-sf-sites .${P}-ic { transform: rotate(180deg); }
${S} .${P}-sf-sites[hidden], ${S} .${P}-sf-btn[hidden], ${S} .${P}-sf-icon[hidden] { display: none; }
${S} .${P}-sf-btn-primary { background: var(--ap-button-primary); color: #fff; position: relative; }
${S} .${P}-sf-btn-primary:hover { background: var(--ap-button-primary-hover); }
${S} .${P}-sf-btn-primary:active { background: var(--ap-button-primary-pressed); }
${S} :is(.${P}-sf-btn, .${P}-sf-icon):active { transform: translateY(1px); }
${S} .${P}-sf-dot { width: 6px; height: 6px; border-radius: 3px; background: var(--ap-semantic-warning); }
${S} .${P}-sf-dot[hidden] { display: none; }
${S} .${P}-sf-status {
  margin-left: 8px; color: var(--ap-text-tertiary); white-space: nowrap; overflow: hidden;
  text-overflow: ellipsis; min-width: 0;
}
${S} .${P}-sf-status[hidden] { display: none; }

/* Preview in Studio: the page starts under the 48 px bar, as the site does in
   a browser, with nothing of the editor over it. Before, the page filled the
   window behind the bar and the rail, so it opened looking scrolled, its
   navbar hidden under the bar. */
html[data-${P}-view]:has(${S}) .${P}-view-frame { top: 48px; height: calc(100% - 48px); }
html[data-${P}-view] ${S} .${P}-sf-rail,
html[data-${P}-view] ${S} .${P}-sf-path,
html[data-${P}-view] ${S} .${P}-sf-tb,
html[data-${P}-view] ${S} .${P}-sf-thumbs { display: none !important; }

/* In Preview the breakpoint controls rest; Edit brings them back. */
${S} .${P}-sf-btn[aria-disabled] { opacity: 0.4; cursor: default; }
${S} .${P}-sf-btn[aria-disabled]:hover { background: none; }
${S} .${P}-sf-seg[data-inactive] { opacity: 0.4; }
${S} .${P}-sf-seg[data-inactive] .${P}-sf-seg-btn { cursor: default; }

/* Segmented control with a sliding plate (breakpoints) */
${S} .${P}-sf-seg {
  position: relative; display: flex; gap: 2px; padding: 2px; border-radius: 10px;
  background: var(--ap-surface-active);
}
${S} .${P}-sf-seg-btn {
  position: relative; z-index: 1; width: 32px; height: 28px; display: grid; place-items: center;
  border-radius: 8px; color: var(--ap-icon-secondary); transition: color 150ms var(--ap-studio-ease);
}
${S} .${P}-sf-seg-btn:hover { color: var(--ap-icon-primary); }
${S} .${P}-sf-seg-btn[aria-checked="true"] { color: var(--ap-icon-primary); }
${S} .${P}-sf-seg-btn[aria-disabled="true"] { opacity: 0.4; }
${S} .${P}-sf-plate {
  position: absolute; z-index: 0; top: 2px; bottom: 2px; left: 2px; width: 0; border-radius: 8px;
  background: var(--ap-studio-plate); box-shadow: var(--ap-shadow-xs);
  pointer-events: none; transition: transform 200ms var(--ap-studio-ease), width 200ms var(--ap-studio-ease), opacity 150ms var(--ap-studio-ease);
}

/* Rail */
${S} .${P}-sf-rail {
  position: fixed; top: 48px; left: 0; bottom: 0; width: 56px; z-index: ${Z};
  display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 8px 0;
  background: var(--ap-surface-panel); border-right: 1px solid var(--ap-border-default);
  pointer-events: auto;
}
${S} .${P}-sf-rail .${P}-sf-icon, ${S} .${P}-sf-rail-btn {
  width: 36px; height: 36px; border-radius: 12px; display: grid; place-items: center;
  color: var(--ap-icon-secondary); transition: background-color 150ms var(--ap-studio-ease), color 150ms var(--ap-studio-ease);
}
${S} .${P}-sf-rail-btn:hover { background: var(--ap-surface-hover); color: var(--ap-icon-primary); }
${S} .${P}-sf-rail-btn[aria-pressed="true"] { background: var(--ap-surface-active); color: var(--ap-icon-primary); }
/* Not built yet: present and explained, quieter than what works. */
${S} .${P}-sf-rail-btn.${P}-sf-later { opacity: 0.5; }
${S} .${P}-sf-rail-btn.${P}-sf-later:hover { opacity: 0.8; }
${S} .${P}-sf-rail-div { width: 24px; height: 1px; background: var(--ap-border-default); margin: 2px 0; }
${S} .${P}-sf-rail-gap { flex: 1; }
${S} .${P}-sf-zoom {
  width: 40px; height: 32px; border-radius: 10px; font-size: 12px; font-weight: 500;
  color: var(--ap-text-secondary); font-variant-numeric: tabular-nums;
}
${S} .${P}-sf-zoom:hover { background: var(--ap-surface-hover); color: var(--ap-text-primary); }

/* Panels: docked at the approved widths, never floating, no grips. */
${S} .${P}-dock-left {
  top: 48px !important; left: 56px !important; bottom: 0 !important; height: auto !important;
  width: 280px !important; border-radius: 0 !important; border: 0 !important;
  border-right: 1px solid var(--ap-border-default) !important; box-shadow: none !important;
  transform: none !important; z-index: ${Z};
}
${S} .${P}-dock-right {
  top: 48px !important; right: 0 !important; left: auto !important; bottom: 0 !important;
  height: auto !important; width: 320px !important; border-radius: 0 !important; border: 0 !important;
  border-left: 1px solid var(--ap-border-default) !important; box-shadow: none !important;
  transform: none !important; z-index: ${Z};
}
${S} .${P}-splitter, ${S} .${P}-pill, ${S} .${P}-dock-ghost, ${S} .${P}-left-tabs,
${S} .${P}-dock-right > .${P}-head { display: none !important; }
${S} .${P}-dock-left > .${P}-head { cursor: default; }
${S} .${P}-dock .${P}-insp-tabs { height: 40px; }

/* The tool bar floats over the canvas, above the selection path. */
${S} .${P}-bar { bottom: 48px; }
/* Undo and Redo live in the top bar here. */
${S} .${P}-bar-undo-group, ${S} .${P}-bar-sep-undo { display: none !important; }

/* Selection path */
${S} .${P}-sf-path {
  position: fixed; bottom: 0; height: 32px; z-index: ${Z};
  left: var(--${P}-inset-l, 56px); right: var(--${P}-inset-r, 320px);
  display: flex; align-items: center; gap: 2px; padding: 0 10px;
  background: var(--ap-surface-panel); border-top: 1px solid var(--ap-border-default);
  overflow-x: auto; overflow-y: hidden; white-space: nowrap; scrollbar-width: none;
  pointer-events: auto;
}
${S} .${P}-sf-path::-webkit-scrollbar { display: none; }
${S} .${P}-sf-path-btn {
  height: 24px; padding: 0 6px; border-radius: 8px; color: var(--ap-text-secondary); flex: none;
  transition: background-color 150ms var(--ap-studio-ease), color 150ms var(--ap-studio-ease);
}
${S} .${P}-sf-path-btn:hover { background: var(--ap-surface-hover); color: var(--ap-text-primary); }
${S} .${P}-sf-path-btn[aria-current="true"] { color: var(--ap-text-primary); font-weight: 500; }
${S} .${P}-sf-path-sep { color: var(--ap-icon-muted); display: inline-flex; flex: none; }
${S} .${P}-sf-path-empty { color: var(--ap-text-tertiary); padding: 0 6px; }

/* Floating selection toolbar */
${S} .${P}-sf-tb {
  position: fixed; left: 0; top: 0; z-index: ${Z};
  display: flex; align-items: center; gap: 2px; height: 40px; padding: 0 4px;
  background: var(--ap-studio-raised); border: 1px solid var(--ap-border-default); border-radius: 12px;
  box-shadow: var(--ap-studio-toolbar-shadow, var(--ap-shadow-floating)); white-space: nowrap;
  visibility: hidden; opacity: 0; pointer-events: auto;
  transition: opacity 150ms var(--ap-studio-ease), visibility 0ms linear 150ms;
}
${S} .${P}-sf-tb[data-shown] { visibility: visible; opacity: 1; transition: opacity 150ms var(--ap-studio-ease); }
${S}[data-studio-moving] .${P}-sf-tb { visibility: hidden; opacity: 0; transition: none; }
${S} .${P}-sf-tb .${P}-sf-btn { height: 32px; padding: 0 8px; font-size: 12px; }
${S} .${P}-sf-tb .${P}-sf-icon { width: 32px; height: 32px; }
${S} .${P}-sf-tb .${P}-sf-sep { height: 20px; margin: 0 2px; }
${S} .${P}-sf-tb-class .${P}-ic:first-child { color: var(--ap-icon-muted); }
${S} .${P}-sf-tb-name { max-width: 200px; overflow: hidden; text-overflow: ellipsis; }
${S} .${P}-sf-tb-state .${P}-ic:first-child { color: var(--ap-icon-muted); }
${S} .${P}-sf-tb-state.${P}-sf-on { color: var(--ap-studio-mark); }
${S} .${P}-sf-tb-state.${P}-sf-on .${P}-ic { color: var(--ap-studio-mark); }
${S} .${P}-sf-swatch { width: 16px; height: 16px; border-radius: 4px; box-shadow: inset 0 0 0 1px var(--ap-border-strong); display: block; }

/* Frame names are never cut down to a letter: the one frame, and the
   thumbnail column in Side by side, have room beside them. */
html:has(${S}) .${P}-fc-label { max-width: none; overflow: visible; }
/* Side by side names frames only, as the prototype's thumbnails do. */
html:has(${S}[data-studio-side]) .${P}-fc-size { display: none; }

/* Side by side: the cascade line above the frames */
${S} .${P}-sf-flow {
  position: fixed; top: 68px; left: calc(var(--${P}-inset-l, 56px) + 28px); z-index: ${Z};
  display: flex; align-items: center; gap: 8px; color: var(--ap-text-secondary); white-space: nowrap;
  pointer-events: none;
}
${S} .${P}-sf-flow:empty { display: none; }
${S} .${P}-sf-flow-chip {
  display: inline-flex; align-items: center; gap: 4px; height: 24px; padding: 0 8px; border-radius: 8px;
  background: var(--ap-studio-raised); border: 1px solid var(--ap-border-default); color: var(--ap-text-secondary);
}
${S} .${P}-sf-flow-chip .${P}-ic svg { width: 14px; height: 14px; }
${S} .${P}-sf-flow-chip.${P}-sf-on { color: var(--ap-text-primary); border-color: var(--ap-primary-border); }
${S} .${P}-sf-flow-chip.${P}-sf-off { opacity: 0.55; }
${S} .${P}-sf-flow-sep { color: var(--ap-icon-muted); display: inline-flex; }
${S} .${P}-sf-flow-text { margin-left: 6px; }
${S}[data-studio-moving] .${P}-sf-flow { visibility: hidden; }

/* Side by side: click targets over the thumbnails, clipped to the canvas. */
${S} .${P}-sf-thumbs {
  position: fixed; inset: 0; z-index: ${Z}; pointer-events: none;
  clip-path: inset(48px var(--${P}-inset-r, 320px) 32px var(--${P}-inset-l, 56px));
}
${S} .${P}-sf-thumb {
  position: absolute; pointer-events: auto; border-radius: 6px; background: transparent;
  cursor: pointer; transition: box-shadow 150ms var(--ap-studio-ease);
}
${S} .${P}-sf-thumb:hover { box-shadow: 0 0 0 2px var(--ap-primary-border); }
${S}[data-studio-moving] .${P}-sf-thumbs { visibility: hidden; }
/* Frame labels and selection boxes would point at frames mid-flight. */
html:has(${S}[data-studio-moving]) .${P}-chrome-layer,
html:has(${S}[data-studio-moving]) .${P}-layer { visibility: hidden; }

/* Style tab: classes, scope, state, and where edits go */
${S} .${P}-sh { padding: 10px 12px 12px; border-bottom: 1px solid var(--ap-border-default); display: flex; flex-direction: column; gap: 8px; }
${S} .${P}-sh-label { color: var(--ap-text-secondary); font-size: 12px; font-weight: 500; }
${S} .${P}-sh-box {
  min-height: 32px; display: flex; align-items: flex-start; gap: 4px; padding: 3px;
  border: 1px solid var(--ap-border-strong); border-radius: 10px; background: var(--ap-studio-raised);
}
${S} .${P}-sh-pills { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
${S} .${P}-sh-pill {
  height: 24px; display: inline-flex; align-items: center; padding: 0 8px; border-radius: 6px;
  background: var(--ap-surface-active); color: var(--ap-text-secondary); font-weight: 500; white-space: nowrap;
}
${S} .${P}-sh-pill-on { background: var(--ap-primary-bg); color: var(--ap-primary); box-shadow: inset 0 0 0 1px var(--ap-primary-border); }
${S} .${P}-sh-none { color: var(--ap-text-placeholder); line-height: 24px; padding: 0 6px; }
${S} .${P}-sh-menu { width: 24px; height: 24px; display: grid; place-items: center; border-radius: 6px; color: var(--ap-icon-muted); flex: none; }
${S} .${P}-sh-menu:hover { background: var(--ap-surface-hover); color: var(--ap-icon-primary); }
${S} .${P}-sh-seg { display: flex; gap: 2px; padding: 2px; border-radius: 10px; background: var(--ap-surface-active); }
${S} .${P}-sh-seg-btn {
  flex: 1 1 auto; height: 28px; padding: 0 8px; border-radius: 8px; color: var(--ap-text-tertiary);
  font-weight: 500; white-space: nowrap; transition: background-color 150ms var(--ap-studio-ease), color 150ms var(--ap-studio-ease);
}
${S} .${P}-sh-seg-btn:hover { color: var(--ap-text-secondary); }
${S} .${P}-sh-seg-btn[aria-checked="true"] { background: var(--ap-studio-plate); color: var(--ap-text-primary); box-shadow: var(--ap-shadow-xs); }
${S} .${P}-sh-seg-btn.${P}-sh-seg-state[aria-checked="true"] { color: var(--ap-studio-mark); }
${S} .${P}-sh-dest { display: flex; align-items: flex-start; gap: 6px; color: var(--ap-text-secondary); font-size: 12px; line-height: 1.45; }
${S} .${P}-sh-dest b { color: var(--ap-text-primary); font-weight: 600; }
${S} .${P}-sh-legend { display: flex; align-items: flex-start; gap: 6px; color: var(--ap-text-secondary); font-size: 12px; line-height: 1.45; }
${S} .${P}-sh-dot-mark { width: 6px; height: 6px; border-radius: 3px; flex: none; margin-top: 5px; background: var(--ap-studio-mark); }
${S} .${P}-sh-dot { width: 6px; height: 6px; border-radius: 3px; background: var(--ap-primary); margin-top: 5px; flex: none; }
.${P}-sh-ask { padding: 2px 8px 6px; min-width: 240px; }
.${P}-sh-ask .${P}-ctl-input { width: 100%; height: 28px; padding: 0 8px; }
.${P}-sh-error { color: var(--ap-semantic-error); font-size: 12px; min-height: 14px; margin-top: 4px; }
/* Studio's component instance block, above the class field. */
${S} .${P}-sh-comp {
  display: flex; flex-direction: column; gap: 8px; padding: 10px; margin-bottom: 4px;
  border-radius: 8px; background: var(--ap-surface-hover);
}
${S} .${P}-sh-comp-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 28px; }
${S} .${P}-sh-comp-name { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; color: var(--ap-text-primary); min-width: 0; }
${S} .${P}-sh-comp-kind { color: var(--ap-text-tertiary); font-size: 12px; }
${S} .${P}-sh-comp-note { color: var(--ap-text-secondary); font-size: 12px; line-height: 1.45; }
${S} .${P}-sh-comp-prop { display: grid; grid-template-columns: 72px 1fr; align-items: center; gap: 8px; }
${S} .${P}-sh-comp-prop-name { color: var(--ap-text-secondary); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
${S} .${P}-sh-comp-field { display: flex; height: 28px; border-radius: 6px; background: var(--ap-surface-panel); }
${S} .${P}-sh-comp-actions { display: flex; gap: 6px; }
${S} .${P}-sh-comp-actions .${P}-sf-btn, ${S} .${P}-sh-comp-head .${P}-sf-btn { height: 28px; padding: 0 10px; }

/* Studio's prompts for a code embed, a video link or alt text. */
.${P}-sh-ask-wide { min-width: 320px; max-width: 360px; }
/* Docked over the right panel: as wide as the panel, 12 px from each edge. */
.${P}-sh-ask.${P}-sh-ask-docked { min-width: 0; width: ${RIGHT_PANEL_W - 24 - 16}px; max-width: none; }
/* Over the right panel: a ring in the panel's colour, deeper below and out
   to the panel's sides, so no tab, divider, field or state control peeks out
   past the prompt's edges. */
.${P}-pop:has(.${P}-sh-ask-docked) {
  box-shadow: 0 0 0 6px var(--ap-surface-panel), 0 18px 0 6px var(--ap-surface-panel),
    -6px 0 0 6px var(--ap-surface-panel), 22px 0 0 6px var(--ap-surface-panel), var(--ap-elevation-floating);
}
.${P}-sh-ask .${P}-sh-code {
  width: 100%; height: 132px; padding: 8px; resize: vertical; border-radius: 6px;
  background: var(--ap-surface-hover); color: var(--ap-text-primary);
  font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; border: 0; outline: none;
}
.${P}-sh-ask .${P}-sh-code:focus { box-shadow: 0 0 0 1px var(--ap-primary); }
.${P}-sh-ask-field { display: flex; height: 28px; border-radius: 6px; background: var(--ap-surface-hover); }
.${P}-sh-ask-field:focus-within { box-shadow: 0 0 0 1px var(--ap-primary); }
.${P}-sh-ask-hint { color: var(--ap-text-tertiary); font-size: 12px; line-height: 1.45; margin-top: 4px; }
.${P}-sh-ask-row { display: flex; justify-content: flex-end; gap: 6px; margin-top: 6px; }
${S} .${P}-sh-ask-row .${P}-sf-btn { height: 28px; padding: 0 12px; }
${S} .${P}-studio-badge {
  display: inline-flex; align-items: center; height: 20px; padding: 0 8px; margin-top: 8px; border-radius: 5px;
  background: var(--ap-surface-hover); color: var(--ap-text-tertiary); font-size: 12px; font-weight: 500;
}

/* Studio's Transforms hint: a quiet line, the panel's label size. */
${S} .${P}-st-hint { margin: 0; color: var(--ap-text-tertiary); font-size: var(--ap-font-size-label); line-height: 16px; }
${S} .${P}-filter-shadow-head > .${P}-select { flex: 1 1 auto; min-width: 0; }

/* "Coming from Webflow" (studio/webflow-guide.ts): the shortcuts sheet's box,
   type and chips, in one column so a Webflow word, Studio's word and Show me
   read across as one row. */
${S} .${P}-wf-body { columns: auto; }
${S} .${P}-wf-sect { break-inside: auto; margin-bottom: var(--ap-space-lg); }
${S} :is(.${P}-wf-row, .${P}-wf-cols) {
  display: grid; align-items: center; column-gap: var(--ap-space-base);
  min-height: 32px; padding: 3px 0; font-size: var(--ap-font-size-label);
}
${S} :is(.${P}-wf-place, .${P}-wf-cols-place) { grid-template-columns: 168px minmax(0, 1fr) ${WF_SHOW_W}px; }
${S} :is(.${P}-wf-key, .${P}-wf-cols-key) { grid-template-columns: 120px 132px minmax(0, 1fr) ${WF_SHOW_W}px; }
${S} .${P}-wf-diff { grid-template-columns: minmax(0, 1fr) ${WF_SHOW_W}px; }
/* Rows are inset by the same 8 px they bleed out by, so the hover tint
   has room and the columns still line up with the section heading. */
${S} :is(.${P}-wf-row, .${P}-wf-cols) { margin-inline: -8px; padding-inline: 8px; border-radius: 6px; }
${S} .${P}-wf-row:hover { background: var(--ap-surface-hover); }
/* Webflow / Studio stay above the rows while a section scrolls. */
${S} .${P}-wf-cols {
  position: sticky; top: calc(-1 * var(--ap-space-base)); z-index: 1;
  min-height: 0; padding-block: 4px; background: var(--ap-surface-panel);
  border-bottom: 1px solid var(--ap-border-subtle); border-radius: 0; margin-bottom: 2px;
  color: var(--ap-text-tertiary); font-size: var(--ap-font-size-caption);
}
${S} .${P}-wf-webflow { color: var(--ap-text-secondary); }
${S} .${P}-wf-studio { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
${S} .${P}-wf-name { color: var(--ap-text-primary); font-weight: 500; }
${S} .${P}-wf-missing .${P}-wf-name { color: var(--ap-text-tertiary); }
${S} .${P}-wf-note { color: var(--ap-text-tertiary); line-height: 1.4; }
${S} .${P}-wf-wkeys .${P}-keys, ${S} .${P}-wf-studio-keys .${P}-keys { justify-content: flex-start; }
${S} .${P}-wf-studio-keys { min-width: 0; display: flex; align-items: center; flex-wrap: wrap; gap: 4px 10px; }
/* Quiet until pointed at, as the rail's buttons are: thirty outlined
   buttons down one column read as thirty things to press at once. */
${S} .${P}-wf-show {
  grid-column: -2; justify-self: end; height: 28px; padding: 0 10px;
  color: var(--ap-text-secondary);
}
${S} .${P}-wf-show:hover { color: var(--ap-text-primary); background: var(--ap-surface-active); }
/* Show me's flash: the inspector's flash-box, played twice so the eye finds
   it. Without motion it holds still instead (see motion.css.ts). */
${S} .${P}-sf-point { animation-iteration-count: 2; }

/* In a state or at a breakpoint, only the fields set there carry the orange mark. */
${S} .${P}-studio-changed { box-shadow: inset 2px 0 0 var(--ap-studio-mark); border-radius: 8px; }
${S} .${P}-studio-changed input, ${S} .${P}-studio-changed .${P}-ctl-input { color: var(--ap-studio-mark); }


/* A dark colour swatch keeps a visible edge on the dark panels. */
${S}[data-studio-theme="dark"] :is(.${P}-vars-swatch, .${P}-sf-swatch):not(:hover) { box-shadow: inset 0 0 0 1px rgba(255,255,255,0.18); }

/* The canvas save button is the one blue action: white label on the fill. */
${S} .${P}-bar-save { background: var(--ap-button-primary); color: #fff; }
${S} .${P}-bar-save:hover:not(:disabled) { background: var(--ap-button-primary-hover); }
${S} .${P}-bar-save-busy { background: var(--ap-button-primary-pressed); }
${S} .${P}-bar-save > .${P}-dot { background: #fff; }
/* A focused field always shows where you type, even under the pointer. */
${S} .${P}-ctl-num:focus-within { border-color: var(--ap-input-focus-border); }
/* Every control filled with the blue (canvas labels, the save menu, toasts,
   frame-menu actions, checked boxes) uses the button blue with a white
   label in both themes. In dark, --ap-primary is the lighter link blue,
   which is for text only. Component labels keep their own purple. */
[data-studio-theme] :is(.${P}-box-label:not(.${P}-component), .${P}-fc-menu-go, .${P}-save-go, .${P}-toast) {
  background: var(--ap-button-primary);
}
[data-studio-theme] :is(.${P}-box-label, .${P}-fc-menu-go, .${P}-save-go, .${P}-toast) { color: #fff; }
[data-studio-theme] :is(.${P}-fc-menu-go, .${P}-save-go):hover { background: var(--ap-button-primary-hover); }
[data-studio-theme] .${P}-check[aria-checked="true"] .${P}-check-box {
  background: var(--ap-button-primary); border-color: var(--ap-button-primary); color: #fff;
}
/* House type floor: the component tag reads at 12 px. */
${S} .${P}-cmp-tag { font-size: 12px; line-height: 16px; }

/* Menus, dialogs, the palette and the shortcuts sheet float on the raised
   surface (white in light, a step up from the panels in dark), with the
   house overlay corner and a soft scrim. */
${S} .${P}-pop { background: var(--ap-studio-raised); border-radius: 12px; }
${S} .${P}-pop-bar { background: var(--ap-studio-raised); }
${S} .${P}-pop-scrim { background: var(--ap-studio-scrim); }

/* Calmer frame (owner, 2026-12-10: "cleaner ... a bit cluttered"). */
/* The tool bar keeps the canvas tools only. Edit/View is the top bar's
   Preview, and the palette and shortcuts are the rail's Search and Help, so
   Studio shows each of them once. */
${S} .${P}-bar > .${P}-seg-group,
${S} .${P}-bar > .${P}-bar-sep:has(+ .${P}-seg-group),
${S} .${P}-bar > .${P}-bar-help,
${S} .${P}-bar > .${P}-iconbtn { display: none !important; }
/* A panel that is not built yet stays out of the rail until it is. */
${S} .${P}-sf-rail-btn.${P}-sf-later { display: none; }
/* Inside a component: the bar floats over the middle of the canvas, clear
   of the top bar, in the panels' neutral border; only the open component's
   name keeps the component colour. */
${S} .${P}-cmp-bar {
  top: 56px;
  left: calc(50% + (var(--${P}-inset-l, 56px) - var(--${P}-inset-r, 320px)) / 2);
  max-width: min(640px, calc(100vw - var(--${P}-inset-l, 56px) - var(--${P}-inset-r, 320px) - 32px));
  height: 36px; padding: 0 6px 0 4px; border-radius: 10px;
  border: 1px solid var(--ap-border-default); background: var(--ap-studio-raised);
  box-shadow: var(--ap-studio-toolbar-shadow, var(--ap-shadow-floating));
}
${S} .${P}-cmp-crumb { height: 28px; padding: 0 8px; border-radius: 8px; }
${S} .${P}-cmp-note { color: var(--ap-text-tertiary); }
/* Lighter top bar (owner, 2026-12-10: "messy and bulky"). One 28 px control
   height and 13 px text, no separators or logo, quiet grey "All sites" and
   Side by side, quiet secondary controls, and
   unsaved work as a small dot instead of orange text. */
${S} .${P}-sf-top { gap: 8px; padding: 0 10px; }
${S}[data-studio-hostbar] .${P}-sf-top { padding-left: 80px; }
${S} .${P}-sf-top .${P}-sf-sep,
${S} .${P}-sf-top .${P}-sf-brand { display: none; }
${S} .${P}-sf-top-l { gap: 6px; }
${S} .${P}-sf-top-mid { gap: 4px; }
${S} .${P}-sf-top-r { gap: 2px; }
${S} .${P}-sf-top .${P}-sf-btn { height: 28px; padding: 0 10px; border-radius: 8px; font-size: 13px; }
${S} .${P}-sf-top .${P}-sf-icon { width: 28px; height: 28px; border-radius: 8px; }
/* Labels stay (review 2026-12-10: a bare arrow and a bare columns icon read
   as browser-back and as a fourth device). Quiet grey until hovered. */
${S} .${P}-sf-top .${P}-sf-sites { padding: 0 8px 0 4px; gap: 2px; color: var(--ap-text-secondary); }
${S} .${P}-sf-top .${P}-sf-sites:hover { color: var(--ap-text-primary); }
${S} .${P}-sf-top .${P}-sf-side { color: var(--ap-text-secondary); }
${S} .${P}-sf-top .${P}-sf-side:hover,
${S} .${P}-sf-top .${P}-sf-side[aria-pressed="true"] { color: var(--ap-text-primary); }
/* The device switch alone sits in the window's centre (the Mac buttons pad the
   left side only); Side by side hangs off its right. */
${S} .${P}-sf-top-mid { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); }
${S} .${P}-sf-top .${P}-sf-side { position: absolute; left: calc(100% + 8px); top: 50%; transform: translateY(-50%); white-space: nowrap; }
/* The centred switch is out of the flow, so the left group stops short of it
   and a long site name ends in "…". In a narrow window Side by side is its icon. */
${S} .${P}-sf-top-l { max-width: calc(50vw - 66px - 10px); }
${S}[data-studio-hostbar] .${P}-sf-top-l { max-width: calc(50vw - 66px - 80px); }
${S} .${P}-sf-top .${P}-sf-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 1040px) {
  ${S} .${P}-sf-top .${P}-sf-side > span:not(.${P}-ic) { display: none; }
  ${S} .${P}-sf-top .${P}-sf-side { width: 28px; padding: 0; }
}
${S} .${P}-sf-title { font-size: 13px; }
${S} .${P}-sf-save { margin-left: 2px; font-size: 12px; }
${S} .${P}-sf-save-pending { color: var(--ap-text-secondary); }
${S} .${P}-sf-save-dot { width: 6px; height: 6px; border-radius: 3px; background: var(--ap-semantic-warning); flex: none; }
${S} .${P}-sf-top .${P}-sf-seg { padding: 2px; border-radius: 8px; }
${S} .${P}-sf-top .${P}-sf-seg-btn { width: 28px; height: 24px; border-radius: 6px; }
${S} .${P}-sf-top .${P}-sf-plate { border-radius: 6px; }
${S} .${P}-sf-top .${P}-sf-preview { box-shadow: none; color: var(--ap-text-secondary); margin-left: 8px; }
${S} .${P}-sf-top .${P}-sf-preview:hover { color: var(--ap-text-primary); }
${S} .${P}-sf-top .${P}-sf-btn-primary { padding: 0 12px; }
${S} .${P}-sf-top .${P}-sf-btn-primary:hover { color: #fff; }
`;
