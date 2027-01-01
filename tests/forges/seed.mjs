// Fills a forge with private test repositories, with real `git push`es, and writes what the tests need to know.
// `game` keeps its Blueprints in git, `lfs` in LFS. Both have the same history:
//
//   main    root ── moves on (HomeScreen changes: the pull request must not show it)
//             └── change: one commit per kind of change, then a pull request to main
//
// `lfs` also has a pull request from Bob's fork, whose files are only in the fork.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';

const { FORGE_API: url = process.env.FORGE_URL, FORGE_NAME: name } = process.env;
const asset = (f) => readFileSync(`parser/tests/assets/${f.endsWith('.umap') ? f : `${f}.uasset`}`);
const password = 'only-for-tests-1';
const onGitlab = process.env.FORGE_KIND === 'gitlab';
const login = (user) => `Basic ${btoa(`${user}:${password}`)}`;

async function api(method, path, body, user = 'alice') {
  const response = await fetch(`${url}api/${onGitlab ? 'v4' : 'v1'}/${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(onGitlab ? { 'PRIVATE-TOKEN': `only-for-tests-${user}` } : { Authorization: login(user) }) },
    body: body && JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : undefined;
}

const gitea = {
  create: (repo) => api('POST', 'user/repos', { name: repo.split('/')[1], private: true, default_branch: 'main' }),
  async pull(repo, title, branch, source, base) {
    await api('GET', `repos/${source}/branches/${branch}`);
    const head = source === repo ? branch : `${source.split('/')[0]}:${branch}`;
    return (await api('POST', `repos/${repo}/pulls`, { title, head, base }, source.split('/')[0])).number;
  },
  addReader: (repo, user) => api('PUT', `repos/${repo}/collaborators/${user}`, { permission: 'read' }, repo.split('/')[0]),
  fork: (repo, user) => api('POST', `repos/${repo}/forks`, {}, user),
};

const id = encodeURIComponent;
const gitlab = {
  create: (repo) => api('POST', 'projects', { name: repo.split('/')[1], visibility: 'private' }),
  async pull(repo, title, branch, source, base) {
    await api('GET', `projects/${id(source)}/repository/branches/${branch}`, undefined, source.split('/')[0]);
    const { id: target } = await api('GET', `projects/${id(repo)}`);
    return (await api('POST', `projects/${id(source)}/merge_requests`, { title, source_branch: branch, target_branch: base, target_project_id: target }, source.split('/')[0])).iid;
  },
  async addReader(repo, user) {
    const [{ id: user_id }] = await api('GET', `users?username=${user}`);
    await api('POST', `projects/${id(repo)}/members`, { user_id, access_level: 20 }, repo.split('/')[0]);
  },
  fork: (repo, user) => api('POST', `projects/${id(repo)}/fork`, {}, user),
};
const forge = onGitlab ? gitlab : gitea;

/** Forges finish some work a moment after they answer: a pushed branch, or the owner of a new fork. */
async function eventually(task) {
  for (let i = 0; ; i++) {
    try {
      return await task();
    } catch (e) {
      if (i === 40) throw e;
      await new Promise((done) => setTimeout(done, 500));
    }
  }
}

const openPull = (repo, title, branch, source = repo, base = 'main') => eventually(() => forge.pull(repo, title, branch, source, base));

/** Sends a file to LFS like the git-lfs client, and returns the pointer to commit. */
async function upload(repo, user, content) {
  const oid = createHash('sha256').update(content).digest('hex');
  const type = 'application/vnd.git-lfs+json';
  const batch = await fetch(`${url}${repo}.git/info/lfs/objects/batch`, {
    method: 'POST',
    headers: { Accept: type, 'Content-Type': type, Authorization: login(user) },
    body: JSON.stringify({ operation: 'upload', transfers: ['basic'], objects: [{ oid, size: content.length }] }),
  });
  if (!batch.ok) throw new Error(`LFS: ${batch.status} ${await batch.text()}`);
  const { actions, error } = (await batch.json()).objects[0];
  if (error) throw new Error(`LFS: ${JSON.stringify(error)}`);
  if (actions?.upload) {
    // `fetch` sets this one itself.
    const headers = Object.fromEntries(Object.entries(actions.upload.header ?? {}).filter(([name]) => name.toLowerCase() !== 'transfer-encoding'));
    const sent = await fetch(actions.upload.href.replace(/^https?:\/\/[^/]+\/(git(lab)?\/)?/, url), { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/octet-stream' }, body: content });
    if (!sent.ok) throw new Error(`LFS upload: ${sent.status} ${await sent.text()}`);
  }
  return Buffer.from(`version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${content.length}\n`);
}

function clone(repo, user) {
  const folder = mkdtempSync(join(tmpdir(), 'seed-'));
  const git = (...args) => execFileSync('git', ['-C', folder, '-c', `http.extraHeader=Authorization: ${login(user)}`, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  execFileSync('git', ['init', '-q', '-b', 'main', folder]);
  git('config', 'user.name', user);
  git('config', 'user.email', `${user}@example.com`);
  git('remote', 'add', 'origin', `${url}${repo}.git`);
  const commit = (message) => {
    git('add', '-A');
    git('commit', '-q', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  const write = (path, content) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
  };
  return { folder, git, commit, write };
}

async function fill(repo, lfs) {
  await forge.create(repo);
  const { folder, git, commit, write } = clone(repo, 'alice');
  const put = async (path, name) => write(path, lfs ? await upload(repo, 'alice', asset(name)) : asset(name));
  const special = 'Content/Ünï #1 & 100%/BP "Enemy"+.uasset';

  write('README.md', '# Test\n');
  if (lfs) write('.gitattributes', '*.uasset filter=lfs diff=lfs merge=lfs -text\n*.umap filter=lfs diff=lfs merge=lfs -text\n');
  await put('Content/WBP_Notification.uasset', '5.6_WBP_Notification_v1');
  await put('Content/WBP_HomeScreen.uasset', '5.8_WBP_HomeScreen_v1');
  await put('Content/Old/BP_Deleted.uasset', '5.3_Helm_BP');
  await put('Content/BP_Before.uasset', '5.8_WBP_HomeScreen_v2');
  await put('Content/BP_Moved.uasset', '5.7_WBP_FriendEntry');
  await put('Content/DT_Difficulty.uasset', '5.7_DT_GameDifficulty_v1');
  await put('Content/WBP_HUD.uasset', '5.5_WBP_HUD_v1');
  await put('Content/DA_UI.uasset', '5.5_DA_UI');
  await put('Content/ST_Menu.uasset', '5.5_ST_GDM_Japanese_v1');
  await put('Content/__ExternalActors__/Map/0/AB/0Q1ZK3VXJ5.uasset', '5.8_PlayerStart_v1');
  await put('Content/Stage.umap', '5.8_L_KPS_Stage_v1.umap');
  await put('Content/T_Checker.uasset', '5.4_T_UVChecker_v1');
  // What the sword calls "NewEnumerator0" has its name in this file. It is another enumeration of the same project, at the place of the real one.
  await put('Content/Blueprint/Inventory/DataType/E_InventoryItemType.uasset', '5.4_E_DamageType');
  const root = commit('First');

  await put('Content/WBP_HomeScreen.uasset', '5.8_WBP_HomeScreen_v3');
  const moved = commit('Main moves on');
  git('push', '-q', 'origin', 'main');

  git('checkout', '-q', '-b', 'change', root);
  const commits = {};
  await put('Content/WBP_Notification.uasset', '5.6_WBP_Notification');
  commits.changed = commit(`Change the notification\n\nAfter ${root}`);
  await put(special, '5.2_BP_Enemy');
  commits.added = commit('Add an enemy');
  rmSync(join(folder, 'Content/Old/BP_Deleted.uasset'));
  commits.deleted = commit('Delete a Blueprint');
  rmSync(join(folder, 'Content/BP_Before.uasset'));
  await put('Content/BP_After.uasset', '5.8_WBP_HomeScreen_v3');
  commits.renamed = commit('Rename and change a Blueprint');
  mkdirSync(join(folder, 'Content/New'));
  renameSync(join(folder, 'Content/BP_Moved.uasset'), join(folder, 'Content/New/BP_Moved.uasset'));
  commits.moved = commit('Only move a Blueprint');
  await put('Content/BT_Old.uasset', '4.27_Redirector');
  await put('Content/DT_Difficulty.uasset', '5.7_DT_GameDifficulty');
  await put('Content/WBP_HUD.uasset', '5.5_WBP_HUD');
  await put('Content/DA_UI.uasset', '5.6_DA_UI');
  await put('Content/ST_Menu.uasset', '5.5_ST_GDM_Japanese');
  await put('Content/__ExternalActors__/Map/0/AB/0Q1ZK3VXJ5.uasset', '5.8_PlayerStart');
  await put('Content/Stage.umap', '5.8_L_KPS_Stage.umap');
  await put('Content/T_Checker.uasset', '5.4_T_UVChecker');
  await put('Content/DA_Sword.uasset', '5.4_DA_Sword');
  commits.mesh = commit('Change other kinds of assets');
  write('README.md', '# Changed\n');
  const head = (commits.text = commit('Change the text'));
  // `compared` has no pull request: with one, Gitea's compare page only shows a link to it.
  git('push', '-q', 'origin', 'change', 'change:compared');
  const pull = await openPull(repo, 'Change Blueprints', 'change');

  // More files than the forge shows at once: the page loads the last one later.
  git('checkout', '-q', '-b', 'large', 'main');
  for (let i = 0; i < 120; i++) write(`A/file ${String(i).padStart(3, '0')}.txt`, `${i}\n`);
  await put('Content/WBP_Notification.uasset', '5.6_WBP_Notification');
  commits.large = commit('Many files');
  git('checkout', '-q', 'main');
  git('merge', '-q', '--no-ff', '-m', 'Merge', 'change', '-X', 'theirs');
  git('checkout', '-q', '-b', 'merged');
  commits.merge = git('rev-parse', 'HEAD');
  git('push', '-q', 'origin', 'large', 'merged');
  const largePull = await openPull(repo, 'Many files', 'large');
  // A merge request that grew: GitLab can show each of its versions, and compare them.
  let versions;
  if (onGitlab) {
    git('push', '-q', 'origin', `${commits.changed}:refs/heads/versions`);
    const number = await openPull(repo, 'Two versions', 'versions');
    const versionOf = (head) => eventually(async () => {
      const all = await api('GET', `projects/${id(repo)}/merge_requests/${number}/versions`);
      const found = all.find((v) => v.head_commit_sha === head);
      if (!found) throw new Error('This version is not there yet');
      return found.id;
    });
    const first = await versionOf(commits.changed);
    git('push', '-q', 'origin', `${commits.added}:refs/heads/versions`);
    const second = await versionOf(commits.added);
    versions = { number, first, second };
  }
  // A pull request that merges main halfway, then undoes its own changes: as a whole, it changes nothing.
  let undone;
  if (!onGitlab) {
    git('checkout', '-q', '-b', 'undone', root);
    await put('Content/WBP_Notification.uasset', '5.6_WBP_Notification');
    await put('Content/BP_Short.uasset', '5.2_BP_Enemy');
    const first = commit('Try something');
    git('merge', '-q', '--no-ff', '-m', 'Merge main', 'main');
    git('checkout', '-q', 'main', '--', 'Content/WBP_Notification.uasset');
    rmSync(join(folder, 'Content/BP_Short.uasset'));
    commit('Undo it');
    git('push', '-q', 'origin', 'undone');
    undone = { first, pull: await openPull(repo, 'Undone', 'undone') };
  }
  // Both sides of this pull request changed the same files. `trunk` is its target, so that main stays as the other tests need it.
  git('checkout', '-q', '-b', 'trunk', root);
  await put('Content/WBP_HomeScreen.uasset', '5.8_WBP_HomeScreen_v3');
  await put('Content/WBP_HUD.uasset', '5.5_WBP_HUD');
  rmSync(join(folder, 'Content/DT_Difficulty.uasset'));
  const trunk = commit('Trunk moves on');
  git('checkout', '-q', '-b', 'collides', root);
  await put('Content/WBP_HomeScreen.uasset', '5.8_WBP_HomeScreen');
  await put('Content/WBP_HUD.uasset', '5.5_WBP_HUD');
  await put('Content/DT_Difficulty.uasset', '5.7_DT_GameDifficulty');
  await put('Content/WBP_Notification.uasset', '5.6_WBP_Notification');
  const collides = commit('Change the same files');
  git('push', '-q', 'origin', 'trunk', 'collides');
  const conflict = { trunk, collides, pull: await openPull(repo, 'A conflict', 'collides', repo, 'trunk') };
  // Two branches that were merged into each other: they have two last common commits.
  const merge = (commit) => git('merge', '-q', '--no-ff', '-m', 'Merge', commit);
  git('checkout', '-q', '-b', 'cross-a', root);
  write('a.txt', 'a\n');
  const a = commit('In a');
  git('checkout', '-q', '-b', 'cross-b', root);
  write('b.txt', 'b\n');
  const b = commit('In b');
  merge(a);
  await put('Content/WBP_HomeScreen.uasset', '5.8_WBP_HomeScreen');
  commit('Change it in b');
  git('checkout', '-q', 'cross-a');
  merge(b);
  await put('Content/WBP_HomeScreen.uasset', '5.8_WBP_HomeScreen_v3');
  commit('Change it in a');
  git('push', '-q', 'origin', 'cross-a', 'cross-b');
  conflict.crossed = await openPull(repo, 'Crossed', 'cross-b', repo, 'cross-a');
  return { conflict, versions, undone, repo, root, moved, head, commits, pull, largePull, special };
}

const seeded = { password, game: await fill('alice/game', false), lfs: await fill('alice/lfs', true) };

await forge.addReader('alice/lfs', 'bob');
await eventually(() => forge.fork('alice/lfs', 'bob'));
await eventually(() => forge.addReader('bob/lfs', 'alice'));
const fork = clone('bob/lfs', 'bob');
await eventually(() => fork.git('pull', '-q', 'origin', 'main'));
fork.write('Content/WBP_HomeScreen.uasset', await upload('bob/lfs', 'bob', asset('5.8_WBP_HomeScreen')));
fork.commit('Change it in a fork');
fork.git('push', '-q', 'origin', 'main', 'main:from-fork');
// The original moves on after the fork: `ahead` is main with one more commit, which the fork does not have.
const original = clone('alice/lfs', 'alice');
original.git('pull', '-q', 'origin', 'main');
original.write('Content/WBP_Notification.uasset', await upload('alice/lfs', 'alice', asset('5.6_WBP_Notification')));
original.commit('Move on after the fork');
original.git('push', '-q', 'origin', 'main:ahead');
// A conflict with `trunk` of the original.
fork.git('checkout', '-q', '-b', 'fork-collides', seeded.lfs.root);
fork.write('Content/WBP_HomeScreen.uasset', await upload('bob/lfs', 'bob', asset('5.8_WBP_HomeScreen')));
fork.commit('Change it in a fork too');
fork.git('push', '-q', 'origin', 'fork-collides');
seeded.fork = { repo: 'alice/lfs', pull: await openPull('alice/lfs', 'From a fork', 'main', 'bob/lfs'), conflict: await openPull('alice/lfs', 'A conflict from a fork', 'fork-collides', 'bob/lfs', 'trunk') };

mkdirSync('test-results/forges', { recursive: true });
writeFileSync(`test-results/forges/${name}.json`, JSON.stringify(seeded, null, 2));
console.log(`${name}: ready`);
