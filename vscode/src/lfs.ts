// Git LFS: the Git extension of VS Code gives the pointer that is in the commit, not the file.

import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

/** The ID of the file that a pointer stands for. */
export function pointerId(data: Uint8Array): string | undefined {
  if (data.length > 1024) return undefined;
  const text = new TextDecoder().decode(data);
  return text.startsWith('version https://git-lfs.github.com/spec/') ? /^oid sha256:([0-9a-f]{64})$/m.exec(text)?.[1] : undefined;
}

/** The file of a pointer: from the disk, or else downloaded by Git LFS. */
export async function readLfs(git: string, folder: string, pointer: Uint8Array, id: string, download: boolean): Promise<Uint8Array> {
  const common = (await run(git, ['rev-parse', '--git-common-dir'], folder)).toString().trim();
  try {
    return await readFile(join(resolve(folder, common), 'lfs', 'objects', id.slice(0, 2), id.slice(2, 4), id));
  } catch {
    if (!download) throw new Error('This file is in Git LFS and is not on this machine.');
  }
  try {
    return await run(git, ['lfs', 'smudge'], folder, pointer);
  } catch (e) {
    throw new Error(`This file is in Git LFS and could not be downloaded: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function run(command: string, args: string[], cwd: string, input?: Uint8Array): Promise<Buffer> {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    const out: Buffer[] = [];
    const errors: Buffer[] = [];
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.stderr.on('data', (d: Buffer) => errors.push(d));
    child.on('error', fail);
    child.stdin.on('error', () => {}); // The process ended before it read everything: "close" says why.
    child.on('close', (code) => (code === 0 ? done(Buffer.concat(out)) : fail(new Error(Buffer.concat(errors).toString().trim().split('\n')[0] || `${args.join(' ')} failed`))));
    child.stdin.end(input);
  });
}
