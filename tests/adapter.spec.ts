// The page script, with the example adapter on the pretend forge.

import { expect, test, type Page } from '@playwright/test';
import { linkTo, readLink, type Target } from '../src/forge/link';

test.use({ baseURL: 'http://localhost:4174' });
const box = (page: Page, path: string) => page.locator(`[data-file="${path}"]`);
const graph = (page: Page, path: string) => box(page, path).getByRole('button', { name: 'Graph', exact: true });

const buttons = (page: Page) => page.locator('.bluediff-button', { hasText: 'Graph' });

test.beforeEach(({ page }) => page.goto('/tests/adapter/'));

test('adds one button per asset, and opens the graph', async ({ page }) => {
  await expect(buttons(page)).toHaveCount(6);
  await graph(page, 'Content/Changed.uasset').click();
  await expect(box(page, 'Content/Changed.uasset').locator('.node.added')).toHaveCount(3);
  await expect(box(page, 'Content/Changed.uasset').getByText('Binary file')).toBeHidden();
  await graph(page, 'Content/Added.uasset').click();
  await expect(box(page, 'Content/Added.uasset').locator('.pane')).toHaveCount(1);
});

test('dragging a graph selects nothing around it', async ({ page }) => {
  await graph(page, 'Content/Changed.uasset').click();
  const panes = box(page, 'Content/Changed.uasset').locator('.pane');
  await expect(panes.first().locator('.node').first()).toBeAttached();
  await panes.first().scrollIntoViewIfNeeded();
  const [left, right] = [(await panes.nth(0).boundingBox())!, (await panes.nth(1).boundingBox())!];
  const middle = { x: left.x + left.width / 2, y: left.y + left.height / 2 };
  const view = () => panes.first().locator('svg > g').first().getAttribute('transform');
  for (const to of [{ x: right.x + right.width / 2, y: middle.y }, { x: middle.x, y: left.y + left.height + 30 }, { x: middle.x, y: left.y - 30 }]) {
    const before = await view();
    await page.mouse.move(middle.x, middle.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await expect.poll(view).not.toBe(before);
    expect(await page.evaluate(() => getSelection()!.toString())).toBe('');
    await page.mouse.up();
  }
});

test('a drag ends when the button is released outside of the window', async ({ page }) => {
  await graph(page, 'Content/Changed.uasset').click();
  const drawing = box(page, 'Content/Changed.uasset').locator('.pane > svg').first();
  await expect(drawing.locator('.node').first()).toBeAttached();
  await drawing.scrollIntoViewIfNeeded();
  const { x, y } = (await drawing.boundingBox())!;
  const view = () => drawing.locator('> g').getAttribute('transform');
  const start = await view();
  await drawing.evaluate((e) => e.addEventListener('pointerdown', (d) => ((e as SVGElement).dataset.pointer = String((d as PointerEvent).pointerId))));
  await page.mouse.move(x + 200, y + 200);
  await page.mouse.down();
  await page.mouse.move(x + 260, y + 200, { steps: 3 });
  await expect.poll(view).not.toBe(start);
  // The last move is drawn a moment later.
  await page.waitForTimeout(100);
  const dragged = await view();
  // What the browser says when the mouse comes back: a move without a button, and no release before it.
  await drawing.evaluate((e, [clientX, clientY]) => e.dispatchEvent(new PointerEvent('pointermove', { pointerId: Number((e as SVGElement).dataset.pointer), buttons: 0, clientX, clientY })), [x + 400, y + 300] as const);
  await page.waitForTimeout(100);
  expect(await view()).toBe(dragged);
  await page.mouse.up();
  await page.mouse.down();
  await page.mouse.move(x + 300, y + 240, { steps: 3 });
  await expect.poll(view).not.toBe(dragged);
  await page.mouse.up();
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

test('names the values of an enumeration from its own file', async ({ page }) => {
  const sword = box(page, 'Content/Sword.uasset');
  await graph(page, 'Content/Sword.uasset').click();
  // The enumeration of the pretend forge is another one, with the same internal names.
  await expect(sword.locator('tr', { hasText: 'E_InventoryItemType::' })).toContainText('E_InventoryItemType::Physical');
  await expect(sword.getByText('NewEnumerator')).toHaveCount(0);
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
  await expect(buttons(page)).toHaveCount(6);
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
  await expect(buttons(page)).toHaveCount(6);
});

/** As when somebody pastes a link in the address of a page that is already open. */
const follow = (page: Page, target: Target) => page.evaluate((hash) => void (location.hash = hash), linkTo('', target));
const list = (page: Page) => page.getByRole('dialog', { name: 'Changed assets' });
const asset = (page: Page, path: string) => list(page).locator('.asset', { hasText: path });

test('lists all assets, and what changed in them', async ({ page }) => {
  await expect(page.locator('.bluediff-list-button')).toHaveCount(1);
  await page.getByRole('button', { name: 'All assets' }).click();
  await expect(list(page).getByRole('status')).toHaveText('6 assets');
  await expect(list(page).locator('.asset')).toHaveCount(6);
  await expect(asset(page, 'Content/Changed.uasset')).toContainText('WBP_Notification');
  await expect(asset(page, 'Content/Changed.uasset')).toContainText('GetTimeScore: added · Variables: MaxTime, Priority level');
  await expect(asset(page, 'Content/Added.uasset')).toContainText('Blueprint · PaperZDCharacter');
  await expect(asset(page, 'Content/Broken.uasset')).toContainText('This is not an Unreal Engine asset.');

  const row = asset(page, 'Content/Changed.uasset').getByRole('button').first();
  await row.click();
  await expect(asset(page, 'Content/Changed.uasset').locator('.pane')).toHaveCount(2);
  await row.click();
  await expect(asset(page, 'Content/Changed.uasset').locator('.pane')).toHaveCount(0);

  await asset(page, 'Content/Gone.uasset').getByRole('button', { name: 'Go to file' }).click();
  await expect(list(page)).toBeHidden();
  await expect(box(page, 'Content/Gone.uasset')).toBeInViewport();

  // Not read again the second time.
  await page.getByRole('button', { name: 'All assets' }).click();
  await expect(list(page).getByRole('status')).toHaveText('6 assets', { timeout: 200 });
  await page.keyboard.press('Escape');
  await expect(list(page)).toBeHidden();
});

test('a link opens one node of one graph', async ({ page, context, browserName }) => {
  const changed = box(page, 'Content/Changed.uasset');
  await graph(page, 'Content/Changed.uasset').click();
  await changed.locator('.item', { hasText: 'AddTime' }).click();
  await changed.locator('.change[data-state=added]').first().click();
  const id = (await changed.locator('.node.selected').first().getAttribute('data-node'))!;

  await changed.locator('.link-button').click();
  await expect(changed.locator('.link-button')).toHaveText('Link copied');
  const link = (await changed.locator('.link-button').getAttribute('href'))!;
  expect(readLink(link)?.node).toBe(id);
  // The only browser that lets a test read what was copied.
  if (browserName === 'chromium') {
    await context.grantPermissions(['clipboard-read']);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
  }

  await page.goto('about:blank');
  await page.goto(link);
  await expect(changed.locator('.item[aria-current=true]')).toContainText('AddTime');
  await expect(changed.locator('.node.selected').last()).toHaveAttribute('data-node', id);
  await expect(changed.locator('.node.selected').last()).toBeInViewport();
  await expect(changed.locator('.details')).toBeVisible();

  // Another link in the same page, to a table, then to a part that is gone.
  const go = (view: string) => follow(page, { path: 'Content/Changed.uasset', view });
  await go('Variables');
  await expect(changed.locator('.item[aria-current=true]')).toContainText('Variables');
  await expect(changed.locator('.bluediff')).toHaveCount(1);
  await go('Old graph');
  await expect(changed.locator('.note')).toHaveText('The link is for a part that is not in these versions of the file.');
});

test('a link to a file that is not in the page opens the list', async ({ page }) => {
  await follow(page, { path: 'Content/Other.uasset' });
  await expect(list(page).getByRole('status')).toHaveText(/The link is for Content\/Other\.uasset, which is not in this list\.$/, { timeout: 15_000 });
});
