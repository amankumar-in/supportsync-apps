/** How much of a picture is different in another one (0 to 1), and a small print of it that knows the same page again. `tab` is an empty browser page. */
export const compare = (tab, a, b) => tab.evaluate(async ([x, y]) => {
  const read = async (s) => { const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode(); return i; }; const [i, j] = [await read(x), await read(y)];
  const w = Math.max(i.width, j.width), h = Math.max(i.height, j.height); const data = (img) => { const c = new OffscreenCanvas(w, h).getContext('2d'); c.drawImage(img, 0, 0); return c.getImageData(0, 0, w, h).data; };
  const p = data(i), q = data(j); let n = 0; for (let k = 0; k < p.length; k += 4) if (Math.abs(p[k] - q[k]) + Math.abs(p[k + 1] - q[k + 1]) + Math.abs(p[k + 2] - q[k + 2]) > 36) n++; return { part: n / (w * h) };
}, [a.toString('base64'), b.toString('base64')]);
/** 96 columns of grey values, as text. */
export const print = (tab, a) => tab.evaluate(async (s) => {
  const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode(); const w = 96, h = Math.round((i.height * w) / i.width); const c = new OffscreenCanvas(w, h).getContext('2d'); c.imageSmoothingQuality = 'high'; c.drawImage(i, 0, 0, w, h);
  const d = c.getImageData(0, 0, w, h).data; let t = ''; for (let k = 0; k < d.length; k += 4) t += String.fromCharCode(Math.round((d[k] + d[k + 1] + d[k + 2]) / 3)); return btoa(t);
}, a.toString('base64'));
/** Share of the small print that differs. */
export const apart = (a, b) => { const x = Buffer.from(a, 'base64'), y = Buffer.from(b, 'base64'); if (x.length !== y.length) return 1; let n = 0; for (let i = 0; i < x.length; i++) if (Math.abs(x[i] - y[i]) > 12) n++; return n / x.length; };
