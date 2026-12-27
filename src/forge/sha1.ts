/**
 * The ID git gives to a file: the SHA-1 of its content after a short header.
 * The browser's own `crypto.subtle` is not available on a forge without HTTPS.
 */
export function blobId(content: string): string {
  const text = new TextEncoder();
  const body = text.encode(content);
  const head = text.encode(`blob ${body.length}\0`);
  const bytes = new Uint8Array(head.length + body.length);
  bytes.set(head);
  bytes.set(body, head.length);
  return sha1(bytes);
}

export function sha1(message: Uint8Array): string {
  const data = new DataView(new ArrayBuffer(((message.length + 8) >> 6) * 64 + 64));
  new Uint8Array(data.buffer).set(message);
  data.setUint8(message.length, 0x80);
  data.setUint32(data.byteLength - 4, message.length * 8);

  const turn = (n: number, by: number) => (n << by) | (n >>> (32 - by));
  const hash = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const w = new Int32Array(80);
  for (let block = 0; block < data.byteLength; block += 64) {
    for (let i = 0; i < 80; i++) w[i] = i < 16 ? data.getInt32(block + i * 4) : turn(w[i - 3]! ^ w[i - 8]! ^ w[i - 14]! ^ w[i - 16]!, 1);
    let [a, b, c, d, e] = hash as [number, number, number, number, number];
    for (let i = 0; i < 80; i++) {
      const [f, k] =
        i < 20 ? [(b & c) | (~b & d), 0x5a827999]
        : i < 40 ? [b ^ c ^ d, 0x6ed9eba1]
        : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc]
        : [b ^ c ^ d, 0xca62c1d6];
      [a, b, c, d, e] = [(turn(a, 5) + f + e + k + w[i]!) | 0, a, turn(b, 30), c, d];
    }
    [a, b, c, d, e].forEach((n, i) => (hash[i] = (hash[i]! + n) | 0));
  }
  return hash.map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
}
