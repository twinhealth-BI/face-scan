/*
 * Reads a .y4m test video one frame at a time and gives the colours of any part of a frame.
 * Colours are turned from the camera's form (brightness plus two colour-difference planes at half size)
 * into red, green, blue the way a browser does for a camera stream.
 */
const fs = require('fs');

function open(path) {
  const fd = fs.openSync(path, 'r');
  const head = Buffer.alloc(256); fs.readSync(fd, head, 0, 256, 0);
  const end = head.indexOf(10); const line = head.slice(0, end).toString();
  const W = +/ W(\d+)/.exec(line)[1], H = +/ H(\d+)/.exec(line)[1];
  const fr = / F(\d+):(\d+)/.exec(line); const fps = +fr[1] / +fr[2];
  const frameBytes = W * H * 3 / 2, step = frameBytes + 6, first = end + 1;
  const size = fs.fstatSync(fd).size, frames = Math.floor((size - first) / step);
  const buf = Buffer.alloc(frameBytes);
  let loaded = -1;
  function load(i) {
    if (i === loaded) return;
    fs.readSync(fd, buf, 0, frameBytes, first + i * step + 6); loaded = i;
  }
  // red, green, blue of one pixel of the loaded frame (colour planes taken to the nearest sample)
  function pixel(x, y, out) {
    const Y = buf[y * W + x] - 16, cw = W >> 1;
    const ci = (y >> 1) * cw + (x >> 1);
    const U = buf[W * H + ci] - 128, V = buf[W * H + (W * H >> 2) + ci] - 128;
    let r = 1.164 * Y + 1.596 * V, g = 1.164 * Y - 0.392 * U - 0.813 * V, b = 1.164 * Y + 2.017 * U;
    out[0] = r < 0 ? 0 : r > 255 ? 255 : r; out[1] = g < 0 ? 0 : g > 255 ? 255 : g; out[2] = b < 0 ? 0 : b > 255 ? 255 : b;
  }
  /*
   * A rectangle of the loaded frame as red, green, blue, alpha bytes (what VideoFrame.copyTo gives a page).
   * x, y, w, h are whole pixels inside the frame.
   */
  function rgba(x, y, w, h, out) {
    out = out || new Uint8ClampedArray(w * h * 4);
    const cw = W >> 1, uo = W * H, vo = W * H + (W * H >> 2);
    let o = 0;
    for (let yy = y; yy < y + h; yy++) {
      const row = yy * W, crow = (yy >> 1) * cw;
      for (let xx = x; xx < x + w; xx++, o += 4) {
        const Y = 1.164 * (buf[row + xx] - 16), ci = crow + (xx >> 1), U = buf[uo + ci] - 128, V = buf[vo + ci] - 128;
        out[o] = Y + 1.596 * V; out[o + 1] = Y - 0.392 * U - 0.813 * V; out[o + 2] = Y + 2.017 * U; out[o + 3] = 255;
      }
    }
    return out;
  }
  /*
   * Average colour of a rectangle with fractional edges (each edge pixel counts for the part of it inside).
   * This is what drawing the rectangle into a small tile with smoothing and averaging the tile comes to.
   */
  function areaMean(x, y, w, h) {
    const x0 = Math.max(0, x), y0 = Math.max(0, y), x1 = Math.min(W, x + w), y1 = Math.min(H, y + h);
    const px = [0, 0, 0]; let sr = 0, sg = 0, sb = 0, sw = 0;
    for (let yy = Math.floor(y0); yy < Math.ceil(y1); yy++) {
      const wy = Math.min(yy + 1, y1) - Math.max(yy, y0);
      for (let xx = Math.floor(x0); xx < Math.ceil(x1); xx++) {
        const wt = wy * (Math.min(xx + 1, x1) - Math.max(xx, x0));
        pixel(xx, yy, px); sr += wt * px[0]; sg += wt * px[1]; sb += wt * px[2]; sw += wt;
      }
    }
    return [sr / sw, sg / sw, sb / sw];
  }
  return { W, H, fps, frames, load, pixel, rgba, areaMean, close: () => fs.closeSync(fd) };
}

module.exports = { open };
