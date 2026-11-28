// Weblab Studio's editor frame tokens.
//
// The editor palette in EDITOR.md is dark-only, and the public Weblab editor
// stays that way. Studio follows the Mac's appearance, so it needs a light
// counterpart. It lives here, beside the generated palette, because raw colour
// values belong in the token package and nowhere else.
//
// `studioLight` overrides the existing `--ap-*` variables one for one, so every
// panel, field and menu that already reads them turns light without a
// per-component rule. Values reuse the dark palette's own scales where one
// fits (the blue 600 accent reads on white where blue 500 does not).
//
// `studioFrame` adds the few variables only the Studio frame uses, in both
// themes: the orange "changed in this state" mark, and the floating
// toolbar's shadow.

export type StudioTheme = "light" | "dark";

export const studioLight: Readonly<Record<string, string>> = {
  "--ap-border-default": "#E4E4E4",
  "--ap-border-disabled": "rgba(0,0,0,0.04)",
  "--ap-border-focus": "#007BE5",
  "--ap-border-strong": "#D6D6D6",
  "--ap-border-subtle": "rgba(0,0,0,0.05)",
  "--ap-button-ghost-hover": "rgba(0,0,0,0.04)",
  "--ap-button-ghost-pressed": "rgba(0,0,0,0.07)",
  "--ap-button-primary": "#007BE5",
  "--ap-button-primary-disabled": "#A8DBFF",
  "--ap-button-primary-hover": "#0064BC",
  "--ap-button-primary-pressed": "#004D91",
  "--ap-button-secondary": "#F4F4F4",
  "--ap-button-secondary-disabled": "#F7F7F7",
  "--ap-button-secondary-hover": "#EBEBEB",
  "--ap-button-secondary-pressed": "#E2E2E2",
  "--ap-divider-heavy": "rgba(0,0,0,0.08)",
  "--ap-divider-horizontal": "#E4E4E4",
  "--ap-divider-vertical": "#E4E4E4",
  "--ap-icon-disabled": "#BEBEBE",
  "--ap-icon-muted": "#939393",
  "--ap-icon-primary": "#1A1A1A",
  "--ap-icon-secondary": "#5C5C5C",
  "--ap-input-bg": "#F4F4F4",
  "--ap-input-disabled": "#F7F7F7",
  "--ap-input-focus": "#FFFFFF",
  "--ap-input-focus-border": "#007BE5",
  "--ap-input-hover": "#EBEBEB",
  "--ap-primary": "#007BE5",
  "--ap-primary-active": "#004D91",
  "--ap-primary-bg": "rgba(0,123,229,0.09)",
  "--ap-primary-bg-hover": "rgba(0,123,229,0.14)",
  "--ap-primary-border": "rgba(0,123,229,0.45)",
  "--ap-primary-disabled": "#A8DBFF",
  "--ap-primary-hover": "#0064BC",
  "--ap-scrollbar-thumb": "rgba(0,0,0,0.14)",
  "--ap-scrollbar-thumb-active": "rgba(0,0,0,0.30)",
  "--ap-scrollbar-thumb-hover": "rgba(0,0,0,0.22)",
  "--ap-semantic-error": "#D1242F",
  "--ap-semantic-error-bg": "rgba(209,36,47,0.08)",
  "--ap-semantic-success": "#0B953F",
  "--ap-semantic-success-bg": "rgba(11,149,63,0.10)",
  "--ap-semantic-warning": "#C2410C",
  "--ap-semantic-warning-active": "#8C2F08",
  "--ap-semantic-warning-bg": "rgba(194,65,12,0.08)",
  "--ap-semantic-warning-hover": "#A8380A",
  "--ap-shadow-floating":
    "0 1px 2px rgba(0,0,0,0.05), 0 12px 32px rgba(0,0,0,0.12)",
  "--ap-shadow-sm": "0 2px 8px rgba(0,0,0,0.08)",
  "--ap-shadow-xs": "0 1px 2px rgba(0,0,0,0.06)",
  "--ap-surface-active": "#E8E8E8",
  "--ap-surface-base": "#F7F7F7",
  "--ap-surface-canvas": "#EBEBEB",
  "--ap-surface-hover": "#F4F4F4",
  "--ap-surface-overlay": "#FFFFFFF2",
  "--ap-surface-panel": "#FFFFFF",
  "--ap-surface-selected": "#E2E2E2",
  "--ap-surface-sidebar": "#FFFFFF",
  "--ap-text-disabled": "#B3B3B3",
  "--ap-text-inverse": "#FFFFFF",
  "--ap-text-placeholder": "#939393",
  "--ap-text-primary": "#0D0D0D",
  "--ap-text-secondary": "#5C5C5C",
  "--ap-text-tertiary": "#8A8A8A",
};

export const studioFrame: Readonly<
  Record<StudioTheme, Readonly<Record<string, string>>>
> = {
  dark: {
    "--ap-studio-mark": "#EC8C55",
    "--ap-studio-mark-bg": "rgba(236,140,85,0.12)",
    "--ap-studio-toolbar-shadow":
      "0 1px 2px rgba(0,0,0,0.4), 0 16px 40px rgba(0,0,0,0.5)",
  },
  light: {
    "--ap-studio-mark": "#C2410C",
    "--ap-studio-mark-bg": "rgba(194,65,12,0.08)",
    "--ap-studio-toolbar-shadow":
      "0 1px 2px rgba(0,0,0,0.05), 0 12px 32px rgba(0,0,0,0.12)",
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
    block(on("dark"), studioFrame.dark),
    block(on("light"), { ...studioLight, ...studioFrame.light }),
  ].join("");
}
