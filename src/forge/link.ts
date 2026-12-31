// Addresses that open one graph, and one node in it. They are after the "#", which the browser never sends to the forge.
// Gitea looks for that part in its page as a CSS selector, and fails on most signs. So it only has letters, digits, "-" and "_".

export interface Target {
  /** Path of the file in the new version. */
  path: string;
  /** Key of a graph, or title of a table or tree. */
  view?: string;
  /** ID of a node, or of an item of a tree. */
  node?: string;
}

export function linkTo(page: string, { path, view, node }: Target): string {
  const parts = new URLSearchParams({ path, ...(view !== undefined && { view }), ...(node !== undefined && { node }) });
  return `${page.replace(/#.*$/s, '')}#bluediff-${btoa(parts.toString()).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')}`;
}

export function readLink(address: string): Target | undefined {
  const text = /#bluediff-([\w-]+)$/.exec(address)?.[1];
  if (!text) return undefined;
  let parts: URLSearchParams;
  try {
    parts = new URLSearchParams(atob(text.replace(/-/g, '+').replace(/_/g, '/')));
  } catch {
    return undefined;
  }
  const path = parts.get('path');
  return path ? { path, view: parts.get('view') ?? undefined, node: parts.get('node') ?? undefined } : undefined;
}
