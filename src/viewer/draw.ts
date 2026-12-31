// Draws one graph as SVG. Text from the file only goes through `textContent`, never HTML.

import type { GraphDiff, LinkDiff, LinkEnd, Who } from '../diff/diff';
import { bounds, center, contentWidth, labelWidth, layoutGraph, LINE, UNDER, VALUE_LINE, VALUE_PAD, type Box, type NodeBox, type PinBox, type Side, type ValueBox } from './layout';

export interface DrawnNode {
  box: NodeBox;
  element: SVGGElement;
}

export interface DrawnLink {
  box: Box;
  element: SVGElement;
}

export interface Drawing {
  root: SVGGElement;
  nodes: Map<string, DrawnNode>;
  links: DrawnLink[];
  bounds?: Box;
}

const BADGES: Record<string, string> = { added: '+', removed: '−', changed: '≠', moved: '↔' };
/** In a comparison of three versions. The arrows point to the side where that version is shown. */
export const WHO: Record<Who, string> = { ours: '◀', theirs: '▶', both: '=', conflict: '!' };
const NAMES: Record<string, string> = { added: 'Added', removed: 'Removed', changed: 'Changed', moved: 'Moved' };

export function svg<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string | number> = {}, ...children: (Node | string)[]): SVGElementTagNameMap[K] {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  element.append(...children);
  return element;
}

export function drawGraph(graph: GraphDiff, side: Side): Drawing {
  const boxes = layoutGraph(graph, side);
  const nodes = new Map(boxes.map((box) => [box.diff.id, { box, element: drawNode(box) }]));
  const links: DrawnLink[] = [];
  for (const link of graph.links) {
    if ((side === 'before' && link.state === 'added') || (side === 'after' && link.state === 'removed')) continue;
    const drawn = drawLink(link, nodes);
    if (drawn) links.push(drawn);
  }
  const layer = (name: string, elements: SVGElement[]) => svg('g', { class: name }, ...elements);
  const comments = boxes.filter((b) => b.shape === 'comment');
  const others = boxes.filter((b) => b.shape !== 'comment');
  const elements = (list: NodeBox[]) => list.map((b) => nodes.get(b.diff.id)!.element);
  return {
    root: svg('g', {}, layer('comments', elements(comments)), layer('links', links.map((l) => l.element)), layer('nodes', elements(others))),
    nodes,
    links,
    bounds: bounds(boxes),
  };
}

function categoryClass(category: string): string {
  return `t-${category.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
}

function drawNode(box: NodeBox): SVGGElement {
  const { x, y, width, height, state, shape } = box;
  const { who, about = NAMES[state] } = box.diff;
  const name = [box.node.title, about].filter(Boolean).join(', ');
  const g = svg('g', { class: `node ${shape} ${state} ${headerKind(box)} ${box.node.enabledState === 'Disabled' ? 'disabled' : ''} ${box.diff.insideChanged ? 'inside' : ''} ${byClass(who)}`, 'data-node': box.diff.id });
  g.append(svg('title', {}, box.diff.insideChanged ? `${name}. The graph inside changed` : name));

  if (shape === 'knot') {
    const category = box.pins[0]?.pin.type.category ?? '';
    g.append(svg('circle', { class: `dot ${categoryClass(category)}`, cx: x + 16, cy: y + 12, r: 6 }));
    if (state !== 'same') g.append(svg('circle', { class: 'outline', cx: x + 16, cy: y + 12, r: 11 }));
    return g;
  }

  const round = shape === 'transition' ? width / 2 : shape === 'state' ? Math.min(height / 2, 16) : 6;
  g.append(svg('rect', { class: 'body', x, y, width, height, rx: round }));
  if (shape === 'transition') {
    // Two arrows, like the editor's icon.
    g.append(svg('path', { class: 'arrows', d: `M${x + 5} ${y + 8}h11l-3 -3M${x + 17} ${y + 14}h-11l3 3` }));
  } else if (shape === 'state') {
    g.append(svg('text', { class: 'title', x: x + width / 2, y: y + height / 2 + (box.subtitle ? -3 : 5) }, box.title));
    if (box.subtitle) g.append(svg('text', { class: 'subtitle', x: x + width / 2, y: y + height / 2 + 14 }, box.subtitle));
  } else if (shape === 'set') {
    g.append(svg('text', { class: 'title', x: x + width / 2, y: y + 19 }, box.title));
  } else if (box.header) {
    g.append(svg('path', { class: 'header', d: `M${x} ${y + box.header}V${y + 6}a6 6 0 0 1 6 -6H${x + width - 6}a6 6 0 0 1 6 6V${y + box.header}Z` }));
    if (shape === 'comment') g.append(...box.lines.map((line, i) => commentLine(box, line, i)));
    else g.append(svg('text', { class: 'title', x: x + 10, y: y + 19 }, box.title));
    if (box.subtitle) g.append(svg('text', { class: 'subtitle', x: x + 10, y: y + 36 }, box.subtitle));
  } else if (shape === 'compact') {
    g.append(svg('text', { class: 'symbol', x: x + width / 2, y: y + height / 2 + 6 }, box.title));
  }
  for (const pin of box.pins) drawPin(g, box, pin);
  box.notes.forEach((note, i) => g.append(svg('text', { class: 'more', x: x + 12, y: y + height - 8 - (box.notes.length - 1 - i) * 18 }, note)));
  if (state === 'same' && box.diff.insideChanged) g.append(svg('rect', { class: 'outline', x: x - 2, y: y - 2, width: width + 4, height: height + 4, rx: round + 2 }));
  if (state !== 'same') {
    g.append(svg('rect', { class: 'outline', x: x - 2, y: y - 2, width: width + 4, height: height + 4, rx: round + 2 }));
    const text = !who ? BADGES[state] ?? '' : who === 'conflict' ? WHO.conflict : `${WHO[who]}${BADGES[state] ?? ''}`;
    const half = text.length > 1 ? 17 : 10;
    g.append(svg('rect', { class: 'badge', x: x + width - half, y: y - 10, width: 2 * half, height: 20, rx: 10 }));
    g.append(svg('text', { class: 'badge-text', x: x + width, y: y + 5 }, text));
  }
  return g;
}

const byClass = (who: Who | undefined) => (who ? `by-${who}` : '');

function commentLine({ x, y, fontSize }: NodeBox, line: string, i: number): SVGTextElement {
  const text = svg('text', { class: 'title', x: x + 10, y: y + 6 + fontSize * (i * LINE + 1) }, line);
  text.style.fontSize = `${fontSize}px`;
  return text;
}

function headerKind({ node, shape }: NodeBox): string {
  if (shape !== 'normal') return '';
  if (/^Material/.test(node.class)) {
    if (/^Material$|Function(Input|Output)$/.test(node.class)) return 'entry';
    return /Texture/.test(node.class) ? 'call' : /Parameter$/.test(node.class) ? 'pure' : 'flow';
  }
  if (/^BehaviorTree|^EnvironmentQuery/.test(node.class)) {
    return /_Root$/.test(node.class) ? 'entry' : /Task$/.test(node.class) ? 'event' : /_Composite|_Option$/.test(node.class) ? 'flow' : 'call';
  }
  if (/Event|InputAction|InputKey/.test(node.class)) return 'event';
  if (/FunctionEntry|FunctionResult|FunctionReturn|Tunnel/.test(node.class)) return 'entry';
  if (node.pins.some((p) => p.type.category === 'exec')) return /Call|VariableSet/.test(node.class) ? 'call' : 'flow';
  return 'pure';
}

function drawPin(g: SVGGElement, box: NodeBox, p: PinBox) {
  const { x, y, pin } = p;
  const { category } = pin.type;
  if (category === 'tree') {
    g.append(svg('rect', { class: 'pin t-tree linked', x: x - 24, y: y - 3, width: 48, height: 6, rx: 3 }));
    return;
  }
  const out = pin.output;
  const corner = out && y < box.y + box.header;
  if (p.diff.state !== 'same' && !corner) {
    const width = (category === 'part' ? box.width : Math.min(Math.max(box.width / 2, contentWidth(p) + 28), box.width)) - 1;
    g.append(svg('rect', { class: `pin-mark ${p.diff.state} ${byClass(p.diff.who)}`, x: out ? box.x + box.width - width - 1 : box.x + 1, y: y - p.height / 2 + 1, width, height: p.height - 2, rx: 3 }));
  }
  const linked = pin.links?.length ? 'linked' : '';
  const classes = `pin ${categoryClass(category)} ${linked}`;
  if (category === 'part') g.append(svg('rect', { class: `${classes} ${pin.type.subCategory ?? ''}`, x: x - 3, y: y - p.height / 2 + 5, width: 4, height: p.height - 10, rx: 2 }));
  else if (category === 'exec') g.append(svg('path', { class: classes, d: `M${x - 5} ${y - 5}h5l5 5l-5 5h-5Z` }));
  else if (corner) g.append(svg('rect', { class: classes, x: x - 4, y: y - 4, width: 8, height: 8, rx: 1 }));
  else if (pin.type.container) g.append(svg('rect', { class: classes, x: x - 5, y: y - 5, width: 10, height: 10, rx: 2 }));
  else g.append(svg('circle', { class: classes, cx: x, cy: y, r: 5 }));

  // From the pin: the name, then the value.
  const direction = out ? -1 : 1;
  const under = p.value?.under;
  if (p.label) g.append(svg('text', { class: `label ${out ? 'out' : 'in'}`, x: x + 12 * direction, y: under ? y - p.height / 2 + UNDER : y + 4 }, p.label));
  if (p.value) {
    const start = x + (12 + (p.label && !under ? labelWidth(p) + 8 : 0)) * direction;
    g.append(drawValue(p.value, out ? start - p.value.width : start, under ? y + p.height / 2 - p.value.height / 2 - 2 : y));
  }
}

function drawValue({ parts, full }: ValueBox, left: number, middle: number): SVGGElement {
  const g = svg('g', { class: 'value' }, svg('title', {}, full));
  for (const part of parts) {
    const { width, height } = part;
    const [x, y] = [left + part.x, middle + part.y];
    if (part.kind === 'switch') {
      g.append(svg('rect', { class: `switch ${part.on ? 'on' : ''}`, x, y, width, height, rx: 6 }), svg('circle', { class: 'thumb', cx: part.on ? x + width - 6 : x + 6, cy: y + 6, r: 4 }));
    } else if (part.kind === 'color') {
      g.append(svg('rect', { class: 'color', x, y, width: 14, height, rx: 2, fill: part.color }));
      if (part.text) g.append(svg('text', { x: x + 19, y: y + 11 }, part.text));
    } else {
      if (!/^[→◀▶]$/.test(part.lines[0]!)) g.append(svg('rect', { class: 'field', x, y: y + 0.5, width, height: height - 1, rx: 3 }));
      part.lines.forEach((line, i) => g.append(svg('text', { x: x + VALUE_PAD, y: y + 13 + i * VALUE_LINE }, line)));
    }
  }
  return g;
}

function drawLink(link: LinkDiff, nodes: Map<string, DrawnNode>): DrawnLink | undefined {
  const states = [nodes.get(link.from.node)?.box, nodes.get(link.to.node)?.box] as const;
  if (states[0] && states[1] && [states[0], states[1]].every((b) => b.shape === 'state' || b.shape === 'transition')) return drawArrow(link, states[0], states[1]);
  const from = endOf(link.from, nodes);
  const to = endOf(link.to, nodes);
  if (!from || !to) return undefined;
  if (link.from.pin.type.category === 'tree') {
    const reach = 20 + Math.abs(to.y - from.y) * 0.4;
    return {
      box: { x: Math.min(from.x, to.x) - 1, y: Math.min(from.y, to.y - reach), width: Math.abs(to.x - from.x) + 2, height: Math.abs(to.y - from.y) + 2 * reach },
      element: svg('path', { class: `link ${link.state} t-tree ${byClass(link.who)}`, d: `M${from.x} ${from.y}C${from.x} ${from.y + reach} ${to.x} ${to.y - reach} ${to.x} ${to.y}` }),
    };
  }
  // Like the editor: links that go backwards make a wider turn.
  const back = to.x < from.x;
  const reach = Math.min(back ? 220 : 400, 24 + Math.abs(to.x - from.x) * 0.5 + (back ? Math.abs(to.y - from.y) * 0.3 : 0));
  const d = `M${from.x} ${from.y}C${from.x + reach} ${from.y} ${to.x - reach} ${to.y} ${to.x} ${to.y}`;
  const left = Math.min(from.x, to.x - reach);
  const top = Math.min(from.y, to.y);
  return {
    box: { x: left, y: top, width: Math.max(to.x, from.x + reach) - left, height: Math.abs(to.y - from.y) + 1 },
    element: svg('path', { class: `link ${link.state} ${categoryClass(link.from.pin.type.category)} ${byClass(link.who)}`, d }),
  };
}

/** Between two states: a straight line. The arrow is where it enters the next state. */
function drawArrow(link: LinkDiff, a: NodeBox, b: NodeBox): DrawnLink {
  const [from, to] = [edge(a, center(b)), edge(b, center(a))];
  let d = `M${from.x} ${from.y}L${to.x} ${to.y}`;
  if (b.shape === 'state') {
    const angle = Math.atan2(to.y - from.y, to.x - from.x);
    const side = (turn: number) => `${to.x - 10 * Math.cos(angle + turn)} ${to.y - 10 * Math.sin(angle + turn)}`;
    d += `M${side(0.5)}L${to.x} ${to.y}L${side(-0.5)}`;
  }
  return {
    box: { x: Math.min(from.x, to.x) - 8, y: Math.min(from.y, to.y) - 8, width: Math.abs(to.x - from.x) + 16, height: Math.abs(to.y - from.y) + 16 },
    element: svg('path', { class: `link ${link.state} t-exec ${byClass(link.who)}`, d }),
  };
}

/** Where a line from the middle of a box to another point leaves the box. */
function edge(box: NodeBox, to: { x: number; y: number }): { x: number; y: number } {
  const from = center(box);
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const part = box.shape === 'transition'
    ? box.width / 2 / (Math.hypot(dx, dy) || 1)
    : Math.min(box.width / 2 / (Math.abs(dx) || 1e-6), box.height / 2 / (Math.abs(dy) || 1e-6));
  return { x: from.x + dx * Math.min(part, 1), y: from.y + dy * Math.min(part, 1) };
}

function endOf(end: LinkEnd, nodes: Map<string, DrawnNode>): { x: number; y: number } | undefined {
  const box = nodes.get(end.node)?.box;
  if (!box) return undefined;
  const pin = box.pins.find((p) => p.diff.before === end.pin || p.diff.after === end.pin);
  if (!pin) return undefined;
  if (box.shape === 'knot' || end.pin.type.category === 'tree') return pin;
  return { x: pin.x + (end.pin.output ? 5 : -5), y: pin.y };
}

