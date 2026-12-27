import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

/** Signs in once, with the forge's own form. */
export default async function signIn() {
  const { FORGE_URL: url, FORGE_NAME: name, FORGE_KIND: kind } = process.env;
  const [address, user, secret] = kind === 'gitlab' ? ['users/sign_in', '#user_login', '#user_password'] : ['user/login', '#user_name', '#password'];
  const { password } = JSON.parse(readFileSync(`test-results/forges/${name}.json`, 'utf8'));
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`${url}${address}`);
  await page.fill(user!, 'alice');
  await page.fill(secret!, password);
  await page.keyboard.press('Enter');
  await page.waitForURL((u) => !u.pathname.endsWith(address!));
  await page.context().storageState({ path: `test-results/forges/${name}-login.json` });
  await browser.close();
}
