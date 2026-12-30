import { diffModels } from '../diff/diff';
import { mergeModels } from '../diff/merge';
import { ReadError, readBlueprint } from '../parser/read';
import { el } from '../viewer/dom';
import { createMergeViewer } from '../viewer/merge-viewer';
import { createViewer } from '../viewer/viewer';
import { report, type ReadResult } from './report';
import './style.css';

type Slot = 'before' | 'after' | 'other';
type Loaded = { file: File; result?: ReadResult };

const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const loaded: Partial<Record<Slot, Loaded>> = {};
const slots: Slot[] = ['before', 'after', 'other'];
const two: Record<Slot, string> = { before: 'Before', after: 'After', other: 'Other side of a conflict' };
/** With three files, the first one is what the two others come from. */
const three: Record<Slot, string> = { before: 'Common ancestor', after: 'Ours', other: 'Theirs' };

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
  const roles = loaded.other ? three : two;
  for (const slot of slots) (find(`${slot}-name`).textContent = loaded[slot]?.file.name ?? 'No file'), (find(`${slot}-role`).textContent = roles[slot]);
  find('swap').hidden = find('clear').hidden = !slots.some((s) => loaded[s]);
  find('swap').textContent = loaded.other ? 'Change the order' : 'Swap before and after';
  find('report').hidden = true;

  const entries = slots.flatMap((s) => loaded[s] ?? []);
  if (!entries.length) return results.replaceChildren();
  if (entries.some((e) => !e.result)) return results.replaceChildren(el('p', { className: 'status' }, 'Reading…'));

  find<HTMLTextAreaElement>('report-text').value = report(slots.map((s) => [roles[s], loaded[s]?.result]));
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
  const [before, after, other] = slots.map((s) => loaded[s]?.result?.model);
  if (other && !after) return results.replaceChildren(el('p', { className: 'status' }, 'Choose the file of the other side too.'));
  const model = (after ?? before)!;
  const engines = [...new Set([before, after, other].flatMap((m) => (m ? [m.engine || 'unknown version'] : [])))];
  results.replaceChildren(
    el('p', { className: 'summary' }, `${model.name} · ${model.class} · Unreal Engine ${engines.join(' → ')}`),
    other && after ? createMergeViewer(mergeModels(before, after, other, { ours: three.after, theirs: three.other })) : createViewer(diffModels(before, after)),
  );
}

function choose(files: File[], slot?: Slot) {
  const [first, second, third] = files;
  if (first && second && third) {
    // Git's own names for the three: FILE_BASE_123, FILE_LOCAL_123, FILE_REMOTE_123.
    const left = [first, second, third];
    const take = (word: string) => {
      const found = left.filter((f) => new RegExp(`(^|[._-])${word}([._-]|$)`, 'i').test(f.name));
      return left.splice(found.length === 1 ? left.indexOf(found[0]!) : 0, 1)[0]!;
    };
    void load('before', take('base'));
    void load('after', take('local'));
    void load('other', left[0]!);
  } else if (first && second) {
    delete loaded.other;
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
  if (loaded.other) [loaded.before, loaded.after, loaded.other] = [loaded.after, loaded.other, loaded.before];
  else [loaded.before, loaded.after] = [loaded.after, loaded.before];
  show();
});
find('clear').addEventListener('click', () => {
  for (const slot of slots) delete loaded[slot];
  show();
});
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  const slot = (e.target as Element).closest<HTMLElement>('[data-slot]')?.dataset.slot as Slot | undefined;
  choose([...(e.dataTransfer?.files ?? [])], slot);
});
