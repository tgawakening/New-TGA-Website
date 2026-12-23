"use client";

import * as React from "react";
import Link from "next/link";
import {
  InstallSteps,
  useDevice,
  useHydrated,
  useInAppBrowser,
  useIosSafari,
  usePwaState,
  useStandalone,
} from "@/components/app/app-pwa";
import { promptInstall } from "@/lib/pwa/client";
import s from "./install.module.css";

/* The /install page's one action. Detection is shared with the signed-in
 * app (components/app/app-pwa.tsx, lib/pwa/client.ts); this only picks which
 * single step to show, in this order:
 *   installed or running as the app  -> "You're all set", open the app
 *   inside WhatsApp / Instagram / …  -> break out to the real browser
 *   the browser offers its prompt    -> one big "Install app" button
 *   Safari on iPhone / iPad          -> Share -> Add to Home Screen (manual:
 *                                      Apple offers no one-tap install)
 *   anything else                    -> the browser-menu steps */

// Chrome may offer its prompt a moment after load: wait this long before
// settling on the manual steps, so they do not flash and then change.
const PROMPT_GRACE_MS = 2000;

type View = "checking" | "done" | "in-app" | "prompt" | "ios-safari" | "ios-other" | "manual";

export function InstallGuide() {
  const hydrated = useHydrated();
  const { canPrompt, installed } = usePwaState();
  const standalone = useStandalone();
  const platform = useDevice();
  const inApp = useInAppBrowser();
  const safari = useIosSafari();
  const [waited, setWaited] = React.useState(false);
  const [showSteps, setShowSteps] = React.useState(false);
  const [installing, setInstalling] = React.useState(false);

  React.useEffect(() => {
    const timer = window.setTimeout(() => setWaited(true), PROMPT_GRACE_MS);
    return () => window.clearTimeout(timer);
  }, []);

  const view: View = !hydrated
    ? "checking"
    : standalone || (installed && !showSteps)
      ? "done"
      : inApp
        ? "in-app"
        : canPrompt
          ? "prompt"
          : platform === "ios"
            ? safari
              ? "ios-safari"
              : "ios-other"
            : waited
              ? "manual"
              : "checking";

  async function install() {
    setInstalling(true);
    try {
      // Accepted: the state turns installed and the page shows "all set".
      // Dismissed or unavailable: canPrompt clears and the manual steps show.
      await promptInstall();
    } finally {
      setInstalling(false);
    }
  }

  switch (view) {
    case "checking":
      return (
        <Heading title="Install the TGA app" lede="Checking your device…" busy />
      );

    case "done":
      return (
        <>
          <Heading
            title="You’re all set"
            lede={
              standalone
                ? "You’re in the TGA app. Your classes, recordings and tasks are all here."
                : "The TGA app is on this device. Open it any time from its icon on your home screen."
            }
          />
          <Link href="/dashboard" className={s.cta}>
            Open the app
          </Link>
          {!standalone && (
            <p className={s.note}>
              Can’t find the icon?{" "}
              <button type="button" className={s.textButton} onClick={() => setShowSteps(true)}>
                Show me how to install it
              </button>
            </p>
          )}
        </>
      );

    case "in-app":
      return platform === "android" ? (
        <>
          <Heading title="Open this page in Chrome" lede="Install only works in Chrome. Tap the button to open it there." />
          {/* An intent link: leaves WhatsApp / Instagram / Facebook's own browser for Chrome. */}
          <a href={chromeIntent()} className={s.cta}>
            Open in Chrome
          </a>
          <p className={s.note}>Nothing happens? Tap the ⋮ menu at the top of this screen and choose Open in Chrome.</p>
        </>
      ) : platform === "ios" ? (
        <>
          <Heading title="Open this page in Safari" lede="Apps like WhatsApp and Instagram can’t add TGA to your Home Screen. Safari can." />
          <ol className={s.steps}>
            <li>
              Tap the <strong>Safari</strong> (compass) icon or the <strong>•••</strong> menu on this screen.
            </li>
            <li>
              Choose <strong>Open in Safari</strong> (or <strong>Open in browser</strong>).
            </li>
          </ol>
          <CopyLink lead="Or copy the link and paste it into Safari:" />
        </>
      ) : (
        <>
          <Heading title="Open this page in your browser" lede="This app’s built-in browser can’t install TGA. Open the page in Chrome or Edge." />
          <CopyLink lead="Copy the link and paste it into your browser:" />
        </>
      );

    case "prompt":
      return (
        <>
          <Heading title="Install the TGA app" lede="Your classes, recordings and tasks from their own icon, full screen. One tap, then confirm." />
          <button type="button" className={s.cta} onClick={() => void install()} disabled={installing}>
            {installing ? "Opening install…" : "Install app"}
          </button>
          <p className={s.note}>It’s free and takes a few seconds. You stay signed in as you are.</p>
        </>
      );

    case "ios-safari":
      return (
        <>
          <Heading
            title="Add TGA to your Home Screen"
            lede="Apple doesn’t allow a one-tap install, so it’s two quick steps in Safari."
          />
          <div className={s.stepsBox}>
            <InstallSteps platform="ios" inBrowser />
          </div>
          <ShareIcon />
          <p className={s.pointer} aria-hidden="true">
            <span className={s.pointerLabel}>Share is in Safari’s toolbar</span>
          </p>
        </>
      );

    case "ios-other":
      return (
        <>
          <Heading title="Open this page in Safari" lede="On iPhone and iPad, only Safari can add TGA to your Home Screen." />
          <CopyLink lead="Copy the link, open Safari and paste it in the address bar:" />
        </>
      );

    case "manual":
      return (
        <>
          <Heading title="Install the TGA app" lede="Your classes, recordings and tasks from their own icon, full screen." />
          <div className={s.stepsBox}>
            <InstallSteps platform={platform} />
          </div>
          <p className={s.note}>Not working? Private or incognito windows can’t install apps. Open this page in a normal window.</p>
        </>
      );
  }
}

/** Chrome's intent link to this same page (keeps the host, so a preview build opens itself). */
function chromeIntent() {
  const { host, pathname, search } = window.location;
  return `intent://${host}${pathname}${search}#Intent;scheme=https;package=com.android.chrome;end`;
}

function Heading({ title, lede, busy = false }: { title: string; lede: string; busy?: boolean }) {
  return (
    <>
      <h1 id="install-title" className={s.title}>
        {title}
      </h1>
      <p className={s.lede} role={busy ? "status" : undefined}>
        {lede}
      </p>
    </>
  );
}

function CopyLink({ lead }: { lead: string }) {
  const [copied, setCopied] = React.useState(false);
  const url = window.location.href;
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      // No clipboard access (some in-app browsers): the link stays visible to select.
      setCopied(false);
    }
  }
  return (
    <div className={s.copy}>
      <p className={s.note}>{lead}</p>
      <p className={s.url}>{url}</p>
      <button type="button" className={s.cta} onClick={() => void copy()}>
        {copied ? "Link copied" : "Copy link"}
      </button>
    </div>
  );
}

/** What Safari's Share button looks like, so it can be spotted. */
function ShareIcon() {
  return (
    <p className={s.shareHint}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3v12M8 7l4-4 4 4" />
        <path d="M8 10H6a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1h-2" />
      </svg>
      <span>
        The <strong>Share</strong> button looks like this.
      </span>
    </p>
  );
}
