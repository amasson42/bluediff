import { expect, test as base, type FrameLocator, type Page } from '@playwright/test';

const test = base.extend<{ code: Page }>({
  code: async ({ page }, use) => {
    // The server starts at the same time as the tests.
    await expect(async () => void (await page.goto('/'))).toPass({ timeout: 40_000 });
    await expect(page.locator('.scm-view, .explorer-viewlet').first()).toBeVisible({ timeout: 30_000 });
    await use(page);
  },
});

const webviews = (page: Page) => page.locator('iframe.webview.ready');
/** The page inside of a webview. */
const inside = (page: Page, side: 'original' | 'modified' | '') => page.frameLocator(`iframe.webview.ready${side && `.${side}`}`).frameLocator('#active-frame');

/** A click on the icon of the open view would close it. */
async function openView(page: Page, name: string, content: string) {
  if (!(await page.locator(content).first().isVisible())) await page.locator(`.activitybar [aria-label^="${name}"]`).first().click();
}

async function openChange(page: Page, group: 'Staged Changes' | 'Changes', name: string) {
  await openView(page, 'Source Control', '.scm-view');
  const rows = page.locator('.scm-view .monaco-list-row');
  await expect(rows.filter({ hasText: 'WBP_Unstaged' })).toBeVisible({ timeout: 25_000 }); // Git is slow while the server starts.
  const row = rows.filter({ hasText: name });
  await (group === 'Changes' ? row.last() : row.first()).click();
}

const lists = async (frame: FrameLocator) => (await frame.locator('.lists').innerText()).replace(/\s+/g, ' ');

/** Both halves show their own side of the same diff. */
async function expectPair(page: Page) {
  const [before, after] = [inside(page, 'original'), inside(page, 'modified')];
  await expect(before.locator('.bluediff')).toBeVisible();
  await expect(after.locator('.bluediff')).toBeVisible();
  expect(await lists(before)).toBe(await lists(after));
  return { before, after };
}

const shot = (page: Page, name: string) => page.screenshot({ path: `dist/shots/${name}.png` });

test('unstaged: a graph in each half', async ({ code }) => {
  await openChange(code, 'Changes', 'WBP_Unstaged');
  const { before, after } = await expectPair(code);
  await shot(code, 'unstaged');
  await expect(before.locator('.item .sign.changed, .item .sign.added, .item .sign.removed').first()).toBeVisible();
  await expect(before.locator('.pane-title')).toHaveText(['Before']);
  await expect(after.locator('.pane-title')).toHaveText(['After']);
});

test('staged and unstaged changes of the same file', async ({ code }) => {
  await openChange(code, 'Staged Changes', 'WBP_Both');
  const staged = await lists((await expectPair(code)).before);
  await shot(code, 'staged');
  await openChange(code, 'Changes', 'WBP_Both');
  await expect(async () => expect(await lists((await expectPair(code)).before)).not.toBe(staged)).toPass({ timeout: 15_000 });
  await shot(code, 'both-unstaged');
});

test('a renamed file', async ({ code }) => {
  await openChange(code, 'Staged Changes', 'WBP_NewName');
  const { before } = await expectPair(code);
  await expect(before.locator('.note')).toContainText('No difference');
});

test('a commit', async ({ code }) => {
  await openChange(code, 'Changes', 'WBP_Unstaged');
  await code.locator('.scm-history-view .monaco-list-row', { hasText: 'Second' }).click();
  await code.locator('.scm-history-view .monaco-list-row', { hasText: 'WBP_Commit' }).click();
  await expect(code.locator('.tab.active', { hasText: 'WBP_Commit' })).toBeVisible();
  await expectPair(code);
  await shot(code, 'commit');
});

test('added and deleted files open alone', async ({ code }) => {
  await openChange(code, 'Changes', 'AC_Added');
  await expect(inside(code, '').locator('.bluediff')).toBeVisible();
  await expect(webviews(code)).toHaveCount(1);
  await openChange(code, 'Changes', 'DT_Deleted');
  await expect(inside(code, '').locator('.bluediff')).toContainText('WeatherFogDetail');
  await shot(code, 'deleted');
});

test('Git LFS: from the local store, and a message when it is not there', async ({ code }) => {
  await openChange(code, 'Changes', 'DT_Lfs.uasset');
  const { after } = await expectPair(code);
  await expect(after.locator('tr.added, tr.removed, tr.changed, th.added').first()).toBeVisible();
  await shot(code, 'lfs');
  await openChange(code, 'Changes', 'DT_LfsMissing');
  await expect(inside(code, 'original').locator('.status')).toContainText('Git LFS');
  await expect(inside(code, 'modified').locator('.note')).toContainText('Changes are not marked');
  await shot(code, 'lfs-missing');
});

test('the file in its own tab, then its diff, then a reload of the window', async ({ code }) => {
  await openChange(code, 'Changes', 'WBP_Unstaged');
  await expectPair(code);
  await code.locator('.scm-view .monaco-list-row', { hasText: 'WBP_Unstaged' }).locator('[aria-label^="Open File"]').click();
  await expect(webviews(code).and(code.locator(':visible'))).toHaveCount(1);
  await openChange(code, 'Changes', 'WBP_Unstaged');
  await expectPair(code);
  await code.waitForTimeout(1500); // VS Code saves the open tabs after a moment.
  await code.reload();
  await expectPair(code);
  await shot(code, 'reload');
});

test('a file that changes on the disk is read again', async ({ code }) => {
  await openView(code, 'Explorer', '.explorer-viewlet');
  const row = (name: string) => code.locator('.explorer-viewlet .monaco-list-row', { hasText: name });
  if (!(await row('Reload').isVisible())) await row('Content').click();
  await row('Reload').click();
  const view = inside(code, '').locator('.bluediff');
  await expect(view).toContainText('WeatherFogDetail');
  await expect(view).toContainText('DifficultyTag');
});
