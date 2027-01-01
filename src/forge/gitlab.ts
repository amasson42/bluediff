// GitLab. Its web pages and its API both accept the browser's login.
//
// Two page designs exist. The new one says in each file's box which paths and commits it compares. The old one does not:
// the paths come from the lists that the page itself uses, and the commits from the API.
// A compare page only has names of branches. The API gives their commits.

import { DownloadError, isAsset, type Adapter, type ChangedFile, type Conflict, type FilePaths, type Versions } from './adapter';
import { decodePath, download, encodePath, notFound, remember } from './download';
import { sha1 } from './sha1';

interface Refs { base?: string; head: string }
interface Paths { old_path: string; new_path: string }
/** The list of files that a merge request's page uses. */
interface Files { diff_files: (Paths & { conflict_type?: string | null })[]; target_branch_name?: string }
/** What a box of the new design says about itself. */
interface FileData extends Paths { diff_refs?: { base_sha: string; head_sha: string }; diff_lines_path?: string }
/** A project, as an address of its pages and one of the API. */
interface Project { pages: string; api: string }
interface Compare { from: string; to: string; straight: boolean; fromProject?: string }

/** The commit, merge request, comparison or file in an address, with what the user chose to compare. `source` is a branch, a tag or a commit, then the path of the file. */
export function gitlabPage(path: string, query = ''): { project: string; commit?: string; request?: string; version?: string | null; start?: string | null; list?: string; compare?: Compare; source?: string } | undefined {
  // A page with a list of files becomes the one of a file without loading.
  const source = /^(.*?\/[^/]+)\/-\/(?:blob|tree)\/(.+)$/.exec(path);
  if (source) return { project: source[1]!, source: decodePath(source[2]!) };
  const [, of, from, dots, to] = /^(.*?\/[^/]+)\/-\/compare\/(.+?)(\.\.\.?)(.+)$/.exec(path) ?? [];
  if (of && from && to) {
    const options = new URLSearchParams(query);
    return { project: of, compare: { from: decodePath(from), to: decodePath(to), straight: dots === '..' || options.get('straight') === 'true', fromProject: options.get('from_project_id') || undefined } };
  }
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
  const root = new URL(search, location.href).pathname.replace(/\/(-\/)?search\/opensearch.*|[^/]*$/, '');
  const projects = `${root}/api/v4/projects`;
  const api = `${projects}/${id}`;
  const once = remember();
  const fresh = async <T>(address: string): Promise<T> => {
    const answer = await download(address);
    if (!answer) throw notFound();
    return JSON.parse(await answer.text());
  };
  const json = <T>(address: string) => once(address, () => fresh<T>(address));

  /** The commit and the path of the page of one file. A name of a branch can have slashes, so only the page's own "Permalink" says where the path starts. */
  const single = () => {
    const page = here();
    if (!page?.source) return undefined;
    const links = [...document.querySelectorAll<HTMLElement>('[data-clipboard-text*="/-/blob/"], a[href*="/-/blob/"]')].map((e) => e.dataset.clipboardText ?? e.getAttribute('href')!);
    for (const link of [location.href, ...links]) {
      const { pathname } = new URL(link, location.href);
      const [, commit, path] = /\/-\/blob\/([0-9a-f]{40,64})\/(.+)$/.exec(pathname) ?? [];
      // The page can show the next file before it changes the link.
      if (commit && path && pathname.startsWith(`${page.project}/-/`) && `/${page.source}`.endsWith(`/${decodePath(path)}`)) return { commit, path: decodePath(path) };
    }
    return undefined;
  };

  let asked = false;
  const files = () => {
    const out: ChangedFile[] = [];
    if (here()?.source) {
      const box = document.querySelector<HTMLElement>('#fileHolder, .blob-content-holder .file-holder');
      const [actions, body] = [box?.querySelector<HTMLElement>('.file-actions'), box?.querySelector<HTMLElement>('.blob-viewer')];
      const path = actions && body ? single()?.path : undefined;
      return box && actions && body && isAsset(path) ? [{ box, actions, body, oldPath: path!, newPath: path! }] : [];
    }
    const add = (box: HTMLElement, paths: Paths | undefined, actions: string, body: string) => {
      const [top, content] = [box.querySelector<HTMLElement>(actions), box.querySelector<HTMLElement>(body)];
      if (top && content && paths && isAsset(paths.new_path)) out.push({ box, actions: top, body: content, oldPath: paths.old_path, newPath: paths.new_path });
    };
    for (const box of document.querySelectorAll<HTMLElement>('diff-file[data-file-data]')) add(box, fileData(box), '.rd-diff-file-info', '.rd-diff-file-body');
    for (const box of document.querySelectorAll<HTMLElement>('.diff-file.file-holder')) {
      const { path = decodePath(/\/-\/blob\/[0-9a-f]+\/(.*)\/diff$/.exec(box.dataset.blobDiffPath ?? '')?.[1] ?? '') } = box.dataset;
      add(box, { old_path: path, new_path: path }, '.file-actions', '.diff-content');
    }
    // A branch can move while the page is open, so its commit is asked now and not at the first click.
    const compare = here()?.compare;
    if (compare && out.length && !asked) (asked = true), comparison(compare).catch(() => {});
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

  const commonAncestor = async (project: string, a: string, b: string) =>
    (await json<{ id?: string }>(`${project}/repository/merge_base?refs[]=${a}&refs[]=${b}`)).id;

  /** The two commits of a compare page. `from` is where the old one is: in another project when `a..b` goes across a fork. */
  const comparison = (compare: Compare) => once('comparison', async (): Promise<{ base: string; head: string; from?: Project }> => {
    const other = compare.fromProject && compare.fromProject !== id ? `${projects}/${compare.fromProject}` : undefined;
    const commit = async (project: string, name: string) => (await json<{ id: string }>(`${project}/repository/commits/${encodeURIComponent(name)}`)).id;
    const [from, head] = await Promise.all([commit(other ?? api, compare.from), commit(api, compare.to)]);
    if (compare.straight) {
      const pages = other && `${root}/${encodePath((await json<{ path_with_namespace: string }>(other)).path_with_namespace)}`;
      return { base: from, head, from: other && pages ? { pages, api: other } : undefined };
    }
    const base = other ? await forkPoint(compare.fromProject!, other, from, head) : await commonAncestor(api, from, head);
    if (!base) throw new DownloadError('not_found', 'Bluediff could not find the last commit that these two versions share. Open a merge request to see the graph.');
    return { base, head };
  });

  /** The commits of the other side that the new commits of `head` start from. */
  const startsOf = async (from: string, head: string, options = '') => {
    const { commits } = await json<{ commits: { id: string; parent_ids: string[] }[] }>(`${api}/repository/compare?from=${from}&to=${head}${options}`);
    const own = new Set(commits.map((c) => c.id));
    return [...new Set(commits.flatMap((c) => c.parent_ids))].filter((parent) => !own.has(parent));
  };

  /** Whether all these commits are in the history of `commit`. */
  const holds = async (commit: string, all: string[], project: string) =>
    (await Promise.all(all.map((c) => c === commit || commonAncestor(project, c, commit).then((found) => found === c)))).every(Boolean);

  /**
   * The common ancestor of a commit here and one in another project. The API only compares two commits of one project.
   * So: take what is new here, and the commits it starts from. Each must be in the other project's history, and one must hold all the others.
   */
  const forkPoint = async (otherId: string, other: string, from: string, head: string) => {
    const starts = await startsOf(from, head, `&from_project_id=${otherId}`);
    // Each start is compared with all the others. A branch that was merged this often is not worth hundreds of requests.
    if (starts.length > 10 || !(await holds(from, starts, other))) return undefined;
    for (const start of starts) if (await holds(start, starts, api)) return start;
    return undefined;
  };

  /** The changed files, from the lists that the page itself uses. */
  const listed = async (): Promise<Paths[]> => {
    const page = here();
    if (page?.compare) {
      const { base, head, from } = await comparison(page.compare);
      return (await json<{ diffs: Paths[] }>(`${api}/repository/compare?from=${base}&to=${head}&straight=true${from ? `&from_project_id=${page.compare.fromProject}` : ''}`)).diffs;
    }
    if (page?.list) return (await json<Files>(page.list)).diff_files;
    const out: Paths[] = [];
    for (let i = 1; page?.commit && out.length === (i - 1) * 100; i++) out.push(...(await json<Paths[]>(`${api}/repository/commits/${page.commit}/diff?per_page=100&page=${i}`)));
    return out;
  };
  const all = async () => here()?.source ? undefined : (await listed()).map((f) => ({ oldPath: f.old_path, newPath: f.new_path }));

  /** The old design only shows the new path. The box has its fingerprint for ID. */
  const paths = async (file: Partial<ChangedFile> & FilePaths): Promise<Paths> => {
    const list = await listed();
    const found = (file.box && list.find((f) => sha1(new TextEncoder().encode(f.new_path)) === file.box!.id)) ?? list.find((f) => f.new_path === file.newPath);
    if (!found) throw notFound();
    return found;
  };

  const at = async (commit: string, path: string, { pages, api: project }: Project = { pages: here()!.project, api }): Promise<Blob | undefined> => {
    const found = await download(`${pages}/-/raw/${commit}/${encodePath(path)}`);
    if (found) return found;
    // The same answer for a file that does not exist and for one that LFS does not have.
    if (await download(`${project}/repository/files/${encodeURIComponent(path)}/raw?ref=${commit}`)) {
      throw new DownloadError('lfs_missing', 'This file is stored in LFS, but GitLab does not have it. Its author has to run "git lfs push --all" to this project.');
    }
    return undefined;
  };

  const beside = async (file: Partial<ChangedFile>, path: string) => {
    const compare = here()?.compare;
    const shown = single()?.commit ?? (compare ? await comparison(compare) : ((file.box && fileData(file.box)?.diff_refs?.head_sha) || (await refs())));
    return at(typeof shown === 'string' ? shown : shown.head, path);
  };

  const versions = async (file: Partial<ChangedFile> & FilePaths): Promise<Versions> => {
    const alone = single();
    if (alone) {
      const after = await at(alone.commit, file.newPath);
      if (!after) throw notFound();
      return { after };
    }
    const data = file.box && fileData(file.box);
    const compare = here()?.compare;
    if (compare) {
      const { base, head, from } = await comparison(compare);
      // The box names the commit it shows: the new one, or the old one for a deleted file.
      const shown = /\/-\/blob\/([0-9a-f]{40,64})\//.exec(data?.diff_lines_path ?? file.box?.dataset.blobDiffPath ?? '')?.[1];
      if (file.box && shown !== head && shown !== base) throw new DownloadError('not_found', 'These branches have changed since the page was opened. Reload the page.');
      const { old_path, new_path } = data ?? (await paths(file));
      const [before, after] = await Promise.all([at(base, old_path, from), at(head, new_path)]);
      if (!before && !after) throw notFound();
      return { before, after };
    }
    const [{ base, head }, { old_path, new_path }] = data
      ? [data.diff_refs ? { base: data.diff_refs.base_sha, head: data.diff_refs.head_sha } : await refs(), data]
      : await Promise.all([refs(), paths(file)]);
    const [before, after] = await Promise.all([base ? at(base, old_path) : undefined, at(head, new_path)]);
    if (!before && !after) throw notFound();
    return { before, after };
  };

  /** Only for the newest version of a whole merge request: this is what will be merged. */
  const request = () => {
    const page = here();
    return page?.request && !page.version && !page.start ? page : undefined;
  };

  const conflicts = async () => {
    const page = request();
    if (!page?.list) return new Set<string>();
    const named = ({ diff_files }: Files) => diff_files.filter((f) => f.conflict_type);
    let files = await json<Files>(page.list);
    let found = named(files);
    if (!found.length) {
      // GitLab looks for conflicts when somebody opens the merge request. Until it has finished, its list names none.
      let status = '';
      for (let i = 0; i < 15 && !/^can(not)?_be_merged$/.test(status); i++) {
        if (i) await new Promise((done) => setTimeout(done, 1000));
        status = (await fresh<{ merge_status: string }>(`${api}/merge_requests/${page.request}`)).merge_status;
      }
      if (status !== 'cannot_be_merged') return new Set<string>();
      files = await fresh<Files>(page.list);
      found = named(files);
      if (!found.length) found = await changedTwice(files);
    }
    return new Set(found.flatMap((f) => [f.old_path, f.new_path]));
  };

  /**
   * The files that both sides changed, and that are not the same in the end. Old versions of GitLab know that a merge request
   * has a conflict, but cannot name the files when one of them is binary. Git never merges a binary file, so this is the same list.
   */
  const changedTwice = async ({ diff_files, target_branch_name: name }: Files) => {
    if (!name) return [];
    const [{ base, head }, { id: target }] = await Promise.all([refs(), json<{ id: string }>(`${api}/repository/commits/${encodeURIComponent(name)}`)]);
    const changes = async (from: string, to: string) => (await json<{ diffs: Paths[] }>(`${api}/repository/compare?from=${from}&to=${to}&straight=true`)).diffs;
    if (!base) return [];
    const [theirs, different] = await Promise.all([changes(base, target), changes(target, head)]);
    // A file that the target only moved is not in conflict, and is not followed.
    const changed = new Set(theirs.filter((f) => f.old_path === f.new_path).map((f) => f.old_path));
    const left = new Set(different.flatMap((f) => [f.old_path, f.new_path]));
    return diff_files.filter((f) => changed.has(f.old_path) && (left.has(f.old_path) || left.has(f.new_path)));
  };

  const conflict = async (file: ChangedFile): Promise<Conflict> => {
    const page = request();
    const name = page?.list && (await json<Files>(page.list)).target_branch_name;
    if (!name) throw notFound();
    const { id: target } = await json<{ id: string }>(`${api}/repository/commits/${encodeURIComponent(name)}`);
    const { old_path } = fileData(file.box) ?? (await paths(file));
    const [both, found, several] = await Promise.all([versions(file), at(target, old_path), manyAncestors(target).catch(() => false)]);
    const note = several ? 'These two branches have several common ancestors, because they were merged into each other before. GitLab chose one of them, so some changes may be shown on the wrong side.' : undefined;
    return { ...both, target: { name, file: found }, request: 'Merge request', note };
  };

  /** Whether the merge request starts from several commits of its target, none of which holds the others. */
  const manyAncestors = async (target: string) => {
    const { head } = await refs();
    const starts = await startsOf(target, head);
    if (starts.length < 2 || starts.length > 10) return false;
    return !(await Promise.all(starts.map((start) => holds(start, starts, api)))).some(Boolean);
  };

  return { buttonClass: 'gl-button btn btn-default btn-sm', files, all, versions, beside, conflicts, conflict };
}

function fileData(box: HTMLElement): FileData | undefined {
  try {
    return box.dataset.fileData ? JSON.parse(box.dataset.fileData) : undefined;
  } catch {
    return undefined;
  }
}
