// Photo pipeline for new wardrobe items.
//
// Everything here is plain canvas/Blob work except two optional helpers that are
// downloaded from a CDN the first time a photo is processed (browser-cached after
// that, never shipped in the repo):
//   BG_LIB - @imgly/background-removal, cuts the garment out of the photo
//   TF_LIB - @huggingface/transformers + CLIP, guesses the category
// Both fail soft: if the CDN is blocked or the device is offline the photo is saved
// as-is (only downscaled) and the category is picked by hand.

// jsdelivr ships the raw ESM build, which imports bare names like "ndarray" —
// the browser cannot resolve those. esm.sh bundles the dependencies.
const BG_LIB = 'https://esm.sh/@imgly/background-removal@1.5.5?bundle';
const TF_LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.1.0';
let bgFn = null, clf = null;

const MAX_SIDE = 800;
async function shrinkBlob(blob) {
  try {
    const bmp = await createImageBitmap(blob);
    const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * k));
    const h = Math.max(1, Math.round(bmp.height * k));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    let out = await new Promise(r => c.toBlob(r, 'image/webp', 0.85));
    if (!out || out.type !== 'image/webp') out = await new Promise(r => c.toBlob(r, 'image/png'));
    return out || blob;
  } catch (e) {
    console.warn('Не удалось уменьшить фото, сохраняю как есть', e);
    return blob;
  }
}

async function trimBlob(blob) {
  try {
    const small = await shrinkBlob(blob);
    const bmp = await createImageBitmap(small);
    const W = bmp.width, H = bmp.height;
    const src = document.createElement('canvas');
    src.width = W; src.height = H;
    const sctx = src.getContext('2d', { willReadFrequently: true });
    sctx.drawImage(bmp, 0, 0);
    bmp.close?.();
    const d = sctx.getImageData(0, 0, W, H).data;
    let minX = W, minY = H, maxX = -1, maxY = -1;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (d[(y * W + x) * 4 + 3] > 10) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return small;
    const pad = Math.round(Math.max(maxX - minX, maxY - minY) * 0.03);
    const x0 = Math.max(0, minX - pad), y0 = Math.max(0, minY - pad);
    const x1 = Math.min(W - 1, maxX + pad), y1 = Math.min(H - 1, maxY + pad);
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (w >= W * 0.98 && h >= H * 0.98) return small;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(src, x0, y0, w, h, 0, 0, w, h);
    let out = await new Promise(r => c.toBlob(r, 'image/webp', 0.85));
    if (!out || out.type !== 'image/webp') out = await new Promise(r => c.toBlob(r, 'image/png'));
    return out || small;
  } catch (e) {
    console.warn('Не удалось обрезать фон, сохраняю как есть', e);
    return shrinkBlob(blob);
  }
}

const withTimeout = (p, ms) => Promise.race([
  p,
  new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms)),
]);

/* Local cut-out: no model, no network. Flood-fills the background from the photo
   border with a colour tolerance and feathers the edge. Works well for clothes on
   a plain wall / floor / hanger, which is what most wardrobe photos are. */
async function cutOutLocal(file) {
  const small = await shrinkBlob(file);
  const bmp = await createImageBitmap(small);
  const W = bmp.width, H = bmp.height;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  bmp.close?.();
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;

  // 1) background colour = median of the border pixels
  const border = [];
  for (let x = 0; x < W; x += 2) border.push((0 * W + x) * 4, ((H - 1) * W + x) * 4);
  for (let y = 0; y < H; y += 2) border.push((y * W + 0) * 4, (y * W + W - 1) * 4);
  const median = k => {
    const v = border.map(i => d[i + k]).sort((a, b) => a - b);
    return v[v.length >> 1];
  };
  const bg = [median(0), median(1), median(2)];

  // 2) flood fill from every border pixel that matches the background
  const tol = 40, tol2 = tol * tol;
  const step = 26, step2 = step * step;   // how much a colour may jump in one pixel
  const mask = new Uint8Array(W * H);
  const stack = [];
  const similar = (i, j) => {
    const dr = d[i] - d[j], dg = d[i + 1] - d[j + 1], db = d[i + 2] - d[j + 2];
    return dr * dr + dg * dg + db * db;
  };
  // A pixel joins the background when it is close to the background colour AND the
  // jump from its neighbour is small. The second condition keeps the fill from
  // leaking into the garment through a sharp edge (a white shirt on a white wall).
  const visit = (p, from) => {
    if (mask[p]) return;
    const i = p * 4;
    const dr = d[i] - bg[0], dg = d[i + 1] - bg[1], db = d[i + 2] - bg[2];
    if (dr * dr + dg * dg + db * db > tol2) return;
    if (from >= 0 && similar(i, from * 4) > step2) return;
    mask[p] = 1; stack.push(p);
  };
  for (let x = 0; x < W; x++) { visit(x, -1); visit((H - 1) * W + x, -1); }
  for (let y = 0; y < H; y++) { visit(y * W, -1); visit(y * W + W - 1, -1); }
  while (stack.length) {
    const p = stack.pop();
    const x = p % W, y = (p - x) / W;
    if (x > 0) visit(p - 1, p);
    if (x < W - 1) visit(p + 1, p);
    if (y > 0) visit(p - W, p);
    if (y < H - 1) visit(p + W, p);
  }

  let removed = 0;
  for (let p = 0; p < mask.length; p++) removed += mask[p];
  const frac = removed / (W * H);
  // nothing sensible was removed, or almost the whole photo is "background"
  if (frac < 0.04 || frac > 0.92) return { blob: small, cut: false };
  // the garment itself must survive: too little left means the fill ate it
  if (1 - frac < 0.08) return { blob: small, cut: false };

  // 3) feather the edge: alpha = blurred mask
  const alpha = new Float32Array(W * H);
  for (let p = 0; p < W * H; p++) alpha[p] = mask[p] ? 0 : 255;
  const tmp = new Float32Array(W * H);
  const box = (src, dst, r) => {
    for (let y = 0; y < H; y++) {
      let sum = 0, n = 0;
      for (let x = 0; x < W; x++) {
        sum += src[y * W + x]; n++;
        if (x - r - 1 >= 0) { sum -= src[y * W + x - r - 1]; n--; }
        dst[y * W + x] = sum / n;
      }
    }
    for (let x = 0; x < W; x++) {
      let sum = 0, n = 0;
      for (let y = 0; y < H; y++) {
        sum += dst[y * W + x]; n++;
        if (y - r - 1 >= 0) { sum -= dst[(y - r - 1) * W + x]; n--; }
        dst[y * W + x] = sum / n;
      }
    }
  };
  box(alpha, tmp, 1);
  const feathered = new Float32Array(W * H);
  box(tmp, feathered, 1);
  for (let p = 0; p < W * H; p++) d[p * 4 + 3] = Math.round(feathered[p]);

  ctx.putImageData(img, 0, 0);
  const png = await new Promise(r => c.toBlob(r, 'image/png'));
  if (!png) return { blob: small, cut: false };
  return { blob: await trimBlob(png), cut: true, how: 'local' };
}

/* Returns { blob, cut, how }: cut=false means nothing was removed and the photo is
   saved untouched. Order: the CDN model (best edges) -> local flood fill ->
   save as is. Everything runs offline after the first attempt. */
export async function removeBg(file) {
  try {
    bgFn ??= (await withTimeout(import(BG_LIB), 12000)).removeBackground;
    const out = await withTimeout(bgFn(file), 45000);
    return { blob: await trimBlob(out), cut: true, how: 'model' };
  } catch (e) {
    console.warn('Модель вырезания фона недоступна, пробую локально:', e?.message || e);
  }
  try {
    const r = await cutOutLocal(file);
    if (r.cut) return r;
  } catch (e) {
    console.warn('Локальное вырезание не удалось:', e?.message || e);
  }
  return { blob: await shrinkBlob(file), cut: false, how: 'none' };
}

function loadImg(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = src;
  });
}

export async function dominantColor(blob) {
  try {
    const url = URL.createObjectURL(blob);
    const img = await loadImg(url);
    URL.revokeObjectURL(url);
    const c = document.createElement('canvas');
    c.width = c.height = 48;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, 48, 48);
    const px = ctx.getImageData(0, 0, 48, 48).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] > 200) { r += px[i]; g += px[i + 1]; b += px[i + 2]; n++; }
    }
    if (!n) return '';
    const rgb = [r / n, g / n, b / n];
    let best = '', bestD = Infinity;
    for (const col of COLORS.filter(c => c.id !== 'multi')) {
      const v = [1, 3, 5].map(i => parseInt(col.hex.slice(i, i + 2), 16));
      const d = (rgb[0] - v[0]) ** 2 + (rgb[1] - v[1]) ** 2 + (rgb[2] - v[2]) ** 2;
      if (d < bestD) { bestD = d; best = col.id; }
    }
    return best;
  } catch { return ''; }
}

export async function suggestCategory(blob, leaves = []) {
  try {
    clf ??= (async () => {
      const { pipeline, env } = await import(TF_LIB);
      env.allowLocalModels = false;
      // No cross-origin isolation on GitHub Pages, so wasm must stay single
      // threaded; qt8 keeps the download small on mobile data.
      if (env?.backends?.onnx?.wasm) env.backends.onnx.wasm.numThreads = 1;
      return pipeline('zero-shot-image-classification', 'Xenova/clip-vit-base-patch32', { dtype: 'q8' });
    })();
    const model = await clf;
    const url = URL.createObjectURL(blob);
    try {
      const labels = leaves.map(l => `a photo of ${l.hint}`);
      const out = await model(url, labels);
      const best = [...out].sort((a, b) => b.score - a.score)[0];
      const leaf = leaves.find(l => `a photo of ${l.hint}` === best.label);
      return { id: leaf?.id, score: best.score };
    } finally { URL.revokeObjectURL(url); }
  } catch { return null; }
}
