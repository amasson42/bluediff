// A report to send when a private Blueprint is not shown correctly. It holds numbers, engine names and
// error codes. Nothing that comes from the project: no file, graph, node, variable or class name of its own.

import type { Model } from '../model';
import { ReadError } from '../parser/read';

export interface ReadResult {
  size: number;
  milliseconds: number;
  model?: Model;
  error?: unknown;
}

/** Unreal's own editor modules. A node class from anywhere else could carry a project's name. */
const ENGINE = /^\/Script\/(BlueprintGraph|UnrealEd|AnimGraph|UMGEditor|Engine|KismetCompiler|InputBlueprintNodes|GameplayTagsEditor|GameplayAbilitiesEditor|GameplayTasksEditor|AIGraph|NiagaraEditor)\.(\w+)$/;
const CATEGORIES = new Set(['exec', 'bool', 'byte', 'int', 'int64', 'real', 'float', 'double', 'name', 'string', 'text', 'struct', 'object', 'class', 'softobject', 'softclass', 'interface', 'delegate', 'mcdelegate', 'wildcard', 'enum', 'fieldpath', 'none']);

export function report(files: [string, ReadResult | undefined][]): string {
  const lines = ['Bluediff report', `Browser: ${navigator.userAgent}`];
  for (const [slot, file] of files) {
    if (!file) continue;
    lines.push('', `${slot}: ${Math.ceil(file.size / 1024)} KB, ${Math.round(file.milliseconds)} ms`);
    if (!file.model) {
      lines.push(`Error: ${file.error instanceof ReadError ? file.error.code : 'unknown'}`);
      continue;
    }
    const { model } = file;
    const nodes = model.graphs.flatMap((g) => g.nodes);
    const pins = nodes.flatMap((n) => n.pins);
    const links = pins.reduce((n, p) => n + (p.links?.length ?? 0), 0) / 2;
    lines.push(
      `Engine: ${/^\d+\.\d+\.\d+$/.test(model.engine) ? model.engine : 'unknown'}${model.newerThanSupported ? ' (newer than supported)' : ''}`,
      `Graphs: ${model.graphs.length} (${count(model.graphs.map((g) => g.kind))})`,
      `Nodes: ${nodes.length}, pins: ${pins.length}, links: ${links}, warnings: ${model.warnings.length}`,
      `Variables: ${model.blueprint?.variables.length ?? 0}, components: ${model.blueprint?.components.length ?? 0}, class defaults: ${model.blueprint?.defaults.length ?? 0}, widgets: ${model.widgets?.length ?? 0}, table rows: ${model.tables?.reduce((n, t) => n + t.rows.length, 0) ?? 0}`,
      `Node classes: ${count(nodes.map((n) => ENGINE.exec(n.classPath)?.[2] ?? 'other'))}`,
      `Pin types: ${count(pins.map((p) => p.type.category.toLowerCase()).map((c) => (CATEGORIES.has(c) ? c : 'other')))}`,
    );
  }
  return lines.join('\n');
}

function count(names: string[]): string {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name} ${n}`).join(', ') || 'none';
}
