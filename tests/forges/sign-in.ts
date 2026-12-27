import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

/** Signs in once, with the forge's own form. */
export default async function signIn() {
  const { FORGE_URL: url, FORGE_NAME: name } = process.env;
  const { password } = JSON.parse(readFileSync(`test-results/forges/${name}.json`, 'utf8'));
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`${url}user/login`);
  await page.fill('#user_name', 'alice');
  await page.fill('#password', password);
  await page.keyboard.press('Enter');
  await page.waitForURL((u) => !u.pathname.includes('login'));
  await page.context().storageState({ path: `test-results/forges/${name}-login.json` });
  await browser.close();
}
