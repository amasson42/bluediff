// Shows Unreal assets with the viewer of Bluediff, in a tab or in each half of a diff.

import { randomBytes } from 'node:crypto';
import { dirname } from 'node:path';
import * as vscode from 'vscode';
import { pointerId, readLfs } from './lfs';
import type { Show } from './messages';
import { Pairs, type Half } from './pairs';

const VIEW_TYPE = 'bluediff.asset';
/** How long a file waits for the other half of a diff before it is shown alone. */
const WAIT_MS = 300;

interface Editor extends Half {
  uri: vscode.Uri;
  panel: vscode.WebviewPanel;
  /** The page is loaded and listens. */
  ready: boolean;
  /** Paired, or not waiting anymore. */
  settled: boolean;
}

export function activate(context: vscode.ExtensionContext) {
  const log = vscode.window.createOutputChannel('Bluediff', { log: true });
  const pairs = new Pairs<Editor>();
  const editors = new Set<Editor>();

  async function show(editor: Editor) {
    if (!editor.ready || !editor.settled) return;
    const pair = pairs.of(editor);
    const [own, other] = await Promise.allSettled([load(editor.uri), pair ? load(pair.other.uri) : undefined]);
    // It was closed, or paired in the meantime: another call shows it.
    if (!editors.has(editor) || pairs.of(editor)?.other !== pair?.other) return;
    const failed = own.status === 'rejected' ? own : other.status === 'rejected' ? other : undefined;
    if (failed) log.error(`${editor.uri.path}: ${String(failed.reason)}`);
    const message: Show = {
      own: own.status === 'fulfilled' ? bytes(own.value) : new Uint8Array(),
      other: other.status === 'fulfilled' && other.value ? bytes(other.value) : undefined,
      side: pair?.side,
      error: failed && (failed.reason instanceof Error ? failed.reason.message : String(failed.reason)),
    };
    void editor.panel.webview.postMessage(message);
  }

  function settle(...halves: Editor[]) {
    for (const half of halves) {
      half.settled = true;
      const pair = pairs.of(half);
      log.info(`${name(half)}: ${pair ? `${pair.side}, with ${name(pair.other)}` : 'alone'}`);
      void show(half);
    }
  }

  const provider: vscode.CustomReadonlyEditorProvider = {
    // Nothing is read here: the two halves of a diff then open right after each other.
    openCustomDocument: (uri) => ({ uri, dispose() {} }),

    resolveCustomEditor({ uri }, panel) {
      const editor: Editor = { uri, panel, scheme: uri.scheme, path: uri.path, ref: gitRef(uri), column: panel.viewColumn, ready: false, settled: false };
      editors.add(editor);

      const changes = uri.scheme === 'file' ? vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.joinPath(uri, '..'), uri.path.split('/').at(-1)!.replace(/[[\]{}*?]/g, '[$&]'))) : undefined;
      const changed = () => {
        void show(editor);
        const pair = pairs.of(editor);
        if (pair) void show(pair.other);
      };
      changes?.onDidChange(changed);
      changes?.onDidCreate(changed);

      panel.webview.onDidReceiveMessage((message) => {
        if (message !== 'ready') return;
        // Also after the tab was hidden: the page is then loaded again.
        editor.ready = true;
        void show(editor);
      });
      panel.onDidDispose(() => {
        editors.delete(editor);
        pairs.remove(editor);
        changes?.dispose();
      });
      panel.webview.options = { enableScripts: true, localResourceRoots: [context.extensionUri] };
      panel.webview.html = page(panel.webview, vscode.Uri.joinPath(context.extensionUri, 'view.js'));

      const other = pairs.add(editor);
      if (other) return settle(other, editor);
      setTimeout(() => {
        if (editor.settled || !editors.has(editor)) return;
        if (isTab(editor)) pairs.alone(editor);
        const renamed = pairs.addRenamed(editor);
        settle(...(renamed ? [renamed, editor] : [editor]));
      }, WAIT_MS);
    },
  };

  context.subscriptions.push(log, vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, { supportsMultipleEditorsPerDocument: true }));
}

/** The Git extension writes the version in the address, as JSON. */
function gitRef(uri: vscode.Uri): string | undefined {
  if (uri.scheme !== 'git') return undefined;
  try {
    return String(JSON.parse(uri.query).ref);
  } catch {
    return undefined;
  }
}

/** A file in its own tab. For a diff of custom editors, VS Code does not tell what the tab is. */
function isTab(editor: Editor): boolean {
  const input = vscode.window.tabGroups.all.find((g) => g.viewColumn === editor.column)?.activeTab?.input;
  return input instanceof vscode.TabInputCustom && input.uri.toString() === editor.uri.toString();
}

/** VS Code does not send the `Buffer` of Node as bytes. */
const bytes = (data: Uint8Array) => new Uint8Array(data);

const name = (editor: Editor) => `${editor.path.split('/').at(-1)} (${editor.scheme}${editor.ref === undefined ? '' : ` "${editor.ref}"`})`;

async function load(uri: vscode.Uri): Promise<Uint8Array> {
  const data = await vscode.workspace.fs.readFile(uri);
  const id = pointerId(data);
  if (!id || (uri.scheme !== 'git' && uri.scheme !== 'file')) return data;
  const git = await vscode.extensions.getExtension('vscode.git')?.activate();
  const api = git?.enabled ? git.getAPI(1) : undefined;
  const folder = api?.getRepository(uri)?.rootUri.fsPath ?? dirname(uri.fsPath);
  return readLfs(api?.git.path ?? 'git', folder, data, id, vscode.workspace.isTrusted);
}

function page(webview: vscode.Webview, script: vscode.Uri): string {
  const nonce = randomBytes(16).toString('hex');
  // The parser is WebAssembly, in a worker that is part of the script. No address outside of the page can be reached.
  const policy = `default-src 'none'; script-src 'nonce-${nonce}' 'wasm-unsafe-eval'; worker-src blob:; connect-src data:; style-src 'unsafe-inline'`;
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${policy}" />
    <style>body { margin: 0; padding: 0; overflow: hidden; } .status { padding: 16px; font: 13px system-ui, sans-serif; }</style>
  </head>
  <body><p class="status">Reading…</p><script nonce="${nonce}" src="${webview.asWebviewUri(script)}"></script></body>
</html>`;
}
