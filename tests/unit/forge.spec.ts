import { expect, test } from '@playwright/test';
import { parseDiff } from '../../src/forge/diff-file';
import { createHash } from 'node:crypto';
import { giteaPage } from '../../src/forge/gitea';
import { gitlabPage } from '../../src/forge/gitlab';
import { blobId } from '../../src/forge/sha1';

test('knows which pages have a diff', () => {
  const sha = 'a'.repeat(40);
  const other = 'b'.repeat(40);
  expect(giteaPage(`/me/game/commit/${sha}`)).toEqual({ kind: 'commits', repo: '/me/game', after: sha });
  expect(giteaPage(`/git/me/game/commit/${sha}`)).toEqual({ kind: 'commits', repo: '/git/me/game', after: sha });
  expect(giteaPage('/me/game/pulls/12/files')).toEqual({ kind: 'pull', repo: '/me/game', number: '12' });
  expect(giteaPage(`/me/game/pulls/12/commits/${sha}`)).toEqual({ kind: 'commits', repo: '/me/game', before: undefined, after: sha });
  expect(giteaPage(`/me/game/pulls/12/files/${sha}`)).toEqual({ kind: 'pull', repo: '/me/game', number: '12', until: sha });
  expect(giteaPage(`/me/game/pulls/12/files/${sha}..${other}`)).toEqual({ kind: 'commits', repo: '/me/game', before: sha, after: other });
  for (const path of ['/', '/me/game', '/me/game/pulls/12', '/me/game/pulls/12/commits', '/me/game/pulls', `/me/game/wiki/commit/${sha}`, `/me/game/src/commit/${sha}/a.uasset`]) {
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
  // The other tabs: the changes can open later, without a new page.
  expect(gitlabPage('/a/b/-/merge_requests/12')).toMatchObject({ request: '12' });
  expect(gitlabPage('/a/b/-/issues/12')).toBeUndefined();
  expect(gitlabPage(`/a/b/commit/${id}`)).toBeUndefined();
  // GitLab's addresses are not Gitea's.
  expect(giteaPage(`/a/b/-/commit/${id}`)).toBeUndefined();
});
