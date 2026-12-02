"""
Realistic test video for the face scan, built from one still picture of a face.
No face picture is kept in this repository: give your own (a computer-generated face works well).

What it models, with sizes taken from the three real scans of 2026-12-02:
  - a head that drifts, sways with breathing, trembles (hand-held phone) and nods a little with each heartbeat
  - camera noise on the face that does not average away quickly (neighbouring pixels share it, colour noise is the largest)
  - room light that flickers (100 times a second, seen by the camera as about 10 a second) and slow exposure changes
  - blinks
  - a pulse of chosen size in the skin colour only
Writes a .y4m file (what Chromium plays as a fake camera) and a truth file: frame times, true heart rate,
true beat times, where the eyes really are, and what the face finder reports on every frame.

Usage: python3 tests/make_test_video.py <out folder> <name> --picture face.png [--kind mac|phone_steady|phone_shaky] [--hr 72]
                                                  [--pulse 0.05] [--seconds 66] [--fps 30] [--seed 1] [--light 1.0]
  --pulse = size of the pulse in green, % of skin level (0.05 is weak, like the real scans; 0.15 is strong)
"""
import argparse, json, math, os, sys
import numpy as np, cv2

MODEL = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'models', 'blaze_face_short_range.tflite')
PULSE_VEC = np.array([0.33, 0.77, 0.53]) / 0.77          # red, green, blue share of the pulse (green = 1)

def detector():
    import mediapipe as mp
    opts = mp.tasks.vision.FaceDetectorOptions(base_options=mp.tasks.BaseOptions(model_asset_path=MODEL),
                                               running_mode=mp.tasks.vision.RunningMode.IMAGE, min_detection_confidence=0.5)
    return mp, mp.tasks.vision.FaceDetector.create_from_options(opts)

def find_eyes(mp, det, rgb_u8):
    res = det.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb_u8)))
    if not res.detections: return None
    best = max(res.detections, key=lambda d: d.bounding_box.width * d.bounding_box.height)
    h, w = rgb_u8.shape[:2]; kp = best.keypoints
    pts = [(k.x * w, k.y * h) for k in kp[:4]]             # right eye, left eye, nose tip, mouth
    return pts, (best.categories[0].score if best.categories else 0)

def lowpass_noise(rng, n, fs, f_hi, f_lo=0.0):
    """Random signal with rhythm only between f_lo and f_hi (never a constant), unit standard deviation."""
    L = max(n + 400, int(8 * fs / max(f_hi, 1e-3)))            # long enough to hold several of the slowest cycles
    x = rng.standard_normal(L); X = np.fft.rfft(x); f = np.fft.rfftfreq(L, 1 / fs)
    X[(f > f_hi) | (f < f_lo) | (f == 0)] = 0
    y = np.fft.irfft(X, L); i0 = (L - n) // 2; y = y[i0:i0 + n]
    return y / max(np.sqrt(np.mean(y * y)), 1e-9)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('out'); ap.add_argument('name')
    ap.add_argument('--kind', default='mac'); ap.add_argument('--picture', required=True)
    ap.add_argument('--hr', type=float, default=72.0); ap.add_argument('--pulse', type=float, default=0.05)
    ap.add_argument('--seconds', type=float, default=66.0); ap.add_argument('--fps', type=float, default=30.0)
    ap.add_argument('--seed', type=int, default=1); ap.add_argument('--light', type=float, default=1.0)
    ap.add_argument('--noise', type=float, default=1.0); ap.add_argument('--no_y4m', action='store_true')
    ap.add_argument('--rho', type=float, default=0.45); ap.add_argument('--wall_calm', type=float, default=-1)
    ap.add_argument('--sway', type=float, default=1.0)
    a = ap.parse_args()
    rng = np.random.default_rng(a.seed)
    if a.wall_calm < 0: a.wall_calm = 0.2 if a.kind == 'mac' else 0.7
    W, H = (640, 480) if a.kind == 'mac' else (480, 640)
    face_w = 218 if a.kind == 'mac' else (262 if a.kind == 'phone_steady' else 290)       # as measured in the real scans
    n = int(a.seconds * a.fps); t = np.arange(n) / a.fps
    if a.kind != 'mac': t = t + rng.normal(0, 0.0015, n)      # capture times are not perfectly even on a phone
    mp, det = detector()

    # ---------------- the still picture: wall + head-and-shoulders poster ----------------
    src = cv2.imread(a.picture)[:, :, ::-1].astype(np.float32)
    found = find_eyes(mp, det, src.astype(np.uint8))
    assert found, 'face not found in the source picture'
    (rx, ry), (lx, ly) = found[0][0], found[0][1]
    if lx < rx: rx, ry, lx, ly = lx, ly, rx, ry
    d0 = math.hypot(lx - rx, ly - ry); sc = (face_w / 2.3) / d0
    poster = cv2.resize(src, None, fx=sc, fy=sc, interpolation=cv2.INTER_CUBIC)
    ph, pw = poster.shape[:2]
    ex0, ey0 = sc * (rx + lx) / 2, sc * (ry + ly) / 2; d = sc * d0
    # brown skin, indoor light: tone the picture so the face sits near the real levels (forehead about 135, cheeks about 95)
    untoned = np.clip(poster, 0, 255).astype(np.uint8)
    poster = np.clip(poster * a.light * np.array([0.80, 0.70, 0.66], np.float32), 0, 255)
    # skin: skin-coloured pixels inside the face oval
    ycc = cv2.cvtColor(untoned, cv2.COLOR_RGB2YCrCb).astype(np.float32)
    skin = ((ycc[:, :, 1] > 136) & (ycc[:, :, 1] < 185) & (ycc[:, :, 2] > 80) & (ycc[:, :, 2] < 130) & (ycc[:, :, 0] > 40)).astype(np.float32)
    yy, xx = np.mgrid[0:ph, 0:pw]
    oval = (((xx - ex0) / (1.55 * d)) ** 2 + ((yy - (ey0 + 0.45 * d)) / (2.05 * d)) ** 2 < 1).astype(np.float32)
    skin = cv2.GaussianBlur(skin * oval, (0, 0), 1.5)
    # eyes closed: lids painted with the skin colour found just under each eye
    closed = poster.copy()
    for (cx, cy) in ((sc * rx, sc * ry), (sc * lx, sc * ly)):
        col = poster[int(cy + 0.22 * d) - 2:int(cy + 0.22 * d) + 3, int(cx) - 6:int(cx) + 7].reshape(-1, 3).mean(axis=0) * 0.93
        lid = np.zeros((ph, pw), np.float32); cv2.ellipse(lid, (int(cx), int(cy)), (int(0.27 * d), int(0.11 * d)), 0, 0, 360, 1.0, -1)
        lid = cv2.GaussianBlur(lid, (0, 0), 1.2)[:, :, None]
        closed = closed * (1 - lid) + col[None, None, :] * lid
    # feathered edge so the poster melts into the wall
    alpha = np.ones((ph, pw), np.float32); fe = 14
    ramp = np.minimum(np.minimum(xx, pw - 1 - xx), np.minimum(yy, ph - 1 - yy)).astype(np.float32)
    alpha = np.clip(ramp / fe, 0, 1)
    # wall: bright, a soft gradient and a faint texture (as in the real scans: about 222, 221, 203)
    wy, wx = np.mgrid[0:H, 0:W].astype(np.float32)
    wall = np.array([222, 221, 203], np.float32)[None, None, :] * (1 + 0.03 * (wx / W - 0.5) - 0.04 * (wy / H - 0.5))[:, :, None]
    wall += cv2.GaussianBlur(rng.standard_normal((H, W)).astype(np.float32), (0, 0), 6)[:, :, None] * 6.0
    # where the head sits in the frame
    ex_f, ey_f = W / 2 + (rng.uniform(-10, 10)), (0.43 if a.kind == 'mac' else 0.50) * H
    layer = np.dstack([poster, alpha]); layer_closed = np.dstack([closed, alpha])

    # ---------------- movement ----------------
    fs = a.fps
    hr = a.hr + 1.6 * lowpass_noise(rng, n, fs, 0.05) + 1.2 * np.sin(2 * np.pi * 0.27 * t + rng.uniform(0, 6.28))     # slow change + breathing
    phase = 2 * np.pi * np.cumsum(hr / 60.0) / fs
    beat_times = []
    k = 1
    while 2 * np.pi * k < phase[-1]:
        i = np.searchsorted(phase, 2 * np.pi * k); beat_times.append(float(t[min(i, n - 1)])); k += 1
    pulse = -(np.cos(phase) + 0.30 * np.cos(2 * phase + 0.6) + 0.10 * np.cos(3 * phase + 1.1))       # skin darkens as blood arrives
    breath = np.sin(2 * np.pi * 0.27 * t + rng.uniform(0, 6.28))
    if a.kind == 'mac':
        slow_x, slow_y, sway, trem, bcg, sc_slow, rot_slow = 1.0, 1.0, 0.10, 0.0, 0.07, 0.004, 0.25
    elif a.kind == 'phone_steady':
        slow_x, slow_y, sway, trem, bcg, sc_slow, rot_slow = 3.5, 3.7, 0.22, 0.22, 0.07, 0.006, 0.4
    else:
        slow_x, slow_y, sway, trem, bcg, sc_slow, rot_slow = 9.5, 11.5, 0.9, 0.5, 0.07, 0.035, 0.8
    sway *= a.sway; trem *= a.sway
    dx = slow_x * lowpass_noise(rng, n, fs, 0.35) + sway * lowpass_noise(rng, n, fs, 3.5, 0.6) + trem * lowpass_noise(rng, n, fs, 12, 4)
    dy = slow_y * lowpass_noise(rng, n, fs, 0.35) + sway * lowpass_noise(rng, n, fs, 3.5, 0.6) + trem * lowpass_noise(rng, n, fs, 12, 4) + 0.5 * breath + bcg * np.cos(phase + 0.8)
    scale = 1 + sc_slow * lowpass_noise(rng, n, fs, 0.3) + 0.002 * breath
    rot = rot_slow * lowpass_noise(rng, n, fs, 0.4)                                               # degrees
    # blinks: every 2.5 to 6 s, 0.13 to 0.3 s long
    blink = np.zeros(n, np.float32); tb = rng.uniform(1.5, 4)
    while tb < t[-1]:
        bd = rng.uniform(0.13, 0.30); m = (t >= tb) & (t <= tb + bd); blink[m] = 1; tb += rng.uniform(2.5, 6)
    # light: slow exposure wander, a little faster wobble, and flicker (about 10 a second, bands move down the picture)
    gain = 1 + 0.004 * lowpass_noise(rng, n, fs, 0.25) + 0.0012 * lowpass_noise(rng, n, fs, 3.0, 0.3)
    flick_amp = 0.0035 if a.kind == 'mac' else 0.0012
    flick_f = 100.0 - 3 * 29.97

    # ---------------- camera noise ----------------
    # Neighbouring pixels share the noise (the camera's own cleaning and colour sampling do that), and on a face the
    # camera cleans less than on a still wall. Sizes are set so that a forehead box of 7,600 pixels gives the
    # frame-to-frame colour noise seen in the real scans.
    def noise_field():
        base = rng.standard_normal((H // 2 + 2, W // 2 + 2, 3)).astype(np.float32)
        lum = cv2.resize(cv2.GaussianBlur(base[:, :, 0], (0, 0), 1.0), (W, H), interpolation=cv2.INTER_LINEAR)
        c1 = cv2.resize(cv2.GaussianBlur(base[:, :, 1], (0, 0), 1.6), (W, H), interpolation=cv2.INTER_LINEAR)
        c2 = cv2.resize(cv2.GaussianBlur(base[:, :, 2], (0, 0), 1.6), (W, H), interpolation=cv2.INTER_LINEAR)
        return lum, c1, c2
    l0, c10, c20 = noise_field(); nl, nc = l0.std(), c10.std()
    # The camera cleans noise by blending each frame with the one before, so part of the noise carries over
    # from frame to frame (RHO of it). That makes the noise slower, and slow noise sits where the pulse is.
    RHO = a.rho; keep = [l0, c10, c20]
    # share of the pixel level, for a pixel at mid grey: brightness noise, red-against-blue noise, green-against-the-rest noise
    boost = 1.0 / math.sqrt(1 - a.rho)                   # keeps the frame-to-frame size the same whatever RHO is
    A_L, A_1, A_2 = 0.0123 * a.noise * boost, 0.0100 * a.noise * boost, 0.0058 * a.noise * boost

    # ---------------- frames ----------------
    out_y4m = None
    if not a.no_y4m:
        out_y4m = open(os.path.join(a.out, a.name + '.y4m'), 'wb')
        out_y4m.write(('YUV4MPEG2 W%d H%d F%d:1 Ip A1:1 C420jpeg\n' % (W, H, int(round(a.fps)))).encode())
    rowphase = (np.arange(H, dtype=np.float32) / H)[:, None]
    eyes_true, found_list = [], []
    for i in range(n):
        s, th = scale[i], math.radians(rot[i]); c, sn = s * math.cos(th), s * math.sin(th)
        # poster point (ex0, ey0) lands on (ex_f + dx, ey_f + dy)
        M = np.array([[c, -sn, ex_f + dx[i] - (c * ex0 - sn * ey0)], [sn, c, ey_f + dy[i] - (sn * ex0 + c * ey0)]], np.float32)
        src_layer = layer if blink[i] < 0.5 else layer_closed
        warped = cv2.warpAffine(src_layer, M, (W, H), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
        mk = cv2.warpAffine(skin, M, (W, H), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
        al = warped[:, :, 3:4]
        img = warped[:, :, :3] * (1 + mk[:, :, None] * (a.pulse / 100.0) * pulse[i] * PULSE_VEC[None, None, :].astype(np.float32))
        img = img * al + wall * (1 - al)
        fl = 1 + flick_amp * np.sin(2 * np.pi * (flick_f * t[i] + 1.7 * rowphase))
        img = img * (gain[i] * fl)[:, :, None]
        fresh = noise_field(); mix = math.sqrt(1 - RHO * RHO)
        keep = [RHO * k + mix * f for k, f in zip(keep, fresh)]; lum, c1, c2 = keep
        lvl = np.maximum(img.mean(axis=2), 8.0)
        calm = 1 - a.wall_calm * (1 - al[:, :, 0])               # a still wall is cleaned more by the camera than a face
        shot = np.sqrt(128.0 / lvl) * calm
        nL = (lum / nl) * A_L * shot; n1 = (c1 / nc) * A_1 * shot; n2 = (c2 / nc) * A_2 * shot
        img[:, :, 0] *= 1 + nL + n1 - 0.5 * n2
        img[:, :, 1] *= 1 + nL + n2
        img[:, :, 2] *= 1 + nL - n1 - 0.5 * n2
        u8 = np.clip(img + 0.5, 0, 255).astype(np.uint8)
        if out_y4m:
            out_y4m.write(b'FRAME\n'); out_y4m.write(cv2.cvtColor(u8, cv2.COLOR_RGB2YUV_I420).tobytes())
        # truth: eye midpoint, eye distance, tilt
        eyes_true.append([round(float(ex_f + dx[i]), 3), round(float(ey_f + dy[i]), 3), round(float(d * s), 3), round(float(rot[i]), 3)])
        f = find_eyes(mp, det, u8)
        found_list.append(None if f is None else [[round(p[0], 2), round(p[1], 2)] for p in f[0]] + [round(float(f[1]), 3)])
        if i % 300 == 0: print('  frame', i, 'of', n, flush=True)
        if i == int(5 * a.fps): cv2.imwrite(os.path.join(a.out, a.name + '_frame.jpg'), u8[:, :, ::-1])
    if out_y4m: out_y4m.close()
    truth = {'name': a.name, 'kind': a.kind, 'width': W, 'height': H, 'fps': a.fps, 'frames': n, 'hr_mean': float(np.mean(hr)),
             'pulse_green_pct': a.pulse, 't': [round(float(x), 5) for x in t], 'hr': [round(float(x), 2) for x in hr],
             'beat_times': beat_times, 'eyes_true': eyes_true, 'found': found_list, 'blink': [int(b) for b in blink],
             'face_width_px': face_w, 'eye_distance_px': float(d)}
    json.dump(truth, open(os.path.join(a.out, a.name + '_truth.json'), 'w'))
    print('done', a.name, a.kind, '%dx%d' % (W, H), 'frames', n, 'mean heart rate %.1f' % np.mean(hr), 'face found on %d of %d frames' % (sum(f is not None for f in found_list), n))

if __name__ == '__main__':
    main()
