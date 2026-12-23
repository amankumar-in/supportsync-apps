// A plain detector for a sheet of paper photographed on a darker surface, and the straightening of the four corners it
// finds. It is a guess the person can correct by dragging; when unsure it offers the whole photo.

/** A corner as parts of the photo, 0 to 1. Order: top left, top right, bottom right, bottom left. */
export type Corner = [number, number];
const WHOLE: Corner[] = [[0, 0], [1, 0], [1, 1], [0, 1]];

/** Separates light from dark with Otsu's threshold, keeps the largest light region, and takes its outermost corners. */
export function cornersOf(gray: Uint8Array, width: number, height: number): Corner[] {
  const histogram = new Array<number>(256).fill(0);
  for (const v of gray) histogram[v]!++;
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * histogram[i]!;
  let below = 0; let sumBelow = 0; let best = 0; let threshold = 127; let gap = 0;
  for (let t = 0; t < 256; t++) {
    below += histogram[t]!; if (!below) continue;
    const above = total - below; if (!above) break;
    sumBelow += t * histogram[t]!;
    const difference = sumBelow / below - (sum - sumBelow) / above;
    const between = below * above * difference * difference;
    if (between > best) { best = between; threshold = t; gap = -difference; }
  }
  // Paper and surface must really differ.
  if (gap < 30) return WHOLE;
  const seen = new Uint8Array(total);
  let found: number[] = [];
  for (let start = 0; start < total; start++) {
    if (seen[start] || gray[start]! <= threshold) continue;
    const region = [start]; seen[start] = 1;
    for (let k = 0; k < region.length; k++) {
      const p = region[k]!; const x = p % width;
      for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < total && !seen[q] && gray[q]! > threshold) { seen[q] = 1; region.push(q); }
    }
    if (region.length > found.length) found = region;
  }
  if (found.length < total * 0.2) return WHOLE;
  let tl = found[0]!; let tr = tl; let br = tl; let bl = tl;
  const x = (p: number) => p % width; const y = (p: number) => Math.floor(p / width);
  for (const p of found) {
    if (x(p) + y(p) < x(tl) + y(tl)) tl = p;
    if (x(p) + y(p) > x(br) + y(br)) br = p;
    if (x(p) - y(p) > x(tr) - y(tr)) tr = p;
    if (x(p) - y(p) < x(bl) - y(bl)) bl = p;
  }
  return [tl, tr, br, bl].map((p): Corner => [x(p) / (width - 1), y(p) / (height - 1)]);
}

export function findPaper(photo: HTMLCanvasElement): Corner[] {
  const width = 320; const height = Math.max(2, Math.round((photo.height / photo.width) * width));
  const small = document.createElement('canvas');
  small.width = width; small.height = height;
  const paint = small.getContext('2d', { willReadFrequently: true })!;
  paint.drawImage(photo, 0, 0, width, height);
  const { data } = paint.getImageData(0, 0, width, height);
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) gray[i] = (data[i * 4]! * 299 + data[i * 4 + 1]! * 587 + data[i * 4 + 2]! * 114) / 1000;
  return cornersOf(gray, width, height);
}

/** The four corners drawn out to a rectangle. Each output pixel is read from between the edges, which is close enough for a page. */
export function flatten(photo: HTMLCanvasElement, corners: Corner[]): HTMLCanvasElement {
  if (corners.every(([x, y], i) => x === WHOLE[i]![0] && y === WHOLE[i]![1])) return photo;
  const [tl, tr, br, bl] = corners.map(([x, y]) => [x * (photo.width - 1), y * (photo.height - 1)] as Corner) as [Corner, Corner, Corner, Corner];
  const long = (a: Corner, b: Corner) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const width = Math.max(2, Math.round(Math.max(long(tl, tr), long(bl, br)))); const height = Math.max(2, Math.round(Math.max(long(tl, bl), long(tr, br))));
  const from = photo.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, photo.width, photo.height);
  const out = document.createElement('canvas');
  out.width = width; out.height = height;
  const paint = out.getContext('2d')!;
  const to = paint.createImageData(width, height);
  for (let j = 0; j < height; j++) {
    const v = j / (height - 1);
    for (let i = 0; i < width; i++) {
      const u = i / (width - 1);
      const sx = Math.round((1 - v) * ((1 - u) * tl[0] + u * tr[0]) + v * ((1 - u) * bl[0] + u * br[0]));
      const sy = Math.round((1 - v) * ((1 - u) * tl[1] + u * tr[1]) + v * ((1 - u) * bl[1] + u * br[1]));
      const s = (sy * photo.width + sx) * 4; const t = (j * width + i) * 4;
      to.data[t] = from.data[s]!; to.data[t + 1] = from.data[s + 1]!; to.data[t + 2] = from.data[s + 2]!; to.data[t + 3] = 255;
    }
  }
  paint.putImageData(to, 0, 0);
  return out;
}
