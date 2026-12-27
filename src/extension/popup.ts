import { el } from '../viewer/dom';
import { activeSites, allowed, hostOf, patternOf, saved } from './sites';

const main = document.querySelector('main')!;

/** The browser only asks the user right after a click, so `request` must come before any `await`. */
function button(text: string, action: () => Promise<unknown>) {
  return el('button', { type: 'button', onclick: () => void action().then(show) }, text);
}

async function show() {
  const tabId = Number(new URLSearchParams(location.search).get('tab'));
  const tab = tabId ? await chrome.tabs.get(tabId) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  const site = patternOf(tab?.url);
  const active = await activeSites();
  const { sites, stores } = await saved();
  const store = site && active.includes(site) ? stores[site] : undefined;
  const missing = store && !(await allowed(store)) ? store : undefined;

  const parts: HTMLElement[] = [];
  if (!site) parts.push(el('p', {}, 'Open a page of your git forge to turn Bluediff on for it.'));
  else if (!active.includes(site)) {
    parts.push(
      el('p', {}, 'Show Blueprint graphs in the commits and pull requests of this site?'),
      button(`Turn on for ${hostOf(site)}`, () => {
        void chrome.storage.local.set({ sites: [...new Set([...sites, site])] });
        return chrome.permissions.request({ origins: [site] });
      }),
    );
  } else parts.push(el('p', {}, `Bluediff is on for ${hostOf(site)}.`));
  if (missing) {
    parts.push(
      el('p', {}, `This site keeps its files on ${hostOf(missing)}. Bluediff needs your permission to download them.`),
      button(`Allow ${hostOf(missing)}`, () => chrome.permissions.request({ origins: [missing] })),
    );
  }
  if (active.length) {
    const remove = async (pattern: string) => {
      const { [pattern]: files, ...others } = stores;
      const left = active.filter((s) => s !== pattern);
      await chrome.storage.local.set({ sites: left, stores: others });
      // Another site can use the same address.
      const unused = [pattern, files].filter((p): p is string => !!p && !left.includes(p) && !Object.values(others).includes(p));
      await chrome.permissions.remove({ origins: unused }).catch(() => {});
    };
    parts.push(el('h2', {}, 'Sites'), el('ul', {}, ...active.map((s) => {
      const off = button('Turn off', () => remove(s));
      off.setAttribute('aria-label', `Turn off for ${hostOf(s)}`);
      return el('li', {}, el('span', {}, hostOf(s)), off);
    })));
  }
  main.replaceChildren(...parts);
}

void show();
