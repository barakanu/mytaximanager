import localFont from "next/font/local";

/**
 * The typeface behind the device's own.
 *
 * Text is set in the system face (`--font-sans` in `globals.css`): the one a
 * reader's phone or desk sets everything else in, already installed, drawn for
 * that screen, with tabular figures, and costing no byte on the first load of
 * a phone that may not see the network for a day. Inter stands behind it for
 * a device whose browser names no system face, so the application never falls
 * through to a serif.
 *
 * Self-hosted rather than fetched from a font service, from the
 * `@fontsource-variable` package, so it is pinned by the lockfile and updated
 * like any dependency. Not preloaded: on almost every device it is never
 * drawn, and a browser fetches a face only for text that needs it. `swap`: a
 * device that does need it draws its text at once in what it has, and Inter
 * replaces that when it arrives.
 *
 * The CSS variable is read by `globals.css` into the theme's `--font-sans`;
 * the class goes on `<html>` in the root layout and in the global error
 * boundary, which replaces it.
 */
const fallbackFont = localFont({
  src: "../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  weight: "100 900",
  style: "normal",
  display: "swap",
  preload: false,
  variable: "--font-inter-face",
});

/** The class for the `<html>` element. */
export const fontClassName = fallbackFont.variable;
