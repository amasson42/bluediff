/** The forge has its own theme setting, which can differ from the system's. */
export function pageTheme(): 'light' | 'dark' {
  const parts = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g)?.map(Number) ?? [];
  const [r = 255, g = 255, b = 255, a = 1] = parts;
  if (a === 0) return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  return 0.299 * r + 0.587 * g + 0.114 * b < 128 ? 'dark' : 'light';
}
