// Sizes and positions. The file only stores where a node is, so its size is computed here,
// close to the Unreal editor's: links then start exactly at the pins, without asking the browser.

import type { GraphDiff, NodeDiff, PinDiff, State } from '../diff/diff';
import { pinName, sameValue } from '../diff/diff';
import { readable } from '../diff/names';
import type { Node, Pin } from '../model';

export type Side = 'before' | 'after' | 'both';
export type Shape = 'normal' | 'set' | 'bare' | 'compact' | 'knot' | 'comment' | 'state' | 'transition';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PinBox {
  diff: PinDiff;
  pin: Pin;
  x: number;
  y: number;
  label: string;
  /** Height of its row. More than one line of text makes it higher. */
  height: number;
  value?: ValueBox;
}

/** What a value looks like: a switch, a coloured square, or text on one or more lines. */
export type Look = { kind: 'switch'; on: boolean } | { kind: 'color'; color: string; text: string } | { kind: 'text'; lines: string[] };
export type Placed = Look & { x: number; y: number; width: number; height: number };

/** The value of a pin, next to its name. Places are relative to its left side and to its middle. */
export interface ValueBox {
  /** Like in the editor, text that people write is under the name of the pin. */
  under: boolean;
  parts: Placed[];
  width: number;
  height: number;
  /** As the file has it, for the tooltip. */
  full: string;
}

export interface NodeBox extends Box {
  diff: NodeDiff;
  node: Node;
  shape: Shape;
  state: State;
  title: string;
  subtitle: string;
  /** Comment boxes: their title on several lines, and the size of its letters. */
  lines: string[];
  fontSize: number;
  header: number;
  pins: PinBox[];
  /** Under the pins: when the node does not always run, and how many unused options are hidden, like in the editor. */
  notes: string[];
}

const ROW = 24;
const PAD = 10;
/** Values: height of a line of text, room around text, and the width after which text goes on in a new line, like in the editor. */
export const VALUE_LINE = 14;
export const VALUE_PAD = 5;
const VALUE_WIDTH = 340;
const MOST_LINES = 12;
/** Height of a pin's name when its value is under it. */
export const UNDER = 15;
export const LINE = 1.25;
export const FONT = { title: '600 13px system-ui, sans-serif', text: '12px system-ui, sans-serif', small: '11px system-ui, sans-serif' };

let context: CanvasRenderingContext2D | null | undefined;
const widths = new Map<string, number>();

function measure(text: string, font: string): number {
  const key = `${font}\n${text}`;
  let width = widths.get(key);
  if (width === undefined) {
    context ??= document.createElement('canvas').getContext('2d');
    if (context) context.font = font;
    width = context?.measureText(text).width ?? text.length * 7;
    widths.set(key, width);
  }
  return width;
}

export function cut(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** The text of a value, with its own line breaks, on as many lines as it needs. Long words are cut in pieces: many values have no space. */
function wrapValue(text: string): string[] {
  const lines: string[] = [];
  const wide = (line: string) => measure(line, FONT.small) > VALUE_WIDTH;
  for (const line of text.slice(0, 2000).split(/\r?\n/)) {
    let rest = line.trimEnd();
    do {
      if (lines.length === MOST_LINES) {
        lines[MOST_LINES - 1] = `${lines[MOST_LINES - 1]!.slice(0, -1)}…`;
        return lines;
      }
      let [fits, not] = wide(rest) ? [1, rest.length] : [rest.length, rest.length + 1];
      while (not - fits > 1) {
        const middle = (fits + not) >> 1;
        if (wide(rest.slice(0, middle))) not = middle;
        else fits = middle;
      }
      if (fits < rest.length) fits = rest.lastIndexOf(' ', fits) + 1 || fits;
      lines.push(rest.slice(0, fits).trimEnd());
      rest = rest.slice(fits);
    } while (rest);
  }
  return lines;
}

/** The title of a comment box, on as many lines as it needs. */
function wrap(text: string, width: number, size: number, most: number): string[] {
  const wide = (line: string) => measure(line, `600 ${Math.round(size)}px system-ui, sans-serif`) > width;
  const lines: string[] = [];
  for (const word of text.slice(0, 2000).split(/\s+/).filter(Boolean)) {
    const last = lines.at(-1);
    if (last !== undefined && !wide(`${last} ${word}`)) lines[lines.length - 1] = `${last} ${word}`;
    else if (lines.length < most) lines.push(word);
    else {
      lines[lines.length - 1] += '…';
      break;
    }
  }
  return lines.map((line) => {
    if (!wide(line)) return line;
    while (line.length > 1 && wide(`${line}…`)) line = line.slice(0, Math.min(line.length - 1, Math.ceil(line.length * 0.9)));
    return `${line}…`;
  });
}

/** "/Game/Sounds/Hit.Hit" becomes "Hit". Other values stay as they are. */
export function shortValue(value: string): string {
  return /^\/[\w/-]+\.[^\s./]+$/.test(value) ? value.slice(value.lastIndexOf('.') + 1) : value;
}

export function layoutGraph(graph: GraphDiff, side: Side): NodeBox[] {
  const out: NodeBox[] = [];
  for (const diff of graph.nodes) {
    const node = side === 'before' ? diff.before : side === 'after' ? diff.after : (diff.after ?? diff.before);
    if (node) out.push(layoutNode(diff, node, side));
  }
  if (graph.kind === 'stateMachine') placeTransitions(graph, side, out);
  // Comment boxes are behind everything, the largest first.
  const area = (b: NodeBox) => (b.shape === 'comment' ? b.width * b.height : 0);
  return out.sort((a, b) => area(b) - area(a));
}

/** Radius of the circle of a transition. */
export const TRANSITION = 11;

/** Like the editor, which ignores the stored place of a transition: it is between its two states, on the side of its direction. */
function placeTransitions(graph: GraphDiff, side: Side, boxes: NodeBox[]) {
  const byId = new Map(boxes.map((b) => [b.diff.id, b]));
  const count = new Map<string, number>();
  for (const box of boxes) {
    if (box.shape !== 'transition') continue;
    const links = graph.links.filter((l) => !(side === 'before' ? l.state === 'added' : l.state === 'removed'));
    const from = byId.get(links.find((l) => l.to.node === box.diff.id)?.from.node ?? '');
    const to = byId.get(links.find((l) => l.from.node === box.diff.id)?.to.node ?? '');
    if (!from || !to) continue;
    const key = `${from.diff.id} ${to.diff.id}`;
    const before = count.get(key) ?? 0;
    count.set(key, before + 1);
    const [a, b] = [center(from), center(to)];
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    // More than one transition between the same states: next to each other.
    const aside = 18 + before * 26;
    box.x = (a.x + b.x) / 2 - ((b.y - a.y) / length) * aside - TRANSITION;
    box.y = (a.y + b.y) / 2 + ((b.x - a.x) / length) * aside - TRANSITION;
  }
}

export const center = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

function shapeOf(node: Node): Shape {
  if (node.class === 'EdGraphNode_Comment') return 'comment';
  if (node.class === 'K2Node_Knot' || node.class === 'MaterialExpressionReroute') return 'knot';
  if (node.class === 'AnimStateTransitionNode') return 'transition';
  if (/^AnimState(Entry|Conduit|Alias)?Node$/.test(node.class)) return 'state';
  if (node.class === 'K2Node_VariableSet') return 'set';
  if (node.class === 'K2Node_VariableGet' || node.class === 'K2Node_Self') return 'bare';
  if (node.class === 'K2Node_PromotableOperator' || node.class === 'K2Node_CommutativeAssociativeBinaryOperator') return 'compact';
  return 'normal';
}

const SYMBOLS: [RegExp, string][] = [
  [/^Equal Equal|^Equal\b/, '=='], [/^Not Equal/, '!='], [/^Greater Equal/, '>='], [/^Less Equal/, '<='],
  [/^Greater\b/, '>'], [/^Less\b/, '<'], [/^Add\b/, '+'], [/^Subtract\b/, '−'], [/^Multiply\b/, '×'],
  [/^Divide\b/, '÷'], [/^Percent\b/, '%'], [/^Boolean AND/i, 'AND'], [/^Boolean OR/i, 'OR'],
];

function layoutNode(diff: NodeDiff, node: Node, side: Side): NodeBox {
  const shape = shapeOf(node);
  const box: NodeBox = {
    diff, node, shape, state: diff.state,
    x: node.x, y: node.y, width: 0, height: 0,
    title: cut(node.title, 60), subtitle: '', lines: [], fontSize: 0, header: 0, pins: [], notes: [],
  };
  if (shape === 'comment') {
    box.width = node.width || 400;
    box.height = node.height || 100;
    // Like the editor, which counts in points: one is 4/3 of a pixel.
    const size = Number(node.properties.find((p) => p.name === 'FontSize')?.value) || 18;
    box.fontSize = (Math.min(Math.max(size, 6), 150) * 4) / 3;
    const room = Math.floor((box.height * 0.6 - 12) / (box.fontSize * LINE));
    box.lines = wrap(node.comment || node.title, box.width - 2 * PAD, box.fontSize, Math.max(room, 1));
    box.header = box.lines.length * box.fontSize * LINE + 12;
    return box;
  }

  // The states of a state machine have no pins: links go to the box itself.
  if (shape === 'transition') {
    box.width = box.height = 2 * TRANSITION;
    return box;
  }
  if (shape === 'state') {
    box.subtitle = node.class === 'AnimStateNode' ? '' : cut(node.subtitle ?? '', 60);
    const entry = node.class === 'AnimStateEntryNode';
    box.width = Math.max(measure(box.title, FONT.title), measure(box.subtitle, FONT.small), entry ? 0 : 60) + 40;
    box.height = entry ? 32 : box.subtitle ? 52 : 44;
    return box;
  }

  let hidden = 0;
  let corner: PinBox | undefined;
  const visible: PinBox[] = [];
  for (const d of diff.pins) {
    const pin = side === 'before' ? d.before : side === 'after' ? d.after : (d.after ?? d.before);
    if (!pin) continue;
    const linked = !!pin.links?.length;
    if (pin.hidden && !linked && d.state === 'same') continue;
    if (pin.advanced && !linked && d.state === 'same') {
      hidden++;
      continue;
    }
    const value = shape === 'knot' ? undefined : valueOf(d, pin, linked, side);
    const drawn: PinBox = { diff: d, pin, x: 0, y: 0, label: '', height: Math.max(ROW, (value?.height ?? 0) + 6), value };
    // Compact nodes do not name their pins.
    if (value && shape === 'compact') value.under = false;
    if (value?.under) drawn.height = value.height + UNDER + 6;
    if (pin.type.category === 'tree') drawn.height = 0;
    // The editor draws this pin of events in the corner of the title.
    if (shape === 'normal' && pin.output && pin.name === 'OutputDelegate') corner = drawn;
    else visible.push(drawn);
  }

  if (shape === 'knot') {
    box.width = 32;
    box.height = 24;
    for (const p of visible) (p.x = box.x + 16), (p.y = box.y + 12);
    box.pins = visible;
    return box;
  }

  // Nodes of trees are linked from top to bottom.
  const vertical = visible.filter((p) => p.pin.type.category === 'tree');
  const inputs = visible.filter((p) => !p.pin.output && !vertical.includes(p));
  const outputs = visible.filter((p) => p.pin.output && !vertical.includes(p));
  if (shape === 'compact') {
    box.title = SYMBOLS.find(([pattern]) => pattern.test(node.title))?.[1] ?? cut(node.title, 24);
  } else {
    for (const p of [...inputs, ...outputs]) p.label = labelOf(p.pin, node);
  }
  if (shape === 'normal') {
    box.subtitle = cut(node.subtitle ?? '', 60);
    box.header = box.subtitle ? 44 : 28;
  }
  // The first pins are next to the title.
  if (shape === 'set') (box.title = 'SET'), (box.header = 12);
  if (node.enabledState) box.notes.push(node.enabledState === 'DevelopmentOnly' ? 'Development only' : cut(readable(node.enabledState), 24));
  if (hidden) box.notes.push(`${hidden} more`);

  const widest = (pins: PinBox[]) =>
    Math.max(0, ...pins.map((p) => 24 + contentWidth(p)));
  const titleWidth = measure(box.title, FONT.title) + 2 * PAD + (corner ? 28 : 12);
  const body = widest(inputs) + widest(outputs);
  box.width =
    shape === 'compact' ? body + titleWidth
    : shape === 'bare' ? Math.max(body + PAD, 64)
    : Math.max(body + 24, titleWidth, measure(box.subtitle, FONT.small) + 2 * PAD, 112);
  box.width = Math.ceil(box.width / 16) * 16;
  const rows = (pins: PinBox[]) => pins.reduce((sum, p) => sum + p.height, 0);
  box.height = box.header + Math.max(rows(inputs), rows(outputs), vertical.length ? 0 : ROW) + box.notes.length * 18 + 8;

  const place = (pins: PinBox[], x: number) => {
    let top = box.y + box.header + 4;
    for (const p of pins) (p.x = x), (p.y = top + p.height / 2), (top += p.height);
  };
  place(inputs, box.x + PAD + 2);
  place(outputs, box.x + box.width - PAD - 2);
  if (corner) (corner.x = box.x + box.width - PAD - 4), (corner.y = box.y + 14);
  for (const p of vertical) (p.x = box.x + box.width / 2), (p.y = p.pin.output ? box.y + box.height : box.y);
  box.pins = [...(corner ? [corner] : []), ...inputs, ...outputs, ...vertical];
  return box;
}

export const labelWidth = (p: PinBox) => (p.label ? measure(p.label, FONT.text) : 0);

/** The name of a pin and its value. */
export function contentWidth(p: PinBox): number {
  if (!p.value) return labelWidth(p);
  return p.value.under ? Math.max(labelWidth(p), p.value.width) : labelWidth(p) + p.value.width + 14;
}

function labelOf(pin: Pin, node: Node): string {
  if (node.class === 'K2Node_IfThenElse' && pin.output) return pin.name === 'then' ? 'True' : 'False';
  // This one repeats the value that goes in.
  if (node.class === 'K2Node_VariableSet' && pin.name === 'Output_Get') return '';
  // The editor does not name the main white pins.
  if (pin.type.category === 'exec' && /^(execute|then)$/i.test(pin.name)) return '';
  return cut(pinName(pin), pin.type.category === 'part' ? 70 : 32);
}

/** The colour of "(R=1.0,G=0.5,B=0.0,A=1.0)", for the browser. The two types of Unreal do not count in the same way. */
export function colorOf(value: string, type: string): { color: string; text: string } | undefined {
  const linear = /\bLinearColor$/.test(type);
  if (!linear && !/\bColor$/.test(type)) return undefined;
  const part = (name: string) => Number(new RegExp(`\\b${name}=(-?[\\d.]+)`).exec(value)?.[1] ?? (name === 'A' ? (linear ? 1 : 255) : 0));
  if (!/^\(.*\b[RGB]=/.test(value)) return undefined;
  const [r, g, b, a] = ['R', 'G', 'B', 'A'].map(part) as [number, number, number, number];
  if ([r, g, b, a].some(Number.isNaN)) return undefined;
  const opacity = linear ? a : a / 255;
  // The square is always opaque: a transparent colour would not be seen. The opacity is written next to it.
  return { color: linear ? `color(srgb-linear ${r} ${g} ${b})` : `rgb(${r} ${g} ${b})`, text: opacity === 1 ? '' : `A ${Math.round(opacity * 100) / 100}` };
}

function lookOf(pin: Pin, changed: boolean): Look | undefined {
  const value = pin.default ?? '';
  const { category, object = '', container } = pin.type;
  if (category === 'bool' && !container && /^(true|false)$/i.test(value)) return { kind: 'switch', on: /^true$/i.test(value) };
  if (category === 'struct' || category === 'material') {
    const color = colorOf(value, object);
    if (color) return { kind: 'color', ...color };
    // Like the editor, which does not write the value of a struct on the node. This keeps the node narrow.
    if (!changed && value.length > 18) return undefined;
  }
  if (!value) return changed ? { kind: 'text', lines: ['empty'] } : undefined;
  return { kind: 'text', lines: wrapValue(shortValue(value).replace(/^(-?\d+\.\d+?)0+$/, '$1')) };
}

function sizeOf(look: Look): { width: number; height: number } {
  if (look.kind === 'switch') return { width: 24, height: 12 };
  if (look.kind === 'color') return { width: 14 + (look.text ? measure(look.text, FONT.small) + 5 : 0), height: 14 };
  return { width: Math.max(...look.lines.map((line) => measure(line, FONT.small))) + 2 * VALUE_PAD, height: look.lines.length * VALUE_LINE + 4 };
}

function valueOf(diff: PinDiff, pin: Pin, linked: boolean, side: Side): ValueBox | undefined {
  const { before, after } = diff;
  const changed = !!before && !!after && sameValue(before.default) !== sameValue(after.default);
  const place = (looks: Look[], full: string): ValueBox => {
    const sizes = looks.map(sizeOf);
    const column = looks.some((look) => look.kind === 'text' && look.lines.length > 1);
    const width = column ? Math.max(...sizes.map((s) => s.width)) : sizes.reduce((sum, s) => sum + s.width + 4, -4);
    const height = column ? sizes.reduce((sum, s) => sum + s.height, 0) : Math.max(...sizes.map((s) => s.height));
    let [x, y] = [0, -height / 2];
    const parts = looks.map((look, i): Placed => {
      const size = sizes[i]!;
      const part = { ...look, ...size, x, y: column ? y : -size.height / 2 };
      if (column) y += size.height;
      else x += size.width + 4;
      return part;
    });
    return { parts, width, height, full, under: !!pinName(pin) && ['string', 'text', 'name', 'part'].includes(pin.type.category) && looks.some((look) => look.kind === 'text') };
  };
  if (side === 'both' && diff.ours && after && sameValue(diff.ours.default) !== sameValue(after.default)) {
    const text = (line: string): Look => ({ kind: 'text', lines: [line] });
    return place([text('◀'), lookOf(diff.ours, true)!, text('▶'), lookOf(after, true)!], `◀ ${diff.ours.default || 'empty'} ▶ ${after.default || 'empty'}`);
  }
  if (side === 'both' && changed) {
    return place([lookOf(before, true)!, { kind: 'text', lines: ['→'] }, lookOf(after, true)!], `${before.default ?? ''} → ${after.default ?? ''}`);
  }
  // The value of a constant or of a parameter in a material is what comes out of it.
  if (!changed && (pin.output ? pin.type.category !== 'material' : linked)) return undefined;
  const look = lookOf(pin, changed);
  return look && place([look], pin.default ?? '');
}

export function bounds(boxes: Box[]): Box | undefined {
  if (!boxes.length) return undefined;
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const b of boxes) {
    left = Math.min(left, b.x);
    top = Math.min(top, b.y);
    right = Math.max(right, b.x + b.width);
    bottom = Math.max(bottom, b.y + b.height);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}
