// Zoom and pan for one, two or three drawings that share the same view. Read-only: there is nothing to edit.

import { drawGraph, svg, type Drawing } from './draw';
import type { GraphDiff } from '../diff/diff';
import type { Box, Side } from './layout';

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 2;
/** Below this zoom, text is too small to read and only costs time. */
const TEXT_ZOOM = 0.3;

interface Pane {
  element: SVGSVGElement;
  layer: SVGGElement;
  drawing?: Drawing;
}

export class Canvas {
  readonly element = document.createElement('div');
  private panes: Pane[] = [];
  private view = { x: 0, y: 0, zoom: 1 };
  private frame = 0;
  private selected?: string;
  private fitted = false;
  private firstChange?: string;

  /** The last click, for a double click: what the first one opens can move the node away before the second. */
  clicked?: { node?: string; time: number };

  constructor(private onSelect: (node: string | undefined) => void) {
    this.element.className = 'canvas';
    // A drag that leaves the graph would select what is around it, in Safari even when the graph itself cannot be selected.
    // This also stops the browser from giving the focus, which the wheel and the keys need.
    this.element.addEventListener('mousedown', (e) => {
      e.preventDefault();
      (e.target as Element).closest<SVGSVGElement>('.pane > svg')?.focus({ preventScroll: true });
    });
    new ResizeObserver(() => (this.fitted ? this.update() : this.start())).observe(this.element);
  }

  /** `own` is what a side shows in place of `graph`, with the same IDs. */
  show(graph: GraphDiff, sides: { side: Side; title: string; missing?: string; own?: GraphDiff }[], firstChange?: string) {
    this.firstChange = firstChange;
    this.panes = sides.map(({ side, title, missing, own = graph }) => {
      const layer = svg('g');
      const element = svg('svg', { tabindex: 0, role: 'group', 'aria-label': title || graph.name }, layer);
      const pane: Pane = { element, layer };
      if (!missing) {
        pane.drawing = drawGraph(own, side);
        layer.append(pane.drawing.root);
      }
      this.listen(pane);
      return pane;
    });
    this.element.replaceChildren(
      ...sides.map(({ title, missing }, i) => {
        const holder = document.createElement('div');
        holder.className = 'pane';
        holder.append(this.panes[i]!.element);
        for (const [name, text] of [['pane-title', title], ['missing', missing]] as const) {
          if (!text) continue;
          const label = document.createElement('p');
          label.className = name;
          label.textContent = text;
          holder.append(label);
        }
        return holder;
      }),
    );
    this.select(undefined);
    this.start();
  }

  /** Shows the whole graph if it can be read, or else its first change. */
  private start() {
    this.fit();
    // A node can be chosen before the graph has its place in the page.
    if (this.fitted && this.selected) this.center(this.selected, 0.8);
    else if (this.fitted && this.firstChange && this.view.zoom < 0.6) this.center(this.firstChange, 0.8);
  }

  /** Shows the whole graph. */
  fit() {
    const all = this.panes.flatMap((p) => p.drawing?.bounds ?? []);
    const { width, height } = this.size();
    this.fitted = width > 0 && all.length > 0;
    if (!this.fitted) return;
    const left = Math.min(...all.map((b) => b.x));
    const top = Math.min(...all.map((b) => b.y));
    const w = Math.max(...all.map((b) => b.x + b.width)) - left;
    const h = Math.max(...all.map((b) => b.y + b.height)) - top;
    const zoom = clamp(Math.min((width - 48) / w, (height - 80) / h, 1));
    this.view = { zoom, x: (width - w * zoom) / 2 - left * zoom, y: (height + 24 - h * zoom) / 2 - top * zoom };
    this.update();
  }

  /** Zooms around a point: by default the selected node when it is in view, or else the middle. */
  zoomBy(factor: number, at = this.middle()) {
    const { view } = this;
    const zoom = clamp(view.zoom * factor);
    const k = zoom / view.zoom;
    this.view = { zoom, x: at.x - (at.x - view.x) * k, y: at.y - (at.y - view.y) * k };
    this.update();
  }

  /** Selects a node, and brings it to the middle when `move` is true. */
  select(id: string | undefined, move = false) {
    this.selected = id;
    for (const { drawing } of this.panes) {
      for (const [key, node] of drawing?.nodes ?? []) node.element.classList.toggle('selected', key === id);
    }
    if (id && move) this.center(id, Math.max(this.view.zoom, 0.8));
  }

  private boxOf(id: string | undefined): Box | undefined {
    return id === undefined ? undefined : this.panes.map((p) => p.drawing?.nodes.get(id)?.box).filter((b) => !!b).at(-1);
  }

  private middle(): { x: number; y: number } {
    const { width, height } = this.size();
    const box = this.boxOf(this.selected);
    if (box) {
      const x = (box.x + box.width / 2) * this.view.zoom + this.view.x;
      const y = (box.y + box.height / 2) * this.view.zoom + this.view.y;
      if (x > 0 && y > 0 && x < width && y < height) return { x, y };
    }
    return { x: width / 2, y: height / 2 };
  }

  private center(id: string, zoom: number) {
    const target = this.boxOf(id);
    if (target) {
      const { width, height } = this.size();
      // Of a node that is wider than its pane, the left side: its title is there.
      const shown = Math.min(target.width, width / zoom - 40);
      this.view = { zoom, x: width / 2 - (target.x + shown / 2) * zoom, y: height / 2 - (target.y + Math.min(target.height, height) / 2) * zoom };
      this.update();
    }
  }

  private size() {
    const pane = this.panes[0]?.element;
    return { width: pane?.clientWidth ?? 0, height: pane?.clientHeight ?? 0 };
  }

  private update() {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      const { x, y, zoom } = this.view;
      const { width, height } = this.size();
      const seen: Box = { x: -x / zoom - 20, y: -y / zoom - 20, width: width / zoom + 40, height: height / zoom + 40 };
      for (const { element, layer, drawing } of this.panes) {
        layer.setAttribute('transform', `translate(${x} ${y}) scale(${zoom})`);
        element.classList.toggle('far', zoom < TEXT_ZOOM);
        // What is outside of the view is not drawn: this keeps large graphs fast.
        for (const { box, element: node } of drawing?.nodes.values() ?? []) toggle(node, overlaps(box, seen));
        for (const { box, element: link } of drawing?.links ?? []) toggle(link, overlaps(box, seen));
      }
    });
  }

  private listen({ element }: Pane) {
    // The wheel scrolls the page until the graph is clicked, so that a page with many graphs can still be read.
    element.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey && (element.getRootNode() as Document | ShadowRoot).activeElement !== element) return;
      e.preventDefault();
      const area = element.getBoundingClientRect();
      const lines = e.deltaMode === 1 ? 20 : 1;
      this.zoomBy(Math.exp(-Math.max(-120, Math.min(120, e.deltaY * lines)) * 0.002), { x: e.clientX - area.left, y: e.clientY - area.top });
    }, { passive: false });

    let start: { x: number; y: number; view: Canvas['view']; id: number; node?: string } | undefined;
    let dragged = false;
    element.addEventListener('pointerdown', (e) => {
      if (e.button > 2 || (start && start.id !== e.pointerId)) return;
      const node = (e.target as Element).closest<SVGGElement>('[data-node]')?.dataset.node;
      start = { x: e.clientX, y: e.clientY, view: this.view, id: e.pointerId, node };
      dragged = false;
    });
    element.addEventListener('pointermove', (e) => {
      if (!start || e.pointerId !== start.id) return;
      // The button was released outside of the window, and the browser did not say it.
      if (!e.buttons) return void (start = undefined);
      const [dx, dy] = [e.clientX - start.x, e.clientY - start.y];
      if (!dragged && Math.hypot(dx, dy) < 4) return;
      if (!dragged) element.setPointerCapture(e.pointerId);
      dragged = true;
      this.view = { ...start.view, x: start.view.x + dx, y: start.view.y + dy };
      this.update();
    });
    const end = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      if (!dragged && e.type === 'pointerup' && e.button === 0) {
        this.select(start.node === this.selected ? undefined : start.node);
        this.clicked = { node: start.node, time: e.timeStamp };
        this.onSelect(this.selected);
      }
      start = undefined;
    };
    element.addEventListener('pointerup', end);
    element.addEventListener('pointercancel', end);
    // A drag with the right button moves the view, like in the editor.
    element.addEventListener('contextmenu', (e) => dragged && e.preventDefault());

    element.addEventListener('keydown', (e) => {
      const step = 60;
      const moves: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
      const move = moves[e.key];
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (move) (this.view = { ...this.view, x: this.view.x + move[0], y: this.view.y + move[1] }), this.update();
      else if (e.key === '+' || e.key === '=') this.zoomBy(1.25);
      else if (e.key === '-') this.zoomBy(0.8);
      else if (e.key === '0') this.fit();
      else return;
      e.preventDefault();
    });
  }
}

const clamp = (zoom: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));

const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

function toggle(element: SVGElement, visible: boolean) {
  const value = visible ? '' : 'none';
  if (element.style.display !== value) element.style.display = value;
}
