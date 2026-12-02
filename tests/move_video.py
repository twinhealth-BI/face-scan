"""
Makes a camera file in which the face moves, from a steady camera file (.y4m, as made by make_test_video.py),
for the whole-page test (tests/e2e.js): does the page start the minute again when the face shifts, and does
the "Hold still" message stay quiet when the phone only shakes in the hand?

Usage: python3 tests/move_video.py <steady .y4m> <out .y4m> shift [at seconds] [pixels] [over seconds]
       python3 tests/move_video.py <steady .y4m> <out .y4m> shake [pixels] [seed]
       python3 tests/move_video.py <steady .y4m> <out .y4m> shade [at seconds] [share]

  shift   the first [at seconds] (20) of the steady file as they are; then the picture slides sideways by
          [pixels] (40) over [over seconds] (0.5) and stays there. After the slide the steady file is played
          again from its start, moved over, and then its first 20 seconds once more, so that a whole minute
          after the shift holds no jump.
  shake   every frame is moved by a whole number of pixels, up to [pixels] (2) each way, wandering from
          frame to frame the way a phone held in the hand does: most frames by one pixel or none, now and
          then by two. The picture never goes anywhere.

  shade   from [at seconds] (15) on, over one second, the top eighth of the picture turns nearly white and
          the rest is dimmed to [share] (0.7) of its brightness, as when a bright light behind the person
          comes into the picture. The face does not move. The page must not ask the person to turn to the
          light in the middle of the minute.

The picture is moved by whole pixels; the strip that comes free at the edge repeats the edge.
"""
import sys, numpy as np

def frames(path):
    with open(path, 'rb') as f: head = f.readline()
    parts = head.split(); W = int([p for p in parts if p.startswith(b'W')][0][1:]); H = int([p for p in parts if p.startswith(b'H')][0][1:])
    size = W * H + 2 * (W // 2) * (H // 2)
    def gen():                                              # every call plays the file from its start
        with open(path, 'rb') as f:
            f.readline()
            while True:
                line = f.readline()
                if not line: return
                buf = f.read(size)
                if len(buf) < size: return
                yield np.frombuffer(buf, dtype=np.uint8)
    return head, W, H, gen

def moved(fr, W, H, dx, dy):
    if not dx and not dy: return fr
    Y = fr[:W * H].reshape(H, W); U = fr[W * H:W * H + (W // 2) * (H // 2)].reshape(H // 2, W // 2); V = fr[W * H + (W // 2) * (H // 2):].reshape(H // 2, W // 2)
    def slide(P, sx, sy):
        hh, ww = P.shape
        xs = np.clip(np.arange(ww) - sx, 0, ww - 1); ys = np.clip(np.arange(hh) - sy, 0, hh - 1)
        return P[np.ix_(ys, xs)]
    return np.concatenate([slide(Y, dx, dy).ravel(), slide(U, int(round(dx / 2)), int(round(dy / 2))).ravel(), slide(V, int(round(dx / 2)), int(round(dy / 2))).ravel()])

def main():
    src, dst, kind = sys.argv[1], sys.argv[2], sys.argv[3]; args = sys.argv[4:]
    head, W, H, gen = frames(src); FPS = 30
    out = open(dst, 'wb'); out.write(head); n = 0
    def put(fr):
        nonlocal n
        out.write(b'FRAME\n'); out.write(fr.tobytes()); n += 1
    if kind == 'shift':
        at = float(args[0]) if len(args) > 0 else 20.0; px = int(args[1]) if len(args) > 1 else 40; over = float(args[2]) if len(args) > 2 else 0.5
        n_at = int(round(at * FPS)); n_over = max(1, int(round(over * FPS)))
        for i, fr in enumerate(gen()):
            if i >= n_at: break
            put(fr)
        for i, fr in enumerate(gen()):                      # the steady file again from its start, sliding and then moved over
            put(moved(fr, W, H, int(round(px * min(1.0, (i + 1) / n_over))), 0))
        for i, fr in enumerate(gen()):
            if i >= 20 * FPS: break
            put(moved(fr, W, H, px, 0))
        print('shift of %d pixels at %.1f s over %.2f s: %d frames, %.1f s' % (px, at, over, n, n / FPS))
    elif kind == 'shake':
        px = int(args[0]) if len(args) > 0 else 2; seed = int(args[1]) if len(args) > 1 else 7
        rng = np.random.default_rng(seed); x = 0; y = 0; steps = []
        for fr in gen():
            # each way: stay with chance 0.45, else one pixel (two with chance 0.08), pulled back toward the middle
            def step(v):
                u = rng.random()
                if u < 0.45: return v
                d = 2 if rng.random() < 0.08 else 1
                s = -1 if (rng.random() < 0.5 + 0.2 * v) else 1
                return int(np.clip(v + s * d, -px, px))
            nx, ny = step(x), step(y); steps.append(np.hypot(nx - x, ny - y)); x, y = nx, ny
            put(moved(fr, W, H, x, y))
        steps = np.array(steps)
        print('shake of up to %d pixels: %d frames; move between frames: middle %.2f px, mean %.2f, 99%% %.2f; frames moved by 2 px or more: %.1f%%' % (px, n, np.median(steps), steps.mean(), np.percentile(steps, 99), 100 * np.mean(steps >= 2)))
    elif kind == 'shade':
        at = float(args[0]) if len(args) > 0 else 15.0; share = float(args[1]) if len(args) > 1 else 0.7
        top = H // 8
        for i, fr in enumerate(gen()):
            u = min(1.0, max(0.0, (i / FPS - at) / 1.0))
            if u > 0:
                fr = fr.copy(); Y = fr[:W * H].reshape(H, W).astype(np.float32)
                Y[top:] *= 1 - u * (1 - share); Y[:top] += u * (250 - Y[:top])
                fr[:W * H] = np.clip(Y, 0, 255).astype(np.uint8).ravel()
            put(fr)
        print('shade from %.1f s: the rest of the picture at %.0f%% of its brightness, %d frames' % (at, 100 * share, n))
    else:
        sys.exit('kind must be shift, shake or shade')
    out.close()

if __name__ == '__main__':
    main()
