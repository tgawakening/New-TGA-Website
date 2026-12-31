"use client";

import * as React from "react";

/* How notes talk to the recording on the page: read the current time, jump to
 * one. The player registers itself; it never re-renders because of notes. */

export type PlayerControl = {
  /** Seconds, or null when the recording has not been started. */
  time(): Promise<number | null>;
  /** Jump there and play, starting the recording if needed. */
  seek(seconds: number): void;
};

/** Where the page's player and its notes meet. */
export type PlayerSlot = { get(): PlayerControl | null; register(control: PlayerControl): () => void };
export function createPlayerSlot(): PlayerSlot {
  let current: PlayerControl | null = null;
  return {
    get: () => current,
    register(control) {
      current = control;
      return () => {
        if (current === control) current = null;
      };
    },
  };
}
export const PlayerSlotContext = React.createContext<PlayerSlot | null>(null);

export function useRegisterPlayer(control: PlayerControl) {
  const slot = React.useContext(PlayerSlotContext);
  const latest = React.useRef(control);
  React.useEffect(() => {
    latest.current = control;
  });
  React.useEffect(() => slot?.register({ time: () => latest.current.time(), seek: (s) => latest.current.seek(s) }), [slot]);
}
