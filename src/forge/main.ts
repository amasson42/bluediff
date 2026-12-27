// Runs in every page of the forge, so it stays small and never throws. The viewer loads on the first click.

import type { Adapter, ChangedFile } from './adapter';
import { gitea } from './gitea';

const done = new WeakSet<HTMLElement>();

function addButtons(adapter: Adapter) {
  for (const file of adapter.files()) {
    if (done.has(file.box)) continue;
    done.add(file.box);
    addButton(adapter, file);
  }
}

function addButton(adapter: Adapter, file: ChangedFile) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ui basic tiny button bluediff-button';
  button.textContent = 'Graph';
  button.setAttribute('aria-expanded', 'false');
  file.actions.prepend(button);

  let holder: HTMLElement | undefined;
  const others = () => [...file.body.children].filter((e): e is HTMLElement => e instanceof HTMLElement && e !== holder);
  const show = (graph: boolean) => {
    // `hidden` is not enough: the forge's styles set `display` on some of these elements.
    for (const element of others()) element.style.display = graph ? 'none' : '';
    if (holder) holder.style.display = graph ? '' : 'none';
    button.textContent = graph ? 'Hide graph' : 'Graph';
    button.setAttribute('aria-expanded', String(graph));
  };

  button.addEventListener('click', async () => {
    if (button.getAttribute('aria-expanded') === 'true') return show(false);
    if (holder) return show(true);
    holder = document.createElement('div');
    holder.className = 'bluediff-holder';
    file.body.append(holder);
    show(true);
    const message = (text: string) => {
      const line = document.createElement('p');
      line.setAttribute('role', 'status');
      line.style.cssText = 'margin: 0; padding: 12px;';
      line.textContent = text;
      holder!.replaceChildren(line);
    };
    message('Loading the graph…');
    try {
      const { open } = await import('./open');
      holder.replaceChildren(await open(adapter, file));
    } catch (e) {
      message(e instanceof Error && e.message ? e.message : 'This file could not be shown.');
      // Show the forge's own text again, and let the user try once more.
      const failed = holder;
      holder = undefined;
      show(false);
      failed.style.display = '';
      button.addEventListener('click', () => failed.remove(), { once: true, capture: true });
    }
  });
}

function start() {
  const adapter = gitea();
  if (!adapter) return;
  addButtons(adapter);
  // Large pages load some files later.
  let waiting = false;
  new MutationObserver(() => {
    if (waiting) return;
    waiting = true;
    setTimeout(() => {
      waiting = false;
      addButtons(adapter);
    }, 100);
  }).observe(document.body, { childList: true, subtree: true });
}

try {
  start();
} catch (e) {
  console.error('Bluediff could not start:', e);
}
