// A short test of the extension in a real Firefox, through WebDriver: turn it on from the popup, then open graphs.
// Firefox gives the permissions without asking here, because a test cannot click in the browser's own window.

import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zip } from '../../extension/zip.mjs';

const { FORGE_URL, FORGE_NAME, FORGE_KIND } = process.env;
const gitlab = FORGE_KIND === 'gitlab';
const seed = JSON.parse(readFileSync(`test-results/forges/${FORGE_NAME}.json`, 'utf8'));
const host = new URL(FORGE_URL).hostname;
const uuid = '6e1cbb2e-52b1-4a5c-9d0f-0c0d6f0a7a11';

// A click on the toolbar's icon tells the extension the address of the tab. A test cannot click there, so its copy may read all addresses.
const folder = mkdtempSync(join(tmpdir(), 'extension-'));
cpSync('dist/extension', folder, { recursive: true });
const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'));
manifest.permissions.push('tabs');
writeFileSync(join(folder, 'manifest.json'), JSON.stringify(manifest));
const extensionId = manifest.browser_specific_settings.gecko.id;

let session = '';
async function call(method, path, body) {
  const response = await fetch(`http://firefox:4444/session${session}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const { value } = await response.json();
  if (!response.ok) throw new Error(`${method} ${path}: ${value.error}: ${value.message}`);
  return value;
}
const go = (url) => call('POST', '/url', { url: new URL(url, FORGE_URL).href });
const run = (script, ...args) => call('POST', '/execute/sync', { script, args });
const find = async (value, using = 'css selector') => Object.values(await call('POST', '/element', { using, value }))[0];
const click = async (selector, using) => call('POST', `/element/${await find(selector, using)}/click`, {});
const type = async (selector, text) => call('POST', `/element/${await find(selector)}/value`, { text });
const button = (text) => `//button[normalize-space()='${text}']`;

async function until(what, check, seconds = 20) {
  const end = Date.now() + seconds * 1000;
  let last;
  while (Date.now() < end) {
    try {
      last = await check();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    await new Promise((done) => setTimeout(done, 200));
  }
  throw new Error(`Not seen: ${what} (last: ${last})`);
}

const { sessionId } = await call('POST', '', {
  capabilities: { alwaysMatch: { browserName: 'firefox', pageLoadStrategy: 'eager', 'moz:firefoxOptions': { args: ['-headless', '--width=1400', '--height=1000'], prefs: {
    'extensions.webextOptionalPermissionPrompts': false,
    'extensions.webextensions.uuids': JSON.stringify({ [extensionId]: uuid }),
  } } } },
});
session = `/${sessionId}`;
let failed = false;
try {
  await call('POST', '/moz/addon/install', { addon: (await zip(folder)).toString('base64'), temporary: true });
  const [path, user, password] = gitlab ? ['users/sign_in', '#user_login', '#user_password'] : ['user/login', '#user_name', '#password'];
  await go(path);
  await until('the sign-in page', () => run("return document.readyState === 'complete'"));
  await type(user, 'alice');
  await type(password, seed.password);
  // Gitea has other forms in the page, and newer GitLabs do not send this one with the Enter key here.
  await run("arguments[0].form.querySelector('button:not([type=button])').click()", { 'element-6066-11e4-a52e-4f735466cecf': await find(password) });
  await until('signed in', async () => !(await call('GET', '/url')).endsWith(path));

  const commit = (r) => `${r.repo}${gitlab ? '/-' : ''}/commit/${r.commits.changed}`;
  const added = async () => {
    const frame = await find('.bluediff-frame');
    await call('POST', '/frame', { id: { 'element-6066-11e4-a52e-4f735466cecf': frame } });
    try {
      return await run("return document.querySelector('.bluediff')?.shadowRoot.querySelectorAll('.node.added').length");
    } finally {
      await call('POST', '/frame', { id: null });
    }
  };
  // The forge can have its own copy of Bluediff, which starts first: the test page must only have the extension's.
  const open = async (r) => {
    await go(commit(r));
    await until('the button', () => find('.bluediff-button'));
    await click('.bluediff-button');
  };

  await go(commit(seed.game));
  const forgeTab = await call('GET', '/window');
  const { handle: popup } = await call('POST', '/window/new', { type: 'tab' });
  const menu = async (text) => {
    await call('POST', '/window', { handle: popup });
    await go(`moz-extension://${uuid}/popup.html`);
    const tab = await until('the tab', () => run("return browser.tabs.query({}).then((all) => all.find((t) => t.url && new URL(t.url).hostname === arguments[0])?.id ?? all[0].id)", host));
    await go(`moz-extension://${uuid}/popup.html?tab=${tab}`);
    await until(text, () => click(button(text), 'xpath').then(() => true));
  };
  await menu(`Turn on for ${host}`);
  await until('the script on the site', () => run('return browser.scripting.getRegisteredContentScripts().then((all) => all.length)'));
  await call('POST', '/window', { handle: forgeTab });

  await open(seed.game);
  await until('the graph of a file in git', async () => (await added()) === 3);
  console.log('Firefox: file in git, passed');
  await open(seed.lfs);
  if (/(forgejo|gitlab).*s3-refused/.test(FORGE_NAME)) {
    await until('the message about S3', async () => /keeps its files on s3/.test(await run("return document.querySelector('.bluediff-holder')?.textContent")));
    await menu('Allow s3');
    await until('the permission', () => run("return browser.permissions.contains({ origins: ['http://s3/*'] })"));
    await call('POST', '/window', { handle: forgeTab });
    await open(seed.lfs);
  }
  await until('the graph of a file in LFS', async () => (await added()) === 3);
  console.log('Firefox: file in LFS, passed');
} catch (e) {
  failed = true;
  console.error(`Firefox: failed. ${e.stack}`);
  console.error(await run('return location.href + "\\n" + document.body.innerText.slice(0, 1500)').catch(() => ''));
} finally {
  await call('DELETE', '', undefined).catch(() => {});
}
process.exit(failed ? 1 : 0);
