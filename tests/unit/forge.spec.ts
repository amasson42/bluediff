import { expect, test } from '@playwright/test';
import { isAsset } from '../../src/forge/adapter';
import { pathOf } from '../../src/forge/beside';
import { parseDiff } from '../../src/forge/diff-file';
import { createHash } from 'node:crypto';
import { giteaPage } from '../../src/forge/gitea';
import { gitlabPage } from '../../src/forge/gitlab';
import { blobId } from '../../src/forge/sha1';

test('knows which files are assets', () => {
  expect(['Content/A.uasset', 'Content/Maps/City.umap', 'B.UASSET'].every(isAsset)).toBe(true);
  expect(['README.md', 'Content/A.uasset.txt', 'umap', 'Content/A.uexp', ''].some(isAsset)).toBe(false);
});

test('finds the file of another asset of the project', () => {
  const from = ['/Game/Items/DA_Sword', 'Projects/Demo/Content/Items/DA_Sword.uasset'] as const;
  expect(pathOf('/Game/Data/E_Color', ...from)).toBe('Projects/Demo/Content/Data/E_Color.uasset');
  // A repository that only has the content.
  expect(pathOf('/Game/Data/E_Color', '/Game/Items/DA_Sword', 'Items/DA_Sword.uasset')).toBe('Data/E_Color.uasset');
  // A file that is not where its package says.
  expect(pathOf('/Game/Data/E_Color', '/Game/Old/DA_Sword', 'Demo/Content/New/DA_Sword.uasset')).toBe('Demo/Content/Data/E_Color.uasset');
  expect(pathOf('/Game/Data/E_Color', '/Game/Old/DA_Sword', 'New/DA_Sword.uasset')).toBeUndefined();
  // A plugin has its own folder, which only its own files show.
  expect(pathOf('/Tools/Data/E_Color', '/Tools/DA_Sword', 'Plugins/Tools/Content/DA_Sword.uasset')).toBe('Plugins/Tools/Content/Data/E_Color.uasset');
  expect(pathOf('/Tools/Data/E_Color', ...from)).toBeUndefined();
  for (const wanted of ['/Game/../../E_Color', '/Game//E_Color', '/Game', 'E_Color', '']) expect(pathOf(wanted, ...from), wanted).toBeUndefined();
});

test('knows which pages have a diff', () => {
  const sha = 'a'.repeat(40);
  const other = 'b'.repeat(40);
  expect(giteaPage(`/me/game/commit/${sha}`)).toEqual({ kind: 'commits', repo: '/me/game', after: sha });
  expect(giteaPage(`/git/me/game/commit/${sha}`)).toEqual({ kind: 'commits', repo: '/git/me/game', after: sha });
  expect(giteaPage('/me/game/pulls/12/files')).toEqual({ kind: 'pull', repo: '/me/game', number: '12' });
  expect(giteaPage(`/me/game/pulls/12/commits/${sha}`)).toEqual({ kind: 'commits', repo: '/me/game', before: undefined, after: sha });
  expect(giteaPage(`/me/game/pulls/12/files/${sha}`)).toEqual({ kind: 'pull', repo: '/me/game', number: '12', until: sha });
  expect(giteaPage(`/me/game/pulls/12/files/${sha}..${other}`)).toEqual({ kind: 'commits', repo: '/me/game', before: sha, after: other });
  // Branches can have any name, and a repository can be called "compare".
  for (const range of ['main...change', 'main..change', `${sha}...${other}`, `main...bob/game:x/compare/commit/${sha}`, 'feature/x']) {
    expect(giteaPage(`/me/game/compare/${range}`), range).toEqual({ kind: 'compare', repo: '/me/game' });
  }
  expect(giteaPage('/git/me/game/compare/main...change')).toEqual({ kind: 'compare', repo: '/git/me/game' });
  for (const path of [`commit/${sha}/a.uasset`, 'branch/main', 'branch/feature/compare/x/a.uasset', 'tag/v1.0..2/a.uasset']) expect(giteaPage(`/git/me/game/src/${path}`), path).toEqual({ kind: 'source', repo: '/git/me/game' });
  expect(giteaPage('/me/game/compare/src/branch/x')).toEqual({ kind: 'compare', repo: '/me/game' });
  expect(giteaPage(`/git/me/compare/commit/${sha}`)).toEqual({ kind: 'commits', repo: '/git/me/compare', after: sha });
  expect(giteaPage(`/git/me/compare/pulls/12/files/${sha}..${other}`)).toMatchObject({ kind: 'commits', repo: '/git/me/compare' });
  for (const path of ['/', '/me/game', '/me/game/compare', '/me/game/pulls/12', '/me/game/pulls/12/commits', '/me/game/pulls', `/me/game/wiki/commit/${sha}`]) {
    expect(giteaPage(path), path).toBeUndefined();
  }
});

test('reads every kind of change in a diff', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((x) => x.repeat(64));
  const pointer = (oid: string, size: number) => `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${size}\n`;
  const entries = parseDiff(`diff --git a/Content/A b/c.uasset b/Content/A b/c.uasset
index 1111111..2222222 100644
--- a/Content/A b/c.uasset
+++ b/Content/A b/c.uasset
@@ -1,3 +1,3 @@
 version https://git-lfs.github.com/spec/v1
-oid sha256:${a}
-size 1
+oid sha256:${b}
+size 2
diff --git a/new.uasset b/new.uasset
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/new.uasset
@@ -0,0 +1,3 @@
+version https://git-lfs.github.com/spec/v1
+oid sha256:${c}
+size 3
diff --git a/old.uasset b/moved.uasset
similarity index 100%
rename from old.uasset
rename to moved.uasset
diff --git "a/\\303\\234 \\"x\\".uasset" "b/\\303\\234 \\"x\\".uasset"
deleted file mode 100644
index ${'4'.repeat(40)}..${'0'.repeat(40)}
GIT binary patch
literal 0
diff --git a/notes.txt b/notes.txt
index 5555555..6666666 100644
--- a/notes.txt
+++ b/notes.txt
@@ -1 +1,2 @@
-diff --git a/fake b/fake
+oid sha256:${a}
`);
  expect(entries).toEqual([
    { oldPath: 'Content/A b/c.uasset', newPath: 'Content/A b/c.uasset', added: false, deleted: false, oldId: '1111111', newId: '2222222', oldPointer: pointer(a!, 1), newPointer: pointer(b!, 2) },
    { oldPath: 'new.uasset', newPath: 'new.uasset', added: true, deleted: false, oldId: '0000000', newId: '3333333', newPointer: pointer(c!, 3) },
    { oldPath: 'old.uasset', newPath: 'moved.uasset', added: false, deleted: false },
    { oldPath: 'Ü "x".uasset', newPath: 'Ü "x".uasset', added: false, deleted: true, oldId: '4'.repeat(40), newId: '0'.repeat(40) },
    { oldPath: 'notes.txt', newPath: 'notes.txt', added: false, deleted: false, oldId: '5555555', newId: '6666666' },
  ]);
});

test('computes the ID that git gives to a file', () => {
  // The real pointer of a test repository, whose ID git shortened to 3957c32.
  expect(blobId('version https://git-lfs.github.com/spec/v1\noid sha256:e629094276b91fc01c6df53330070b023ef2b2dfb0730ee65ee10f1f62e675eb\nsize 597194\n')).toMatch(/^3957c32/);
  for (const length of [0, 1, 40, 47, 48, 55, 56, 63, 64, 65, 119, 120, 1000]) {
    const text = 'é'.repeat(length % 7) + 'x'.repeat(length);
    const expected = createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0${text}`).digest('hex');
    expect(blobId(text), String(length)).toBe(expected);
  }
});

test('recognizes the pages of GitLab', () => {
  const id = 'a'.repeat(40);
  expect(gitlabPage(`/studio/games/shooter/-/commit/${id}`)).toEqual({ project: '/studio/games/shooter', commit: id, list: undefined });
  expect(gitlabPage('/git/a/b/-/merge_requests/12/diffs', '?diff_id=5&start_sha=abc')).toMatchObject({ project: '/git/a/b', request: '12', version: '5', start: 'abc', list: '/git/a/b/-/merge_requests/12/diffs_metadata.json?diff_id=5&start_sha=abc' });
  expect(gitlabPage('/a/b/-/merge_requests/12/diffs', `?commit_id=${id}`)).toMatchObject({ commit: id });
  expect(gitlabPage('/a/b/-/compare/main...feature%2Fx')).toEqual({ project: '/a/b', compare: { from: 'main', to: 'feature/x', straight: false, fromProject: undefined } });
  expect(gitlabPage('/a/b/-/compare/v1.0..v1.1', '?from_project_id=7')).toEqual({ project: '/a/b', compare: { from: 'v1.0', to: 'v1.1', straight: true, fromProject: '7' } });
  expect(gitlabPage('/a/b/-/compare/v1.0...v1.1', '?straight=true')).toMatchObject({ compare: { from: 'v1.0', to: 'v1.1', straight: true } });
  // The page where the branches are chosen.
  expect(gitlabPage('/a/b/-/compare')).toBeUndefined();
  // The other tabs: the changes can open later, without a new page.
  expect(gitlabPage('/a/b/-/merge_requests/12')).toMatchObject({ request: '12' });
  expect(gitlabPage('/a/b/-/issues/12')).toBeUndefined();
  expect(gitlabPage('/a/b/-/blob/feature/x/Content/My%20Map.umap')).toEqual({ project: '/a/b', source: 'feature/x/Content/My Map.umap' });
  expect(gitlabPage('/a/b/-/blob/x/-/compare/main...y/A.uasset')).toMatchObject({ source: 'x/-/compare/main...y/A.uasset' });
  expect(gitlabPage(`/a/b/commit/${id}`)).toBeUndefined();
  // GitLab's addresses are not Gitea's.
  expect(giteaPage(`/a/b/-/commit/${id}`)).toBeUndefined();
});
