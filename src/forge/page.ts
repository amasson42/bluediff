// Adds the "Graph" and "Conflict" buttons to a page. Runs in every page of the forge, so it stays small and never throws.

import type { Adapter, ChangedFile, Conflict, Versions } from './adapter';

export const VIEWER_HEIGHT = 'min(720px, 85vh)';

/** Downloads what `get` gives, reads it and draws it, then adds the result to `place`. */
export type Open = (get: () => Promise<Versions | Conflict>, place: HTMLElement) => Promise<void>;

/** The files that have a button. Some pages use the same box again for another file, or draw a part of it again. */
const shown = new Map<HTMLElement, { file: ChangedFile; buttons: HTMLElement[]; remove: () => void }>();
/** The paths in conflict. The forge is asked once, when the page has a file that could be one of them. */
let conflicts: Promise<Set<string>> | undefined;

function addButtons(adapter: Adapter, open: Open) {
  const files = new Map(adapter.files().map((file) => [file.box, file]));
  for (const [box, { file, buttons, remove }] of shown) {
    const now = files.get(box);
    if (now?.newPath === file.newPath && now.oldPath === file.oldPath && now.body === file.body && buttons.every((b) => now.actions.contains(b))) files.delete(box);
    else {
      remove();
      shown.delete(box);
    }
  }
  if (files.size) conflicts ??= adapter.conflicts?.().catch(() => new Set<string>());
  for (const file of files.values()) shown.set(file.box, { file, ...addFile(adapter, file, open) });
}

function addFile(adapter: Adapter, file: ChangedFile, open: Open) {
  const views: { button: HTMLElement; show: (graph: boolean) => void; holder?: HTMLElement }[] = [];
  const buttons: HTMLElement[] = [];
  const holders = () => views.map((v) => v.holder);
  let removed = false;
  /** The body's own `display`, while a graph keeps it open. */
  let folded: string | undefined;
  /** The forge folds some files, such as those only moved or already viewed, and does not always give a way to unfold them. */
  const keepOpen = (open: boolean) => {
    if (open && getComputedStyle(file.body).display === 'none') {
      folded = file.body.style.display;
      file.body.style.display = 'block';
    } else if (!open && folded !== undefined) {
      file.body.style.display = folded;
      folded = undefined;
    }
  };

  const addView = (text: string, title: string, get: () => Promise<Versions | Conflict>) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `${adapter.buttonClass} bluediff-button`;
    button.textContent = text;
    button.title = title;
    button.setAttribute('aria-expanded', 'false');
    file.actions.prepend(button);
    buttons.push(button);

    const view: (typeof views)[number] = {
      button,
      show(graph) {
        if (graph) for (const other of views) if (other !== view && other.button.getAttribute('aria-expanded') === 'true') other.show(false);
        // `hidden` is not enough: the forge's styles set `display` on some of these elements.
        for (const element of file.body.children) if (element instanceof HTMLElement && !holders().includes(element)) element.style.display = graph ? 'none' : '';
        if (view.holder) view.holder.style.display = graph ? '' : 'none';
        keepOpen(graph);
        button.textContent = graph ? `Hide ${text.toLowerCase()}` : text;
        button.setAttribute('aria-expanded', String(graph));
      },
    };
    views.push(view);

    button.addEventListener('click', async () => {
      if (button.getAttribute('aria-expanded') === 'true') return view.show(false);
      if (view.holder) return view.show(true);
      const holder = (view.holder = document.createElement('div'));
      holder.className = 'bluediff-holder';
      file.body.append(holder);
      view.show(true);
      const message = (text: string) => {
        const line = document.createElement('p');
        line.setAttribute('role', 'status');
        line.style.cssText = 'margin: 0; padding: 12px;';
        line.textContent = text;
        holder.replaceChildren(line);
        return line;
      };
      const waiting = message('Loading the graph…');
      try {
        await open(get, holder);
        waiting.remove();
      } catch (e) {
        message(e instanceof Error && e.message ? e.message : 'This file could not be shown.');
        // Show the forge's own text again, and let the user try once more.
        if (button.getAttribute('aria-expanded') === 'true') view.show(false);
        view.holder = undefined;
        holder.style.display = '';
        keepOpen(true);
        button.addEventListener('click', () => holder.remove(), { once: true, capture: true });
      }
    });
  };

  addView('Graph', 'Show the changes as graphs', () => adapter.versions(file));
  void conflicts?.then((paths) => {
    if (removed || !adapter.conflict || !(paths.has(file.newPath) || paths.has(file.oldPath))) return;
    addView('Conflict', 'Show what both sides changed', () => adapter.conflict!(file));
  });

  const remove = () => {
    removed = true;
    for (const { show, button } of views) show(false), button.remove();
    for (const holder of file.body.querySelectorAll('.bluediff-holder')) holder.remove();
  };
  return { buttons, remove };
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
