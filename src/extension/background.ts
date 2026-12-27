// Keeps the page script on the chosen sites, and downloads the files that a page may not read itself.

import { DownloadError } from '../forge/adapter';
import { content } from '../forge/download';
import { MAX_FILE_MB } from '../parser/limits';
import type { FetchPart, FetchReply } from './messages';
import { activeSites, allowed, hostOf, patternOf, saved } from './sites';

const SCRIPT = 'bluediff';
const PART = 4 * 1024 * 1024;

/** One at a time: several events can ask for it at once. */
let last = Promise.resolve();
const update = () => (last = last.then(updateScript).catch((e) => console.error('Bluediff:', e)));

async function updateScript() {
  const matches = await activeSites();
  const [present] = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT] });
  if (!matches.length) {
    if (present) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT] });
    return;
  }
  const script = { id: SCRIPT, js: ['content.js'], matches, runAt: 'document_idle' as const };
  await (present ? chrome.scripting.updateContentScripts([script]) : chrome.scripting.registerContentScripts([script]));
  // Pages that are already open. The script does nothing the second time.
  for (const tab of await chrome.tabs.query({ url: matches })) {
    if (tab.id !== undefined) chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] }).catch(() => {});
  }
}

chrome.runtime.onInstalled.addListener(update);
chrome.runtime.onStartup.addListener(update);
chrome.permissions.onAdded.addListener(update);
chrome.permissions.onRemoved.addListener(update);
chrome.storage.onChanged.addListener((changes) => 'sites' in changes && update());

chrome.runtime.onConnect.addListener((port) => {
  // Only for the page script, and only for files of the page's own forge.
  const page = port.sender?.id === chrome.runtime.id && port.sender.tab && port.sender.url;
  if (port.name !== 'download' || !page) return port.disconnect();
  let next: (() => void) | undefined;
  const send = (message: FetchPart | FetchReply) => port.postMessage(message);
  port.onDisconnect.addListener(() => next?.());
  port.onMessage.addListener(async (message: string) => {
    if (next) return next();
    try {
      if (new URL(message).origin !== new URL(page).origin) throw new DownloadError('failed', 'This file is not on this site.');
      const file = await fetchFile(message, patternOf(page)!);
      for (let i = 0; file && i < file.size; i += PART) {
        const answered = new Promise<void>((resolve) => (next = resolve));
        send({ part: base64(new Uint8Array(await file.slice(i, i + PART).arrayBuffer())) });
        await answered;
      }
      send({ found: !!file });
    } catch (e) {
      const error = e instanceof DownloadError ? e : new DownloadError('failed', 'The extension could not download this file.');
      send({ error: error.message, code: error.code });
    }
  });
});

async function fetchFile(address: string, site: string): Promise<Blob | undefined> {
  let store: string | undefined;
  const watch = (details: { url: string; redirectUrl: string }) => {
    if (details.url === address) store = patternOf(details.redirectUrl);
  };
  chrome.webRequest.onBeforeRedirect.addListener(watch, { urls: [site] });
  try {
    const response = await fetch(address, { credentials: 'include' });
    if (Number(response.headers.get('Content-Length')) > MAX_FILE_MB * 1024 * 1024) throw new DownloadError('failed', `This file is larger than ${MAX_FILE_MB} MB.`);
    return await content(response);
  } catch (e) {
    if (e instanceof DownloadError) throw e;
    if (!store || store === site || (await allowed(store))) throw new DownloadError('failed', 'The browser could not download this file. Check your connection.');
    const { stores } = await saved();
    await chrome.storage.local.set({ stores: { ...stores, [site]: store } });
    throw new DownloadError('blocked', `This forge keeps its files on ${hostOf(store)}. Click the Bluediff icon in the browser's toolbar to allow this address, then try again.`);
  } finally {
    chrome.webRequest.onBeforeRedirect.removeListener(watch);
  }
}

function base64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
