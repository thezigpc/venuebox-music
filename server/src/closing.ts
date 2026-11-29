// Closing time (SDK 0.24.0, box 0.35.0 business hours). A staff setting, off by default:
// - closing + N minutes: stop the music (pause what's playing, hold the queue) and turn guest
//   requests off, once a night. It fires when "was the venue open N minutes ago?" turns from
//   yes to no, so anything staff start after that is left alone until the next night.
// - optionally, at opening: turn requests back on and let the queue play again. Only if the
//   app turned them off itself; nothing plays until someone requests a song.
// When the box doesn't know the hours (not set, no time zone, an older box, standalone), it
// changes nothing.

import type { VenueOpenState } from "@bargames/sdk";
import { log } from "@bargames/gamekit/server";
import type { ClosingSettings } from "@music/shared";

export interface ClosingDeps {
  venueOpen: (at: number) => Promise<VenueOpenState>;
  settings: () => ClosingSettings;
  now: () => number;
  /** Closing + N: stop the music and turn requests off. */
  onClose: () => Promise<void>;
  /** Opening (when `reopen` is on). */
  onOpen: () => Promise<void>;
}

export class ClosingTime {
  /** Was the venue open N minutes ago, at the last check? (null: not known yet.) */
  private openLate: boolean | null = null;
  /** Was it open at the last check? */
  private openNow: boolean | null = null;
  /** The latest answer, for the admin page. */
  state: VenueOpenState | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;

  constructor(private readonly d: ClosingDeps) {}

  start(everyMs = 30_000): void {
    this.timer = setInterval(() => void this.check(), everyMs);
    this.timer.unref?.();
    void this.check();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One look at the hours. Never throws. */
  async check(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const now = this.d.now();
      const cur = await this.d.venueOpen(now).catch(() => null);
      this.state = cur;
      const c = this.d.settings();
      if (!cur?.known || !c.enabled) {
        this.openLate = this.openNow = null;
        return;
      }
      const late = await this.d.venueOpen(now - c.afterMinutes * 60_000).catch(() => null);
      if (this.openLate === true && late?.known && !late.open) {
        log.info("closing", "closing time: stopping the music", { afterMinutes: c.afterMinutes });
        await this.d.onClose().catch((err) => log.warn("closing", "stopping failed", { err: String(err) }));
      }
      if (c.reopen && this.openNow === false && cur.open) {
        log.info("closing", "opening time: requests back on", {});
        await this.d.onOpen().catch((err) => log.warn("closing", "reopening failed", { err: String(err) }));
      }
      this.openLate = late?.known ? late.open : null;
      this.openNow = cur.open;
    } finally {
      this.busy = false;
    }
  }
}
