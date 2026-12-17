import type { Spot } from "./types.js";
import type { Settings } from "./settings.js";

const HARD_MAX = 30000;
const HARD_AGE_MS = 60 * 60 * 1000;

/** Holds recent spots in arrival order (oldest first). */
export class SpotStore {
  private spots: Spot[] = [];
  private head = 0;
  private arrivals: { at: number; count: number }[] = [];
  private rate = 0;

  replace(list: Spot[]): void {
    this.head = 0;
    this.spots = list.slice(-HARD_MAX);
  }

  add(batch: Spot[]): void {
    if (!batch.length) return;
    this.arrivals.push({ at: Date.now(), count: batch.length });
    this.rate += batch.length;
    this.spots.push(...batch);
    this.head = Math.max(this.head, this.spots.length - HARD_MAX);
    this.compact();
  }

  // Reclaim discarded entries in chunks, instead of copying 30k references every batch.
  private compact(): void {
    if (this.head >= 2048 || this.head === this.spots.length) {
      this.spots = this.spots.slice(this.head);
      this.head = 0;
    }
  }

  prune(now: number): void {
    const cut = now - HARD_AGE_MS;
    while (this.head < this.spots.length && this.spots[this.head].t < cut) this.head++;
    this.compact();
    const rcut = now - 60_000;
    let j = 0;
    while (j < this.arrivals.length && this.arrivals[j].at < rcut) {
      this.rate -= this.arrivals[j++].count;
    }
    if (j) this.arrivals.splice(0, j);
  }

  get size(): number {
    return this.spots.length - this.head;
  }

  get ratePerMin(): number {
    return this.rate;
  }

  /** On-air detection always needs ten minutes, even on a shorter display window. */
  displayWindows(s: Settings, now: number) {
    const spots = this.filtered(s, now);
    const recent = s.maxAgeMin >= 10 ? spots : this.filtered({ ...s, maxAgeMin: 10 }, now);
    return { spots, recent };
  }

  /** Spots passing the user's filters, newest first. DX filters apply to "near" spots. */
  filtered(s: Settings, now: number): Spot[] {
    const cut = now - s.maxAgeMin * 60_000;
    const nearCut = now - 15 * 60_000; // "Bands now" always looks at 15 minutes
    const out: Spot[] = [];
    for (let i = this.spots.length - 1; i >= this.head; i--) {
      const sp = this.spots[i];
      if (sp.t < (sp.rel === "near" ? nearCut : cut)) continue;
      if (s.sources[sp.src] === false) continue;
      if (sp.rel === "here") continue; // only who hears me, and DX near me
      out.push(sp);
    }
    return out;
  }
}


