// Runs the WebAssembly parser. It has its own file because a forge's security policy can block
// WebAssembly in the page, while a worker loaded from a file follows its own policy.
// One worker reads one file, then the page stops it: nothing is left behind by a damaged file.

import wasmUrl from '../../parser/target/wasm32-unknown-unknown/release/bluediff_parser.wasm?url';

interface Parser {
  memory: WebAssembly.Memory;
  bluediff_alloc(size: number): number;
  bluediff_read(file: number, size: number): number;
}

async function load(): Promise<Parser> {
  const response = await fetch(new URL(wasmUrl, import.meta.url));
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  // Not instantiateStreaming: it fails when the server does not send the WebAssembly content type.
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {});
  return instance.exports as unknown as Parser;
}

function read(parser: Parser, file: ArrayBuffer): string {
  const input = parser.bluediff_alloc(file.byteLength) >>> 0;
  new Uint8Array(parser.memory.buffer, input, file.byteLength).set(new Uint8Array(file));
  // The memory can move while reading: look at `memory.buffer` again afterwards.
  const output = parser.bluediff_read(input, file.byteLength) >>> 0;
  const size = new DataView(parser.memory.buffer).getUint32(output, true);
  return new TextDecoder().decode(new Uint8Array(parser.memory.buffer, output + 4, size));
}

const parser = load();
parser.then(
  () => postMessage({ ready: true }),
  (e: unknown) => postMessage({ notLoaded: String(e) }),
);

addEventListener('message', async (event: MessageEvent<ArrayBuffer>) => {
  try {
    postMessage({ json: read(await parser, event.data) });
  } catch (e) {
    postMessage({ crashed: String(e) });
  }
});
