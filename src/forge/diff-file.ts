// Reads the `.diff` of a pull request, to know the exact versions it compares.

export interface DiffEntry {
  oldPath: string;
  newPath: string;
  added: boolean;
  deleted: boolean;
  /** Blob IDs. They are cut to a few characters, except for binary files in a diff made with `binary=true`. */
  oldId?: string;
  newId?: string;
  /** Content of the LFS pointers, when the file is in LFS. */
  oldPointer?: string;
  newPointer?: string;
}

export function parseDiff(text: string): DiffEntry[] {
  const out: DiffEntry[] = [];
  let entry: DiffEntry | undefined;
  let inside = false;
  // Lines of the files themselves always start with a space, "+", "-" or "\", so they cannot be taken for a header.
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      const paths = headerPaths(line.slice(11));
      entry = paths && { ...paths, added: false, deleted: false };
      inside = false;
      if (entry) out.push(entry);
      continue;
    }
    if (!entry) continue;
    let match;
    if (inside) {
      addLine(entry, line);
      continue;
    }
    if (line.startsWith('new file mode ')) entry.added = true;
    else if (line.startsWith('deleted file mode ')) entry.deleted = true;
    else if ((match = /^index ([0-9a-f]+)\.\.([0-9a-f]+)/.exec(line))) [, entry.oldId, entry.newId] = match;
    else if (line.startsWith('@@ ')) {
      // A pointer is so short that the diff always holds all of it.
      inside = /^@@ -[01](,\d)? \+[01](,\d)? @@/.test(line);
    } else if (line.startsWith('rename from ')) entry.oldPath = unquote(line.slice(12));
    else if (line.startsWith('rename to ')) entry.newPath = unquote(line.slice(10));
  }
  for (const e of out) {
    if (!isPointer(e.oldPointer)) delete e.oldPointer;
    if (!isPointer(e.newPointer)) delete e.newPointer;
  }
  return out;
}

const isPointer = (text = '') => /^version https:\/\/git-lfs\.github\.com\/spec\/[^\n]*\n(.*\n)*?oid sha256:[0-9a-f]{64}\r?(\n|$)/.test(text);

function addLine(entry: DiffEntry, line: string) {
  const text = `${line.slice(1)}\n`;
  if (line[0] === ' ' || line[0] === '-') entry.oldPointer = (entry.oldPointer ?? '') + text;
  if (line[0] === ' ' || line[0] === '+') entry.newPointer = (entry.newPointer ?? '') + text;
}

/** `a/X b/X`: without a rename, both halves are the same. Renames are corrected by their own lines. */
function headerPaths(text: string): { oldPath: string; newPath: string } | undefined {
  if (text.startsWith('"')) {
    const quoted = text.match(/"(?:[^"\\]|\\.)*"/g);
    const first = quoted?.[0];
    if (!first) return undefined;
    const rest = text.slice(first.length + 1);
    return { oldPath: unquote(first).slice(2), newPath: unquote(rest).slice(2) };
  }
  if (text.endsWith('"')) {
    const start = text.indexOf(' "');
    return { oldPath: text.slice(2, start), newPath: unquote(text.slice(start + 1)).slice(2) };
  }
  const half = (text.length - 1) / 2;
  return { oldPath: text.slice(2, half), newPath: text.slice(half + 3) };
}

/** Git writes special characters in a path as in C, with the bytes in octal. */
function unquote(path: string): string {
  if (!path.startsWith('"') || !path.endsWith('"')) return path;
  const names: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 };
  const bytes: number[] = [];
  const text = new TextEncoder();
  for (const [part, code] of path.slice(1, -1).matchAll(/\\([0-7]{3}|.)|[^\\]+/gs)) {
    if (code === undefined) bytes.push(...text.encode(part));
    else bytes.push(code.length === 3 ? parseInt(code, 8) : (names[code] ?? code.charCodeAt(0)));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}
