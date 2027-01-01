// Gitea from 1.19, and Forgejo. Only uses what their web pages use, because the API does not accept the browser's login.

import { DownloadError, isAsset, type Adapter, type ChangedFile, type Conflict, type FilePaths, type Versions } from './adapter';
import { decodePath, download, encodePath, notFound, remember } from './download';
import { parseDiff, type DiffEntry } from './diff-file';
import { blobId } from './sha1';

type Page =
  /** `until` is there when the page only shows the first commits of the pull request, up to this one. */
  | { kind: 'pull'; repo: string; number: string; until?: string }
  /** `before` is only known when it is in the address. */
  | { kind: 'commits'; repo: string; after: string; before?: string }
  /** Two branches, tags or commits, maybe of two forks. The page says which commits they are. */
  | { kind: 'compare'; repo: string }
  /** The files of a branch, a tag or a commit. New versions go from one file to another without loading a page. */
  | { kind: 'source'; repo: string };

const SHA = '[0-9a-f]{7,64}';

export function giteaPage(path: string): Page | undefined {
  // An address of GitLab.
  if (path.includes('/-/')) return undefined;
  const pull = /^(.*\/[^/]+\/[^/]+)\/pulls\/(\d+)\/(files|commits)(?:\/([^/]+))?\/?$/.exec(path);
  if (pull) {
    const [, repo, number, view, commits] = pull as unknown as [string, string, string, string, string?];
    if (!commits) return view === 'files' ? { kind: 'pull', repo, number } : undefined;
    const range = new RegExp(`^(?:(${SHA})\\.\\.)?(${SHA})$`).exec(commits);
    if (!range) return undefined;
    if (view === 'files' && !range[1]) return { kind: 'pull', repo, number, until: range[2]! };
    return { kind: 'commits', repo, before: range[1], after: range[2]! };
  }
  // Names of branches can look like any address, but never have two dots.
  const compare = /^((?:\/[^/]+)*?\/[^/]+\/[^/]+)\/compare\/./.exec(path);
  const source = /^((?:\/[^/]+)*?\/[^/]+\/[^/]+)\/src\/(?:branch|tag|commit)\/./.exec(path);
  // A branch can be called like another kind of page: what comes first says which one it is.
  if (source && !(compare && compare[1]!.length < source[1]!.length)) return { kind: 'source', repo: source[1]! };
  const commit = path.includes('..') ? null : new RegExp(`^(.*/[^/]+/[^/]+)/commit/(${SHA})/?$`).exec(path);
  if (commit) return /\/wiki$/.test(commit[1]!) ? undefined : { kind: 'commits', repo: commit[1]!, after: commit[2]! };
  return compare ? { kind: 'compare', repo: compare[1]! } : undefined;
}

export function gitea(): Adapter | undefined {
  const page = giteaPage(decodePath(location.pathname));
  if (!page) return undefined;
  const repo = encodePath(page.repo);
  if (page.kind === 'source') return source(repo);

  const once = remember();
  const compared = page.kind === 'compare' ? comparedCommits(repo) : undefined;
  if (page.kind === 'compare' && !compared) return undefined;

  const files = () => {
    const out: ChangedFile[] = [];
    for (const box of document.querySelectorAll<HTMLElement>('[data-new-filename]')) {
      const { oldFilename = '', newFilename = '' } = box.dataset;
      const actions = box.querySelector<HTMLElement>('.diff-file-header-actions');
      const body = box.querySelector<HTMLElement>('.diff-file-body');
      if (actions && body && isAsset(newFilename)) out.push({ box, actions, body, oldPath: oldFilename || newFilename, newPath: newFilename });
    }
    return out;
  };

  /** From the diff that the forge gives as text, for the pages that have one. A page only shows the first 100 files or so. */
  const all = async (): Promise<FilePaths[] | undefined> => {
    if (page.kind === 'pull' && !page.until) return once('light', () => readDiff(`${repo}/pulls/${page.number}.diff`));
    if (page.kind === 'commits' && !page.before) return readDiff(`${repo}/commit/${page.after}.diff`);
    return undefined;
  };

  const head = async (file: Partial<ChangedFile>) => {
    const until = page.kind === 'pull' ? page.until : undefined;
    const shown = page.kind === 'commits' ? page.after : page.kind === 'compare' ? compared!.after : until ? await once('head', () => lastCommit(repo, (page as { number: string }).number)) : headCommit(file.box, repo);
    if (!shown) throw notFound();
    return shown;
  };

  const beside = async (file: Partial<ChangedFile>, path: string) => {
    if (page.kind === 'compare') return atCommit(compared!.head, compared!.after, path, [repo]);
    return atCommit(repo, page.kind === 'pull' && page.until ? page.until : await head(file), path);
  };

  const versions = async (file: FilePaths & Partial<ChangedFile>): Promise<Versions> => {
    if (page.kind === 'commits') {
      const before = page.before ?? (await once('parent', () => findParent(repo, page.after)));
      const [old, now] = await Promise.all([
        before ? atCommit(repo, before, file.oldPath) : undefined,
        atCommit(repo, page.after, file.newPath),
      ]);
      if (!old && !now) throw notFound();
      return { before: old, after: now };
    }

    if (page.kind === 'compare') {
      const { before, after, head } = compared!;
      // The old commit is in this repository. The new one can be in a fork, and either may be the only one to have an LFS file.
      const [old, now] = await Promise.all([atCommit(repo, before, file.oldPath, [head]), atCommit(head, after, file.newPath, [repo])]);
      if (!old && !now) throw notFound();
      return { before: old, after: now };
    }

    const address = `${repo}/pulls/${page.number}.diff`;
    const entries = await once('light', () => readDiff(address));
    const blob = async (id: string) => {
      const content = await stored(repo, `blob/${id}`);
      if (!content) throw notFound();
      return content;
    };
    /** One side of a change in the whole pull request. */
    const side = async (entry: DiffEntry, old: boolean): Promise<Blob | undefined> => {
      if (old ? entry.added : entry.deleted) return undefined;
      if (isOnlyMoved(entry)) return (await atCommit(repo, await head(file), entry.newPath)) ?? Promise.reject(notFound());
      // For LFS files the diff only gives short IDs, which cannot be downloaded. It holds the pointers, so their full IDs can be computed.
      const [pointer, short] = old ? [entry.oldPointer, entry.oldId] : [entry.newPointer, entry.newId];
      const pointerId = pointer && blobId(pointer);
      if (pointerId && short && pointerId.startsWith(short)) return blob(pointerId);
      // For files in git, only the full diff has complete IDs. It is large, so it is only read when needed.
      const full = findEntry(await once('full', () => readDiff(`${address}?binary=true`)), entry);
      const id = old ? full?.oldId : full?.newId;
      if (!id) throw notFound();
      return blob(id);
    };

    if (page.until) {
      // The page compares with the commit where the pull request starts, which it does not name. The whole pull request starts there too.
      const start = async () => {
        const entry = entries.find((e) => !e.added && e.oldPath === file.oldPath);
        if (entry) return side(entry, true);
        // A new file in the whole pull request was not there at the start. A file that is not in it is the same at the start and at the end.
        return entries.some((e) => e.newPath === file.oldPath) ? undefined : atCommit(repo, await head(file), file.oldPath);
      };
      const [before, after] = await Promise.all([start(), atCommit(repo, page.until, file.newPath)]);
      if (!before && !after) throw notFound();
      return { before, after };
    }

    const entry = findEntry(entries, file);
    if (!entry) throw new DownloadError('not_found', 'This file is not in the current version of the pull request. Reload the page.');
    if (isOnlyMoved(entry)) {
      const same = await side(entry, false);
      return { before: same, after: same };
    }
    const [before, after] = await Promise.all([side(entry, true), side(entry, false)]);
    return { before, after };
  };

  if (page.kind !== 'pull' || page.until) return { buttonClass: 'ui basic tiny button', files, all, versions, beside };

  /** The first tab of the pull request lists the files in conflict, in all versions. The list of commits under it can be long, but it is one page. */
  const conflicts = async () => {
    const content = await download(`${repo}/pulls/${page.number}`);
    const first = new DOMParser().parseFromString((await content?.text()) ?? '', 'text/html');
    return new Set([...first.querySelectorAll('.merge-section li')].map((line) => line.textContent.trim()));
  };

  const conflict = async (file: ChangedFile): Promise<Conflict> => {
    const branch = document.querySelector<HTMLAnchorElement>('#branch_target a[href*="/src/branch/"]');
    if (!branch) throw notFound();
    const path = new URL(branch.href).pathname.slice(`${repo}/src/`.length);
    const [both, target] = await Promise.all([versions(file), stored(repo, `${path}/${encodePath(file.oldPath)}`)]);
    return { ...both, target: { name: branch.textContent.trim(), file: target }, request: 'Pull request' };
  };

  return { buttonClass: 'ui basic tiny button', files, all, versions, beside, conflicts, conflict };
}

/** The page of one file, which has one version. A page with a list of files can become one. */
function source(repo: string): Adapter {
  /** The commit and the path that the page shows now. For a branch or a tag, its "Permalink" has them. */
  const here = () => {
    const links = [...document.querySelectorAll<HTMLAnchorElement>('.file-header a[href*="/src/commit/"]')].map((link) => new URL(link.href).pathname);
    for (const path of [location.pathname, ...links]) {
      const found = new RegExp(`/src/commit/(${SHA})/(.+)$`).exec(path);
      if (found && path.startsWith(`${repo}/src/commit/`)) return { commit: found[1]!, path: decodePath(found[2]!) };
    }
    return undefined;
  };
  const files = (): ChangedFile[] => {
    const box = document.querySelector<HTMLElement>('.non-diff-file-content');
    const [actions, body] = [box?.querySelector<HTMLElement>('.file-header-right'), box?.querySelector<HTMLElement>('.file-view')];
    const path = actions && body ? here()?.path : undefined;
    return box && actions && body && isAsset(path) ? [{ box, actions, body, oldPath: path!, newPath: path! }] : [];
  };
  const beside = async (_file: unknown, path: string) => {
    const shown = here();
    return shown && stored(repo, `commit/${shown.commit}/${encodePath(path)}`, []);
  };
  const versions = async (file: FilePaths): Promise<Versions> => {
    const after = await beside(file, file.newPath);
    if (!after) throw notFound();
    return { after };
  };
  return { buttonClass: 'ui mini basic button', files, versions, beside };
}

const findEntry = (entries: DiffEntry[], { oldPath, newPath }: { oldPath: string; newPath: string }) => entries.find((e) => e.newPath === newPath && e.oldPath === oldPath);

/** Moved without a change: the diff has no IDs. */
const isOnlyMoved = (entry: DiffEntry) => !entry.oldId && !entry.newId;

async function readDiff(address: string): Promise<DiffEntry[]> {
  const content = await download(address);
  if (!content) throw notFound();
  return parseDiff(await content.text());
}

const atCommit = (repo: string, commit: string, path: string, others?: string[]) => stored(repo, `commit/${commit}/${encodePath(path)}`, others);

/** A stored file. For a file in LFS, the forge sends the real one, from wherever it keeps it. `others` are forks that may have it too. */
async function stored(repo: string, place: string, others = headRepositories(repo)): Promise<Blob | undefined> {
  const content = await storedIn(repo, place);
  if (!(await pointerAt(content))) return content;

  // The forge answers with the pointer itself when it does not have the file. For a pull request, the fork may have it.
  for (const fork of others) {
    if (fork === repo) continue;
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

/**
 * The commits of a compare page, as the page itself names them. The first is the common ancestor for `a...b`, and `a` for `a..b`.
 * Gitea and Forgejo until 11 link to both above the list of commits. Forgejo from 11 has them in the address of its "Download diff file".
 */
function comparedCommits(repo: string): { before: string; after: string; head: string } | undefined {
  const paths = (selector: string) => [...document.querySelectorAll<HTMLAnchorElement>(selector)].map((link) => new URL(link.href).pathname);
  const [before, after, more] = paths('.ui.top.attached.header a.green.sha.label[href*="/commit/"]').map((path) => new RegExp(`^(.*)/commit/(${SHA})$`).exec(path));
  // The links go to the repository of the new version, which can be a fork.
  if (before && after && !more) return before[1] === after[1] ? { before: before[2]!, after: after[2]!, head: after[1]! } : undefined;

  const range = paths('a[download][href$=".diff"]').map((path) => new RegExp(`/compare/(${SHA})\\.\\.\\.?(${SHA})\\.diff$`).exec(path)).find(Boolean);
  if (!range) return undefined;
  // Here, the links to the files and commits of the new version say where it is. Without any, it must be this repository.
  const heads = new Set(paths('[data-new-filename] a[href*="/src/commit/"], .commits-table a[href*="/commit/"], #commits-table a[href*="/commit/"]')
    .map((path) => new RegExp(`^(.*?/[^/]+/[^/]+)/(?:src/)?commit/${range[2]}`).exec(path)?.[1]).filter((path) => path !== undefined));
  if (heads.size > 1 || (!heads.size && decodePath(location.pathname).slice(repo.length).includes(':'))) return undefined;
  return { before: range[1]!, after: range[2]!, head: [...heads][0] ?? repo };
}

function headCommit(box: HTMLElement | undefined, repo: string): string | undefined {
  for (const element of [box, document]) {
    if (!element) continue;
    const shown = element.querySelector<HTMLElement>('[data-headcommit]')?.dataset.headcommit;
    if (shown) return shown;
    for (const link of element.querySelectorAll<HTMLAnchorElement>('.diff-file-header-actions a[href*="/src/commit/"]')) {
      const match = new RegExp(`/src/commit/(${SHA})/`).exec(new URL(link.href).pathname);
      if (match && new URL(link.href).pathname.startsWith(`${repo}/`)) return match[1];
    }
  }
  return undefined;
}

/** The newest commit of a pull request, from the list that the page's own commit menu uses. */
async function lastCommit(repo: string, number: string): Promise<string | undefined> {
  const list = await download(`${repo}/pulls/${number}/commits/list`);
  return list && (JSON.parse(await list.text()) as { commits?: { id: string }[] }).commits?.[0]?.id;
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
