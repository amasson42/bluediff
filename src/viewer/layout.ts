// Sizes and positions. The file only stores where a node is, so its size is computed here,
// close to the Unreal editor's: links then start exactly at the pins, without asking the browser.

import type { GraphDiff, NodeDiff, PinDiff, State } from '../diff/diff';
import { pinName, sameValue } from '../diff/diff';
import { readable } from '../diff/names';
import type { Node, Pin } from '../model';

export type Side = 'before' | 'after' | 'both';
export type Shape = 'normal' | 'set' | 'bare' | 'compact' | 'knot' | 'comment';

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
  value: string;
  /** Full text of `value`, before it was cut. */
  fullValue: string;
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
  // Comment boxes are behind everything, the largest first.
  const area = (b: NodeBox) => (b.shape === 'comment' ? b.width * b.height : 0);
  return out.sort((a, b) => area(b) - area(a));
}

function shapeOf(node: Node): Shape {
  if (node.class === 'EdGraphNode_Comment') return 'comment';
  if (node.class === 'K2Node_Knot') return 'knot';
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
    const drawn = { diff: d, pin, x: 0, y: 0, label: '', ...valueOf(d, pin, linked, side) };
    // The editor draws this pin of events in the corner of the title.
    if (shape === 'normal' && pin.output && pin.name === 'OutputDelegate') corner = drawn;
    else visible.push(drawn);
  }

  if (shape === 'knot') {
    box.width = 32;
    box.height = 24;
    for (const p of visible) (p.x = box.x + 16), (p.y = box.y + 12), (p.value = '');
    box.pins = visible;
    return box;
  }

  const inputs = visible.filter((p) => !p.pin.output);
  const outputs = visible.filter((p) => p.pin.output);
  if (shape === 'compact') {
    box.title = SYMBOLS.find(([pattern]) => pattern.test(node.title))?.[1] ?? cut(node.title, 24);
  } else {
    for (const p of visible) p.label = labelOf(p.pin, node);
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
    Math.max(0, ...pins.map((p) => 24 + measure(p.label, FONT.text) + (p.value ? measure(p.value, FONT.small) + 18 : 0)));
  const titleWidth = measure(box.title, FONT.title) + 2 * PAD + (corner ? 28 : 12);
  const body = widest(inputs) + widest(outputs);
  box.width =
    shape === 'compact' ? body + titleWidth
    : shape === 'bare' ? Math.max(body + PAD, 64)
    : Math.max(body + 24, titleWidth, measure(box.subtitle, FONT.small) + 2 * PAD, 112);
  box.width = Math.ceil(box.width / 16) * 16;
  const rows = Math.max(inputs.length, outputs.length, 1);
  box.height = box.header + rows * ROW + box.notes.length * 18 + 8;

  const place = (pins: PinBox[], x: number) => pins.forEach((p, i) => ((p.x = x), (p.y = box.y + box.header + 4 + i * ROW + ROW / 2)));
  place(inputs, box.x + PAD + 2);
  place(outputs, box.x + box.width - PAD - 2);
  if (corner) (corner.x = box.x + box.width - PAD - 4), (corner.y = box.y + 14);
  box.pins = [...(corner ? [corner] : []), ...inputs, ...outputs];
  return box;
}

function labelOf(pin: Pin, node: Node): string {
  if (node.class === 'K2Node_IfThenElse' && pin.output) return pin.name === 'then' ? 'True' : 'False';
  // This one repeats the value that goes in.
  if (node.class === 'K2Node_VariableSet' && pin.name === 'Output_Get') return '';
  // The editor does not name the main white pins.
  if (pin.type.category === 'exec' && /^(execute|then)$/i.test(pin.name)) return '';
  return cut(pinName(pin), 32);
}

function valueOf(diff: PinDiff, pin: Pin, linked: boolean, side: Side): { value: string; fullValue: string } {
  const changed = diff.before && diff.after && sameValue(diff.before.default) !== sameValue(diff.after.default);
  const text = (p: Pin) => {
    const value = p.default ?? '';
    // Like the editor, which does not write the value of a struct on the node. This keeps the node narrow.
    if (!changed && value.length > 18 && p.type.category === 'struct') return '';
    return cut(shortValue(value).replace(/^(-?\d+\.\d+?)0+$/, '$1'), changed ? 28 : 18);
  };
  if (side === 'both' && changed && diff.before && diff.after) {
    return {
      value: `${text(diff.before) || 'empty'} → ${text(diff.after) || 'empty'}`,
      fullValue: `${diff.before.default ?? ''} → ${diff.after.default ?? ''}`,
    };
  }
  if (pin.output || (linked && !changed)) return { value: '', fullValue: '' };
  return { value: text(pin) || (changed ? 'empty' : ''), fullValue: pin.default ?? '' };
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
