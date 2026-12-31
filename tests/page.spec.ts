import { mkdtempSync, readdirSync, readFileSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Model } from '../src/model';
import { load } from './unit/models';

const assets = 'parser/tests/assets';
const supported = readdirSync(assets).filter((f) => /\.(uasset|umap)$/.test(f) && f !== '4.27_Redirector.uasset');
const enemy = '5.2_BP_Enemy.uasset';
const notification = ['5.6_WBP_Notification_v1.uasset', '5.6_WBP_Notification.uasset'];

async function open(page: Page, ...files: string[]) {
  await page.goto('/');
  await choose(page, ...files);
}

const choose = (page: Page, ...files: string[]) => page.locator('#before').setInputFiles(files.map((f) => join(assets, f)));
const error = (page: Page) => page.locator('.error');
const item = (page: Page, name: string) => page.locator('.item', { has: page.getByText(name, { exact: true }) });

/** Replaces the real worker by one that gives this model, or another one for the second file of `notification`. */
async function fakeModels(page: Page, model: Model, after = model) {
  const size = readFileSync(join(assets, notification[1]!)).length;
  const json = (ok: Model) => JSON.stringify(JSON.stringify({ ok }));
  await page.route('**/worker-*.js', (r) =>
    r.fulfill({ contentType: 'text/javascript', body: `onmessage = (e) => postMessage({ json: e.data.byteLength === ${size} ? ${json(after)} : ${json(model)} }); postMessage({ ready: true });` }));
}

test('every test file opens, and all its nodes and links are drawn', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  for (const file of supported) {
    const { graphs } = load(file);
    await page.locator('#clear').click({ force: true, timeout: 1000 }).catch(() => {});
    await choose(page, file);
    await expect(page.locator('.item')).not.toHaveCount(0);
    const items = page.locator('.item');
    for (const [i, graph] of graphs.entries()) {
      await items.nth(i).click();
      const drawn = await page.locator('.bluediff').evaluate((host) => {
        const all = (s: string) => host.shadowRoot!.querySelectorAll(s).length;
        return { nodes: all('.node'), links: all('.link') };
      });
      const ends = graph.nodes.flatMap((n) => n.pins).reduce((n, p) => n + (p.links?.length ?? 0), 0);
      expect(drawn, `${file}, ${graph.name}`).toEqual({ nodes: graph.nodes.length, links: ends / 2 });
    }
  }
  expect(errors).toEqual([]);
});

test('shows a diff side by side and as a single graph', async ({ page }) => {
  await open(page, ...notification);
  await expect(page.locator('.pane')).toHaveCount(2);
  const [before, after] = [page.locator('.pane').nth(0), page.locator('.pane').nth(1)];
  await expect(before.locator('.node.added')).toHaveCount(0);
  await expect(after.locator('.node.added')).toHaveCount(3);
  await expect(after.locator('.link.added')).toHaveCount(4);
  await expect(after.locator('.node.added .badge-text').first()).toHaveText('+');

  await page.getByRole('button', { name: 'Single graph' }).click();
  await expect(page.locator('.pane')).toHaveCount(1);
  await expect(page.locator('.node.added')).toHaveCount(3);
  await item(page, 'AddTime').click();
  await expect(page.locator('.link.removed')).toHaveCount(2);
  await expect(page.locator('.link.added')).toHaveCount(7);

  // A new graph does not exist in the old version.
  await page.getByRole('button', { name: 'Side by side' }).click();
  await item(page, 'GetTimeScore').click();
  await expect(before.locator('.missing')).toHaveText('This graph does not exist in this version.');

  await item(page, 'Variables').click();
  const row = page.locator('tr.changed');
  await expect(row.locator('del')).toHaveText('MaxTimeToShow');
  await expect(row.locator('ins')).toHaveText('MaxTime');
});

test('opens on a change that can be read, and a click in the list goes to its node', async ({ page }) => {
  await open(page, ...notification);
  const pane = page.locator('.pane').nth(1);
  const inside = async (locator: ReturnType<Page['locator']>) => {
    const [a, b] = [(await locator.boundingBox())!, (await pane.boundingBox())!];
    return !!a && a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height;
  };
  await expect.poll(() => inside(pane.locator('.node.changed').first())).toBe(true);
  await page.locator('.change[data-state=added]', { hasText: /^.?Set Priority Level$/ }).click();
  await expect(page.locator('.details h2')).toHaveText('Set Priority Level');
  await expect.poll(() => inside(pane.locator('.node.selected'))).toBe(true);
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(() => inside(pane.locator('.node.selected'))).toBe(true);
});

test('zoom and pan move both sides together, and nothing can be edited', async ({ page }) => {
  await open(page, ...notification);
  const views = () => page.locator('.pane svg > g').evaluateAll((all) => all.map((g) => g.getAttribute('transform')));
  const pane = (await page.locator('.pane').first().boundingBox())!;
  const at = [pane.x + 60, pane.y + pane.height - 40] as const;
  const positions = () => page.locator('.node .body').evaluateAll((all) => all.map((e) => `${e.getAttribute('x')},${e.getAttribute('y')}`));
  const before = await positions();
  // The view has its place from the first frame on.
  await expect.poll(async () => (await views())[0]).toBeTruthy();
  const first = await views();

  // The wheel belongs to the page until the graph is clicked.
  await page.mouse.move(...at);
  await page.mouse.wheel(0, -100);
  await page.waitForTimeout(100);
  expect(await views()).toEqual(first);
  await page.mouse.click(...at);
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await views())[0]).not.toBe(first[0]);

  const zoomed = await views();
  const node = page.locator('.pane').first().locator('.node:visible .body').first();
  await node.hover({ force: true });
  await page.mouse.down();
  await page.mouse.move(at[0] + 90, at[1] - 90, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await views())[0]).not.toBe(zoomed[0]);
  const moved = await views();
  expect(moved[0]).toBe(moved[1]);

  for (const key of ['Delete', 'Control+x', 'Control+v', 'Control+d']) await page.keyboard.press(key);
  expect(await positions()).toEqual(before);
  await expect(page.locator('.bluediff [contenteditable], .bluediff input:not(.find), .bluediff textarea')).toHaveCount(0);
});

test('follows the light and dark themes', async ({ page }) => {
  await open(page, enemy);
  const color = () => page.locator('.pane').evaluate((e) => getComputedStyle(e).backgroundColor);
  await expect(page.locator('.pane')).toBeVisible();
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(color).toBe('rgb(238, 240, 242)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(color).toBe('rgb(26, 28, 31)');
});

test('text from a file is never HTML, and unknown nodes still appear', async ({ page }) => {
  const evil = '<img src=x onerror="window.hacked=1"><b>x</b>';
  const model = load('5.2_BP_Enemy');
  const graph = model.graphs[0]!;
  graph.name = model.name = model.blueprint!.parent = evil;
  model.warnings = [evil];
  for (const n of graph.nodes) {
    n.title = n.comment = n.subtitle = evil;
    n.properties = [{ name: evil, value: evil }];
    for (const p of n.pins) (p.label = p.default = p.type.display = evil), (p.type.category = evil);
  }
  graph.nodes[0]!.class = 'K2Node_FromSomePlugin';
  model.blueprint!.variables[0]!.name = model.blueprint!.variables[0]!.default = evil;
  await fakeModels(page, model);
  await open(page, enemy);
  await expect(page.locator('.node')).toHaveCount(graph.nodes.length);
  await page.locator('.node .header').first().dispatchEvent('pointerdown', { button: 0, pointerId: 1 });
  await page.locator('.node .header').first().dispatchEvent('pointerup', { button: 0, pointerId: 1 });
  await expect(page.locator('.details h2')).toHaveText(evil);
  await item(page, 'Variables').click();
  await expect(page.locator('.table')).toContainText(evil);
  expect(await page.evaluate(() => (window as any).hacked)).toBeUndefined();
  await expect(page.locator('.bluediff img, .bluediff b')).toHaveCount(0);
});

test('a graph of 1,000 nodes stays usable', async ({ page }) => {
  const model = load('5.2_BP_Enemy');
  const graph = model.graphs[0]!;
  const nodes = graph.nodes;
  graph.nodes = [];
  for (let i = 0; graph.nodes.length < 1000; i++) {
    const copy = structuredClone(nodes);
    for (const n of copy) {
      n.id += i;
      n.name += `_${i}`;
      n.x += (i % 4) * 6000;
      n.y += Math.floor(i / 4) * 3000;
      for (const p of n.pins) p.links?.forEach((l) => (l.node += `_${i}`));
    }
    graph.nodes.push(...copy);
  }
  await fakeModels(page, model);
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const data = new DataTransfer();
    data.items.add(new File(['x'], 'big.uasset'));
    const input = document.querySelector<HTMLInputElement>('#before')!;
    input.files = data.files;
    const start = performance.now();
    input.dispatchEvent(new Event('change'));
    const frame = () => new Promise<number>(requestAnimationFrame);
    let svg: SVGElement | null | undefined;
    while (!(svg = document.querySelector('.bluediff')?.shadowRoot?.querySelector('.pane svg'))) await frame();
    await frame();
    const open = performance.now() - start;
    const measure = async (action: (i: number) => void) => {
      const times: number[] = [];
      let last = await frame();
      for (let i = 0; i < 40; i++) {
        action(i);
        const now = await frame();
        times.push(now - last);
        last = now;
      }
      return times.sort((a, b) => a - b)[20]!;
    };
    const key = (k: string) => svg!.dispatchEvent(new KeyboardEvent('keydown', { key: k }));
    const far = await measure((i) => key(i % 2 ? 'ArrowLeft' : 'ArrowUp'));
    for (let i = 0; i < 12; i++) key('+');
    const near = await measure((i) => key(i % 2 ? 'ArrowLeft' : 'ArrowUp'));
    return { open: Math.round(open), far: Math.round(far), near: Math.round(near) };
  });
  console.log(`${test.info().project.name}: ${graph.nodes.length} nodes, open ${result.open} ms, frame ${result.far} ms with the whole graph, ${result.near} ms close`);
  expect(result.open).toBeLessThan(3000);
  // Wide limits: the three browsers share the machine during the tests, without a graphics card.
  expect(result.far).toBeLessThan(150);
  expect(result.near).toBeLessThan(150);
});

test('swaps, clears, and compares files chosen one by one', async ({ page }) => {
  await open(page, notification[0]!);
  await expect(page.locator('.pane')).toHaveCount(1);
  await expect(page.locator('.legend')).toBeHidden();
  await page.locator('#after').setInputFiles(join(assets, notification[1]!));
  await expect(page.locator('.node.added')).toHaveCount(3);
  await page.getByRole('button', { name: 'Swap' }).click();
  await expect(page.locator('.node.removed')).toHaveCount(3);
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(page.locator('.bluediff')).toHaveCount(0);
});

test('says when the difference is in a part that is not read', async ({ page }) => {
  await open(page, enemy, enemy);
  await expect(page.locator('.note')).toContainText('No difference in what Bluediff shows');
});

test('the report has no name from the project', async ({ page }) => {
  await open(page, ...notification);
  const text = page.locator('#report-text');
  await expect(text).toHaveValue(/Engine: 5\.6\.1/);
  const value = await text.inputValue();
  expect(value).toContain('K2Node_CallFunction');
  expect(value).toMatch(/Before: \d+ KB[\s\S]*After: \d+ KB/);
  for (const name of notification) {
    const { blueprint, name: own, graphs, package: path } = load(name.replace('.uasset', ''));
    // Names of the engine itself can appear; every name the project chose cannot.
    const names = [name, path, own, ...graphs.map((g) => g.name), ...blueprint!.variables.map((v) => v.name), ...graphs.flatMap((g) => g.nodes).map((n) => n.title)];
    for (const n of names.filter((n) => n.length > 5)) expect(value).not.toContain(n);
  }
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
  await open(page, '4.27_Redirector.uasset');
  await expect(error(page)).toContainText('There is no asset here any more, only a link to its new place: /Game/DialogueSystem/Blueprints/Dialogues/DialogueGraphs/BT_Dialogue_01.BT_Dialogue_01.');

  await page.locator('#before').setInputFiles([
    { name: 'pointer.uasset', mimeType: '', buffer: Buffer.from('version https://git-lfs.github.com/spec/v1\noid sha256:00\nsize 5\n') },
    { name: 'cut.uasset', mimeType: '', buffer: readFileSync(join(assets, enemy)).subarray(0, 2000) },
  ]);
  await expect(error(page)).toHaveCount(2);
  const codes = await error(page).evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.code));
  expect(codes).toEqual(['lfs_pointer', 'damaged']);
  await expect(page.locator('#report-text')).toHaveValue(/Error: lfs_pointer[\s\S]*Error: damaged/);
});

test('refuses a file over the size limit', async ({ page }) => {
  const big = join(mkdtempSync(join(tmpdir(), 'bluediff-')), 'big.uasset');
  writeFileSync(big, '');
  truncateSync(big, 64 * 1024 * 1024 + 1);
  await page.goto('/');
  await page.locator('#before').setInputFiles(big);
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
  await choose(page, enemy);
  await expect(page.locator('.item')).not.toHaveCount(0);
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
  await expect(page.locator('.item')).not.toHaveCount(0);
});

test('says when the parser cannot be loaded', async ({ page }) => {
  await page.context().route('**/*.wasm', (r) => r.fulfill({ status: 404 }));
  await open(page, enemy);
  await expect(error(page)).toHaveAttribute('data-code', 'parser_not_loaded');
  await page.route('**/worker-*.js', (r) => r.fulfill({ status: 404 }));
  await choose(page, '5.0_BP_Actor_Empty.uasset');
  await expect(error(page)).toHaveAttribute('data-code', 'parser_not_loaded');
});

test('looks like the Unreal editor', async ({ page }) => {
  // Compared with the editor's own picture of this Blueprint: images/serialcom_blueprint_example_01.png in the project it comes from.
  await open(page, '5.1_BP_SerialCom.uasset');
  await item(page, 'EventGraph').click();
  const node = (title: string) => page.locator('.node', { has: page.locator('.title', { hasText: new RegExp(`^${title}$`) }) }).first();
  await expect(node('SET').locator('.label')).toHaveText(['My Serial Port']);
  await expect(node('Branch').locator('.label')).toHaveText(['Condition', 'True', 'False']);
  await expect(node('Print String')).toContainText('Development only');
  await expect(page.locator('.comment', { hasText: 'PRINT IN UE' }).locator('.title')).toHaveText(['PRINT IN UE AND SEND STRING', 'TO SERIAL PORT']);
  // The event's square is in its title, and the white wires between these nodes are straight.
  await expect(node('Event BeginPlay').locator('rect.pin.t-delegate')).toHaveCount(1);
  const pinHeight = (title: string) => node(title).locator('path.pin.t-exec').first().evaluate((e) => Number(/^M\S+ (\S+?)h/.exec(e.getAttribute('d')!)![1]));
  expect(await pinHeight('Event BeginPlay')).toBe(await pinHeight('Enable Input'));
  // Into SET, through Flush, to Println.
  const row = (await pinHeight('SET')) + 5;
  const straight = await page.locator('path.link.t-exec').evaluateAll((all, y) => all.filter((e) => {
    const [, from, to] = /^M\S+ (\S+?)C.* (\S+)$/.exec(e.getAttribute('d')!)!;
    return Number(from) === y && Number(to) === y;
  }).length, row);
  expect(straight).toBeGreaterThanOrEqual(3);
});

test('a state machine leads to what is inside its states and transitions', async ({ page }) => {
  await open(page, '5.3_ABP_Boss.uasset');
  await item(page, 'AnimGraph').click();
  const node = (title: string) => page.locator('.node', { has: page.locator('.title', { hasText: new RegExp(`^${title}$`) }) }).first();
  await node('Main State Machine').locator('.title').dblclick();
  await expect(page.locator('.node.state')).toHaveCount(6);
  await expect(page.locator('.node.transition')).toHaveCount(5);
  await node('Ultimate_Roar').locator('.title').dblclick();
  await expect(node('Play Ultimate_Roar')).toBeVisible();
  // Back to the state that contains it.
  await page.locator('.up').click();
  await expect(page.locator('.node.state')).toHaveCount(6);
  await expect(page.locator('.details h2')).toHaveText('Ultimate_Roar');
  await page.locator('.details .close').click();
  await page.getByRole('button', { name: 'Show the whole graph' }).click();
  await page.locator('.node.transition').first().click();
  await page.locator('.details .open').click();
  await expect(page.locator('.node', { hasText: 'Is Charging' })).toBeVisible();
  await expect(page.locator('.item[aria-current=true] .name')).toHaveText('BS_BossMovement to Ultimate_Roar');

  // The first click opens the details over a node near the bottom: the second one is then not on the node.
  await page.locator('.up').click();
  await page.locator('.details .close').click();
  await page.getByRole('button', { name: 'Show the whole graph' }).click();
  const box = async (l: ReturnType<Page['locator']>) => (await l.boundingBox())!;
  const pane = await box(page.locator('.pane'));
  const from = { x: pane.x + 40, y: pane.y + 40 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + pane.y + pane.height - 60 - (await box(node('DoublePain'))).y, { steps: 5 });
  await page.mouse.up();
  const low = await box(node('DoublePain'));
  await page.mouse.dblclick(low.x + low.width / 2, low.y + low.height / 2);
  await expect(node('Play DoublePain')).toBeVisible();
});

test('shows the widgets of a UI widget as a tree', async ({ page }) => {
  await open(page, '5.5_WBP_HUD_v1.uasset', '5.5_WBP_HUD.uasset');
  await item(page, 'Widgets').click();
  await expect(page.locator('.widget.removed')).toHaveCount(21);
  await expect(page.locator('.toolbar .group:not(.steps):visible')).toHaveCount(0);
  await page.locator('.change', { hasText: 'RestartButton' }).filter({ hasText: 'Hovered, Image Size' }).click();
  await expect(page.locator('.details h2')).toHaveText('RestartButton');
  await expect(page.locator('.details li').first().locator('del')).toHaveText('(X=512.0, Y=512.0)');
  await expect(page.locator('.details li').first().locator('ins')).toHaveText('(X=100.0, Y=95.0)');
  await item(page, 'View bindings').click();
  await expect(page.locator('tr.removed')).toHaveCount(3);
  await expect(page.locator('.details')).toHaveCount(0);
});

test('shows materials, their instances and data tables', async ({ page }) => {
  await open(page, '5.5_M_WindLeafSprite_v1.uasset', '5.5_M_WindLeafSprite.uasset');
  await expect(page.locator('.pane')).toHaveCount(2);
  await expect(page.locator('.pane').nth(1).locator('.node.added')).not.toHaveCount(0);
  await page.getByRole('button', { name: 'Clear' }).click();

  await choose(page, '5.7_MI_Bomb_Blue_v1.uasset', '5.7_MI_Bomb_Blue.uasset');
  await expect(page.locator('tr.removed')).toHaveCount(4);
  await expect(page.locator('tr', { hasText: 'Base Color' }).locator('.swatch')).toHaveCount(1);
  await page.getByRole('button', { name: 'Clear' }).click();

  await choose(page, '5.7_DT_GameDifficulty_v1.uasset', '5.7_DT_GameDifficulty.uasset');
  await expect(page.locator('tr.removed')).toContainText('Vanilla Difficulty');
  await expect(page.locator('tbody tr')).toHaveCount(4);
});

test('shows data assets, structures, enumerations and curves', async ({ page }) => {
  await open(page, '5.5_DA_UI.uasset', '5.6_DA_UI.uasset');
  await expect(page.locator('tr.moved')).toHaveText(/^.?AllWidgetData\[1\]AllWidgetData\[5\]WidgetClass/);
  await expect(page.locator('tr.added, tr.removed, tr.changed')).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear' }).click();

  await choose(page, '5.4_S_InventoryItem_v1.uasset', '5.4_S_InventoryItem.uasset');
  await expect(page.locator('tr.changed', { hasText: 'Inventory Item XP' }).locator('del')).toHaveText('Inventory Item Enhance');
  await page.getByRole('button', { name: 'Clear' }).click();

  await choose(page, '5.4_E_DamageType_v1.uasset', '5.4_E_DamageType.uasset');
  await expect(page.locator('tr.changed').locator('ins')).toHaveText('Elemental');
  await page.getByRole('button', { name: 'Clear' }).click();

  await choose(page, '5.5_ST_GDM_Japanese_v1.uasset', '5.5_ST_GDM_Japanese.uasset');
  await expect(page.locator('tr.added')).toHaveText(/GDM_StringKey00037.*お気に入り/);
  await expect(page.locator('tr.removed, tr.changed')).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear' }).click();

  await choose(page, '5.8_PlayerStart_v1.uasset', '5.8_PlayerStart.uasset');
  await expect(page.locator('.summary')).toContainText('LobbyStart_3');
  await expect(page.locator('tr.changed')).toHaveText(/RelativeLocation.*Z=305.*Z=95/);
  await page.getByRole('button', { name: 'Clear' }).click();

  await choose(page, '5.0_JapaneseMapleLeafCurveBase.uasset');
  await expect(page.locator('tbody tr')).toHaveCount(35);
});

test('draws both versions of a curve on the same axes', async ({ page }) => {
  const [before, after] = [load('5.0_JapaneseMapleLeafCurveBase'), load('5.0_JapaneseMapleLeafCurveBase')];
  const red = after.curves!.find((c) => c.name === 'Red')!;
  red.keys[2]!.value = 0.9;
  after.tables![0]!.rows[2]!.cells[2] = '0.9';
  await page.setViewportSize({ width: 1300, height: 900 });
  await fakeModels(page, before, after);
  await open(page, ...notification);
  const plots = page.locator('.curves figure');
  await expect(plots.locator('figcaption')).toHaveText(['Red', 'Green', 'Blue']);
  // Two lines for the one that changed, and one line for the others.
  expect(await plots.evaluateAll((all) => all.map((p) => [...p.querySelectorAll('.curve')].map((c) => c.getAttribute('class'))))).toEqual([['curve removed', 'curve added'], ['curve same'], ['curve same']]);
  await expect(page.locator('.curve-legend')).toHaveText('BeforeAfterNot changed');
  await expect(plots.first().locator('.key.added title').nth(2)).toHaveText('After. Time 0.19144961, value 0.9');
  await expect(page.locator('tr.changed')).toHaveCount(1);
  if (process.env.SHOTS) await page.screenshot({ path: 'test-results/shot-curve.png' });
  // The green one is bent, the red one is not.
  await expect(plots.nth(1).locator('.curve')).toHaveAttribute('d', /C/);
  await expect(plots.first().locator('.curve').first()).not.toHaveAttribute('d', /C/);
});

test('goes through all the changes of a file, from one graph to the next', async ({ page }) => {
  await open(page, ...notification);
  const [previous, next, place] = [page.getByRole('button', { name: 'Previous change' }), page.getByRole('button', { name: 'Next change' }), page.locator('.steps [role=status]')];
  await expect(place).toHaveText(/^– of \d+$/);
  await expect(previous).toBeDisabled();
  const count = Number(/\d+$/.exec(await place.innerText())![0]);
  const seen: string[] = [];
  for (let i = 1; i <= count; i++) {
    await next.click();
    await expect(place).toHaveText(`${i} of ${count}`);
    seen.push(`${await page.locator('.item[aria-current=true] .name').innerText()} ${await page.locator('.node.selected').first().getAttribute('data-node', { timeout: 500 }).catch(() => '')}`);
  }
  // Every one is another place. The last ones are in the lists below the graphs.
  expect(new Set(seen).size).toBe(count);
  expect([...new Set(seen.map((s) => s.split(' ')[0]))]).toEqual(['SetNewData', 'ReturnData', 'AddTime', 'GetTimeScore', 'Variables']);
  await expect(next).toBeDisabled();
  await previous.click();
  await expect(page.locator('.item[aria-current=true] .name')).toHaveText('GetTimeScore');

  // A click somewhere else changes the place.
  await item(page, 'AddTime').click();
  await expect(place).toHaveText(`– of ${count}`);
  await next.click();
  expect(`AddTime ${await page.locator('.node.selected').first().getAttribute('data-node')}`).toBe(seen.find((s) => s.startsWith('AddTime')));
  // One version has no changes to go through.
  await page.getByRole('button', { name: 'Clear' }).click();
  await choose(page, enemy);
  await expect(page.locator('.steps')).toBeHidden();
});

test('finds a text in all graphs and tables', async ({ page }) => {
  await open(page, ...notification);
  await page.evaluate(() => addEventListener('keydown', () => ((window as any).leaked = true)));
  const field = page.getByRole('searchbox', { name: 'Find in this file' });
  await field.pressSequentially('set priority level');
  await expect(page.locator('.lists')).toBeHidden();
  const hits = page.locator('.hit');
  await expect(hits.first()).toContainText('Set Priority Level');
  if (process.env.SHOTS) await page.screenshot({ path: 'test-results/shot-find.png' });
  await field.press('Enter');
  await expect(hits.first()).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('.details h2')).toHaveText('Set Priority Level');
  await field.fill('priority');
  await field.press('Enter');
  await field.press('Enter');
  await expect(hits.nth(1)).toHaveAttribute('aria-current', 'true');
  await field.press('Shift+Enter');
  await expect(hits.first()).toHaveAttribute('aria-current', 'true');
  // The shortcuts of the forge must not see what is written.
  expect(await page.evaluate(() => (window as any).leaked)).toBeUndefined();

  // Signs are only text.
  for (const text of ['=', ':', '"', '-', '(X', '[', '\\', '.*', '/Game/']) {
    await field.fill('no such thing');
    await expect(hits).toHaveCount(0);
    await field.fill(text);
    await expect(page.locator('.hits')).toContainText(['\\', '.*', '['].includes(text) ? /found/ : /^\d+ found/);
  }
  // The old name of a variable, in a table.
  await field.fill('MaxTimeToShow');
  await hits.filter({ hasText: 'in Variables' }).click();
  await expect(page.locator('tr.found')).toContainText('MaxTimeToShow');
  await field.fill('no such thing');
  await expect(page.locator('.hits')).toHaveText('Nothing found in this file.');
  await field.press('Escape');
  await expect(page.locator('.lists')).toBeVisible();
  await page.getByRole('button', { name: 'Clear' }).click();

  // An item of a tree, and a row that is not in the first part of its table.
  await choose(page, '5.8_WBP_HomeScreen.uasset');
  const { widgets } = load('5.8_WBP_HomeScreen');
  await field.fill(widgets!.at(-1)!.name);
  await hits.filter({ hasText: 'in Widgets' }).first().click();
  await expect(page.locator('.widget[aria-pressed=true]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Clear' }).click();
  await choose(page, '5.5_ST_GDM_Japanese.uasset');
  const last = load('5.5_ST_GDM_Japanese').tables![0]!.rows.at(-1)!.cells[0]!;
  await field.fill(last);
  await hits.first().click();
  await expect(page.locator('tr.found')).toContainText(last);
  await expect(page.locator('tr.found')).toBeInViewport();
});

test('shows both pictures of a texture, and what is different', async ({ page }) => {
  await open(page, '5.4_T_UVChecker_v1.uasset', '5.4_T_UVChecker.uasset');
  await expect(page.locator('.note')).toHaveText('Only Unreal can read the picture in this file, so the small preview of the editor is shown.');
  await expect(page.locator('figure')).toHaveCount(3);
  await expect(page.locator('figcaption').first()).toHaveText('Before 256 × 256, preview');
  await expect(page.locator('.difference figcaption')).toHaveText(/^Different \d+\.\d% of the picture$/);
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.locator('tr.changed', { hasText: 'Picture' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear' }).click();

  // The same file twice: nothing changed, and the picture is still there to see.
  await choose(page, '5.4_T_Skill.uasset', '5.4_T_Skill.uasset');
  await expect(page.locator('.difference figcaption')).toHaveText('Different nothing to see');
  const color = await page.locator('canvas').first().evaluate((c: HTMLCanvasElement) => [...c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data].reduce((a, b) => Math.max(a, b), 0));
  expect(color).toBeGreaterThan(0);
});

test('behavior trees: links from top to bottom, and what is inside a node', async ({ page }) => {
  await open(page, '4.27_BT_Enemy1_v1.uasset', '4.27_BT_Enemy1.uasset');
  await expect(page.locator('.summary')).toContainText('BehaviorTree');
  // Both places at the same moment: the graph gets its zoom in the first frame.
  const gap = () => page.locator('.pane').first().evaluate((pane) => {
    const root = [...pane.querySelectorAll('.node')].find((n) => n.textContent!.includes('Root'))!;
    return Math.abs(pane.querySelector('.link.t-tree')!.getBoundingClientRect().top - root.getBoundingClientRect().bottom);
  });
  await expect.poll(gap).toBeLessThan(10);
  await page.getByRole('button', { name: 'Clear' }).click();

  const tree = load('5.2_BT_Enemy');
  const changed = structuredClone(tree);
  const chase = changed.graphs[0]!.nodes.find((n) => n.title === 'Chase Player')!;
  const parts = chase.pins.filter((p) => p.type.category === 'part');
  parts[0]!.default = parts[0]!.default!.replace('Both', 'Self');
  chase.pins = [...chase.pins.filter((p) => !parts.includes(p)), ...parts.reverse()];
  await fakeModels(page, tree, changed);
  await choose(page, ...notification);
  await expect(page.locator('.node.changed')).toHaveCount(2);
  await page.locator('.node.changed').first().click();
  await expect(page.locator('.details')).toContainText('Order: ');
  await expect(page.locator('.details')).toContainText('EBTFlowAbortMode::Self');
});

test('animations: what plays when', async ({ page }) => {
  await open(page, '5.4_AM_BasicAttackB_v1.uasset', '5.4_AM_BasicAttackB.uasset');
  await page.getByRole('button', { name: 'Notifies' }).click();
  await expect(page.locator('tr.added')).toHaveText(/Send Event.*0\.318/);
  await expect(page.locator('tr.removed')).toHaveCount(3);
});

test('state trees: states with their tasks and transitions', async ({ page }) => {
  await open(page, '5.7_ST_GameState_v1.uasset', '5.7_ST_GameState.uasset');
  await expect(page.locator('.tree h2')).toHaveText('States');
  await expect(page.locator('.widget.changed')).toHaveCount(2);
  await expect(page.getByText('Changes in the states')).toBeVisible();
  await page.locator('.widget.changed', { hasText: 'Transition' }).click();
  await expect(page.locator('.details ins')).toHaveText('On Event Event.NewMainMenu.MenuReady → Menu');
});

test('Niagara: the modules of each emitter with their inputs', async ({ page }) => {
  const old = load('5.2_NS_BreakBlock');
  const model = structuredClone(old);
  model.widgets!.find((w) => w.name === 'Gravity Force')!.properties.find((p) => p.name === 'Gravity')!.value = '(X=0.0, Y=0.0, Z=-980.0)';
  await fakeModels(page, old, model);
  await open(page, ...notification);
  await expect(page.locator('.tree h2')).toHaveText('Modules');
  await page.locator('.widget.changed', { hasText: 'Gravity Force' }).click();
  await expect(page.locator('.details')).toContainText('Z=-980.0');
});

test('PCG graphs: a setting of a node and a parameter', async ({ page }) => {
  const old = load('5.6_PCG_Grass_GPU');
  const model = structuredClone(old);
  const maths = model.graphs[0]!.nodes.find((n) => n.subtitle === 'Multiply')!;
  maths.subtitle = 'Divide';
  maths.properties!.find((p) => p.name === 'Operation')!.value = 'EPCGMetadataMathsOperation::Divide';
  await fakeModels(page, old, model);
  await open(page, ...notification);
  await expect(page.locator('.node.changed')).toHaveCount(2);
  await page.locator('.node.changed').first().click();
  await expect(page.locator('.details')).toContainText('Operation::Divide');
});

test('MetaSounds: only the new values, in a graph that a script made again', async ({ page }) => {
  await open(page, '5.5_MS_WindLeavesSwirl_v1.uasset', '5.5_MS_WindLeavesSwirl.uasset');
  // The view opens on one of them: what is outside of it is not drawn.
  await expect(page.locator('.node.changed').filter({ visible: true })).not.toHaveCount(0);
  await expect(page.locator('.node.added, .node.removed')).toHaveCount(0);
  await expect(page.getByText('Default of Resonance: 0.3 → 0.15')).toBeVisible();
});

test('level sequences: the keys that moved', async ({ page }) => {
  await open(page, '5.3_LS_SequencerSample_v1.uasset', '5.3_LS_SequencerSample.uasset');
  await expect(page.locator('.tree h2')).toHaveText('Tracks');
  await expect(page.locator('.widget.changed')).toHaveCount(2);
  await page.locator('.widget.changed').first().click();
  await expect(page.locator('.details')).toContainText('Location Z');
  await expect(page.locator('.details')).toContainText('0 s: -1500, cubic');
});

test('a change in a component of the C++ class, and timelines', async ({ page }) => {
  await open(page, '5.7_BP_BmrPawn_v1.uasset', '5.7_BP_BmrPawn.uasset');
  await page.getByRole('button', { name: /^≠\s*Components/ }).click();
  await expect(page.locator('tr.changed')).toHaveCount(2);
  await expect(page.locator('tr.changed', { hasText: 'MeshComponent (inherited)' }).locator('del')).toContainText('SK_Maya');
  await page.getByRole('button', { name: 'Clear' }).click();
  await choose(page, '5.2_BP_Enemy.uasset');
  await page.getByRole('button', { name: 'Timelines' }).click();
  await expect(page.locator('td', { hasText: '3.0: -90.0' })).toBeVisible();
});

test('physics assets and IK rigs: bodies, constraints, chains and goals', async ({ page }) => {
  await open(page, '5.2_PA_GC_SourceType_v1.uasset', '5.2_PA_GC_SourceType.uasset');
  await page.getByRole('button', { name: 'Bodies' }).click();
  await expect(page.locator('.widget.added', { hasText: /^\+UpperArm_LBody/ })).toBeVisible();
  await page.locator('.widget', { hasText: /LowerArm_LBody/ }).click();
  await expect(page.locator('.details')).toContainText('Does not collide with');
  await page.getByRole('button', { name: 'Clear' }).click();
  await choose(page, '5.8_IK_Humanoid.uasset');
  await page.locator('.widget', { hasText: 'LeftLegChain' }).click();
  await expect(page.locator('.details')).toContainText('leftUpperLeg');
});

test('maps: the actors, the settings of the world and the level Blueprint', async ({ page }) => {
  await open(page, '5.8_L_KPS_Stage_v1.umap', '5.8_L_KPS_Stage.umap');
  await expect(page.locator('.summary')).toContainText('L_KPS_Stage');
  await expect(page.locator('.widget.added')).toHaveCount(1);
  await expect(page.locator('.widget.changed, .widget.removed')).toHaveCount(0);
  await page.locator('.widget.added').click();
  await expect(page.locator('.details')).toContainText('SM_Template_Map_Floor');
  await expect(page.locator('.details')).toContainText('Y=11600.0');
  await page.getByRole('button', { name: 'Clear' }).click();
  await choose(page, '5.2_RoomStart.umap');
  await page.getByRole('button', { name: 'Actors' }).click();
  await expect(page.locator('.widget')).toHaveCount(4);
  await page.getByRole('button', { name: 'EventGraph' }).click();
  await expect(page.locator('.node')).toHaveCount(2);
});

test('skeletons and meshes: bones, settings and the preview', async ({ page }) => {
  await open(page, '5.3_SK_Skirt.uasset', '5.8_SK_Skirt.uasset');
  await page.getByRole('button', { name: 'Bones' }).click();
  await expect(page.locator('.widget.added', { hasText: 'skirt_01_05_l' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear' }).click();
  await choose(page, '5.7_SM_PlayerArrowStart.uasset');
  await expect(page.locator('.summary')).toContainText('StaticMesh');
  await expect(page.getByText('The shape of the mesh is not compared')).toBeVisible();
  await expect(page.getByText('256 × 256, preview')).toBeVisible();
});

test('lists in a cell, and an asset that is empty', async ({ page }) => {
  const asset = (value: string) => ({ ...load('5.4_DA_Sword'), tables: [{ title: 'Settings', columns: ['Name', 'Value'], rows: [{ id: 'Tags', cells: ['Tags', value] }] }] });
  await fakeModels(page, asset('Red\nGreen'), asset('Red\nBlue\nGreen'));
  await open(page, ...notification);
  await expect(page.locator('tr.changed ins')).toHaveText('Blue');
  await expect(page.locator('tr.changed del')).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear' }).click();
  // Only the order: all the lines.
  await fakeModels(page, asset('Red\nGreen'), asset('Green\nRed'));
  await choose(page, ...notification);
  await expect(page.locator('tr.changed del')).toHaveText('Red\nGreen');
  await page.getByRole('button', { name: 'Clear' }).click();

  await fakeModels(page, { ...asset(''), tables: undefined }, { ...asset(''), tables: undefined });
  await choose(page, ...notification);
  await expect(page.locator('.note')).toContainText(['This asset is empty.']);
});

test('a table with thousands of rows opens fast, with its changes first', async ({ page }) => {
  const table = (after: boolean) => {
    const m = load('5.7_DT_GameDifficulty');
    m.tables = [{ title: 'Rows', columns: ['Row', 'Value'], rows: Array.from({ length: 5000 }, (_, i) => ({ id: `r${i}`, cells: [`r${i}`, after && i === 4500 ? 'new' : 'old'] })) }];
    return m;
  };
  await fakeModels(page, table(false), table(true));
  await open(page, ...notification);
  await expect(page.locator('tbody tr').first().locator('ins')).toHaveText('new');
  await expect(page.locator('tbody tr')).toHaveCount(200);
  await page.getByRole('button', { name: 'Show more rows (4800 left)' }).click();
  await expect(page.locator('tbody tr')).toHaveCount(1200);
});

test('values on nodes look like in the Unreal editor', async ({ page }) => {
  const color = (r: number, a = 1) => `(R=${r}.000000,G=0.500000,B=0.000000,A=${a}.000000)`;
  const long = 'THE PROGRAM WAS TERMINATED BY THE USER! ... CLOSSING PORT! AND THEN SOME MORE';
  const model = (after: boolean) => {
    const m = load('5.1_BP_SerialCom');
    const print = m.graphs.flatMap((g) => g.nodes).find((n) => n.title === 'Print String')!;
    m.graphs = [{ ...m.graphs[0]!, nodes: [print] }];
    for (const p of print.pins) {
      p.links = undefined;
      p.advanced = false;
      if (p.name === 'InString') p.default = after ? `${long}\nSecond line` : 'Short';
      if (p.name === 'bPrintToScreen') p.default = String(after);
      if (p.name === 'bPrintToLog') p.default = 'true';
      if (p.name === 'TextColor') p.default = color(after ? 1 : 0, after ? 0 : 1);
      if (p.name === 'Duration') p.default = after ? '2.500000' : '2.000000';
    }
    return m;
  };
  await fakeModels(page, model(false), model(true));
  await open(page, ...notification);
  const pane = (i: number) => page.locator('.pane').nth(i);
  const texts = (i: number) => pane(i).locator('.value text').allTextContents();
  await expect(pane(0).locator('.switch')).toHaveCount(2);
  await expect(pane(0).locator('.switch.on')).toHaveCount(1);
  await expect(pane(1).locator('.switch.on')).toHaveCount(2);
  await expect(pane(0).locator('.color')).toHaveAttribute('fill', 'color(srgb-linear 0 0.5 0)');
  await expect(pane(1).locator('.color')).toHaveCSS('fill', /srgb-linear 1 0.5 0/);
  const before = await texts(0);
  expect(before).toContain('Short');
  expect(before).toContain('2.0');
  // The whole text, on its own lines. A transparent colour says so.
  const after = await texts(1);
  expect(after.join(' ')).toContain(long);
  expect(after.length).toBeGreaterThan(4);
  expect(after).toContain('Second line');
  expect(after).toContain('A 0');
  await expect(pane(1).locator('.value title').first()).toContainText(long);

  // No value goes out of its node, or over another one.
  const inside = (i: number) => pane(i).evaluate((p) => {
    const node = p.querySelector('.node .body')!.getBoundingClientRect();
    const boxes = [...p.querySelectorAll('.value')].map((v) => [...v.querySelectorAll('text, rect')].map((e) => e.getBoundingClientRect())).map((all) => ({ left: Math.min(...all.map((b) => b.left)), right: Math.max(...all.map((b) => b.right)), top: Math.min(...all.map((b) => b.top)), bottom: Math.max(...all.map((b) => b.bottom)) })).sort((a, b) => a.top - b.top);
    return boxes.length > 3 && boxes.every((b, i) => b.left > node.left && b.right < node.right && b.bottom < node.bottom && (i === 0 || b.top > boxes[i - 1]!.bottom - 1));
  });
  expect(await inside(0)).toBe(true);
  expect(await inside(1)).toBe(true);

  // One graph: the old value, then the new one.
  await page.getByRole('button', { name: 'Single graph' }).click();
  await expect(page.locator('.pane')).toHaveCount(1);
  await expect(pane(0).locator('.color')).toHaveCount(2);
  await expect(pane(0).locator('.switch')).toHaveCount(3);
  const both = await texts(0);
  expect(both).toEqual(expect.arrayContaining(['Short', '→', 'Second line', '2.0', '2.5']));
  expect(await inside(0)).toBe(true);
  // The numbers of the colour are in the details.
  await page.locator('.node .header').first().dispatchEvent('pointerdown', { button: 0, pointerId: 1 });
  await page.locator('.node .header').first().dispatchEvent('pointerup', { button: 0, pointerId: 1 });
  await expect(page.locator('.details')).toContainText(color(1, 0));
});

// --- Three files: a merge conflict ---

const homeScreens = ['5.8_WBP_HomeScreen_v1.uasset', '5.8_WBP_HomeScreen_v3.uasset', '5.8_WBP_HomeScreen.uasset'];

test('three files: conflicts first, three graphs that move together, and a single one with both sides', async ({ page }) => {
  await open(page, ...homeScreens);
  await expect(page.locator('#before-role')).toHaveText('Common ancestor');
  await expect(page.locator('.pane-title')).toHaveText(['◀ Ours', 'Common ancestor', 'Theirs ▶']);
  await expect(page.locator('.lists h2').first()).toHaveText('Conflicts (1)');
  await expect(page.locator('.note')).toContainText('One conflict.');
  // The conflict is the first place to go to.
  await page.getByRole('button', { name: 'Next change' }).click();
  await expect(page.locator('.steps [role=status]')).toHaveText(/^1 of \d+$/);
  await expect(page.locator('.details h2')).toHaveText('Make Easy Matchmaking Params');
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.steps [role=status]')).toHaveText(/^– of/);
  await expect(page.locator('.pane').nth(0).locator('.node.by-conflict')).toHaveCount(1);
  await expect(page.locator('.pane').nth(0).locator('.node.by-theirs')).toHaveCount(0);

  // Long values from where they differ, not from their start.
  await expect(page.locator('.change[data-state=conflict]')).toContainText(/◀ …Region=Any,.* ▶ …bUseJoinCode=/);
  await page.locator('.change[data-state=conflict]').click();
  await expect(page.locator('.details h2')).toHaveText('Make Easy Matchmaking Params');
  const values = page.locator('.details tr.by-conflict td');
  await expect(values.nth(1)).toHaveText('Default of Host');
  await expect(values.nth(2)).toContainText('Region=Any');
  await expect(values.nth(4)).not.toContainText('Region=Any');
  await expect(page.locator('.node.selected')).toHaveCount(3);
  // The node is wider than its pane: its title must be in view.
  await expect.poll(async () => {
    const [title, pane] = [(await page.locator('.node.selected .title').first().boundingBox())!, (await page.locator('.pane').first().boundingBox())!];
    return title.x >= pane.x && title.x + title.width <= pane.x + pane.width;
  }).toBe(true);

  const views = () => page.locator('.pane svg > g').evaluateAll((all) => all.map((g) => g.getAttribute('transform')));
  const before = await views();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(async () => (await views())[0]).not.toBe(before[0]);
  expect(new Set(await views()).size).toBe(1);

  await page.getByRole('button', { name: 'Single graph' }).click();
  await expect(page.locator('.pane')).toHaveCount(1);
  await expect(page.locator('.node.by-conflict .badge-text')).toHaveText('!');
  await expect(page.locator('.node.by-both.changed .badge-text')).toHaveText('=≠');
  // A change of one side, in another graph.
  await item(page, 'ArePartyMembersReady').click();
  await expect(page.locator('.node.by-theirs .badge-text')).toHaveText('▶≠');
  await page.locator('.change[data-state=theirs]').first().click();
  await expect(page.locator('.details tr.by-theirs')).toContainText('Is Leader');
});

test('three files: only one side changed, and files named by git', async ({ page }) => {
  await open(page, homeScreens[0]!, homeScreens[0]!, homeScreens[2]!);
  await expect(page.locator('.note')).toHaveText('All the changes that Bluediff shows are on one side: Theirs. The other side, Ours, is like the common ancestor.');
  await expect(page.locator('.lists h2').first()).toHaveText('Graphs');

  const [base, ours, theirs] = homeScreens.map((f) => readFileSync(join(assets, f)));
  const named = (name: string, buffer: Buffer) => ({ name, buffer, mimeType: 'application/octet-stream' });
  await page.locator('#before').setInputFiles([named('BP_LOCAL_12.uasset', ours!), named('BP_REMOTE_12.uasset', theirs!), named('BP_BASE_12.uasset', base!)]);
  await expect(page.locator('#before-name')).toHaveText('BP_BASE_12.uasset');
  await expect(page.locator('#after-name')).toHaveText('BP_LOCAL_12.uasset');
  await expect(page.locator('#other-name')).toHaveText('BP_REMOTE_12.uasset');
  await expect(page.locator('.lists h2').first()).toHaveText('Conflicts (1)');

  // Back to two files.
  await choose(page, ...notification);
  await expect(page.locator('.pane')).toHaveCount(2);
  await expect(page.locator('#before-role')).toHaveText('Before');
});

/** Gives these three models for the files of `homeScreens`, which are told apart by their size. */
async function openVersions(page: Page, versions: Model[]) {
  const replies = Object.fromEntries(versions.map((ok, i) => [readFileSync(join(assets, homeScreens[i]!)).length, JSON.stringify({ ok })]));
  await page.route('**/worker-*.js', (r) => r.fulfill({ contentType: 'text/javascript', body: `const replies = ${JSON.stringify(replies)}; onmessage = (e) => postMessage({ json: replies[e.data.byteLength] }); postMessage({ ready: true });` }));
  await open(page, ...homeScreens);
}

test('three files: a curve that both sides changed', async ({ page }) => {
  const versions = ['0.47049522', '0.9', '0.1'].map((value) => {
    const model = load('5.0_JapaneseMapleLeafCurveBase');
    model.curves![0]!.keys[2]!.value = Number(value);
    model.tables![0]!.rows[2]!.cells[2] = value;
    return model;
  });
  await openVersions(page, versions);
  await expect(page.locator('.curves figure').first().locator('.curve')).toHaveCount(3);
  await expect(page.locator('.curve-legend')).toHaveText('Common ancestor◀ OursTheirs ▶Not changed');
  await expect(page.locator('tr.by-conflict .version')).toHaveText(['◀0.9', '▶0.1']);
});

test('three files: conflicts in widgets, tables, links and whole graphs', async ({ page }) => {
  // Real files with known conflicts.
  const versions = [load('5.5_WBP_HUD_v1'), load('5.5_WBP_HUD_v1'), load('5.5_WBP_HUD_v1')];
  const [, ours, theirs] = versions as [Model, Model, Model];
  const widget = (m: Model, name: string) => m.widgets!.find((w) => w.name === name)!;
  widget(ours, 'RestartButton').properties = [{ name: 'ToolTipText', value: 'Left' }];
  widget(theirs, 'RestartButton').properties = [{ name: 'ToolTipText', value: 'Right' }];
  const variable = { id: '1', name: 'Fresh', type: 'bool', default: 'true', settings: [] };
  ours.blueprint!.variables.push(variable);
  theirs.blueprint!.variables.push({ ...variable, id: '2', type: 'int', default: '3' });
  const gone = ours.graphs.pop()!;
  theirs.graphs.at(-1)!.nodes[0]!.comment = 'new';
  await openVersions(page, versions);

  const line = (text: string) => page.locator('.change[data-state=conflict]', { hasText: text });
  await line('RestartButton').filter({ hasText: 'Tool Tip Text' }).click();
  await expect(page.locator('.widget.by-conflict[aria-pressed=true]')).toContainText('RestartButton');
  await expect(page.locator('.details tr.by-conflict', { hasText: 'Tool Tip Text' })).toContainText('Left');
  await line('Fresh').first().click();
  await expect(page.locator('tr.by-conflict .version')).toHaveText(['◀bool', '▶int', '◀true', '▶3']);
  // What one side wrote can be found too.
  await page.getByRole('searchbox', { name: 'Find in this file' }).fill('Left');
  await page.locator('.hit', { hasText: 'Tool Tip Text: Left' }).click();
  await expect(page.locator('.widget.by-conflict[aria-pressed=true]')).toContainText('RestartButton');
  await page.getByRole('searchbox', { name: 'Find in this file' }).fill('');
  await line('Graph').filter({ hasText: gone.name }).click();
  await expect(page.locator('.pane').nth(0).locator('.missing')).toHaveText('This graph does not exist in this version.');
  await expect(page.locator('.pane').nth(2).locator('.node.by-theirs')).toHaveCount(1);
});
