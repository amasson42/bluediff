// Gitea from 1.19, and Forgejo. Only uses what their web pages use, because the API does not accept the browser's login.

import { DownloadError, type Adapter, type ChangedFile, type Versions } from './adapter';
import { parseDiff, type DiffEntry } from './diff-file';
import { blobId } from './sha1';

type Page =
  | { kind: 'pull'; repo: string; number: string }
  /** `before` is only known when it is in the address. */
  | { kind: 'commits'; repo: string; after: string; before?: string };

const SHA = '[0-9a-f]{7,64}';

export function giteaPage(path: string): Page | undefined {
  let match = new RegExp(`^(.*/[^/]+/[^/]+)/commit/(${SHA})/?$`).exec(path);
  if (match && !/\/wiki$/.test(match[1]!)) return { kind: 'commits', repo: match[1]!, after: match[2]! };
  match = /^(.*\/[^/]+\/[^/]+)\/pulls\/(\d+)\/(files|commits)(?:\/([^/]+))?\/?$/.exec(path);
  if (!match) return undefined;
  const [, repo, number, view, commits] = match as unknown as [string, string, string, string, string?];
  if (!commits) return view === 'files' ? { kind: 'pull', repo, number } : undefined;
  const range = new RegExp(`^(?:(${SHA})\\.\\.)?(${SHA})$`).exec(commits);
  // `/files/{commit}` compares with a commit that is not in the address, and means different things in Gitea and Forgejo.
  if (!range || (view === 'files' && !range[1])) return undefined;
  return { kind: 'commits', repo, before: range[1], after: range[2]! };
}

export function gitea(): Adapter | undefined {
  const page = giteaPage(decodePath(location.pathname));
  if (!page) return undefined;
  const repo = encodePath(page.repo);

  const once = remember();

  const files = () => {
    const out: ChangedFile[] = [];
    for (const box of document.querySelectorAll<HTMLElement>('[data-new-filename]')) {
      const { oldFilename = '', newFilename = '' } = box.dataset;
      const actions = box.querySelector<HTMLElement>('.diff-file-header-actions');
      const body = box.querySelector<HTMLElement>('.diff-file-body');
      if (actions && body && newFilename.toLowerCase().endsWith('.uasset')) out.push({ box, actions, body, oldPath: oldFilename || newFilename, newPath: newFilename });
    }
    return out;
  };

  const versions = async (file: ChangedFile): Promise<Versions> => {
    if (page.kind === 'commits') {
      const before = page.before ?? (await once('parent', () => findParent(repo, page.after)));
      const [old, now] = await Promise.all([
        before ? atCommit(repo, before, file.oldPath) : undefined,
        atCommit(repo, page.after, file.newPath),
      ]);
      if (!old && !now) throw notFound();
      return { before: old, after: now };
    }

    const address = `${repo}/pulls/${page.number}.diff`;
    const find = (entries: DiffEntry[]) => {
      const entry = entries.find((e) => e.newPath === file.newPath && e.oldPath === file.oldPath);
      if (!entry) throw new DownloadError('not_found', 'This file is not in the current version of the pull request. Reload the page.');
      return entry;
    };
    const entry = find(await once('light', () => readDiff(address)));
    const blob = async (id: string) => {
      const content = await stored(repo, `blob/${id}`);
      if (!content) throw notFound();
      return content;
    };
    // For LFS files the diff only gives short IDs, which cannot be downloaded. It holds the pointers, so their full IDs can be computed.
    const pointerId = (pointer: string | undefined, short: string | undefined) => {
      const id = pointer && blobId(pointer);
      return id && short && id.startsWith(short) ? id : undefined;
    };
    const oldPointer = pointerId(entry.oldPointer, entry.oldId);
    const newPointer = pointerId(entry.newPointer, entry.newId);
    // A file that goes from git to LFS has only one pointer: the full diff below knows both sides.
    if ((oldPointer || entry.added) && (newPointer || entry.deleted)) {
      const [before, after] = await Promise.all([oldPointer && blob(oldPointer), newPointer && blob(newPointer)]);
      return { before: before || undefined, after: after || undefined };
    }
    if (!entry.oldId && !entry.newId) {
      // Moved without a change: both versions are the one in the head commit.
      const head = headCommit(file.box, repo);
      const same = head && (await atCommit(repo, head, file.newPath));
      if (!same) throw notFound();
      return { before: same, after: same };
    }
    // For files in git, only the full diff has complete IDs. It is large, so it is only read when needed.
    const { oldId, newId, added, deleted } = find(await once('full', () => readDiff(`${address}?binary=true`)));
    if (!oldId || !newId) throw notFound();
    const [before, after] = await Promise.all([added ? undefined : blob(oldId), deleted ? undefined : blob(newId)]);
    return { before, after };
  };

  return { files, versions };
}

/** Keeps the result of each task for the whole page. A failure is forgotten, so that a second click tries again. */
function remember() {
  const results = new Map<string, Promise<unknown>>();
  return <T>(name: string, task: () => Promise<T>): Promise<T> => {
    let result = results.get(name) as Promise<T> | undefined;
    if (!result) {
      result = task();
      results.set(name, result);
      result.catch(() => results.delete(name));
    }
    return result;
  };
}

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

function decodePath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

const notFound = () => new DownloadError('not_found', 'The forge does not find this file. Reload the page: it may have changed, or you may be signed out.');

/** A download, or `undefined` when the forge answers that it does not exist. */
async function download(address: string): Promise<Blob | undefined> {
  let response: Response;
  try {
    response = await fetch(address, { credentials: 'same-origin' });
  } catch {
    // The browser does not say more, on purpose. For a file of the forge itself, a redirection to another site is the likely cause.
    throw new DownloadError('blocked', 'The browser could not download this file. If the forge stores its files on S3 and sends the browser there (SERVE_DIRECT), the S3 bucket must allow this site: see the Bluediff install guide.');
  }
  if (response.status === 404) return undefined;
  if (response.redirected && /\/user\/login$/.test(new URL(response.url).pathname)) throw new DownloadError('signed_out', 'You are signed out. Sign in, then reload the page.');
  if (!response.ok) throw new DownloadError('failed', `The forge could not send this file (error ${response.status}).`);
  return response.blob();
}

async function readDiff(address: string): Promise<DiffEntry[]> {
  const content = await download(address);
  if (!content) throw notFound();
  return parseDiff(await content.text());
}

const atCommit = (repo: string, commit: string, path: string) => stored(repo, `commit/${commit}/${encodePath(path)}`);

/** A stored file. For a file in LFS, the forge sends the real one, from wherever it keeps it. */
async function stored(repo: string, place: string): Promise<Blob | undefined> {
  const content = await storedIn(repo, place);
  if (!(await pointerAt(content))) return content;

  // The forge answers with the pointer itself when it does not have the file. For a pull request, the fork may have it.
  for (const fork of headRepositories(repo)) {
    const found = await storedIn(fork, place);
    if (found && !(await pointerAt(found))) return found;
  }
  throw new DownloadError('lfs_missing', 'This file is stored in LFS, but this repository does not have it. Its author has to run "git lfs push --all" to this repository. For a pull request from a fork, being able to read the fork is enough.');
}

async function storedIn(repo: string, place: string): Promise<Blob | undefined> {
  try {
    return await download(`${repo}/media/${place}`);
  } catch (e) {
    // With SERVE_DIRECT, the forge sends the browser to S3, which can refuse. Gitea can also send the file itself, at its LFS address.
    // Forgejo cannot: it wants a password there, and the browser would open a window to ask for it.
    if (!(e instanceof DownloadError) || e.code !== 'blocked' || isForgejo()) throw e;
    const oid = await pointerAt(download(`${repo}/raw/${place}`));
    const content = oid ? await download(`${repo}.git/info/lfs/objects/${oid}`) : undefined;
    if (!content) throw e;
    return content;
  }
}

/** Fingerprint of the LFS file, when the content is only a pointer. */
async function pointerAt(content: Blob | undefined | Promise<Blob | undefined>): Promise<string | undefined> {
  const file = await content;
  if (!file || file.size > 1024) return undefined;
  return /^version https:\/\/git-lfs\.github\.com\/spec\/[^\n]*\n(?:.*\n)*?oid sha256:([0-9a-f]{64})/.exec(await file.text())?.[1];
}

/** Forgejo writes the version of Gitea it is close to in the address of its files: `?v=17.0.5~gitea-1.22.0`. Gitea has a theme file called `theme-gitea-auto`. */
const isForgejo = () => [...document.querySelectorAll('script[src], link[rel="stylesheet"]')].some((e) => /[?&]v=[^&]*gitea-|\/theme-forgejo/.test(e.getAttribute('src') ?? e.getAttribute('href') ?? ''));

/** The fork a pull request comes from: its LFS files may be there only. */
function headRepositories(repo: string): string[] {
  const out = new Set<string>();
  for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href*="/src/branch/"]')) {
    // The header of the page says "wants to merge ... from fork:branch". Files and comments can hold any link.
    if (link.closest('[data-new-filename], .markup, .comment')) continue;
    const match = /^(.*\/[^/]+\/[^/]+)\/src\/branch\//.exec(new URL(link.href).pathname);
    if (match && new URL(link.href).origin === location.origin && match[1] !== repo) out.add(match[1]!);
  }
  return [...out];
}

function headCommit(box: HTMLElement, repo: string): string | undefined {
  for (const element of [box, document]) {
    const shown = element.querySelector<HTMLElement>('[data-headcommit]')?.dataset.headcommit;
    if (shown) return shown;
    for (const link of element.querySelectorAll<HTMLAnchorElement>('.diff-file-header-actions a[href*="/src/commit/"]')) {
      const match = new RegExp(`/src/commit/(${SHA})/`).exec(new URL(link.href).pathname);
      if (match && new URL(link.href).pathname.startsWith(`${repo}/`)) return match[1];
    }
  }
  return undefined;
}

/** The first parent, which the forge compares with. `undefined` for the first commit of a repository. */
async function findParent(repo: string, commit: string): Promise<string | undefined> {
  let page: ParentNode = document;
  if (!location.pathname.includes(`${repo}/commit/`)) {
    const content = await download(`${repo}/commit/${commit}`);
    if (!content) throw notFound();
    page = new DOMParser().parseFromString(await content.text(), 'text/html');
  }
  // Commits named in the message are links too, but do not look like labels.
  for (const link of page.querySelectorAll<HTMLAnchorElement>('a.label[href], a.commit-id-short[href], a.sha[href]')) {
    const match = new RegExp(`/commit/(${SHA})$`).exec(link.getAttribute('href')!);
    if (match && !match[1]!.startsWith(commit) && !commit.startsWith(match[1]!)) return match[1];
  }
  return undefined;
}
