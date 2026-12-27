// Lists everything the parser found in a Blueprint, as text.

import type { Entry, Graph, Model } from '../model';
import { el } from './dom';

export function content(model: Model, idPrefix: string): HTMLElement[] {
  const { blueprint, graphs } = model;
  const nodes = graphs.reduce((n, g) => n + g.nodes.length, 0);
  const engine = model.engine ? `Unreal Engine ${model.engine}` : 'Unknown engine version';
  const out: HTMLElement[] = [
    el('p', { className: 'summary' }, `${blueprint.class} · parent ${blueprint.parent || 'unknown'} · ${engine} · ${count(graphs.length, 'graph')} · ${count(nodes, 'node')}`),
  ];
  const warnings = [...model.warnings];
  if (model.newerThanSupported) warnings.unshift('This file was saved by a newer engine than Bluediff knows. Some parts may be missing.');
  if (warnings.length) out.push(el('ul', { className: 'warnings' }, ...warnings.map((w) => el('li', {}, w))));

  out.push(...graphs.map((g, i) => graph(g, graphs, `${idPrefix}-g${i}`)));

  const variables = blueprint.variables.map((v) => [v.name, v.type, v.default]);
  if (variables.length) out.push(section(`Variables (${variables.length})`, table(['Name', 'Type', 'Default'], variables)));
  const components = blueprint.components.map((c) => [c.name, c.class, c.parent, entries(c.properties)]);
  if (components.length) out.push(section(`Components (${components.length})`, table(['Name', 'Class', 'Attached to', 'Settings'], components)));
  const defaults = blueprint.defaults.map((d) => [d.name, d.value]);
  if (defaults.length) out.push(section(`Class defaults (${defaults.length})`, table(['Name', 'Value'], defaults)));
  return out;
}

function graph(g: Graph, all: Graph[], id: string): HTMLElement {
  // Our own IDs: the ones in the file could be anything.
  const pinIds = new Map<string, string>();
  const key = (node: string, pin: string) => `${node}\n${pin}`;
  g.nodes.forEach((n, i) => n.pins.forEach((p, j) => pinIds.set(key(n.name, p.id), `${id}-n${i}-p${j}`)));
  const byName = new Map(g.nodes.map((n) => [n.name, n]));

  const nodes = g.nodes.map((n) => {
    const pins = n.pins.map((p) => {
      const links = (p.links ?? []).map((l) => {
        const other = byName.get(l.node);
        const pin = other?.pins.find((x) => x.id === l.pin);
        const target = pinIds.get(key(l.node, l.pin));
        if (!other || !pin || !target) return el('span', { className: 'broken' }, `missing: ${l.node}`);
        return el('a', { href: `#${target}` }, `${other.title} · ${pin.label || pin.name}`);
      });
      const cells = [
        el('td', {}, p.output ? 'out' : 'in'),
        el('td', {}, p.label || p.name),
        el('td', {}, p.type.display),
        el('td', {}, p.default ?? ''),
        el('td', { className: 'links' }, ...links),
      ];
      return el('tr', { id: pinIds.get(key(n.name, p.id)) ?? '', className: p.hidden ? 'pin hidden-pin' : 'pin' }, ...cells);
    });
    const size = n.width && n.height ? `, ${n.width} × ${n.height}` : '';
    const facts = [n.class, `at ${n.x}, ${n.y}${size}`, n.enabledState ?? ''].filter(Boolean).join(' · ');
    const parts: HTMLElement[] = [el('h3', {}, n.title), el('p', {}, facts)];
    if (n.subtitle) parts.push(el('p', {}, n.subtitle));
    if (n.comment && n.comment !== n.title) parts.push(el('p', { className: 'comment' }, n.comment));
    if (pins.length) parts.push(el('table', {}, head(['', 'Pin', 'Type', 'Default', 'Linked to']), el('tbody', {}, ...pins)));
    if (n.properties.length) parts.push(el('p', { className: 'settings' }, entries(n.properties)));
    return el('article', { className: 'node' }, ...parts);
  });

  const owner = g.owner && all.flatMap((x) => x.nodes).find((n) => n.id === g.owner);
  const inside = owner ? `, inside ${owner.title}` : '';
  const block = section(`${g.name} (${g.kind}${inside}, ${count(g.nodes.length, 'node')})`, ...nodes);
  block.classList.add('graph');
  return block;
}

function section(title: string, ...children: HTMLElement[]): HTMLElement {
  return el('details', {}, el('summary', {}, title), ...children);
}

function table(titles: string[], rows: string[][]): HTMLElement {
  return el('table', {}, head(titles), el('tbody', {}, ...rows.map((r) => el('tr', {}, ...r.map((c) => el('td', {}, c))))));
}

function head(titles: string[]): HTMLElement {
  return el('thead', {}, el('tr', {}, ...titles.map((t) => el('th', {}, t))));
}

function entries(list: Entry[]): string {
  return list.map((e) => `${e.name} = ${e.value}`).join('\n');
}

function count(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}
