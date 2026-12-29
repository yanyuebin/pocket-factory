import { ITEMS } from './data';

const stackOf = (id: string) => ITEMS[id]?.stack ?? 50;

/** Slot-limited item bag: each item type occupies ceil(count / stack) slots. */
export class Inventory {
  readonly items = new Map<string, number>();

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

  /** Adds as many as fit; returns how many were added. */
  add(id: string, n: number): number {
    const added = Math.max(0, Math.min(n, this.space(id)));
    if (added > 0) this.items.set(id, this.count(id) + added);
    return added;
  }

  /** Removes up to n; returns how many were removed. */
  remove(id: string, n: number): number {
    const cur = this.count(id);
    const removed = Math.min(cur, n);
    if (cur - removed <= 0) this.items.delete(id);
    else this.items.set(id, cur - removed);
    return removed;
  }

  has(req: Record<string, number>, mult = 1): boolean {
    return Object.entries(req).every(([id, n]) => this.count(id) >= n * mult);
  }

  isEmpty(): boolean {
    return this.items.size === 0;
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
    if (!data) return;
    for (const [id, n] of Object.entries(data)) if (n > 0 && ITEMS[id]) this.items.set(id, n);
  }
}
