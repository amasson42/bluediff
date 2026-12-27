// Adds the "Graph" buttons to a page. Runs in every page of the forge, so it stays small and never throws.

import type { Adapter, ChangedFile } from './adapter';

export const VIEWER_HEIGHT = 'min(720px, 85vh)';

/** Downloads, reads and draws one file, then adds the result to `place`. */
export type Open = (adapter: Adapter, file: ChangedFile, place: HTMLElement) => Promise<void>;

/** The files that have a button. Some pages use the same box again for another file, or draw a part of it again. */
const shown = new Map<HTMLElement, { file: ChangedFile; button: HTMLElement; remove: () => void }>();

function addButtons(adapter: Adapter, open: Open) {
  const files = new Map(adapter.files().map((file) => [file.box, file]));
  for (const [box, { file, button, remove }] of shown) {
    const now = files.get(box);
    if (now?.newPath === file.newPath && now.oldPath === file.oldPath && now.body === file.body && now.actions.contains(button)) files.delete(box);
    else {
      remove();
      shown.delete(box);
    }
  }
  for (const file of files.values()) shown.set(file.box, { file, ...addButton(adapter, file, open) });
}

function addButton(adapter: Adapter, file: ChangedFile, open: Open) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `${adapter.buttonClass} bluediff-button`;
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

  const remove = () => {
    show(false);
    button.remove();
    holder?.remove();
    file.body.querySelector('.bluediff-holder')?.remove();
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
      return line;
    };
    const waiting = message('Loading the graph…');
    try {
      await open(adapter, file, holder);
      waiting.remove();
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
  return { button, remove };
}

/** Does nothing when the page is not one of a known forge, or when Bluediff already runs in it. */
export function start(adapter: Adapter | undefined, open: Open) {
  const page = document.documentElement;
  if (!adapter || page.dataset.bluediff) return;
  page.dataset.bluediff = 'on';
  addButtons(adapter, open);
  // Large pages load some files later.
  let waiting = false;
  new MutationObserver(() => {
    if (waiting) return;
    waiting = true;
    setTimeout(() => {
      waiting = false;
      addButtons(adapter, open);
    }, 100);
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-path'] });
}
