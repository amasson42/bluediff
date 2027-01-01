import type { Page } from '@playwright/test';
import { checkEnum, checkLateLink, checkLink, checkList, expect, extension, openGraphIn, seed, test } from '../browser';

const { game, lfs, fork } = seed;
const notification = 'Content/WBP_Notification.uasset';
const homeScreen = 'Content/WBP_HomeScreen.uasset';
/** SERVE_DIRECT with a bucket that refuses the browser: Gitea has another way to send LFS files, Forgejo only works with the extension. */
const noLfs = !extension && /forgejo.*s3-refused/.test(process.env.FORGE_NAME!);

const file = (page: Page, path: string) => page.locator('[data-new-filename]').and(page.locator(`[data-new-filename=${JSON.stringify(path)}]`));
const notShown = (page: Page, path: string) => file(page, path).getByText('Binary file not shown');

const openGraph = (page: Page, path: string) => openGraphIn(file(page, path));

for (const r of [game, lfs]) {
  const kind = r === game ? 'in git' : 'in LFS';

  test.describe(`a commit, ${kind}`, () => {
    test.skip(r === lfs && noLfs);
    test('changed file', async ({ page }) => {
      await page.goto(`${r.repo}/commit/${r.commits.changed}`);
      const name = 'Content/WBP_Notification.uasset';
      await expect(notShown(page, name)).toBeVisible();
      const box = await openGraph(page, name);
      await expect(box.locator('.pane')).toHaveCount(2);
      await expect(box.locator('.node.added')).toHaveCount(3);
      await expect(box.locator('.link.added')).toHaveCount(4);
      await expect(notShown(page, name)).toBeHidden();
      // After a click in the graph, the wheel zooms it. With the extension, the graph is in a frame, which has its own focus.
      const drawing = box.locator('.pane > svg').first();
      const view = () => drawing.locator('> g').getAttribute('transform');
      await drawing.scrollIntoViewIfNeeded();
      await drawing.click({ position: { x: 20, y: 200 } });
      const start = await view();
      await page.mouse.wheel(0, 200);
      await expect.poll(view).not.toBe(start);
      await file(page, name).getByRole('button', { name: 'Hide graph' }).click();
      await expect(notShown(page, name)).toBeVisible();
      await expect(box.locator('.pane').first()).toBeHidden();
      await file(page, name).getByRole('button', { name: 'Graph', exact: true }).click();
      await expect(box.locator('.pane').first()).toBeVisible();
    });

    test('added file, with special characters', async ({ page }) => {
      await page.goto(`${r.repo}/commit/${r.commits.added}`);
      const box = await openGraph(page, r.special);
      await expect(box.locator('.pane')).toHaveCount(1);
      await expect(box.locator('.node')).toHaveCount(83);
      await expect(box.locator('.legend')).toBeHidden();
    });

    test('deleted file', async ({ page }) => {
      await page.goto(`${r.repo}/commit/${r.commits.deleted}`);
      const box = await openGraph(page, 'Content/Old/BP_Deleted.uasset');
      await expect(box.locator('.pane')).toHaveCount(1);
      await expect(box.locator('.node')).not.toHaveCount(0);
    });

    test('renamed and moved files', async ({ page }) => {
      await page.goto(`${r.repo}/commit/${r.commits.renamed}`);
      const box = await openGraph(page, 'Content/BP_After.uasset');
      await expect(box.locator('.node')).not.toHaveCount(0);
      const renamed = await file(page, 'Content/BP_After.uasset').evaluate((e) => (e as HTMLElement).dataset.oldFilename !== (e as HTMLElement).dataset.newFilename);
      // Git sees a rename when enough of the file is the same. An LFS pointer is too short for that.
      await expect(box.locator('.pane')).toHaveCount(renamed ? 2 : 1);

      await page.goto(`${r.repo}/commit/${r.commits.moved}`);
      const moved = await openGraph(page, 'Content/New/BP_Moved.uasset');
      await expect(moved.locator('.note')).toContainText('No difference');
    });

    test('first commit and merge commit', async ({ page }) => {
      await page.goto(`${r.repo}/commit/${r.root}`);
      const first = await openGraph(page, 'Content/WBP_Notification.uasset');
      await expect(first.locator('.pane')).toHaveCount(1);
      await page.goto(`${r.repo}/commit/${r.commits.merge}`);
      const merged = await openGraph(page, 'Content/WBP_Notification.uasset');
      await expect(merged.locator('.node.added')).toHaveCount(3);
    });

    test('a data table, a data asset, a string table, an actor, a map, a texture, a UI widget, and a kind that is not supported', async ({ page }) => {
      await page.goto(`${r.repo}/commit/${r.commits.mesh}`);
      await expect((await openGraph(page, 'Content/DT_Difficulty.uasset')).locator('tr.removed')).toContainText('Vanilla Difficulty');
      await expect((await openGraph(page, 'Content/DA_UI.uasset')).locator('tr.moved')).toHaveCount(1);
      await expect((await openGraph(page, 'Content/ST_Menu.uasset')).locator('tr.added')).toContainText('お気に入り');
      await expect((await openGraph(page, 'Content/__ExternalActors__/Map/0/AB/0Q1ZK3VXJ5.uasset')).locator('tr.changed')).toContainText('Z=95.0');
      await expect((await openGraph(page, 'Content/Stage.umap')).locator('.widget.added')).toHaveCount(1);
      await expect((await openGraph(page, 'Content/T_Checker.uasset')).locator('figure canvas')).toHaveCount(3);
      await expect((await openGraph(page, 'Content/WBP_HUD.uasset')).locator('.widget.removed')).toHaveCount(21);
      await checkEnum(await openGraph(page, 'Content/DA_Sword.uasset'));
      const name = 'Content/BT_Old.uasset';
      await openGraph(page, name);
      await expect(file(page, name).getByRole('status')).toHaveText('There is no asset here any more, only a link to its new place: /Game/DialogueSystem/Blueprints/Dialogues/DialogueGraphs/BT_Dialogue_01.BT_Dialogue_01.');
      await expect(notShown(page, name)).toBeVisible();
    });
  });

  test.describe(`a pull request, ${kind}`, () => {
    test.skip(r === lfs && noLfs);
    test('shows only its own changes', async ({ page }) => {
      await page.goto(`${r.repo}/pulls/${r.pull}/files`);
      await expect(page.locator('.bluediff-button').first()).toBeVisible();
      const names = await page.locator('[data-new-filename]').evaluateAll((all) =>
        all.filter((e) => e.querySelector('.bluediff-button')).map((e) => (e as HTMLElement).dataset.newFilename!));
      expect(names).toContain('Content/WBP_Notification.uasset');
      expect(names).toContain(r.special);
      expect(names).not.toContain('README.md');
      // It changed on main only.
      expect(names).not.toContain('Content/WBP_HomeScreen.uasset');

      const changed = await openGraph(page, 'Content/WBP_Notification.uasset');
      await expect(changed.locator('.node.added')).toHaveCount(3);
      // The graph also shows in a file that the reader has folded.
      const fold = file(page, r.special).locator('.fold-file');
      // Two steps, as in openGraphIn: the graph that is already open would get the click.
      await fold.scrollIntoViewIfNeeded();
      await fold.click();
      await expect(file(page, r.special).locator('.diff-file-body').first()).toBeHidden();
      const added = await openGraph(page, r.special);
      await expect(added.locator('.node')).toHaveCount(83);
      const deleted = await openGraph(page, 'Content/Old/BP_Deleted.uasset');
      await expect(deleted.locator('.pane')).toHaveCount(1);
      const moved = await openGraph(page, 'Content/New/BP_Moved.uasset');
      await expect(moved.locator('.note')).toContainText('No difference');
      await checkEnum(await openGraph(page, 'Content/DA_Sword.uasset'));
    });

    test('the page of a file', async ({ page }) => {
      const box = page.locator('.non-diff-file-content');
      for (const ref of ['branch/change', `commit/${r.head}`]) {
        await page.goto(`${r.repo}/src/${ref}/Content/DA_Sword.uasset`);
        await checkEnum(await openGraphIn(box));
      }
      await page.goto(`${r.repo}/src/branch/change/${r.special.split('/').map(encodeURIComponent).join('/')}`);
      await expect((await openGraphIn(box)).locator('.node')).toHaveCount(83);
      await box.getByRole('button', { name: 'Hide graph' }).click();
      await expect(box.getByText(/^View raw$/i)).toBeVisible();

      // New versions have a tree of files, and a click in it does not load a page.
      await page.goto(`${r.repo}/src/branch/change/Content/WBP_Notification.uasset`);
      await expect(box.locator('.bluediff-button')).toHaveCount(1);
      await expect(page.locator('.bluediff-list-button')).toHaveCount(0);
      const other = page.locator('.repo-view-file-tree-container a', { hasText: 'DA_Sword.uasset' });
      if (await page.locator('.repo-view-file-tree-container').count()) {
        await page.evaluate(() => ((window as any).same = true));
        await other.click();
        // The address changes first, then the page.
        await expect(box.locator('a[href*="/src/commit/"][href$="DA_Sword.uasset"]').first()).toBeAttached();
        await checkEnum(await openGraphIn(box));
        expect(await page.evaluate(() => (window as any).same)).toBe(true);
      }
      // No button on a page without an asset.
      await page.goto(`${r.repo}/src/branch/change/README.md`);
      await expect(box).toBeVisible();
      await expect(page.locator('.bluediff-button')).toHaveCount(0);
    });

    test('a file that the page loads later', async ({ page }) => {
      await page.goto(`${r.repo}/pulls/${r.largePull}/files`);
      const name = 'Content/WBP_Notification.uasset';
      await expect(file(page, name)).toHaveCount(0);
      // Gitea loads the rest at once or in large parts, Forgejo 20 files at a time.
      await expect(async () => {
        if (await file(page, name).count()) return;
        await page.locator('#diff-show-more-files').click({ timeout: 1000 });
        await expect(file(page, name)).toHaveCount(1, { timeout: 500 });
      }).toPass({ timeout: 30_000 });
      const box = await openGraph(page, name);
      await expect(box.locator('.node.added')).toHaveCount(3);
    });

    test('one commit, and a range of commits', async ({ page }) => {
      const one = await page.goto(`${r.repo}/pulls/${r.pull}/commits/${r.commits.changed}`);
      test.skip(one!.status() === 404, 'This version of the forge does not have these pages.');
      await expect((await openGraph(page, 'Content/WBP_Notification.uasset')).locator('.node.added')).toHaveCount(3);
      await page.goto(`${r.repo}/pulls/${r.pull}/files/${r.commits.changed}..${r.commits.deleted}`);
      await expect((await openGraph(page, 'Content/Old/BP_Deleted.uasset')).locator('.node')).not.toHaveCount(0);
      await expect((await openGraph(page, r.special)).locator('.node')).toHaveCount(83);
    });
    test('the first commits only', async ({ page }) => {
      const shown = await page.goto(`${r.repo}/pulls/${r.pull}/files/${r.commits.renamed}`);
      test.skip(shown!.status() === 404, 'This version of the forge does not have this page.');
      await expect((await openGraph(page, 'Content/WBP_Notification.uasset')).locator('.node.added')).toHaveCount(3);
      await expect((await openGraph(page, r.special)).locator('.node')).toHaveCount(83);
      await expect((await openGraph(page, 'Content/Old/BP_Deleted.uasset')).locator('.pane')).toHaveCount(1);
      const renamed = await file(page, 'Content/BP_After.uasset').evaluate((e) => (e as HTMLElement).dataset.oldFilename !== (e as HTMLElement).dataset.newFilename);
      await expect((await openGraph(page, 'Content/BP_After.uasset')).locator('.pane')).toHaveCount(renamed ? 2 : 1);

      // These changes are not in the pull request as a whole, and it starts at a newer commit than the one it was made from.
      await page.goto(`${r.repo}/pulls/${r.undone.pull}/files/${r.undone.first}`);
      const changed = await openGraph(page, 'Content/WBP_Notification.uasset');
      await expect(changed.locator('.pane')).toHaveCount(2);
      await expect(changed.locator('.node.added')).toHaveCount(3);
      const added = await openGraph(page, 'Content/BP_Short.uasset');
      await expect(added.locator('.pane')).toHaveCount(1);
      await expect(added.locator('.node')).toHaveCount(83);
      // Main changed this one before it was merged: the forge shows that change backwards.
      const main = await openGraph(page, 'Content/WBP_HomeScreen.uasset');
      await expect(main.locator('.pane')).toHaveCount(2);
      await expect(main.locator('.node.removed, .node.changed')).not.toHaveCount(0);
    });

  });

  test(`a pull request with a conflict, ${kind}`, async ({ page }) => {
    test.skip(r === lfs && noLfs);
    await page.goto(`${r.repo}/pulls/${r.conflict.pull}/files`);
    const button = (path: string) => file(page, path).getByRole('button', { name: 'Conflict', exact: true });
    const both = await openGraphIn(file(page, homeScreen), 'Conflict');
    await expect(both.locator('.pane-title')).toHaveText(['◀ trunk', 'Common ancestor', 'Pull request ▶']);
    await expect(both.locator('.lists h2').first()).toHaveText('Conflicts (1)');
    await expect(both.locator('.pane').first().locator('.node.by-conflict')).toHaveCount(1);
    await expect(both.locator('.note')).toHaveCount(1);
    const gone = await openGraphIn(file(page, 'Content/DT_Difficulty.uasset'), 'Conflict');
    await expect(gone.locator('.note')).toContainText('"trunk" deletes this file');
    await expect(gone.locator('tr.removed')).toContainText('Vanilla Difficulty');
    // The same change on both sides, and a change on one side only.
    for (const path of ['Content/WBP_HUD.uasset', notification]) {
      await expect(file(page, path).locator('.bluediff-button')).toHaveCount(1);
      await expect(button(path)).toHaveCount(0);
    }
    await expect((await openGraph(page, homeScreen)).locator('.pane:visible')).toHaveCount(2);

    await page.goto(`${r.repo}/pulls/${r.conflict.crossed}/files`);
    const crossed = await openGraphIn(file(page, homeScreen), 'Conflict');
    await expect(crossed.locator('.pane')).toHaveCount(3);
  });

  test.describe(`a compare page, ${kind}`, () => {
    test.skip(r === lfs && noLfs);
    test('from the common ancestor', async ({ page }) => {
      await page.goto(`${r.repo}/compare/main...compared`);
      const changed = await openGraph(page, notification);
      await expect(changed.locator('.pane')).toHaveCount(2);
      await expect(changed.locator('.node.added')).toHaveCount(3);
      await expect((await openGraph(page, r.special)).locator('.node')).toHaveCount(83);
      await expect((await openGraph(page, 'Content/Old/BP_Deleted.uasset')).locator('.pane')).toHaveCount(1);
      await expect((await openGraph(page, 'Content/New/BP_Moved.uasset')).locator('.note')).toContainText('No difference');
      // It changed on main only.
      await expect(file(page, homeScreen)).toHaveCount(0);
    });

    test('directly, between branches and between commits', async ({ page }) => {
      for (const range of ['main..compared', `${r.moved}..${r.head}`]) {
        await page.goto(`${r.repo}/compare/${range}`);
        // The change on main shows backwards.
        const main = await openGraph(page, homeScreen);
        await expect(main.locator('.pane')).toHaveCount(2);
        await expect(main.locator('.node.removed, .node.changed')).not.toHaveCount(0);
        await expect((await openGraph(page, notification)).locator('.node.added')).toHaveCount(3);
      }
      // The other way around: the same change, removed.
      await page.goto(`${r.repo}/compare/compared..main`);
      await expect((await openGraph(page, notification)).locator('.node.removed')).toHaveCount(3);
      await expect((await openGraph(page, r.special)).locator('.pane')).toHaveCount(1);
    });
  });
}

test('a compare page between a fork and its original, both ways', async ({ page }) => {
  test.skip(noLfs);
  // The new file is only in the LFS of the fork.
  const back = `bob/lfs/compare/from-fork..${fork.repo}:main`;
  for (const address of [`${fork.repo}/compare/main...bob/lfs:from-fork`, `${fork.repo}/compare/main..bob/lfs:from-fork`, back]) {
    await page.goto(address);
    // Gitea from 1.24 shows no file when the new side has no commit of its own.
    if (address === back && !(await page.locator('[data-new-filename]').count())) continue;
    const box = await openGraph(page, homeScreen);
    await expect(box.locator('.pane'), address).toHaveCount(2);
    await expect(box.locator('.node.changed'), address).not.toHaveCount(0);
  }
});

test('a pull request from a fork, whose LFS files are in the fork', async ({ page }) => {
  test.skip(noLfs);
  await page.goto(`${fork.repo}/pulls/${fork.pull}/files`);
  const box = await openGraph(page, 'Content/WBP_HomeScreen.uasset');
  await expect(box.locator('.pane')).toHaveCount(2);
  await expect(box.locator('.node.changed')).not.toHaveCount(0);
});

test('a conflict in a pull request from a fork, whose LFS files are in the fork', async ({ page }) => {
  test.skip(noLfs);
  await page.goto(`${fork.repo}/pulls/${fork.conflict}/files`);
  const box = await openGraphIn(file(page, homeScreen), 'Conflict');
  await expect(box.locator('.pane-title')).toHaveText(['◀ trunk', 'Common ancestor', 'Pull request ▶']);
  await expect(box.locator('.lists h2').first()).toHaveText('Conflicts (1)');
});

test('the list of all assets, and a link to a node', async ({ page }) => {
  await page.goto(`${game.repo}/commit/${game.commits.mesh}`);
  await checkList(page);
  await page.goto(`${game.repo}/pulls/${game.pull}/files`);
  await checkLink(page, file(page, notification));
});

test('the list has the files that the page has not loaded, and a link opens them', async ({ page }) => {
  await page.goto(`${game.repo}/pulls/${game.pull}/files`);
  // As when a page is too long: this file is not in it.
  await expect(file(page, notification).locator('.bluediff-button').first()).toBeVisible();
  await file(page, notification).evaluate((box) => box.remove());
  await checkLateLink(page, notification);
});

test('loads the viewer only when it is opened, and works from the keyboard', async ({ page }) => {
  test.skip(extension, 'About the files that the forge serves.');
  const requests: string[] = [];
  page.on('request', (r) => /bluediff/.test(r.url()) && requests.push(r.url().replace(/.*\/bluediff\//, '').replace(/\?.*/, '')));
  await page.goto(`${game.repo}/commit/${game.commits.changed}`);
  const button = page.locator('.bluediff-button');
  await expect(button).toBeVisible();
  expect(requests).toEqual(['bluediff.js']);
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.pane')).toHaveCount(2);
  await expect(button).toHaveAttribute('aria-expanded', 'true');
});

for (const [theme, background, graph] of [['light', '#fff', 'rgb(238, 240, 242)'], ['dark', '#111', 'rgb(26, 28, 31)']] as const) {
  test(`follows the ${theme} theme of the forge, not of the system`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme === 'light' ? 'dark' : 'light' });
    await page.goto(`${game.repo}/commit/${game.commits.changed}`);
    await page.evaluate((color) => (document.body.style.background = color), background);
    const box = await openGraph(page, 'Content/WBP_Notification.uasset');
    await expect(box.locator('.bluediff')).toHaveCSS('color-scheme', theme);
    await expect(box.locator('.pane').first()).toHaveCSS('background-color', graph);
    await expect(box.locator('.node:not(.added) > .body').first()).toHaveCSS('fill', theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(38, 41, 46)');
    await expect(box.locator('.bluediff .link').first()).not.toHaveCSS('stroke', 'none');
  });
}

test.describe('when something fails, the page keeps working and says why', () => {
  const name = 'Content/WBP_Notification.uasset';

  test('LFS file missing, then found on a second try', async ({ page }) => {
    test.skip(noLfs);
    // What the forge does when it does not have the file.
    const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${'0'.repeat(64)}\nsize 5\n`;
    await page.route('**/media/**', (r) => r.fulfill({ body: pointer }));
    await page.goto(`${lfs.repo}/pulls/${lfs.pull}/files`);
    await openGraph(page, name);
    await expect(file(page, name).getByRole('status')).toContainText('git lfs push');
    await expect(notShown(page, name)).toBeVisible();
    await page.unroute('**/media/**');
    const box = await openGraph(page, name);
    await expect(box.locator('.node.added')).toHaveCount(3);
    await expect(file(page, name).locator('.bluediff-holder > [role=status]')).toHaveCount(0);
  });

  test('download blocked', async ({ page }) => {
    await page.route(/\/media\/|\/info\/lfs\//, (r) => r.abort());
    await page.goto(`${lfs.repo}/commit/${lfs.commits.changed}`);
    const box = await openGraph(page, name);
    // The extension downloads it itself.
    if (extension) await expect(box.locator('.node.added')).toHaveCount(3);
    else await expect(file(page, name).getByRole('status')).toContainText('SERVE_DIRECT');
  });

  test('S3 refuses the browser', async ({ page }) => {
    test.skip(!noLfs);
    await page.goto(`${lfs.repo}/pulls/${lfs.pull}/files`);
    await openGraph(page, name);
    await expect(file(page, name).getByRole('status')).toContainText('SERVE_DIRECT');
    await expect(notShown(page, name)).toBeVisible();
  });

  test('viewer missing', async ({ page }) => {
    test.skip(extension, 'About the files that the forge serves.');
    await page.route('**/bluediff/open-*.js', (r) => r.fulfill({ status: 404 }));
    await page.goto(`${game.repo}/commit/${game.commits.changed}`);
    await openGraph(page, name);
    await expect(file(page, name).getByRole('status')).toBeVisible();
    await expect(notShown(page, name)).toBeVisible();
  });

  test('script broken', async ({ page, errors }) => {
    test.skip(extension, 'About the files that the forge serves.');
    await page.route('**/bluediff/bluediff.js*', (r) => r.fulfill({ contentType: 'text/javascript', body: 'throw new Error("broken")' }));
    await page.goto(`${game.repo}/commit/${game.commits.changed}`);
    await expect(notShown(page, name)).toBeVisible();
    await expect(page.locator('.bluediff-button')).toHaveCount(0);
    await file(page, name).locator('.fold-file').click();
    await expect(notShown(page, name)).toBeHidden();
    expect(errors.splice(0)).toEqual(['broken']);
  });
});
