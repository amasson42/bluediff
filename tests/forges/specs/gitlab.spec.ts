// The same cases as gitea.spec.ts, on GitLab. Both of its page designs must pass.

import type { Page } from '@playwright/test';
import { linkTo } from '../../../src/forge/link';
import { sha1 } from '../../../src/forge/sha1';
import { checkEnum, checkLink, checkList, expect, extension, openGraphIn, seed, test } from '../browser';

const { game, lfs, fork } = seed;
const notification = 'Content/WBP_Notification.uasset';
const homeScreen = 'Content/WBP_HomeScreen.uasset';
/** GitLab sends the browser to a bucket that refuses it: only the extension can download the file. */
const noLfs = !extension && /s3-refused/.test(process.env.FORGE_NAME!);

/** GitLab gives each file's box the fingerprint of its path for ID. */
const file = (page: Page, path: string) => page.locator(`[id="${sha1(new TextEncoder().encode(path))}"]`).first();
/** What GitLab says in place of a diff. */
const notShown = (page: Page, path: string) => file(page, path).locator('.rd-no-preview, .nothing-here-block').first();
const commit = (repo: string, id: string) => `${repo}/-/commit/${id}`;
const request = (repo: string, id: number, query = '') => `${repo}/-/merge_requests/${id}/diffs${query}`;

const openGraph = (page: Page, path: string) => openGraphIn(file(page, path));

for (const r of [game, lfs]) {
  const kind = r === game ? 'in git' : 'in LFS';

  test.describe(`a commit, ${kind}`, () => {
    test.skip(r === lfs && noLfs);
    test('changed file', async ({ page }) => {
      await page.goto(commit(r.repo, r.commits.changed));
      await expect(notShown(page, notification)).toBeVisible();
      const box = await openGraph(page, notification);
      await expect(box.locator('.pane')).toHaveCount(2);
      await expect(box.locator('.node.added')).toHaveCount(3);
      await expect(box.locator('.bluediff .link.added')).toHaveCount(4);
      await expect(notShown(page, notification)).toBeHidden();
      await file(page, notification).getByRole('button', { name: 'Hide graph' }).click();
      await expect(notShown(page, notification)).toBeVisible();
      await expect(box.locator('.pane').first()).toBeHidden();
    });

    test('added, deleted, renamed and moved files', async ({ page }) => {
      await page.goto(commit(r.repo, r.commits.added));
      const added = await openGraph(page, r.special);
      await expect(added.locator('.pane')).toHaveCount(1);
      await expect(added.locator('.node')).toHaveCount(83);
      await page.goto(commit(r.repo, r.commits.deleted));
      const deleted = await openGraph(page, 'Content/Old/BP_Deleted.uasset');
      await expect(deleted.locator('.pane')).toHaveCount(1);
      await expect(deleted.locator('.node')).not.toHaveCount(0);
      await page.goto(commit(r.repo, r.commits.renamed));
      await expect((await openGraph(page, 'Content/BP_After.uasset')).locator('.pane')).toHaveCount(2);
      await page.goto(commit(r.repo, r.commits.moved));
      await expect((await openGraph(page, 'Content/New/BP_Moved.uasset')).locator('.note')).toContainText('No difference');
    });

    test('first commit and merge commit', async ({ page }) => {
      await page.goto(commit(r.repo, r.root));
      await expect((await openGraph(page, notification)).locator('.pane')).toHaveCount(1);
      await page.goto(commit(r.repo, r.commits.merge));
      await expect((await openGraph(page, notification)).locator('.node.added')).toHaveCount(3);
    });

    test('a data table, a data asset, a string table, an actor, a map, a texture, a UI widget, and a kind that is not supported', async ({ page }) => {
      await page.goto(commit(r.repo, r.commits.mesh));
      await expect((await openGraph(page, 'Content/DT_Difficulty.uasset')).locator('tr.removed')).toContainText('Vanilla Difficulty');
      await expect((await openGraph(page, 'Content/DA_UI.uasset')).locator('tr.moved')).toHaveCount(1);
      await expect((await openGraph(page, 'Content/ST_Menu.uasset')).locator('tr.added')).toContainText('お気に入り');
      await expect((await openGraph(page, 'Content/__ExternalActors__/Map/0/AB/0Q1ZK3VXJ5.uasset')).locator('tr.changed')).toContainText('Z=95.0');
      await expect((await openGraph(page, 'Content/Stage.umap')).locator('.widget.added')).toHaveCount(1);
      await expect((await openGraph(page, 'Content/T_Checker.uasset')).locator('figure canvas')).toHaveCount(3);
      await expect((await openGraph(page, 'Content/WBP_HUD.uasset')).locator('.widget.removed')).toHaveCount(21);
      await checkEnum(await openGraph(page, 'Content/DA_Sword.uasset'));
      await openGraph(page, 'Content/BT_Old.uasset');
      await expect(file(page, 'Content/BT_Old.uasset').getByText('There is no asset here any more, only a link to its new place: /Game/DialogueSystem/Blueprints/Dialogues/DialogueGraphs/BT_Dialogue_01.BT_Dialogue_01.')).toBeVisible();
      await expect(notShown(page, 'Content/BT_Old.uasset')).toBeVisible();
    });
  });

  test.describe(`a merge request, ${kind}`, () => {
    test.skip(r === lfs && noLfs);
    test('shows only its own changes', async ({ page }) => {
      await page.goto(request(r.repo, r.pull));
      await expect((await openGraph(page, notification)).locator('.node.added')).toHaveCount(3);
      await expect((await openGraph(page, r.special)).locator('.node')).toHaveCount(83);
      await expect((await openGraph(page, 'Content/New/BP_Moved.uasset')).locator('.note')).toContainText('No difference');
      // It changed on main only.
      await expect(file(page, 'Content/WBP_HomeScreen.uasset')).toHaveCount(0);
      await expect(file(page, 'README.md').locator('.bluediff-button')).toHaveCount(0);
    });

    // Alone: the old design only draws the files near the window, and open graphs push the others away.
    test('the names of an enumeration', async ({ page }) => {
      await page.goto(request(r.repo, r.pull));
      await checkEnum(await openGraph(page, 'Content/DA_Sword.uasset'));
    });

    test('opened from another tab of the page', async ({ page }) => {
      await page.goto(`${r.repo}/-/merge_requests/${r.pull}`);
      await page.locator('.diffs-tab a').first().click();
      await expect((await openGraph(page, notification)).locator('.node.added')).toHaveCount(3);
    });

    test('one commit', async ({ page }) => {
      await page.goto(request(r.repo, r.pull, `?commit_id=${r.commits.changed}`));
      await expect((await openGraph(page, notification)).locator('.node.added')).toHaveCount(3);
    });

    test('one version, and two versions compared', async ({ page }) => {
      const { number, first, second } = r.versions;
      await page.goto(request(r.repo, number, `?diff_id=${first}`));
      await expect((await openGraph(page, notification)).locator('.node.added')).toHaveCount(3);
      await expect(file(page, r.special)).toHaveCount(0);
      await page.goto(request(r.repo, number, `?diff_id=${second}&start_sha=${r.commits.changed}`));
      const added = await openGraph(page, r.special);
      await expect(added.locator('.node')).toHaveCount(83);
      await expect(added.locator('.pane')).toHaveCount(1);
      await expect(file(page, notification)).toHaveCount(0);
    });

    test('a file far down the page', async ({ page }) => {
      await page.goto(request(r.repo, r.largePull));
      await expect(async () => {
        // The old design only draws the files that are in view.
        await page.mouse.move(1000, 700);
        await page.mouse.wheel(0, 4000);
        await expect(file(page, notification).locator('.bluediff-button')).toBeVisible({ timeout: 200 });
      }).toPass({ timeout: 40_000, intervals: [50] });
      await expect((await openGraph(page, notification)).locator('.node.added')).toHaveCount(3);
      // No other file may get its button.
      const others = await page.locator('.bluediff-button').count();
      expect(others).toBe(1);
    });
  });

  const alone = (page: Page) => page.locator('.file-holder').filter({ has: page.locator('.blob-viewer') });
  test(`the page of a file, ${kind}`, async ({ page }) => {
    test.skip(r === lfs && noLfs);
    const box = alone(page);
    for (const ref of ['change', r.head]) {
      await page.goto(`${r.repo}/-/blob/${ref}/Content/DA_Sword.uasset`);
      await checkEnum(await openGraphIn(box));
    }
  });

  test(`the page of a file with special characters, ${kind}`, async ({ page }) => {
    test.skip(r === lfs && noLfs);
    const box = alone(page);
    await page.goto(`${r.repo}/-/blob/change/${r.special.split('/').map(encodeURIComponent).join('/')}`);
    await expect((await openGraphIn(box)).locator('.node')).toHaveCount(83);
    await box.getByRole('button', { name: 'Hide graph' }).click();
    await expect(box.getByText(/^\s*Download \(/)).toBeVisible();
  });

  test(`the page of a file, from the list of files, ${kind}`, async ({ page }) => {
    test.skip(r === lfs && noLfs);
    const box = alone(page);
    await page.goto(`${r.repo}/-/tree/change/Content`);
    await page.evaluate(() => ((window as any).same = true));
    await page.locator('.tree-content-holder, .tree-holder').getByRole('link', { name: 'DA_Sword.uasset' }).first().click();
    await expect(box.locator('a[href*="/raw/"][href*="DA_Sword.uasset"]').first()).toBeAttached();
    await checkEnum(await openGraphIn(box));
    expect(await page.evaluate(() => (window as any).same)).toBe(true);
    // No button on a page without an asset.
    await page.goto(`${r.repo}/-/blob/change/README.md`);
    await expect(box).toBeVisible();
    await expect(page.locator('.bluediff-button')).toHaveCount(0);
  });

  test(`a merge request with a conflict, ${kind}`, async ({ page }) => {
    test.skip(r === lfs && noLfs);
    await page.goto(request(r.repo, r.conflict.pull));
    const button = (path: string) => file(page, path).getByRole('button', { name: 'Conflict', exact: true });
    await expect(button(homeScreen)).toHaveCount(1);
    // Before any graph is open: GitLab removes the files that are far from what the window shows.
    // The same change on both sides, and a change on one side only.
    for (const path of ['Content/WBP_HUD.uasset', notification]) {
      await expect(file(page, path).locator('.bluediff-button')).toHaveCount(1);
      await expect(button(path)).toHaveCount(0);
    }
    const both = await openGraphIn(file(page, homeScreen), 'Conflict');
    await expect(both.locator('.pane-title')).toHaveText(['◀ trunk', 'Common ancestor', 'Merge request ▶']);
    await expect(both.locator('.lists h2').first()).toHaveText('Conflicts (1)');
    await expect(both.locator('.pane').first().locator('.node.by-conflict')).toHaveCount(1);
    await expect(both.locator('.note')).toHaveCount(1);
    const gone = await openGraphIn(file(page, 'Content/DT_Difficulty.uasset'), 'Conflict');
    await expect(gone.locator('.note')).toContainText('"trunk" deletes this file');
    await expect(gone.locator('tr.removed')).toContainText('Vanilla Difficulty');
    await expect((await openGraph(page, homeScreen)).locator('.pane:visible')).toHaveCount(2);
  });

  test(`a conflict with several common ancestors, ${kind}`, async ({ page }) => {
    test.skip(r === lfs && noLfs);
    await page.goto(request(r.repo, r.conflict.crossed));
    const crossed = await openGraphIn(file(page, homeScreen), 'Conflict');
    await expect(crossed.locator('.pane')).toHaveCount(3);
    await expect(crossed.locator('.note').first()).toContainText('several common ancestors');
  });

  test.describe(`a compare page, ${kind}`, () => {
    test.skip(r === lfs && noLfs);
    test('only incoming changes', async ({ page }) => {
      await page.goto(`${r.repo}/-/compare/main...change`);
      const changed = await openGraph(page, notification);
      await expect(changed.locator('.pane')).toHaveCount(2);
      await expect(changed.locator('.node.added')).toHaveCount(3);
      await expect((await openGraph(page, r.special)).locator('.node')).toHaveCount(83);
      // In LFS, git only sees short pointers, and takes this file for a renamed one.
      if (r === game) await expect((await openGraph(page, 'Content/Old/BP_Deleted.uasset')).locator('.pane')).toHaveCount(1);
      await expect((await openGraph(page, 'Content/BP_After.uasset')).locator('.pane')).toHaveCount(2);
      // It changed on main only.
      await expect(file(page, homeScreen)).toHaveCount(0);
    });

    test('all changes since the source', async ({ page }) => {
      for (const range of ['main...change?straight=true', `${r.moved}..${r.head}`]) {
        const answer = await page.goto(`${r.repo}/-/compare/${range}`);
        // Older versions only have the first address.
        if (!range.includes('...') && answer!.status() === 404) continue;
        // The change on main shows backwards.
        const main = await openGraph(page, homeScreen);
        await expect(main.locator('.pane')).toHaveCount(2);
        await expect(main.locator('.node.removed, .node.changed')).not.toHaveCount(0);
        await expect((await openGraph(page, notification)).locator('.node.added')).toHaveCount(3);
      }
    });
  });
}

test('a compare page between a fork and its original', async ({ page }) => {
  test.skip(noLfs);
  const { id } = await (await page.request.get(`api/v4/projects/${encodeURIComponent(fork.repo)}`)).json();
  for (const range of ['main...from-fork?', 'main...from-fork?straight=true&']) {
    await page.goto(`bob/lfs/-/compare/${range}from_project_id=${id}`);
    const box = await openGraph(page, homeScreen);
    await expect(box.locator('.pane'), range).toHaveCount(2);
    await expect(box.locator('.node.changed'), range).not.toHaveCount(0);
  }
});

test('a compare page between a fork and its original, which has moved on since', async ({ page }) => {
  test.skip(noLfs);
  const { id } = await (await page.request.get(`api/v4/projects/${encodeURIComponent(fork.repo)}`)).json();
  // The fork does not have this commit.
  await page.goto(`bob/lfs/-/compare/ahead...from-fork?from_project_id=${id}`);
  await expect((await openGraph(page, homeScreen)).locator('.node.changed')).not.toHaveCount(0);
  await expect(file(page, notification)).toHaveCount(0);
  await page.goto(`bob/lfs/-/compare/ahead...from-fork?straight=true&from_project_id=${id}`);
  await expect((await openGraph(page, notification)).locator('.node.removed')).toHaveCount(3);
});

test('a merge request from a fork, whose LFS files are in the fork', async ({ page }) => {
  test.skip(noLfs);
  await page.goto(request(fork.repo, fork.pull));
  const box = await openGraph(page, 'Content/WBP_HomeScreen.uasset');
  await expect(box.locator('.pane')).toHaveCount(2);
  await expect(box.locator('.node.changed')).not.toHaveCount(0);
});

test('a conflict in a merge request from a fork, whose LFS files are in the fork', async ({ page }) => {
  test.skip(noLfs);
  await page.goto(request(fork.repo, fork.conflict));
  const box = await openGraphIn(file(page, homeScreen), 'Conflict');
  await expect(box.locator('.pane-title')).toHaveText(['◀ trunk', 'Common ancestor', 'Merge request ▶']);
  await expect(box.locator('.lists h2').first()).toHaveText('Conflicts (1)');
});

test('LFS file missing, then found on a second try', async ({ page }) => {
  test.skip(noLfs);
  await page.route('**/-/raw/**', (r) => r.fulfill({ status: 404 }));
  await page.goto(commit(lfs.repo, lfs.commits.changed));
  await openGraph(page, notification);
  await expect(file(page, notification).getByRole('status').filter({ hasText: 'git lfs push' })).toBeVisible();
  await expect(notShown(page, notification)).toBeVisible();
  await page.unroute('**/-/raw/**');
  const box = await openGraph(page, notification);
  await expect(box.locator('.node.added')).toHaveCount(3);
});

test('S3 refuses the browser', async ({ page }) => {
  test.skip(!noLfs);
  await page.goto(commit(lfs.repo, lfs.commits.changed));
  await openGraph(page, notification);
  await expect(file(page, notification).getByRole('status').filter({ hasText: 'proxy_download' })).toBeVisible();
  await expect(notShown(page, notification)).toBeVisible();
});

test('the list of all assets, and a link to a node', async ({ page }) => {
  await page.goto(commit(game.repo, game.commits.mesh));
  await checkList(page);
  await page.goto(request(game.repo, game.pull));
  await checkLink(page, file(page, notification));
});

test('a link to a file far down the page', async ({ page }) => {
  await page.goto(linkTo(request(game.repo, game.largePull), { path: notification }));
  // In its place when the page has it, or in the list: the old design only draws the files that are in view.
  const panes = extension ? page.frameLocator('.bluediff-frame').first().locator('.pane') : page.locator('.bluediff .pane');
  await expect(panes.first()).toBeInViewport({ timeout: 40_000 });
  await expect(page.locator('.bluediff-frame, .bluediff')).toHaveCount(1);
});

test('the graph pushes the next files down', async ({ page }) => {
  await page.goto(request(game.repo, game.pull));
  const name = 'Content/BP_After.uasset';
  const box = await openGraph(page, name);
  await expect(box.locator('.pane').first()).toBeVisible();
  await expect(async () => {
    const frames = await page.locator('diff-file, .diff-file.file-holder').evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).filter((b) => b.height > 0).map((b) => [b.top, b.bottom] as const).sort((a, b) => a[0] - b[0]));
    for (let i = 1; i < frames.length; i++) expect(frames[i]![0]).toBeGreaterThanOrEqual(frames[i - 1]![1] - 1);
  }).toPass({ timeout: 5000 });
});
