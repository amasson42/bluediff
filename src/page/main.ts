import { ReadError, readBlueprint } from '../parser/read';
import { content } from './content';
import { el } from './dom';
import './style.css';

const input = document.querySelector<HTMLInputElement>('#files')!;
const results = document.querySelector<HTMLElement>('#results')!;
let run = 0;

async function show(files: File[]) {
  if (!files.length) return;
  const current = ++run;
  results.replaceChildren();
  await Promise.all(
    files.map(async (file, i) => {
      const status = el('p', { className: 'status' }, 'Reading…');
      const block = el('section', { className: 'file' }, el('h2', {}, file.name), status);
      results.append(block);
      try {
        const model = await readBlueprint(file);
        if (current === run) status.replaceWith(...content(model, `f${i}`));
      } catch (e) {
        status.className = 'error';
        status.dataset.code = e instanceof ReadError ? e.code : 'unknown';
        status.textContent = e instanceof ReadError ? e.message : `This file could not be shown (${String(e)}).`;
      }
    }),
  );
}

input.addEventListener('change', () => show([...(input.files ?? [])]));
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  void show([...(e.dataTransfer?.files ?? [])]);
});
