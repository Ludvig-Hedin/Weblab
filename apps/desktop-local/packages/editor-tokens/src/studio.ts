// Weblab Studio's editor frame tokens.
//
// The editor palette in EDITOR.md is dark-only, and the public Weblab editor
// stays that way. Studio follows the Mac's appearance and has its own look in
// both themes: the warm app palette of the owner's house style (off-white
// page, warm ink, hairlines, one blue action; a neutral, never navy, dark).
// It lives here, beside the generated palette, because raw colour values
// belong in the token package and nowhere else.
//
// `studioLight` and `studioDark` override the existing `--ap-*` variables one
// for one, so every panel, field and menu that already reads them takes the
// Studio look without a per-component rule. `studioType` moves the type ramp
// onto the house sizes (12 floor, 14 for titles) and the controls onto the
// 28 px row, in both themes.
//
// `studioFrame` adds the few variables only the Studio frame uses, in both
// themes: the orange "changed in this state" mark, the raised surface for
// menus and dialogs, and the floating toolbar's shadow.

export type StudioTheme = "light" | "dark";

export const studioLight: Readonly<Record<string, string>> = {
  "--ap-border-default": "#E9E8E5",
  "--ap-border-disabled": "rgba(55,53,47,0.04)",
  "--ap-border-focus": "#0070EB",
  "--ap-border-strong": "#DDDCD8",
  "--ap-border-subtle": "rgba(55,53,47,0.06)",
  "--ap-button-ghost-hover": "rgba(55,53,47,0.06)",
  "--ap-button-ghost-pressed": "rgba(55,53,47,0.1)",
  "--ap-button-primary": "#0070EB",
  "--ap-button-primary-disabled": "#A9CDF5",
  "--ap-button-primary-hover": "#0063CF",
  "--ap-button-primary-pressed": "#0057B7",
  "--ap-button-secondary": "#F1F1EF",
  "--ap-button-secondary-disabled": "#F7F7F5",
  "--ap-button-secondary-hover": "#EAE9E6",
  "--ap-button-secondary-pressed": "#E3E2DF",
  "--ap-divider-heavy": "rgba(55,53,47,0.09)",
  "--ap-divider-horizontal": "#E9E8E5",
  "--ap-divider-vertical": "#E9E8E5",
  "--ap-elevation-floating":
    "0 1px 2px rgba(44,43,40,0.05), 0 8px 24px rgba(44,43,40,0.1)",
  "--ap-elevation-modal":
    "0 1px 2px rgba(44,43,40,0.05), 0 24px 64px rgba(44,43,40,0.16)",
  "--ap-icon-disabled": "#C9C8C4",
  "--ap-icon-muted": "#A3A29E",
  "--ap-icon-primary": "#2C2B28",
  "--ap-icon-secondary": "#86857F",
  "--ap-input-bg": "#F4F4F2",
  "--ap-input-disabled": "#F7F7F5",
  "--ap-input-focus": "#FFFFFF",
  "--ap-input-focus-border": "#0070EB",
  "--ap-input-hover": "#EFEEEC",
  "--ap-primary": "#0070EB",
  "--ap-primary-active": "#0057B7",
  "--ap-primary-bg": "rgba(0,112,235,0.08)",
  "--ap-primary-bg-hover": "rgba(0,112,235,0.12)",
  "--ap-primary-border": "rgba(0,112,235,0.4)",
  "--ap-primary-disabled": "#A9CDF5",
  "--ap-primary-hover": "#0063CF",
  "--ap-scrollbar-thumb": "rgba(55,53,47,0.16)",
  "--ap-scrollbar-thumb-active": "rgba(55,53,47,0.32)",
  "--ap-scrollbar-thumb-hover": "rgba(55,53,47,0.24)",
  "--ap-selection-border": "#0070EB",
  "--ap-selection-fill": "rgba(0,112,235,0.12)",
  "--ap-selection-guide": "#0070EB",
  "--ap-semantic-error": "#B3261E",
  "--ap-semantic-error-bg": "#FBECEB",
  "--ap-semantic-success": "#1E802C",
  "--ap-semantic-success-bg": "#E8F6E8",
  "--ap-semantic-warning": "#946200",
  "--ap-semantic-warning-active": "#6E4900",
  "--ap-semantic-warning-bg": "#FDF4CC",
  "--ap-semantic-warning-hover": "#805500",
  "--ap-shadow-floating":
    "0 1px 2px rgba(44,43,40,0.05), 0 12px 32px rgba(44,43,40,0.1)",
  "--ap-shadow-sm": "0 2px 8px rgba(44,43,40,0.08)",
  "--ap-shadow-xs": "0 1px 2px rgba(44,43,40,0.08)",
  "--ap-surface-active": "#EFEEEC",
  "--ap-surface-base": "#F7F7F5",
  "--ap-surface-canvas": "#EAE9E6",
  "--ap-surface-hover": "#F3F3F1",
  "--ap-surface-overlay": "#FFFFFFF2",
  "--ap-surface-panel": "#FBFBFA",
  "--ap-surface-selected": "#EAE9E6",
  "--ap-surface-sidebar": "#FBFBFA",
  "--ap-text-disabled": "#BDBCB8",
  "--ap-text-inverse": "#FFFFFF",
  "--ap-text-placeholder": "#A3A29E",
  "--ap-text-primary": "#2C2B28",
  "--ap-text-secondary": "#62615D",
  "--ap-text-tertiary": "#8F8E8A",
};

export const studioDark: Readonly<Record<string, string>> = {
  "--ap-border-default": "#262626",
  "--ap-border-disabled": "rgba(255,255,255,0.04)",
  "--ap-border-focus": "#1B75DB",
  "--ap-border-strong": "#333333",
  "--ap-border-subtle": "rgba(255,255,255,0.06)",
  "--ap-button-ghost-hover": "rgba(255,255,255,0.05)",
  "--ap-button-ghost-pressed": "rgba(255,255,255,0.09)",
  "--ap-button-primary": "#1B75DB",
  "--ap-button-primary-disabled": "#24476F",
  "--ap-button-primary-hover": "#1868C2",
  "--ap-button-primary-pressed": "#155AA9",
  "--ap-button-secondary": "#262626",
  "--ap-button-secondary-disabled": "#1C1C1C",
  "--ap-button-secondary-hover": "#2E2E2E",
  "--ap-button-secondary-pressed": "#353535",
  "--ap-divider-heavy": "rgba(255,255,255,0.08)",
  "--ap-divider-horizontal": "#262626",
  "--ap-divider-vertical": "#262626",
  "--ap-elevation-floating":
    "0 1px 2px rgba(0,0,0,0.4), 0 8px 24px rgba(0,0,0,0.45)",
  "--ap-elevation-modal":
    "0 1px 2px rgba(0,0,0,0.4), 0 24px 64px rgba(0,0,0,0.55)",
  "--ap-icon-disabled": "#555555",
  "--ap-icon-muted": "#808080",
  "--ap-icon-primary": "#F5F5F5",
  "--ap-icon-secondary": "#ACACAC",
  "--ap-input-bg": "#202020",
  "--ap-input-disabled": "#1A1A1A",
  "--ap-input-focus": "#202020",
  "--ap-input-focus-border": "#1B75DB",
  "--ap-input-hover": "#282828",
  "--ap-primary": "#4FA0F0",
  "--ap-primary-active": "#3A8FE0",
  "--ap-primary-bg": "rgba(27,117,219,0.16)",
  "--ap-primary-bg-hover": "rgba(27,117,219,0.22)",
  "--ap-primary-border": "rgba(79,160,240,0.5)",
  "--ap-primary-disabled": "#24476F",
  "--ap-primary-hover": "#6BB0F3",
  "--ap-scrollbar-thumb": "rgba(255,255,255,0.12)",
  "--ap-scrollbar-thumb-active": "rgba(255,255,255,0.3)",
  "--ap-scrollbar-thumb-hover": "rgba(255,255,255,0.2)",
  "--ap-selection-border": "#1B75DB",
  "--ap-selection-fill": "rgba(27,117,219,0.2)",
  "--ap-selection-guide": "#1B75DB",
  "--ap-semantic-error": "#F0605C",
  "--ap-semantic-error-bg": "rgba(240,96,92,0.12)",
  "--ap-semantic-success": "#40AE83",
  "--ap-semantic-success-bg": "rgba(64,174,131,0.12)",
  "--ap-semantic-warning": "#E0A63A",
  "--ap-semantic-warning-active": "#B67E04",
  "--ap-semantic-warning-bg": "rgba(224,166,58,0.12)",
  "--ap-semantic-warning-hover": "#C99230",
  "--ap-shadow-floating":
    "0 1px 2px rgba(0,0,0,0.4), 0 12px 32px rgba(0,0,0,0.5)",
  "--ap-shadow-sm": "0 2px 8px rgba(0,0,0,0.3)",
  "--ap-shadow-xs": "0 1px 2px rgba(0,0,0,0.3)",
  "--ap-surface-active": "#262626",
  "--ap-surface-base": "#141414",
  "--ap-surface-canvas": "#0A0A0A",
  "--ap-surface-hover": "#202020",
  "--ap-surface-overlay": "#1C1C1CF2",
  "--ap-surface-panel": "#141414",
  "--ap-surface-selected": "#2E2E2E",
  "--ap-surface-sidebar": "#141414",
  "--ap-text-disabled": "#5C5C5C",
  "--ap-text-inverse": "#141414",
  "--ap-text-placeholder": "#8C8C8C",
  "--ap-text-primary": "#F5F5F5",
  "--ap-text-secondary": "#D0D0D0",
  "--ap-text-tertiary": "#ABABAB",
};

/** House type sizes and the 28 px control row, in both themes. */
export const studioType: Readonly<Record<string, string>> = {
  "--ap-control-height": "28px",
  "--ap-font-size-body": "12px",
  "--ap-font-size-caption": "12px",
  "--ap-font-size-heading": "14px",
  "--ap-font-size-label": "12px",
  "--ap-font-size-micro": "12px",
  "--ap-font-size-title": "14px",
};

export const studioFrame: Readonly<
  Record<StudioTheme, Readonly<Record<string, string>>>
> = {
  dark: {
    "--ap-studio-ease": "cubic-bezier(.16,1,.3,1)",
    "--ap-studio-mark": "#EC8C55",
    "--ap-studio-mark-bg": "rgba(236,140,85,0.12)",
    "--ap-studio-plate": "#383838",
    "--ap-studio-raised": "#1C1C1C",
    "--ap-studio-scrim": "rgba(0,0,0,0.5)",
    "--ap-studio-toolbar-shadow":
      "0 1px 2px rgba(0,0,0,0.4), 0 16px 40px rgba(0,0,0,0.5)",
  },
  light: {
    "--ap-studio-ease": "cubic-bezier(.16,1,.3,1)",
    "--ap-studio-mark": "#C2410C",
    "--ap-studio-mark-bg": "rgba(194,65,12,0.08)",
    "--ap-studio-plate": "#FFFFFF",
    "--ap-studio-raised": "#FFFFFF",
    "--ap-studio-scrim": "rgba(44,43,40,0.18)",
    "--ap-studio-toolbar-shadow":
      "0 1px 2px rgba(44,43,40,0.05), 0 12px 32px rgba(44,43,40,0.1)",
  },
};

function block(selector: string, vars: Readonly<Record<string, string>>) {
  const lines = Object.entries(vars).map(([k, v]) => `  ${k}: ${v};`);
  return `${selector} {\n${lines.join("\n")}\n}\n`;
}

/**
 * The Studio theme blocks, keyed on `data-studio-theme` on each scope. A
 * scope without the attribute (the public flavor) gets nothing from here.
 */
export function buildStudioCss(scopes: readonly string[]): string {
  const on = (theme: StudioTheme): string =>
    scopes.map((s) => `${s}[data-studio-theme="${theme}"]`).join(", ");
  return [
    block(on("dark"), { ...studioDark, ...studioType, ...studioFrame.dark }),
    block(on("light"), {
      ...studioLight,
      ...studioType,
      ...studioFrame.light,
    }),
  ].join("");
}
