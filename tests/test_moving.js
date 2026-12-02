/*
 * Checks of the two movement rules of the page (js/track.js), on made-up traces:
 *   1. the "Hold still" message: movement averaged over 0.4 s, on above 0.25, off below 0.15 face widths a second
 *   2. starting the minute again: the face more than 10% of its width from its place, or 8% in size, for half a second
 *
 * Usage: node tests/test_moving.js
 */
const T = require('../js/track.js');
let failed = 0;
function check(name, ok, detail) { console.log((ok ? 'ok   ' : 'FAIL ') + name + (detail ? ' | ' + detail : '')); if (!ok) failed++; }
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return (s + 0.5) / 4294967296; }; }

// ---- 1. the "Hold still" message
// what the page does: every frame the tracker updates `moving`; ten times a second the page looks at it
function message(speeds, fps) {
  let moving = 0, on = false, flips = 0, onLooks = 0, looks = 0, oldFlips = 0, oldOn = false, firstOn = null, lastOff = null;
  const every = Math.round(fps / 10);
  speeds.forEach((v, i) => {
    moving = T.movingNext(moving, v, 1 / fps);
    if (i % every === 0) {
      const now = T.isMoving(moving, on);
      if (now !== on) { flips++; if (now && firstOn == null) firstOn = i / fps; if (!now) lastOff = i / fps; }
      on = now; looks++; if (on) onLooks++;
      const old = v > 0.2;                      // the rule up to version 2.2: the speed between two single frames
      if (old !== oldOn) oldFlips++; oldOn = old;
    }
  });
  return { flips, share: onLooks / looks, oldFlips, firstOn, lastOff };
}
// a phone held in the hand: the speed between frames is small on most frames and now and then over 0.2
// (half the frames under 0.09, 3 in 100 over 0.2: twice the shake of the real phone scan of 2026-12-02)
(function () {
  const R = rng(11), sp = [];
  for (let i = 0; i < 1800; i++) sp.push(0.0765 * Math.sqrt(-2 * Math.log(R())));
  const over = sp.filter(v => v > 0.2).length / sp.length, m = message(sp, 30);
  check('a shaking hand does not bring the message on', m.flips === 0, 'frames over 0.2: ' + (100 * over).toFixed(1) + '% | new rule switched ' + m.flips + ' times, the rule of version 2.2 would have switched ' + m.oldFlips + ' times');
  check('the same shake did trip the rule of version 2.2', m.oldFlips >= 6);
})();
// a real movement: half a face width a second for one second, in the middle of a calm minute
(function () {
  const sp = [];
  for (let i = 0; i < 1800; i++) sp.push(i >= 900 && i < 930 ? 0.5 : 0.02);
  const m = message(sp, 30);
  check('a real movement brings the message on once, and it goes off again', m.flips === 2 && m.firstOn >= 30 && m.firstOn <= 30.5 && m.lastOff > 31 && m.lastOff <= 31.8, 'on at ' + m.firstOn + ' s, off at ' + m.lastOff + ' s');
})();
// between the two limits the message stays as it was
check('between 0.15 and 0.25 the message stays as it was', T.isMoving(0.2, false) === false && T.isMoving(0.2, true) === true && T.isMoving(0.26, false) === true && T.isMoving(0.14, true) === false);

// ---- 2. has the face kept its place?
// one look every 100 ms; x(t) in pixels for a face 250 pixels wide; returns the times (s) at which a shift is reported
function shifts(xOf, wOf, seconds) {
  const s = T.steadiness(), out = [];
  let was = false;
  for (let i = 0; i <= (seconds || 60) * 10; i++) {
    const t = i / 10, now = s.look(t * 1000, 320 + xOf(t), 240, wOf ? wOf(t) : 250);
    if (now && !was) out.push(t);
    was = now;
  }
  return { at: out, far: s.farthest() };
}
const clamp01 = v => Math.max(0, Math.min(1, v));
let r;
r = shifts(t => 250 * 0.40 * t / 60);
check('a drift of 40% of the width over the minute is not a shift', r.at.length === 0, 'farthest from its place ' + (100 * r.far.from_place).toFixed(1) + '%, from the start ' + (100 * r.far.from_start).toFixed(1) + '%');
r = shifts(t => 250 * 0.04 * Math.sin(2 * Math.PI * t / 6));
check('a sway of 4% each way is not a shift', r.at.length === 0, 'farthest ' + (100 * r.far.from_place).toFixed(1) + '%');
r = shifts(t => 250 * 0.06 * clamp01(t - 30));
check('a step of 6% is not a shift', r.at.length === 0, 'farthest ' + (100 * r.far.from_place).toFixed(1) + '%');
r = shifts(t => 250 * 0.12 * clamp01(t - 30));
check('a step of 12% within a second is a shift, seen within 2 s', r.at.length === 1 && r.at[0] > 30.5 && r.at[0] <= 32, 'seen at ' + r.at.join(', ') + ' s');
r = shifts(t => 250 * 0.28 * clamp01((t - 12.3) / 0.5));
check('a step of 28% in half a second (as in the real scans that failed) is seen within 1 s', r.at.length === 1 && r.at[0] <= 13.3, 'seen at ' + r.at.join(', ') + ' s');
r = shifts(t => (t >= 30 && t < 30.3 ? 250 * 0.3 : 0));
check('a jump of 30% that is back within 0.3 s is not a shift', r.at.length === 0);
r = shifts(() => 0, t => 250 * (1 + 0.12 * clamp01(t - 30)));
check('coming 12% nearer is a shift', r.at.length === 1 && r.at[0] <= 32, 'seen at ' + r.at.join(', ') + ' s');
r = shifts(() => 0, t => 250 * (1 + 0.05 * clamp01(t - 30)));
check('coming 5% nearer is not', r.at.length === 0);
// the place stands still while the face is away: a face that stays away keeps being reported
(function () {
  const s = T.steadiness(); let reported = 0;
  for (let i = 0; i <= 600; i++) { const t = i / 10; if (s.look(t * 1000, 320 + (t >= 20 ? 40 : 0), 240, 250)) reported++; }
  check('the place does not follow a face that has shifted', reported > 350, reported + ' of 400 looks after the shift report it');
})();
check('no face width, no answer', T.steadiness().look(0, 1, 1, 0) === false);

console.log(failed ? failed + ' check(s) failed' : 'all checks passed');
process.exit(failed ? 1 : 0);
