import { viewer } from '../../src/forge/direct';
import { start } from '../../src/forge/page';
import { example } from './example';

// The files of the pretend forge come from the parser's tests.
const files: Record<string, string> = {
  'raw/before/Content/Changed.uasset': '5.6_WBP_Notification_v1',
  'raw/after/Content/Changed.uasset': '5.6_WBP_Notification',
  'raw/after/Content/Added.uasset': '5.2_BP_Enemy',
  'raw/before/Content/Both.uasset': '5.8_WBP_HomeScreen_v1',
  'raw/after/Content/Both.uasset': '5.8_WBP_HomeScreen',
  'raw/main/Content/Both.uasset': '5.8_WBP_HomeScreen_v3',
  'raw/after/Content/Sword.uasset': '5.4_DA_Sword',
  'raw/after/Content/Blueprint/Inventory/DataType/E_InventoryItemType.uasset': '5.4_E_DamageType',
  'raw/before/Content/Gone.uasset': '5.6_WBP_Notification_v1',
  'raw/after/Content/Gone.uasset': '5.6_WBP_Notification',
};
const real = window.fetch;
window.fetch = (input, init) => {
  const path = String(input).replace(new URL('.', location.href).href, '');
  if (!path.startsWith('raw/')) return real(input, init);
  if (path.endsWith('Broken.uasset')) return Promise.resolve(new Response('not a Blueprint'));
  return files[path] ? real(`/parser/tests/assets/${files[path]}.uasset`) : Promise.resolve(new Response('', { status: 404 }));
};

const run = () => start(example(), viewer);
run();
// As when a forge has the script and the browser has the extension: the second one must do nothing.
run();
