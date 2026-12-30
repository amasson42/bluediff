// The page script, with the example adapter on the pretend forge.

import { expect, test, type Page } from '@playwright/test';

test.use({ baseURL: 'http://localhost:4174' });
const box = (page: Page, path: string) => page.locator(`[data-file="${path}"]`);
const graph = (page: Page, path: string) => box(page, path).getByRole('button', { name: 'Graph', exact: true });

const buttons = (page: Page) => page.locator('.bluediff-button', { hasText: 'Graph' });

test.beforeEach(({ page }) => page.goto('/tests/adapter/'));

test('adds one button per asset, and opens the graph', async ({ page }) => {
  await expect(buttons(page)).toHaveCount(5);
  await graph(page, 'Content/Changed.uasset').click();
  await expect(box(page, 'Content/Changed.uasset').locator('.node.added')).toHaveCount(3);
  await expect(box(page, 'Content/Changed.uasset').getByText('Binary file')).toBeHidden();
  await graph(page, 'Content/Added.uasset').click();
  await expect(box(page, 'Content/Added.uasset').locator('.pane')).toHaveCount(1);
});

test('says why a file has no graph, once', async ({ page }) => {
  for (let i = 0; i < 2; i++) {
    await graph(page, 'Content/Broken.uasset').click();
    await expect(box(page, 'Content/Broken.uasset').getByRole('status')).toHaveCount(1);
    await expect(box(page, 'Content/Broken.uasset').getByText('Binary file')).toBeVisible();
    await expect(graph(page, 'Content/Broken.uasset')).toBeVisible();
  }
});

test('opens a file that the forge folds, and folds it again', async ({ page }) => {
  await page.addStyleTag({ content: '[data-folded] .content { display: none; }' });
  await page.locator('.change').evaluateAll((all) => all.forEach((e) => ((e as HTMLElement).dataset.folded = 'true')));
  const changed = box(page, 'Content/Changed.uasset');
  await graph(page, 'Content/Changed.uasset').click();
  await expect(changed.locator('.pane').first()).toBeVisible();
  await changed.getByRole('button', { name: 'Hide graph' }).click();
  await expect(changed.locator('.content')).toBeHidden();

  await graph(page, 'Content/Broken.uasset').click();
  await expect(graph(page, 'Content/Broken.uasset')).toBeVisible();
  await expect(box(page, 'Content/Broken.uasset').getByRole('status')).toBeVisible();
});

test('a file in conflict has a second button, with the three versions', async ({ page }) => {
  await expect(page.locator('.bluediff-button', { hasText: 'Conflict' })).toHaveCount(2);
  const both = box(page, 'Content/Both.uasset');
  await both.getByRole('button', { name: 'Conflict' }).click();
  await expect(both.locator('.pane')).toHaveCount(3);
  await expect(both.locator('.pane-title')).toHaveText(['◀ main', 'Common ancestor', 'Pull request ▶']);
  await expect(both.getByRole('heading', { name: 'Conflicts (1)' })).toBeVisible();
  await expect(both.getByText('Binary file')).toBeHidden();

  // One view at a time, and each keeps its place.
  await graph(page, 'Content/Both.uasset').click();
  await expect(both.locator('.pane:visible')).toHaveCount(2);
  await expect(both.getByRole('button', { name: 'Conflict', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await both.getByRole('button', { name: 'Conflict', exact: true }).click();
  await expect(both.locator('.pane:visible')).toHaveCount(3);
  await both.getByRole('button', { name: 'Hide conflict' }).click();
  await expect(both.locator('.pane:visible')).toHaveCount(0);
  await expect(both.getByText('Binary file')).toBeVisible();

  const gone = box(page, 'Content/Gone.uasset');
  await gone.getByRole('button', { name: 'Conflict' }).click();
  await expect(gone.locator('.note')).toHaveText('Conflict: "main" deletes this file, and "Pull request" changes it. These are the changes that would be lost.');
  await expect(gone.locator('.pane')).toHaveCount(2);
});

test('follows a page that changes', async ({ page }) => {
  await graph(page, 'Content/Changed.uasset').click();
  await expect(page.locator('.bluediff .pane')).toHaveCount(2);
  // GitLab uses a box again for another file: the graph of the first one must go.
  await page.evaluate(() => {
    const [first] = document.querySelectorAll<HTMLElement>('.change');
    first!.dataset.file = 'Content/Added.uasset';
    first!.querySelector('b')!.textContent = 'Content/Added.uasset';
  });
  await expect(page.locator('.bluediff')).toHaveCount(0);
  await expect(buttons(page)).toHaveCount(5);
  const reused = page.locator('.change').first();
  await expect(reused.getByText('Binary file')).toBeVisible();
  await reused.getByRole('button', { name: 'Graph', exact: true }).click();
  await expect(reused.locator('.pane')).toHaveCount(1);

  // The box now shows a file that is not an asset.
  await page.evaluate(() => {
    const [first] = document.querySelectorAll<HTMLElement>('.change');
    first!.dataset.file = 'notes.txt';
    first!.querySelector('b')!.textContent = 'notes.txt';
  });
  await expect(reused.locator('.bluediff-button')).toHaveCount(0);
  await expect(reused.getByText('Binary file')).toBeVisible();

  // The page draws the top of a box again, without our button.
  await page.evaluate(() => document.querySelectorAll('.tools')[1]!.replaceChildren());
  await expect(buttons(page)).toHaveCount(4);

  // A file that comes later.
  await page.evaluate(() => {
    const copy = document.querySelectorAll<HTMLElement>('.change')[1]!.cloneNode(true) as HTMLElement;
    copy.dataset.file = 'Content/Changed.uasset';
    copy.querySelector('.tools')!.replaceChildren();
    document.body.append(copy);
  });
  await expect(buttons(page)).toHaveCount(5);
});
