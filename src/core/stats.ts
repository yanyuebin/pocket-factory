import { TPS } from './data';

/** [produced, consumed] counts. */
export type Flow = [number, number];

export const BUCKET_TICKS = 10 * TPS;
/** One hour of 10-second buckets. */
export const MAX_BUCKETS = 360;
/** Buckets kept in save files (10 minutes). */
const SAVED_BUCKETS = 60;

export interface Rate {
  prod: number;
  cons: number;
}

/** Rolling production/consumption history, bucketed every 10 seconds. */
export class ProductionStats {
  cur: Record<string, Flow> = {};
  /** Oldest first. */
  buckets: Record<string, Flow>[] = [];
  tickInBucket = 0;

  add(item: string, prod: number, cons: number) {
    const f = (this.cur[item] ??= [0, 0]);
    f[0] += prod;
    f[1] += cons;
  }

  tick() {
    if (++this.tickInBucket < BUCKET_TICKS) return;
    this.buckets.push(this.cur);
    if (this.buckets.length > MAX_BUCKETS) this.buckets.shift();
    this.cur = {};
    this.tickInBucket = 0;
  }

  /** Per-minute rates over the last `windowBuckets` buckets (plus the current partial one). */
  rates(windowBuckets: number): Record<string, Rate> {
    const used = this.buckets.slice(-windowBuckets);
    const minutes = (used.length * BUCKET_TICKS + this.tickInBucket) / (TPS * 60);
    const out: Record<string, Rate> = {};
    for (const b of [...used, this.cur]) {
      for (const [id, [p, c]] of Object.entries(b)) {
        const r = (out[id] ??= { prod: 0, cons: 0 });
        r.prod += p;
        r.cons += c;
      }
    }
    if (minutes <= 0) return out;
    for (const r of Object.values(out)) {
      r.prod /= minutes;
      r.cons /= minutes;
    }
    return out;
  }

  /** Production per bucket for a sparkline (oldest first, `points` long, zero-padded). */
  series(item: string, windowBuckets: number, points: number): number[] {
    const used = this.buckets.slice(-windowBuckets);
    const per = Math.max(1, Math.ceil(used.length / points));
    const out: number[] = [];
    for (let i = 0; i < used.length; i += per) {
      let s = 0;
      for (let k = i; k < Math.min(i + per, used.length); k++) s += used[k][item]?.[0] ?? 0;
      out.push(s / per);
    }
    while (out.length < points) out.unshift(0);
    return out.slice(-points);
  }

  serialize() {
    return { cur: this.cur, buckets: this.buckets.slice(-SAVED_BUCKETS), tickInBucket: this.tickInBucket };
  }

  load(d: { cur?: Record<string, Flow>; buckets?: Record<string, Flow>[]; tickInBucket?: number } | undefined) {
    this.cur = d?.cur ?? {};
    this.buckets = d?.buckets ?? [];
    this.tickInBucket = d?.tickInBucket ?? 0;
  }
}
