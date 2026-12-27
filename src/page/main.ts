import { diffModels } from '../diff/diff';
import { ReadError, readBlueprint } from '../parser/read';
import { el } from '../viewer/dom';
import { createViewer } from '../viewer/viewer';
import { report, type ReadResult } from './report';
import './style.css';

type Slot = 'before' | 'after';
type Loaded = { file: File; result?: ReadResult };

const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const loaded: Partial<Record<Slot, Loaded>> = {};
const slots: Slot[] = ['before', 'after'];

async function load(slot: Slot, file: File) {
  const entry: Loaded = { file };
  loaded[slot] = entry;
  show();
  const start = performance.now();
  const result: ReadResult = { size: file.size, milliseconds: 0 };
  try {
    result.model = await readBlueprint(file);
  } catch (error) {
    result.error = error;
  }
  result.milliseconds = performance.now() - start;
  entry.result = result;
  show();
}

function show() {
  const results = find('results');
  for (const slot of slots) find(`${slot}-name`).textContent = loaded[slot]?.file.name ?? 'No file';
  find('swap').hidden = find('clear').hidden = !slots.some((s) => loaded[s]);
  find('report').hidden = true;

  const entries = slots.flatMap((s) => loaded[s] ?? []);
  if (!entries.length) return results.replaceChildren();
  if (entries.some((e) => !e.result)) return results.replaceChildren(el('p', { className: 'status' }, 'Reading…'));

  find<HTMLTextAreaElement>('report-text').value = report([['Before', loaded.before?.result], ['After', loaded.after?.result]]);
  find('report').hidden = false;
  const errors = entries.filter((e) => !e.result!.model);
  if (errors.length) {
    return results.replaceChildren(...errors.map(({ file, result }) => {
      const e = result!.error;
      const line = el('p', { className: 'error' }, `${file.name}: ${e instanceof ReadError ? e.message : `this file could not be shown (${String(e)}).`}`);
      line.dataset.code = e instanceof ReadError ? e.code : 'unknown';
      return line;
    }));
  }
  const diff = diffModels(loaded.before?.result?.model, loaded.after?.result?.model);
  const { blueprint } = (diff.after ?? diff.before)!;
  const engines = [...new Set([diff.before?.engine, diff.after?.engine].filter((e) => e !== undefined).map((e) => e || 'unknown version'))];
  results.replaceChildren(
    el('p', { className: 'summary' }, `${blueprint.name} · ${blueprint.class} · Unreal Engine ${engines.join(' → ')}`),
    createViewer(diff),
  );
}

function choose(files: File[], slot?: Slot) {
  const [first, second] = files;
  if (first && second) {
    void load('before', first);
    void load('after', second);
  } else if (first) {
    void load(slot ?? (loaded.before && !loaded.after ? 'after' : 'before'), first);
  }
}

for (const slot of slots) {
  const input = find<HTMLInputElement>(slot);
  input.addEventListener('change', () => {
    choose([...(input.files ?? [])], slot);
    // The same file can then be chosen again after a change on disk.
    input.value = '';
  });
}
find('swap').addEventListener('click', () => {
  [loaded.before, loaded.after] = [loaded.after, loaded.before];
  show();
});
find('clear').addEventListener('click', () => {
  delete loaded.before;
  delete loaded.after;
  show();
});
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  const slot = (e.target as Element).closest<HTMLElement>('[data-slot]')?.dataset.slot as Slot | undefined;
  choose([...(e.dataTransfer?.files ?? [])], slot);
});
