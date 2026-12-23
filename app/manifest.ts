import type { MetadataRoute } from "next";

/* The installable student app (served at /manifest.webmanifest and linked
 * from every page by the root layout). The Sīrah Admin app keeps its own
 * manifest (app/admin/manifest.webmanifest, scope /admin/), which its layout
 * links instead of this one.
 *
 * Colours are the Indigo Geometry shell (styles/tokens.css: --bg, --ink), so
 * the splash screen and title bar match the site before the page paints.
 * Icons: the official TGA lockup centred on white. The 512px file already
 * keeps the whole lockup inside the maskable safe zone (the central 80%
 * circle), so it is listed once as "any" and once as "maskable".
 *
 * start_url: the app opens into the student's LMS (/dashboard, the same place
 * /login sends a student), not the public homepage. Signed out, /dashboard
 * sends them to /login, which returns them to /dashboard after sign-in. The
 * homepage stays one tap away ("Main site" in the app bar). `id` stays "/" so
 * existing installs are the same app, not a second one. */

const INDIGO_BG = "#141d33"; // --bg
const INDIGO_INK = "#0d1424"; // --ink

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "The Global Awakening",
    short_name: "TGA",
    description: "Your TGA classroom: live classes, recordings, tasks and course notes.",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    orientation: "portrait-primary",
    background_color: INDIGO_INK,
    theme_color: INDIGO_BG,
    lang: "en-GB",
    dir: "ltr",
    categories: ["education"],
    // Lists the app itself, so navigator.getInstalledRelatedApps() can tell a
    // browser tab that the app is already installed (lib/pwa/client.ts) and
    // the "Install app" offer stays hidden. The URL resolves against this
    // manifest's own URL.
    prefer_related_applications: false,
    related_applications: [{ platform: "webapp", url: "/manifest.webmanifest" }],
    icons: [
      { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      {
        name: "Classroom",
        short_name: "Classroom",
        description: "Course notes, notices and resources",
        url: "/seerah/classroom",
        icons: [{ src: "/brand/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
      {
        name: "Schedule",
        short_name: "Schedule",
        description: "Your next live class and the schedule",
        url: "/classes",
        icons: [{ src: "/brand/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
    ],
  };
}
