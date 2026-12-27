// Downloads for the adapters, with the login of the page.

import { DownloadError } from './adapter';

/** Another way to download a file that the page may not read. Only the extension has one. */
export type Fallback = (address: string) => Promise<Blob | undefined>;
let fallback: Fallback | undefined;
export const useFallback = (f: Fallback) => void (fallback = f);

/** A download, or `undefined` when the forge answers that it does not exist. */
export async function download(address: string): Promise<Blob | undefined> {
  let response: Response;
  try {
    response = await fetch(new URL(address, location.href), { credentials: 'same-origin' });
  } catch {
    // The browser does not say more, on purpose. For a file of the forge itself, a redirection to another site is the likely cause.
    if (fallback) return fallback(new URL(address, location.href).href);
    throw new DownloadError('blocked', 'The browser could not download this file. If the forge stores its files on S3 and sends the browser there (SERVE_DIRECT in Gitea and Forgejo, proxy_download in GitLab), the S3 bucket must allow this site: see the Bluediff install guide.');
  }
  return content(response);
}

export async function content(response: Response): Promise<Blob | undefined> {
  if (response.status === 404) return undefined;
  if (response.redirected && /\/(user\/login|users\/sign_in)$/.test(new URL(response.url).pathname)) throw new DownloadError('signed_out', 'You are signed out. Sign in, then reload the page.');
  if (!response.ok) throw new DownloadError('failed', `The forge could not send this file (error ${response.status}).`);
  return response.blob();
}

export const notFound = () => new DownloadError('not_found', 'The forge does not find this file. Reload the page: it may have changed, or you may be signed out.');

/** Keeps the result of each task for the whole page. A failure is forgotten, so that a second click tries again. */
export function remember() {
  const results = new Map<string, Promise<unknown>>();
  return <T>(name: string, task: () => Promise<T>): Promise<T> => {
    let result = results.get(name) as Promise<T> | undefined;
    if (!result) {
      result = task();
      results.set(name, result);
      result.catch(() => results.delete(name));
    }
    return result;
  };
}

export const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

export function decodePath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}
