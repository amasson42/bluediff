// Finds the two halves of a diff. VS Code opens each half as an editor of its own, and does not say that they belong together.
// It does open both in the same column, one right after the other: only the tab in front is loaded.

import type { Side } from './messages';

export interface Half {
  scheme: string;
  path: string;
  /** The Git version, for a file that comes from Git. Empty for the index. */
  ref?: string;
  column: number | undefined;
}

/** Two halves of one diff open within milliseconds. This leaves time for a slow machine. */
const TOGETHER_MS = 2000;

export class Pairs<T extends Half> {
  private waiting: { half: T; time: number }[] = [];
  private partners = new Map<T, { half: T; side: Side }>();

  constructor(private now: () => number = Date.now) {}

  /** Adds a half. Returns the other one if it is already there. */
  add(half: T): T | undefined {
    const time = this.now();
    this.waiting = this.waiting.filter((w) => time - w.time <= TOGETHER_MS);
    // The last one that opened: an older one can be a normal tab with the same file.
    const other = this.waiting.findLast((w) => w.half.column === half.column && w.half.path === half.path && version(w.half) !== version(half));
    if (other) return this.join(other.half, half);
    this.waiting.push({ half, time });
    return undefined;
  }

  /** For a half that is still alone after a moment: a renamed file has another path in the other half. */
  addRenamed(half: T): T | undefined {
    const own = this.waiting.find((w) => w.half === half);
    if (!own) return undefined;
    const others = this.waiting.filter((w) => w !== own && w.half.column === half.column && Math.abs(w.time - own.time) <= TOGETHER_MS);
    // With more than one, any choice could be wrong.
    if (others.length !== 1) return undefined;
    const [first, second] = others[0]!.time <= own.time && this.waiting.indexOf(others[0]!) < this.waiting.indexOf(own) ? [others[0]!, own] : [own, others[0]!];
    this.join(first.half, second.half);
    return others[0]!.half;
  }

  /** This one is a normal tab. */
  alone(half: T) {
    this.waiting = this.waiting.filter((w) => w.half !== half);
  }

  of(half: T): { other: T; side: Side } | undefined {
    const partner = this.partners.get(half);
    return partner && { other: partner.half, side: partner.side };
  }

  remove(half: T) {
    this.alone(half);
    const partner = this.partners.get(half);
    this.partners.delete(half);
    if (partner) this.partners.delete(partner.half);
  }

  private join(first: T, second: T): T {
    this.alone(first);
    this.alone(second);
    // VS Code opens the left half first. What is known about the versions is safer.
    const swapped = age(first) > age(second);
    this.partners.set(first, { half: second, side: swapped ? 'after' : 'before' });
    this.partners.set(second, { half: first, side: swapped ? 'before' : 'after' });
    return first;
  }
}

const version = (h: Half) => `${h.scheme} ${h.ref ?? ''}`;

/** A commit, then the index, then the file on disk. */
function age({ scheme, ref }: Half): number {
  if (scheme === 'file' || scheme === 'vscode-remote') return 2;
  return ref === '' || ref === '~' ? 1 : 0;
}
