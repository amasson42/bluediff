import { mkdtempSync, readdirSync, readFileSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const assets = 'parser/tests/assets';
const blueprints = readdirSync(assets).filter((f) => f.endsWith('.uasset') && f !== '5.7_Actor.uasset');
const enemy = '5.2_BP_Enemy.uasset';

async function open(page: Page, ...files: string[]) {
  await page.goto('/');
  await choose(page, ...files);
}

async function choose(page: Page, ...files: string[]) {
  await page.locator('#files').setInputFiles(files.map((f) => join(assets, f)));
}

const error = (page: Page) => page.locator('.error');

test('every test Blueprint is listed, with every link on both ends', async ({ page }) => {
  await open(page, ...blueprints);
  // 21 files at once while other tests run: WebKit needs more than the usual 5 seconds.
  await expect(page.locator('.file .summary')).toHaveCount(blueprints.length, { timeout: 20_000 });
  await expect(error(page)).toHaveCount(0);
  await expect(page.locator('.warnings, .broken')).toHaveCount(0);

  for (let minor = 0; minor <= 9; minor++) {
    await expect(page.locator('.summary', { hasText: `Unreal Engine 5.${minor}.` }).first()).toBeAttached();
  }
  const links = await page.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLAnchorElement>('.links a')];
    const oneWay = all.filter((a) => {
      const target = document.querySelector(a.hash);
      return !target?.querySelector(`a[href="#${a.closest('tr')!.id}"]`);
    });
    return { all: all.length, oneWay: oneWay.length };
  });
  expect(links.all).toBeGreaterThan(1000);
  expect(links.oneWay).toBe(0);
});

test('shows graphs, nodes, pins, defaults and links', async ({ page }) => {
  await open(page, enemy);
  await expect(page.locator('.summary')).toContainText('Unreal Engine 5.2.1 · 5 graphs · 109 nodes');
  await expect(page.locator('.graph')).toHaveCount(5);
  await expect(page.locator('.node')).toHaveCount(109);
  await expect(page.locator('.pin')).toHaveCount(393);
  await expect(page.locator('.links a')).toHaveCount(218);

  const event = page.locator('.graph', { hasText: 'EventGraph' }).first();
  await event.locator('summary').click();
  await expect(event.getByRole('heading', { name: 'Direção do movemento atual' })).toBeVisible();
});

test('the page itself cannot run WebAssembly, only the worker can', async ({ page }) => {
  await open(page, enemy);
  await expect(page.locator('.summary')).toBeAttached();
  const allowed = await page.evaluate(() =>
    WebAssembly.compile(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0])).then(() => true, () => false),
  );
  expect(allowed).toBe(false);
});

test('says why a file has no graph', async ({ page }) => {
  await open(page, '5.7_Actor.uasset');
  await expect(error(page)).toHaveText('This asset is a Static Mesh Actor, not a Blueprint.');

  const pointer = 'version https://git-lfs.github.com/spec/v1\noid sha256:00\nsize 5\n';
  await page.locator('#files').setInputFiles([
    { name: 'pointer.uasset', mimeType: '', buffer: Buffer.from(pointer) },
    { name: 'text.uasset', mimeType: '', buffer: Buffer.from('hello') },
    { name: 'cut.uasset', mimeType: '', buffer: readFileSync(join(assets, enemy)).subarray(0, 2000) },
  ]);
  await expect(error(page)).toHaveCount(3);
  const codes = await error(page).evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.code));
  expect(codes).toEqual(['lfs_pointer', 'not_an_asset', 'damaged']);
});

test('refuses a file over the size limit', async ({ page }) => {
  const big = join(mkdtempSync(join(tmpdir(), 'bluediff-')), 'big.uasset');
  writeFileSync(big, '');
  truncateSync(big, 64 * 1024 * 1024 + 1);
  await page.goto('/');
  await page.locator('#files').setInputFiles(big);
  await expect(error(page)).toHaveAttribute('data-code', 'too_large');
});

test('a file that never ends only stops its worker', async ({ page }) => {
  await page.clock.install();
  await page.route('**/worker-*.js', (r) =>
    r.fulfill({ contentType: 'text/javascript', body: 'onmessage = () => { for (;;); }; postMessage({ ready: true });' }),
  );
  await open(page, enemy);
  await expect.poll(() => page.workers().length).toBe(1);
  await expect(async () => {
    await page.clock.fastForward(11_000);
    await expect(error(page)).toHaveAttribute('data-code', 'too_slow', { timeout: 200 });
  }).toPass();
  await expect.poll(() => page.workers().length).toBe(0);

  await page.unroute('**/worker-*.js');
  await page.reload();
  await choose(page, enemy);
  await expect(page.locator('.node')).toHaveCount(109);
});

test('a crash is reported, and other files still open', async ({ page }) => {
  // A tiny WebAssembly parser whose bluediff_read always crashes.
  const crashing = Buffer.from(
    '0061736d01000000' + '010c0260017f017f60027f7f017f' + '0303020001' + '0503010001' +
      '072b03' + '066d656d6f72790200' + `0e${Buffer.from('bluediff_alloc').toString('hex')}0000` + `0d${Buffer.from('bluediff_read').toString('hex')}0001` +
      '0a0a02' + '040041000b' + '0300000b',
    'hex',
  );
  await page.context().route('**/*.wasm', (r) => r.fulfill({ body: crashing }));
  await open(page, '5.0_BP_Actor_Empty.uasset');
  await expect(error(page)).toHaveAttribute('data-code', 'crashed');

  await page.context().unroute('**/*.wasm');
  await choose(page, enemy);
  await expect(page.locator('.node')).toHaveCount(109);
});

test('says when the parser cannot be loaded', async ({ page }) => {
  await page.context().route('**/*.wasm', (r) => r.fulfill({ status: 404 }));
  await open(page, enemy);
  await expect(error(page)).toHaveAttribute('data-code', 'parser_not_loaded');
  await page.route('**/worker-*.js', (r) => r.fulfill({ status: 404 }));
  await choose(page, '5.0_BP_Actor_Empty.uasset');
  await expect(error(page)).toHaveAttribute('data-code', 'parser_not_loaded');
});

test('reads a few files at a time, and goes on after failures', async ({ page }) => {
  await page.route('**/worker-*.js', (r) =>
    r.fulfill({
      contentType: 'text/javascript',
      body: `onmessage = () => setTimeout(() => postMessage({ crashed: '' }), 100); postMessage({ ready: true });`,
    }),
  );
  let most = 0;
  let open = 0;
  page.on('worker', (w) => {
    most = Math.max(most, ++open);
    w.on('close', () => open--);
  });
  await page.goto('/');
  await choose(page, ...blueprints);
  await expect(page.locator('.error[data-code=crashed]')).toHaveCount(blueprints.length);
  // A stopped worker can be reported a little late, so a few more than 4 may be seen.
  expect(most).toBeLessThanOrEqual(8);
});
