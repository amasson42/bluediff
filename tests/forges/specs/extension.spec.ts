// What only the extension does: the choice of the sites, and the permission for files on S3.

import { test as base, expect } from '@playwright/test';
import { seed, turnOn, withExtension } from '../browser';

const { game, lfs } = seed;
const forge = new URL(process.env.FORGE_URL!);
const onForge = `${forge.protocol}//${forge.hostname}/*`;
const gitlab = process.env.FORGE_KIND === 'gitlab';
const commit = (repo: string, id: string) => `${repo}${gitlab ? '/-' : ''}/commit/${id}`;

base('does nothing before the user turns it on, and stops when it is turned off', async () => {
  const { context, popup } = await withExtension([onForge]);
  try {
    const address = commit(game.repo, game.commits.changed);
    const before = await context.newPage();
    await before.goto(address);
    await before.waitForTimeout(1000);
    await expect(before.locator('.bluediff-button')).toHaveCount(0);
    await before.close();

    // It starts in the page that is already open.
    const { page, menu } = await turnOn(context, popup, address);
    await expect(page.locator('.bluediff-button')).toHaveCount(1);
    await page.reload();
    await expect(page.locator('.bluediff-button')).toHaveCount(1);

    await menu.getByRole('button', { name: `Turn off for ${forge.hostname}` }).click();
    await expect(menu.getByRole('button', { name: `Turn on for ${forge.hostname}` })).toBeVisible();
    await expect.poll(() => menu.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length)).toBe(0);
    await page.reload();
    await page.waitForTimeout(1000);
    await expect(page.locator('.bluediff-button')).toHaveCount(0);
  } finally {
    await context.close();
  }
});

base('names the file store that needs a permission', async () => {
  // Gitea has another way.
  base.skip(!/(forgejo|gitlab).*s3-refused/.test(process.env.FORGE_NAME!));
  const { context, popup } = await withExtension([onForge]);
  try {
    const { page, menu } = await turnOn(context, popup, commit(lfs.repo, lfs.commits.changed));
    await page.getByRole('button', { name: 'Graph', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('This forge keeps its files on s3.');
    await menu.reload();
    await expect(menu.getByRole('button', { name: 'Allow s3' })).toBeVisible();
  } finally {
    await context.close();
  }
});
