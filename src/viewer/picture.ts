// Pictures of two or three versions, next to each other, and what is different between two of them.

import type { Image } from '../model';
import { el } from './dom';

export interface Picture {
  title: string;
  image?: Image;
}
export interface Pictures {
  pictures: Picture[];
}

/** Larger pictures are drawn smaller: a screen does not show more. */
const MAX_SIDE = 1024;
/** A color channel this close is the same: a JPEG saved again is never exactly the same. */
const NEAR = 8;

export function drawPictures({ pictures }: Pictures): HTMLElement {
  const box = el('div', { className: 'pictures' });
  const loaded = pictures.map(async ({ title, image }) => {
    const figure = el('figure', {}, el('figcaption', {}, el('strong', {}, title), image ? ` ${image.width} × ${image.height}${image.title === 'Preview' ? ', preview' : ''}` : ''));
    box.append(figure);
    if (!image?.file) {
      figure.append(el('p', { className: 'quiet' }, 'No picture in this version.'));
      return undefined;
    }
    try {
      const canvas = await draw(image);
      figure.append(canvas);
      return canvas;
    } catch {
      figure.append(el('p', { className: 'quiet' }, 'The browser cannot show this picture.'));
      return undefined;
    }
  });
  void Promise.all(loaded).then(([a, b]) => {
    if (pictures.length !== 2 || !a || !b || a.width !== b.width || a.height !== b.height) return;
    const { canvas, share } = difference(a, b);
    const text = share === 0 ? 'nothing to see' : share < 0.001 ? 'less than 0.1% of the picture' : `${(share * 100).toFixed(1)}% of the picture`;
    box.append(el('figure', { className: 'difference' }, el('figcaption', {}, el('strong', {}, 'Different'), ` ${text}`), canvas));
  });
  return box;
}

/** Not with an address: the page's rules can forbid pictures that come from a file. */
async function draw({ kind, width, height, file }: Image): Promise<HTMLCanvasElement> {
  const source = kind.startsWith('image/') ? await createImageBitmap(file!) : await createImageBitmap(pixels(new Uint8Array(await file!.arrayBuffer()), width, height, kind));
  const scale = Math.min(1, MAX_SIDE / Math.max(source.width, source.height));
  const canvas = el('canvas', { width: Math.max(1, Math.round(source.width * scale)), height: Math.max(1, Math.round(source.height * scale)) });
  canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
  source.close();
  return canvas;
}

function pixels(raw: Uint8Array, width: number, height: number, kind: string): ImageData {
  const out = new ImageData(width, height);
  for (let i = 0; i < width * height; i++) {
    const [r, g, b, a] = kind === 'g8' ? [raw[i]!, raw[i]!, raw[i]!, 255] : [raw[i * 4 + 2]!, raw[i * 4 + 1]!, raw[i * 4]!, raw[i * 4 + 3]!];
    out.data.set([r, g, b, a], i * 4);
  }
  return out;
}

/** The new picture in pale grey, with the pixels that changed in red. */
function difference(a: HTMLCanvasElement, b: HTMLCanvasElement) {
  const [x, y] = [a, b].map((c) => c.getContext('2d')!.getImageData(0, 0, c.width, c.height));
  const [before, after] = [x!.data, y!.data];
  let count = 0;
  for (let i = 0; i < after.length; i += 4) {
    // Two pixels that nobody sees are the same.
    const hidden = before[i + 3] === 0 && after[i + 3] === 0;
    const changed = !hidden && [0, 1, 2, 3].some((c) => Math.abs(before[i + c]! - after[i + c]!) > NEAR);
    if (changed) count++;
    const grey = 200 + ((after[i]! + after[i + 1]! + after[i + 2]!) / 3) * 0.2;
    after.set(changed ? [220, 30, 30, 255] : [grey, grey, grey, 255], i);
  }
  const canvas = el('canvas', { width: b.width, height: b.height });
  canvas.getContext('2d')!.putImageData(y!, 0, 0);
  return { canvas, share: count / (b.width * b.height) };
}
