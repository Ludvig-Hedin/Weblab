# Changelog

## Weblab Studio — 2026-12-11

- Studio confirms text saves from the server’s per-edit receipts. If a uniquely mapped label still differs after a preview reloads once, Studio shows “Check the page”. Each preview has a bounded check, including source lookups, and missing mappings leave the file confirmation in place.

## Weblab Studio — 2026-12-10

- Calmer editor frame: the top bar shows the site's name, the bottom bar drops controls that were already in the top bar, the component bar is a neutral pill, and the selection toolbar no longer covers the other bars.
- Lighter top bar: 48 px tall with one 28 px control size and 13 px text. No logo or separator lines. "All sites" and "Side by side" are quiet grey, the device switch is centred on the window, unsaved work shows as a small amber dot with grey text, and Publish is the only blue button. It still fits at the 820 px minimum window width.
- Saving a style now shows the new look on the canvas without a reload, without a false "May be overridden here" warning, and writes the site's own breakpoint and colour tokens (for example `lg:` and `--ochre`). Checked on Prosper, Agera and Cardinal; the remaining limits are listed in `apps/desktop-local/apps/desktop/scripts/studio/edit-matrix-results.md`.

## Local desktop 0.2.2 — 2026-10-22

- Integration checks now include the folder dashboard in the optional-AI startup test setup.

- Edit supported CMS text directly in the Mac app with local save, Undo and Redo.
- Review exact text changes before publishing; restore published text as a local draft.
- Review a test link and staged live build before switching the public site.
- Keep newer source edits safe when undoing a saved design change.
- Use text and shared font editing without Claude sign-in.

- Show shared font values in the narrow side panel.
- Recover failed build attempts and replace a broken text connection safely.

The signed, Apple-notarized Apple Silicon installer is [available to download](https://weblab.build/api/download/mac). The downloaded file matches the final package hash. Clean-Mac installation and real CMS/hosting publish, promotion and restore acceptance remain open.

- Local acceptance now uses an independent site copy. Local page viewing needs no password; remote and production access rules stay in place.

- Double-click supported page text and type in place, including split headings inside nested CMS blocks. Save/Discard and Undo/Redo stay in the app header.
- Protect unsaved page text during reload, close, quit, competing Content edits and site-server errors.
