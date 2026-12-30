// What the tests of all forges share. They run in two ways: with Bluediff installed in the forge, and with EXTENSION=1,
// where the forge's copy is blocked and Chromium has the extension.

import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test as base, type BrowserContext, type FrameLocator, type Locator } from '@playwright/test';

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
