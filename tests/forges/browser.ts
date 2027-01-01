// What the tests of all forges share. They run in two ways: with Bluediff installed in the forge, and with EXTENSION=1,
// where the forge's copy is blocked and Chromium has the extension.

import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test as base, type BrowserContext, type FrameLocator, type Locator, type Page } from '@playwright/test';
import { linkTo, readLink } from '../../src/forge/link';

export { expect };
export const extension = !!process.env.EXTENSION;
const name = process.env.FORGE_NAME!;
export const seed = JSON.parse(readFileSync(`test-results/forges/${name}.json`, 'utf8'));
const forge = new URL(process.env.FORGE_URL!);

/** Chromium with the extension. Tests cannot answer the browser's permission window, so the permissions are given from the start. */
export async function withExtension(hosts: string[]): Promise<{ context: BrowserContext; popup: string }> {
  const folder = mkdtempSync(join(tmpdir(), 'extension-'));
  cpSync('dist/extension', folder, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'));
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ ...manifest, host_permissions: hosts }));
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    baseURL: forge.href,
    viewport: { width: 1400, height: 1000 },
    // The settings for Safari simulate a finer screen, and clicks then miss the extension's frame. On a real one they do not.
    deviceScaleFactor: 1,
    args: [`--disable-extensions-except=${folder}`, `--load-extension=${folder}`],
  });
  const { cookies } = JSON.parse(readFileSync(`test-results/forges/${name}-login.json`, 'utf8'));
  await context.addCookies(cookies);
  await context.route(/\/bluediff\/bluediff\.js/, (r) => r.abort());
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  return { context, popup: worker.url().replace(/background\.js$/, 'popup.html') };
}

/** Opens the popup as a page, for the tab of `address`, and clicks its button. */
export async function turnOn(context: BrowserContext, popup: string, address: string) {
  const page = await context.newPage();
  await page.goto(address);
  const menu = await context.newPage();
  await menu.goto(popup);
  const tab = await menu.evaluate(async (host) => (await chrome.tabs.query({})).find((t) => t.url && new URL(t.url).hostname === host)!.id, forge.hostname);
  await menu.goto(`${popup}?tab=${tab}`);
  await menu.getByRole('button', { name: `Turn on for ${forge.hostname}` }).click();
  await expect(menu.getByText(`Bluediff is on for ${forge.hostname}.`)).toBeVisible();
  // The background script answers a moment later.
  await expect.poll(() => menu.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length)).toBe(1);
  return { page, menu };
}

export const test = base.extend<{ errors: string[] }, { chosen: BrowserContext | undefined }>({
  chosen: [async ({}, use) => {
    if (!extension) return use(undefined);
    const { context, popup } = await withExtension([`${forge.protocol}//${forge.hostname}/*`, 'http://s3/*']);
    const { page, menu } = await turnOn(context, popup, forge.href);
    await page.close();
    await menu.close();
    await use(context);
    await context.close();
  }, { scope: 'worker' }],
  page: async ({ page, chosen }, use) => {
    if (!chosen) return use(page);
    const own = await chosen.newPage();
    await use(own);
    await own.close();
  },
  // No test may leave an error of Bluediff in the page. GitLab has some of its own.
  errors: [async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => (process.env.FORGE_KIND !== 'gitlab' || /bluediff/.test(e.stack ?? '')) && errors.push(e.message));
    await use(errors);
    expect(errors).toEqual([]);
  }, { auto: true }],
});

/** Opens the list on the commit that changes one asset of each kind. */
export async function checkList(page: Page) {
  await page.getByRole('button', { name: 'All assets' }).click();
  const list = page.getByRole('dialog', { name: 'Changed assets' });
  const asset = (path: string) => list.locator('.asset', { hasText: path });
  await expect(list.getByRole('status')).toHaveText(/^\d+ assets$/, { timeout: 30_000 });
  // The file of an actor has a name that says nothing. The list says which actor it is.
  const actor = asset('0Q1ZK3VXJ5.uasset');
  await expect(actor.locator('strong')).not.toHaveText('0Q1ZK3VXJ5.uasset');
  await expect(actor).toContainText('RelativeLocation');
  await expect(asset('Content/DT_Difficulty.uasset')).toContainText('Data Table');
  await expect(asset('Content/DT_Difficulty.uasset')).toContainText('Rows: ');
  await expect(asset('Content/Stage.umap')).toContainText('Map');
  await expect(asset('Content/BT_Old.uasset')).toContainText('There is no asset here any more');

  await asset('Content/DT_Difficulty.uasset').getByRole('button').first().click();
  const view = extension ? asset('Content/DT_Difficulty.uasset').frameLocator('iframe') : asset('Content/DT_Difficulty.uasset');
  await expect(view.locator('tr.removed')).toContainText('Vanilla Difficulty');
  await list.getByRole('button', { name: 'Close', exact: true }).first().click();
  await expect(list).toBeHidden();
}

/** Copies the link to a node, and opens it in another page. */
export async function checkLink(page: Page, box: Locator) {
  const view = await openGraphIn(box);
  await view.locator('.change[data-state=added]').first().click();
  await expect(view.locator('.details')).toBeVisible();
  const id = await view.locator('.node.selected').first().getAttribute('data-node');
  await view.locator('.link-button').click();
  await expect(view.locator('.link-button')).toHaveText('Link copied');
  const link = (await view.locator('.link-button').getAttribute('href'))!;
  expect(readLink(link)?.node).toBe(id);

  await page.goto('about:blank');
  await page.goto(link);
  const again = extension ? box.frameLocator('.bluediff-frame') : box;
  await expect(again.locator('.node.selected').first()).toHaveAttribute('data-node', id!, { timeout: 20_000 });
  await expect(again.locator('.node.selected').first()).toBeInViewport();
}

/** The value of an enumeration has the name that is in the enumeration's own file. */
export const checkEnum = (sword: Locator | FrameLocator) => expect(sword.locator('tr', { hasText: 'E_InventoryItemType::' })).toContainText('E_InventoryItemType::Physical');

/** A link to a file that is not in the page opens it in the list. */
export async function checkLateLink(page: Page, path: string) {
  await page.evaluate((hash) => void (location.hash = hash), linkTo('', { path }));
  const asset = page.getByRole('dialog', { name: 'Changed assets' }).locator('.asset', { hasText: path });
  const view = extension ? asset.frameLocator('iframe') : asset;
  await expect(view.locator('.pane').first()).toBeVisible({ timeout: 20_000 });
}

/** Clicks a button of a file, and gives the place where the graph is drawn. */
export async function openGraphIn(box: Locator, name = 'Graph'): Promise<Locator | FrameLocator> {
  const button = box.getByRole('button', { name, exact: true });
  // Two steps: right after a scroll, Chromium can send a click to a frame that was there a moment before. Nobody clicks that fast.
  await button.scrollIntoViewIfNeeded();
  await button.click();
  // The forge can fold the file, and the graph with it.
  await expect(box.locator('.bluediff-holder >> visible=true')).toHaveCount(1);
  return extension ? box.frameLocator('.bluediff-frame >> visible=true') : box;
}
