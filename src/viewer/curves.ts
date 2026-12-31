// Draws the curves of a table: those of all versions on the same axes, so that what changed can be seen.

import type { Curve, Model } from '../model';
import { el } from './dom';
import { svg } from './draw';

/** One version of the file. The last one is drawn on top. */
export interface Version {
  model?: Model;
  title: string;
  /** Gives the line its color: "removed", "added", "by-ours"... */
  className: string;
}

const WIDTH = 380;
const HEIGHT = 200;
const AREA = { left: 52, right: 12, top: 10, bottom: 24 };
/** A table can have hundreds of curves. */
const SHOWN = 12;
/** With more keys than this, the points would hide the line. */
const POINTS = 60;

export function drawCurves(table: string, versions: Version[]): HTMLElement[] {
  const curves = versions.map((v) => new Map(v.model?.curves?.filter((c) => c.table === table).map((c) => [c.name, c])));
  // In the order of the newest version.
  const names = [...new Set([...curves].reverse().flatMap((c) => [...c.keys()]))];
  if (!names.length) return [];
  const all = names.map((name) => plot(name, versions.map((v, i) => ({ ...v, curve: curves[i]!.get(name) }))));
  const changed = all.filter((p) => p.changed);
  const sorted = [...changed, ...all.filter((p) => !p.changed)].map((p) => p.element);

  const holder = el('div', { className: 'curves' }, ...sorted.slice(0, SHOWN));
  const mark = (className: string, text: string) => el('span', { className }, el('i', {}), text);
  const legend = el('p', { className: 'curve-legend' }, ...(changed.length ? versions.map((v) => mark(v.className, v.title)) : []), ...(versions.length > 1 && changed.length < all.length ? [mark('same', 'Not changed')] : []));
  const out: HTMLElement[] = [...(legend.childElementCount ? [legend] : []), holder];
  if (sorted.length > SHOWN) {
    const more = el('button', { type: 'button', className: 'more-rows' }, `Show ${sorted.length - SHOWN} more curves`);
    more.onclick = () => (holder.append(...sorted.slice(SHOWN)), more.remove());
    out.push(more);
  }
  return out;
}

function plot(name: string, versions: (Version & { curve?: Curve })[]): { element: HTMLElement; changed: boolean } {
  const keys = versions.flatMap((v) => v.curve?.keys ?? []);
  const x = scale(keys.map((k) => k.time), AREA.left, WIDTH - AREA.right);
  // A tangent can bend a line further than its keys, but never further than its two points.
  const y = scale(keys.flatMap((k) => [k.value, ...(k.bend ? [k.bend[1], k.bend[3]] : [])]), HEIGHT - AREA.bottom, AREA.top);

  const lines = versions.map((v) => ({ ...v, path: v.curve && pathOf(v.curve, x.at, y.at) }));
  const changed = lines.some((l) => l.path !== lines[0]!.path);
  const drawn = changed ? lines : [{ ...lines.at(-1)!, className: 'same' }];

  const image = svg('svg', { width: WIDTH, height: HEIGHT, viewBox: `0 0 ${WIDTH} ${HEIGHT}`, role: 'img', 'aria-label': `${name ? `Curve ${name}` : 'The curve'}. Its keys are in the table below.` });
  for (const tick of y.ticks) image.append(svg('line', { class: 'grid', x1: AREA.left, x2: WIDTH - AREA.right, y1: y.at(tick), y2: y.at(tick) }), text(short(tick), AREA.left - 6, y.at(tick) + 4, 'out'));
  for (const tick of x.ticks) image.append(text(short(tick), x.at(tick), HEIGHT - 6, 'middle'));
  for (const { path, className } of drawn) if (path) image.append(svg('path', { class: `curve ${className}`, d: path }));
  for (const { curve, className, title } of drawn) {
    for (const key of curve && curve.keys.length <= POINTS ? curve.keys : []) {
      const [cx, cy] = [x.at(key.time), y.at(key.value)];
      const hover = svg('title', {});
      hover.textContent = `${changed && title ? `${title}. ` : ''}Time ${key.time}, value ${key.value}`;
      // The point is small, so what reacts to the mouse is larger.
      image.append(svg('g', { class: `key ${className}` }, hover, svg('circle', { cx, cy, r: 3 }), svg('circle', { class: 'target', cx, cy, r: 9 })));
    }
  }
  return { element: el('figure', {}, ...(name ? [el('figcaption', {}, el('strong', {}, name))] : []), image as unknown as HTMLElement), changed };
}

function text(content: string, x: number, y: number, className: string): SVGElement {
  const out = svg('text', { class: className, x, y });
  out.textContent = content;
  return out;
}

const short = (value: number) => String(Number(value.toPrecision(4)));

/** From a value to its place in the picture, and the round values to write on the axis. */
export function scale(values: number[], from: number, to: number) {
  let [min, max] = [Infinity, -Infinity];
  for (const v of values) (min = Math.min(min, v)), (max = Math.max(max, v));
  // One key, or a flat line: in the middle.
  if (min === max) [min, max] = [min - (Math.abs(min) || 1) / 2, max + (Math.abs(max) || 1) / 2];
  const rough = (max - min) / 4;
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = size * [1, 2, 5, 10].find((n) => n * size >= rough * 0.7)!;
  const ticks: number[] = [];
  for (let i = Math.ceil(min / step - 1e-6); i * step <= max + step * 1e-6 && ticks.length < 10; i++) ticks.push(i * step + 0);
  return { at: (value: number) => Math.round((from + ((value - min) / (max - min)) * (to - from)) * 10) / 10, ticks };
}

function pathOf({ keys }: Curve, x: (time: number) => number, y: (value: number) => number): string {
  const [first] = keys;
  // The same value all the time.
  if (keys.length === 1) return `M${AREA.left} ${y(first!.value)}H${WIDTH - AREA.right}`;
  return keys.reduce((path, key, i) => {
    if (!i) return `M${x(key.time)} ${y(key.value)}`;
    const { shape, bend } = keys[i - 1]!;
    if (shape === 'constant') return `${path}H${x(key.time)}V${y(key.value)}`;
    if (shape === 'cubic' && bend) return `${path}C${x(bend[0])} ${y(bend[1])} ${x(bend[2])} ${y(bend[3])} ${x(key.time)} ${y(key.value)}`;
    return `${path}L${x(key.time)} ${y(key.value)}`;
  }, '');
}
