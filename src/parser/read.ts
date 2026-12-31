import type { Model } from '../model';
import { MAX_FILE_MB } from './limits';
import { queue } from './queue';

export { MAX_FILE_MB };
const LOAD_SECONDS = 60;
const READ_SECONDS = 10;
// More at once would slow each other down until good files reach the time limit.
const inTurn = queue(4);

export type ReadErrorCode =
  // From the parser.
  | 'lfs_pointer'
  | 'not_an_asset'
  | 'unsupported_version'
  | 'damaged'
  | 'not_supported'
  | 'cooked'
  // From the page.
  | 'too_large'
  | 'too_slow'
  | 'crashed'
  | 'parser_not_loaded';

/** Why a file has no graph to show. `message` is for people, and may contain text from the file. */
export class ReadError extends Error {
  constructor(
    readonly code: ReadErrorCode,
    message: string,
  ) {
    super(message);
  }
}

type Message = { ready: true } | { notLoaded: string } | { json: string } | { crashed: string };
type Reply = { ok: Model } | { error: { code: ReadErrorCode; message: string } };

/** Reads one Blueprint in its own worker. Fails with a `ReadError` when there is no graph to show. */
export async function readBlueprint(file: Blob): Promise<Model> {
  if (file.size > MAX_FILE_MB * 1024 * 1024) {
    throw new ReadError('too_large', `This file is larger than ${MAX_FILE_MB} MB.`);
  }
  const reply: Reply = JSON.parse(await inTurn(async () => runWorker(await file.arrayBuffer())));
  if ('error' in reply) throw new ReadError(reply.error.code, reply.error.message);
  const { image } = reply.ok;
  if (image) image.file = file.slice(image.offset, image.offset + image.size, image.kind.startsWith('image/') ? image.kind : '');
  return reply.ok;
}

function runWorker(data: ArrayBuffer): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    let timer: number;

    const stop = () => {
      clearTimeout(timer);
      worker.terminate();
    };
    const fail = (code: ReadErrorCode, message: string) => {
      stop();
      reject(new ReadError(code, message));
    };
    const limit = (seconds: number, code: ReadErrorCode, message: string) => {
      clearTimeout(timer);
      timer = window.setTimeout(() => fail(code, message), seconds * 1000);
    };

    limit(LOAD_SECONDS, 'parser_not_loaded', 'The Blueprint reader took too long to load.');
    worker.onerror = () => fail('parser_not_loaded', 'The Blueprint reader could not be loaded.');
    worker.onmessage = ({ data: message }: MessageEvent<Message>) => {
      if ('ready' in message) {
        // The time limit is for the file only, not for a slow network.
        limit(READ_SECONDS, 'too_slow', `This file took more than ${READ_SECONDS} seconds to read.`);
        worker.postMessage(data, [data]);
      } else if ('json' in message) {
        stop();
        resolve(message.json);
      } else if ('crashed' in message) {
        fail('crashed', 'The Blueprint reader stopped on this file. It may be damaged.');
      } else {
        fail('parser_not_loaded', `The Blueprint reader could not be loaded (${message.notLoaded}).`);
      }
    };
  });
}
