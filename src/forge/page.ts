// Adds the "Graph", "Conflict" and "All assets" buttons to a page. Runs in every page of the forge, so it stays small and never throws.

import type { Summary } from '../diff/summary';
import type { Adapter, ChangedFile, Conflict, Versions } from './adapter';
import { besides, type Lookup } from './beside';
import { linkTo, readLink, type Target } from './link';
import { showList } from './list';

export const VIEWER_HEIGHT = 'min(720px, 85vh)';

/** How long a file of a link can take to come in the page. Then it is shown in the list. */
const LATE = 5000;

export interface Viewer {
  /** Downloads what `get` gives, reads it and draws it, then adds the result to `place`. */
  open(get: () => Promise<Versions | Conflict>, place: HTMLElement, link?: ViewerLink, lookup?: Lookup): Promise<void>;
  /** Says in a few words what changed. */
  about(get: () => Promise<Versions>): Promise<Summary>;
}

export interface ViewerLink {
  /** The link to this file, for the viewer to make those to a graph or a node. */
  address: string;
  /** What to show first. */
  target?: Target;
}

/** The files that have a button. Some pages use the same box again for another file, or draw a part of it again. */
const shown = new Map<HTMLElement, { file: ChangedFile; buttons: HTMLElement[]; remove: () => void; go: (target: Target) => void }>();
/** The paths in conflict. The forge is asked once, when the page has a file that could be one of them. */
let conflicts: Promise<Set<string>> | undefined;
let listButton: HTMLButtonElement | undefined;
/** What the address of the page asks for, until it is shown. */
let wanted: Target | undefined;

function addButtons(adapter: Adapter, viewer: Viewer) {
  const all = adapter.files();
  const files = new Map(all.map((file) => [file.box, file]));
  for (const [box, { file, buttons, remove }] of shown) {
    const now = files.get(box);
    if (now?.newPath === file.newPath && now.oldPath === file.oldPath && now.body === file.body && buttons.every((b) => now.actions.contains(b))) files.delete(box);
    else {
      remove();
      shown.delete(box);
    }
  }
  if (files.size) conflicts ??= adapter.conflicts?.().catch(() => new Set<string>());
  for (const file of files.values()) shown.set(file.box, { file, ...addFile(adapter, file, viewer) });

  // One button for the whole page, at its first asset.
  const place = all.length > 1 ? all[0]!.actions : undefined;
  if (!place) listButton?.remove();
  else if (!listButton || !place.contains(listButton)) {
    listButton ??= createButton(adapter, 'bluediff-list-button', 'All assets', 'List all changed assets, and what changed in them', () => void showList(adapter, viewer));
    place.prepend(listButton);
  }

  const target = wanted && [...shown.values()].find(({ file }) => file.newPath === wanted!.path);
  if (target) {
    const link = wanted!;
    wanted = undefined;
    target.go(link);
  }
}

function createButton(adapter: Adapter, name: string, text: string, title: string, action: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `${adapter.buttonClass} ${name}`;
  button.textContent = text;
  button.title = title;
  button.addEventListener('click', action);
  return button;
}

function addFile(adapter: Adapter, file: ChangedFile, viewer: Viewer) {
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

  const addView = (text: string, title: string, open: (place: HTMLElement) => Promise<void>) => {
    let failed: HTMLElement | undefined;
    const click = async () => {
      failed?.remove();
      if (button.getAttribute('aria-expanded') === 'true') return view.show(false);
      if (view.holder) return view.show(true);
      const holder = (view.holder = document.createElement('div'));
      holder.className = 'bluediff-holder';
      holder.style.textAlign = 'start';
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
        await open(holder);
        waiting.remove();
      } catch (e) {
        message(e instanceof Error && e.message ? e.message : 'This file could not be shown.');
        // Show the forge's own text again, and let the user try once more.
        if (button.getAttribute('aria-expanded') === 'true') view.show(false);
        view.holder = undefined;
        failed = holder;
        holder.style.display = '';
        keepOpen(true);
      }
    };
    const button = createButton(adapter, 'bluediff-button', text, title, click);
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
        // Some forges put a download link in the middle of a large space.
        file.body.style.padding = graph ? '0' : '';
        keepOpen(graph);
        button.textContent = graph ? `Hide ${text.toLowerCase()}` : text;
        button.setAttribute('aria-expanded', String(graph));
      },
    };
    views.push(view);
    return { view, click };
  };

  let target: Target | undefined;
  const graph = addView('Graph', 'Show this file as graphs', (place) =>
    viewer.open(() => adapter.versions(file), place, { address: linkTo(location.href, { path: file.newPath }), target }, besides(adapter, file)));
  /** Shows what a link asks for, also when the graph is already open somewhere else. */
  const go = async (to: Target) => {
    const { button, show, holder } = graph.view;
    if (button.getAttribute('aria-expanded') === 'true') show(false);
    holder?.remove();
    graph.view.holder = undefined;
    target = to;
    button.scrollIntoView({ block: 'center' });
    await graph.click();
    target = undefined;
    // The page can have grown above it in the meantime.
    views[0]!.holder?.scrollIntoView({ block: 'center' });
  };
  void conflicts?.then((paths) => {
    if (removed || !adapter.conflict || !(paths.has(file.newPath) || paths.has(file.oldPath))) return;
    addView('Conflict', 'Show what both sides changed', (place) => viewer.open(() => adapter.conflict!(file), place, undefined, besides(adapter, file)));
  });

  const remove = () => {
    removed = true;
    for (const { show, button } of views) show(false), button.remove();
    for (const holder of file.body.querySelectorAll('.bluediff-holder')) holder.remove();
  };
  return { buttons, remove, go };
}

/** Does nothing when the page is not one of a known forge, or when Bluediff already runs in it. */
export function start(adapter: Adapter | undefined, viewer: Viewer) {
  const page = document.documentElement;
  if (!adapter || page.dataset.bluediff) return;
  page.dataset.bluediff = 'on';
  const follow = () => {
    const link = (wanted = readLink(location.href));
    if (!link) return;
    setTimeout(() => {
      if (wanted !== link) return;
      wanted = undefined;
      void showList(adapter, viewer, link);
    }, LATE);
  };
  follow();
  addButtons(adapter, viewer);
  // A link that somebody opens in a page that is already there.
  addEventListener('hashchange', () => (follow(), addButtons(adapter, viewer)));
  // Large pages load some files later.
  let waiting = false;
  new MutationObserver(() => {
    if (waiting) return;
    waiting = true;
    setTimeout(() => {
      waiting = false;
      addButtons(adapter, viewer);
    }, 100);
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-path'] });
}
