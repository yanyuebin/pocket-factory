import { ITEMS } from './data';

const stackOf = (id: string) => ITEMS[id]?.stack ?? 50;

/** Slot-limited item bag: each item type occupies ceil(count / stack) slots. */
export class Inventory {
  readonly items = new Map<string, number>();
  /** Incremented on every change (used to cache derived values). */
  version = 0;

  constructor(public slots: number) {}

  count(id: string): number {
    return this.items.get(id) ?? 0;
  }

  usedSlots(): number {
    let used = 0;
    for (const [id, n] of this.items) used += Math.ceil(n / stackOf(id));
    return used;
  }

  /** How many of `id` can still be added. */
  space(id: string): number {
    const cur = this.count(id);
    const stack = stackOf(id);
    const curSlots = Math.ceil(cur / stack);
    const free = this.slots - this.usedSlots();
    return (curSlots + free) * stack - cur;
  }

  canAdd(id: string, n = 1): boolean {
    return this.space(id) >= n;
  }

  /** Would every item in `bag` fit at once? */
  canAddAll(bag: Record<string, number>): boolean {
    let used = this.usedSlots();
    for (const [id, n] of Object.entries(bag)) {
      if (n <= 0) continue;
      const stack = stackOf(id);
      const cur = this.count(id);
      used += Math.ceil((cur + n) / stack) - Math.ceil(cur / stack);
    }
    return used <= this.slots;
  }

  /** Adds as many as fit; returns how many were added. */
  add(id: string, n: number): number {
    const added = Math.max(0, Math.min(n, this.space(id)));
    if (added > 0) {
      this.items.set(id, this.count(id) + added);
      this.version++;
    }
    return added;
  }

  /** Removes up to n; returns how many were removed. */
  remove(id: string, n: number): number {
    const cur = this.count(id);
    const removed = Math.min(cur, n);
    if (cur - removed <= 0) this.items.delete(id);
    else this.items.set(id, cur - removed);
    if (removed > 0) this.version++;
    return removed;
  }

  /** Replace the whole content (used by crafting). */
  replace(entries: Iterable<[string, number]>) {
    this.items.clear();
    for (const [id, n] of entries) if (n > 0) this.items.set(id, n);
    this.version++;
  }

  has(req: Record<string, number>, mult = 1): boolean {
    return Object.entries(req).every(([id, n]) => this.count(id) >= n * mult);
  }

  isEmpty(): boolean {
    return this.items.size === 0;
  }

  /** Nothing more can be added: every slot used and every stack complete. */
  isFull(): boolean {
    if (this.usedSlots() < this.slots) return false;
    for (const [id, n] of this.items) if (n % stackOf(id) !== 0) return false;
    return true;
  }

  entries(): [string, number][] {
    const order = Object.keys(ITEMS);
    return [...this.items.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  }

  toJSON(): Record<string, number> {
    return Object.fromEntries(this.items);
  }

  load(data: Record<string, number> | undefined) {
    this.items.clear();
    this.version++;
    if (!data) return;
    for (const [id, n] of Object.entries(data)) if (n > 0 && ITEMS[id]) this.items.set(id, n);
  }
}
