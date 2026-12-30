/**
 * Secondary hash index and sorted range index supporting O(1) equality
 * lookups and O(log N + K) range queries over document IDs.
 */

export class SecondaryHashIndex {
  private readonly buckets = new Map<string, Set<string>>();

  add(fieldValue: string | number | boolean, docId: string): void {
    const key = String(fieldValue);
    let set = this.buckets.get(key);
    if (!set) {
      set = new Set();
      this.buckets.set(key, set);
    }
    set.add(docId);
  }

  remove(fieldValue: string | number | boolean, docId: string): void {
    const key = String(fieldValue);
    const set = this.buckets.get(key);
    if (!set) return;
    set.delete(docId);
    if (set.size === 0) this.buckets.delete(key);
  }

  lookup(fieldValue: string | number | boolean): readonly string[] {
    const set = this.buckets.get(String(fieldValue));
    return set ? [...set].sort() : [];
  }

  cardinality(): number {
    return this.buckets.size;
  }
}

export class SortedRangeIndex {
  private readonly entries: { value: number; docId: string }[] = [];

  add(value: number, docId: string): void {
    let lo = 0;
    let hi = this.entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.entries[mid]!.value < value) lo = mid + 1;
      else hi = mid;
    }
    this.entries.splice(lo, 0, { value, docId });
  }

  remove(docId: string): void {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      if (this.entries[i]!.docId === docId) {
        this.entries.splice(i, 1);
      }
    }
  }

  range(minInclusive: number, maxInclusive: number): readonly string[] {
    let lo = 0;
    let hi = this.entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.entries[mid]!.value < minInclusive) lo = mid + 1;
      else hi = mid;
    }
    const out: string[] = [];
    for (let i = lo; i < this.entries.length; i++) {
      const e = this.entries[i]!;
      if (e.value > maxInclusive) break;
      out.push(e.docId);
    }
    return out;
  }

  size(): number {
    return this.entries.length;
  }
}
