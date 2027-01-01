"use client";
import { useEffect, useState } from "react";
import s from "./manual-notice-banner.module.css";

/** One read per visit, shared by every page that mounts the banner. */
let pending: Promise<string | null> | null = null;
const readNotice = () =>
  (pending ??= fetch("/api/sirah/manual-payment/notice")
    .then((response) => (response.ok ? response.json() : { text: null }))
    .then((result: { text: string | null }) => result.text)
    .catch(() => {
      pending = null;
      return null;
    }));

/** The scrolling manual-payment notice. Staff write it and switch it on or off
 * in the admin. Nothing renders while it is off or cannot be read. */
export function ManualNoticeBanner() {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void readNotice().then((value) => live && setText(value));
    return () => {
      live = false;
    };
  }, []);
  return text ? <NoticeMarquee text={text} /> : null;
}

export function NoticeMarquee({ text }: { text: string }) {
  const [paused, setPaused] = useState(false);
  return (
    <section className={s.banner} aria-label="Payment notice" data-paused={paused || undefined}>
      {/* About nine characters a second, whatever the length of the notice. */}
      <div className={s.track} style={{ animationDuration: `${Math.max(20, Math.round(text.length / 9))}s` }}>
        <p className={s.text}>{text}</p>
        <p className={s.text} data-copy="" aria-hidden="true">{text}</p>
      </div>
      <button type="button" className={s.toggle} onClick={() => setPaused((value) => !value)} aria-label={paused ? "Play the scrolling notice" : "Pause the scrolling notice"}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
          <path d={paused ? "M8 5v14l11-7z" : "M7 5h4v14H7zM13 5h4v14h-4z"} />
        </svg>
      </button>
    </section>
  );
}
