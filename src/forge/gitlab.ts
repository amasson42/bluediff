// GitLab. Its web pages and its API both accept the browser's login.
//
// Two page designs exist. The new one says in each file's box which paths and commits it compares. The old one does not:
// the paths come from the lists that the page itself uses, and the commits from the API.

import { DownloadError, type Adapter, type ChangedFile, type Versions } from './adapter';
import { decodePath, download, encodePath, notFound, remember } from './download';
import { sha1 } from './sha1';

interface Refs { base?: string; head: string }
interface Paths { old_path: string; new_path: string }
/** What a box of the new design says about itself. */
interface FileData extends Paths { diff_refs?: { base_sha: string; head_sha: string } }

/** The commit or merge request in an address, with what the user chose to compare. */
export function gitlabPage(path: string, query = '') {
  const [, root, project, kind, id, view] = /^((.*?\/[^/]+)\/-\/)(commit|merge_requests)\/(\w+)(\/.*)?$/.exec(path) ?? [];
  if (!root || !project || !id) return undefined;
  const chosen = new URLSearchParams(query);
  const commit = kind === 'commit' ? id : chosen.get('commit_id');
  if (commit) return /^[0-9a-f]{7,64}$/.test(commit) ? { project, commit, list: kind === 'commit' ? undefined : `${root}merge_requests/${id}/diffs_metadata.json${query}` } : undefined;
  if (!/^\d+$/.test(id) || (view && !/^\/diffs\/?$/.test(view))) return { project };
  return { project, request: id, version: chosen.get('diff_id'), start: chosen.get('start_sha'), list: `${root}merge_requests/${id}/diffs_metadata.json${query}` };
}

export function gitlab(): Adapter | undefined {
  // The tabs of a merge request change the address without loading a page, so it is read again each time.
  const here = () => gitlabPage(location.pathname, location.search);
  const id = document.body.dataset.projectId;
  if (!here() || !id) return undefined;
  // Some GitLab servers are under a sub-path. This link gives it.
  const search = document.querySelector('link[rel="search"][href*="/search/opensearch"]')?.getAttribute('href') ?? '';
  const api = `${new URL(search, location.href).pathname.replace(/\/(-\/)?search\/opensearch.*|[^/]*$/, '')}/api/v4/projects/${id}`;
  const once = remember();
  const json = <T>(address: string) => once(address, async (): Promise<T> => {
    const answer = await download(address);
    if (!answer) throw notFound();
    return JSON.parse(await answer.text());
  });

  const files = () => {
    const out: ChangedFile[] = [];
    const add = (box: HTMLElement, paths: Paths | undefined, actions: string, body: string) => {
      const [top, content] = [box.querySelector<HTMLElement>(actions), box.querySelector<HTMLElement>(body)];
      if (top && content && paths?.new_path.toLowerCase().endsWith('.uasset')) out.push({ box, actions: top, body: content, oldPath: paths.old_path, newPath: paths.new_path });
    };
    for (const box of document.querySelectorAll<HTMLElement>('diff-file[data-file-data]')) add(box, fileData(box), '.rd-diff-file-info', '.rd-diff-file-body');
    for (const box of document.querySelectorAll<HTMLElement>('.diff-file.file-holder')) {
      const { path = decodePath(/\/-\/blob\/[0-9a-f]+\/(.*)\/diff$/.exec(box.dataset.blobDiffPath ?? '')?.[1] ?? '') } = box.dataset;
      add(box, { old_path: path, new_path: path }, '.file-actions', '.diff-content');
    }
    return out;
  };

  const parent = async (commit: string): Promise<Refs> => {
    const { parent_ids } = await json<{ parent_ids: string[] }>(`${api}/repository/commits/${commit}`);
    return { base: parent_ids[0], head: commit };
  };

  const refs = async (): Promise<Refs> => {
    const page = here();
    if (page?.commit) return parent(page.commit);
    if (!page?.request) throw notFound();
    type Version = { id: number; head_commit_sha: string; base_commit_sha: string };
    const versions = await json<Version[]>(`${api}/merge_requests/${page.request}/versions?per_page=100`);
    const version = page.version ? versions.find((v) => String(v.id) === page.version) : versions[0];
    if (!version) throw notFound();
    return { base: page.start ?? version.base_commit_sha, head: version.head_commit_sha };
  };

  /** The old design only shows the new path. The box has its fingerprint for ID. */
  const paths = async (file: ChangedFile): Promise<Paths> => {
    const page = here();
    const find = (list: Paths[]) => list.find((f) => sha1(new TextEncoder().encode(f.new_path)) === file.box.id) ?? list.find((f) => f.new_path === file.newPath);
    if (page?.list) {
      const found = find((await json<{ diff_files: Paths[] }>(page.list)).diff_files);
      if (found) return found;
    } else if (page?.commit) {
      for (let i = 1; ; i++) {
        const list = await json<Paths[]>(`${api}/repository/commits/${page.commit}/diff?per_page=100&page=${i}`);
        const found = find(list);
        if (found) return found;
        if (list.length < 100) break;
      }
    }
    throw notFound();
  };

  const at = async (commit: string, path: string): Promise<Blob | undefined> => {
    const found = await download(`${here()!.project}/-/raw/${commit}/${encodePath(path)}`);
    if (found) return found;
    // The same answer for a file that does not exist and for one that LFS does not have.
    if (await download(`${api}/repository/files/${encodeURIComponent(path)}/raw?ref=${commit}`)) {
      throw new DownloadError('lfs_missing', 'This file is stored in LFS, but GitLab does not have it. Its author has to run "git lfs push --all" to this project.');
    }
    return undefined;
  };

  const versions = async (file: ChangedFile): Promise<Versions> => {
    const data = fileData(file.box);
    const [{ base, head }, { old_path, new_path }] = data
      ? [data.diff_refs ? { base: data.diff_refs.base_sha, head: data.diff_refs.head_sha } : await refs(), data]
      : await Promise.all([refs(), paths(file)]);
    const [before, after] = await Promise.all([base ? at(base, old_path) : undefined, at(head, new_path)]);
    if (!before && !after) throw notFound();
    return { before, after };
  };

  return { buttonClass: 'gl-button btn btn-default btn-sm', files, versions };
}

function fileData(box: HTMLElement): FileData | undefined {
  try {
    return box.dataset.fileData ? JSON.parse(box.dataset.fileData) : undefined;
  } catch {
    return undefined;
  }
}
