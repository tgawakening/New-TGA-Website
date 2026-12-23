import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { Wordmark } from "@/components/indigo/nav";
import s from "@/components/indigo/auth/login.module.css";
import { InstallGuide } from "@/components/indigo/install/install-guide";
import { EARLY_INSTALL_CAPTURE } from "@/lib/pwa/client";
import { indigoFontVariables } from "@/lib/fonts";

/* The shareable front door to the student app: one link (tga-awakening.com/install)
 * that shows each student the single install step that fits their phone or
 * browser. Public, no sign-in: the app itself still asks for one when it opens.
 * The in-app "Install the app" entries (account menu, sidebar, More) stay as
 * they are; their help dialog links here. */

export const metadata: Metadata = {
  title: "Install the TGA app | Global Awakening",
  description: "Add The Global Awakening app to your phone or computer: classes, recordings and tasks from their own icon.",
  alternates: { canonical: "/install" },
};
export const viewport: Viewport = { themeColor: "#141d33" };

export default function InstallPage() {
  return (
    <div className={`${s.page} ${s.solo} ${indigoFontVariables}`}>
      {/* Chrome can offer its install prompt before the page hydrates, and only
       * once: keep it for the guide (lib/pwa/client.ts adopts it). */}
      <script dangerouslySetInnerHTML={{ __html: EARLY_INSTALL_CAPTURE }} />
      <header className={s.top}>
        <Link href="/" className={s.back}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M19 12H5M12 19l-7-7 7-7" />
          </svg>
          Back to the site
        </Link>
      </header>
      <main className={s.split}>
        <section className={s.panel} aria-labelledby="install-title">
          <div className={s.card}>
            <div className={s.cardMark}>
              <Wordmark href="/" />
            </div>
            <InstallGuide />
          </div>
        </section>
      </main>
    </div>
  );
}
