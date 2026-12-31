import { readFileSync } from 'node:fs';
import type { Model } from '../../src/model';

const wasm = new WebAssembly.Module(readFileSync('parser/target/wasm32-unknown-unknown/release/bluediff_parser.wasm'));

/** Reads a test file with the real parser. Only the name of a map needs its extension. */
export function load(name: string): Model {
  const file = readFileSync(`parser/tests/assets/${/\.(uasset|umap)$/.test(name) ? name : `${name}.uasset`}`);
  const parser = new WebAssembly.Instance(wasm).exports as any;
  const input = parser.bluediff_alloc(file.length);
  new Uint8Array(parser.memory.buffer, input, file.length).set(file);
  const output = parser.bluediff_read(input, file.length);
  const size = new DataView(parser.memory.buffer).getUint32(output, true);
  return JSON.parse(new TextDecoder().decode(new Uint8Array(parser.memory.buffer, output + 4, size))).ok;
}
