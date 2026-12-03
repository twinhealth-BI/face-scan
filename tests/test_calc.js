// Checks the report calculations against the values printed on a sample body vitals report
// (male, 38 years, 168 cm, 73 kg, waist 86.36 cm, heart rate 53, blood pressure 114/74).
// Blood volume is expected to differ: this page uses the Nadler formula, the sample uses another one.
// The formula estimates (calc.js, circulation) are checked against the same report: its systolic 114 is what
// the formula gives; its cardiac output 8.6 is twice what the formula gives; its diastolic 74 is 6 higher.
// The usual heartbeat variation (calc.js, typicalVariation) is checked against the published table it is
// taken from, against values worked out by hand, and for the direction it moves with age and heart rate.
//
// Run: node tests/test_calc.js
const c = require('../js/calc.js');
const p = { age: 38, sex: 'Male', height_cm: 168, weight_kg: 73, waist_cm: 86.36 };
const b = c.body(p), h = c.heart(p, 53), e = c.circulation(p, 53);
const rows = [
  ['BMI', b.bmi, 25.9, 0.05], ['ABSI', b.absi, 0.076, 0.0006], ['Ideal body weight (kg)', b.ideal_weight_kg, 64, 0.5],
  ['Total body fat (%)', b.body_fat_pct, 23.6, 0.05], ['Total body water (l)', b.body_water_l, 41.42, 0.5],
  ['Body water (%)', b.body_water_pct, 56.74, 0.7], ['Blood volume (ml)', b.blood_volume_ml, 5150, 50, 'Nadler formula here, another formula in the sample'],
  ['Heart rate max', h.max_hr, 182, 0.5], ['Heart rate reserve', h.hr_reserve, 129, 0.5], ['Heart utilisation (%)', h.heart_use_pct, 29, 0.5],
  ['Target heart rate', h.target_hr, 155, 0.5], ['VO2 max', h.vo2_max, 52.54, 0.06], ['Mean arterial pressure', c.meanArterialPressure(114, 74), 87.3, 0.05],
  ['Systolic, formula estimate', e.bp_sys, 114, 0.5],
  ['Diastolic, formula estimate', e.bp_dia, 74, 0.5, 'mean pressure minus one third of pulse pressure here; the sample is 6 higher'],
  ['Cardiac output, estimate', e.cardiac_output_l, 8.6, 0.05, 'stroke volume x heart rate here; the sample shows twice that'],
];
let bad = 0;
console.log('Item'.padEnd(26) + 'ours'.padStart(9) + 'sample'.padStart(9) + '  verdict');
for (const [name, ours, theirs, tol, known] of rows) {
  const ok = Math.abs(ours - theirs) <= tol; if (!ok && !known) bad++;
  console.log(name.padEnd(26) + String(ours).padStart(9) + String(theirs).padStart(9) + '  ' + (ok ? 'matches' : 'differs' + (known ? ' (' + known + ')' : '')));
}
console.log('Extra: waist-to-height', b.waist_to_height, '| lean mass kg', b.lean_mass_kg, '| resting energy kcal', b.resting_energy_kcal, '| pNN50 expected for RMSSD 74 ms:', c.pnn50FromRmssd(74));
const f = c.body({ age: 30, sex: 'Female', height_cm: 160, weight_kg: 60, waist_cm: 78 });
console.log('Female 30 y, 160 cm, 60 kg:', JSON.stringify(f));
// the formula estimates: what they do across people (they are not measurements)
let lo = [999, 999], hi = [0, 0], none = 0, n = 0, rising = 0, pairs = 0;
for (let hr = 45; hr <= 120; hr += 5) for (let a = 20; a <= 80; a += 10) for (let w = 45; w <= 120; w += 15) for (let ht = 145; ht <= 190; ht += 15) {
  const x = c.circulation({ age: a, height_cm: ht, weight_kg: w }, hr), y = c.circulation({ age: a, height_cm: ht, weight_kg: w }, hr + 5); n++;
  if (x.bp_sys == null) { none++; continue; }
  lo = [Math.min(lo[0], x.bp_sys), Math.min(lo[1], x.bp_dia)]; hi = [Math.max(hi[0], x.bp_sys), Math.max(hi[1], x.bp_dia)];
  if (y.bp_sys != null) { pairs++; if (y.bp_sys > x.bp_sys) rising++; }
}
console.log('Formula estimates over heart rate 45 to 120, age 20 to 80, 45 to 120 kg, 145 to 190 cm (' + n + ' cases): no estimate in ' + none +
  '; systolic from ' + lo[0] + ' to ' + hi[0] + ', diastolic from ' + lo[1] + ' to ' + hi[1] + '; systolic rose with a higher heart rate in ' + rising + ' of ' + pairs + ' cases');
if (hi[0] >= 140) { console.log('UNEXPECTED: the formula gave a systolic estimate of 140 or more'); bad++; }
const out = c.circulation({ age: 70, height_cm: 150, weight_kg: 50 }, 110);
if (out.bp_sys != null) { console.log('UNEXPECTED: an estimate where the stroke volume is out of range'); bad++; }

// Usual heartbeat variation for age, sex and heart rate (van den Berg and others 2018; not a measurement).
function expect(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++;
  console.log((ok ? 'ok      ' : 'WRONG   ') + what + ': ' + JSON.stringify(got) + (ok ? '' : '   expected ' + JSON.stringify(want)));
}
const tv = (age, sex, hr) => c.typicalVariation({ age: age, sex: sex }, hr);
console.log('Usual heartbeat variation');
// at a heart rate of 60 and the middle age of a group, the published middle values come back (rounded to whole ms)
expect('man 35, heart rate 60: SDNN, RMSSD (table 37.5, 37.7)', [tv(35, 'Male', 60).sdnn_ms, tv(35, 'Male', 60).rmssd_ms], [38, 38]);
expect('woman 25, heart rate 60: SDNN, RMSSD (table 56.0, 63.7)', [tv(25, 'Female', 60).sdnn_ms, tv(25, 'Female', 60).rmssd_ms], [56, 64]);
expect('man 65, heart rate 60: SDNN, RMSSD (table 20.4, 20.7)', [tv(65, 'Male', 60).sdnn_ms, tv(65, 'Male', 60).rmssd_ms], [20, 21]);
// worked out by hand: man of 39 at 74 beats. SDNN at 60 between the groups 35 (37.5) and 45 (30.4) = 34.5, times
// e to the power (-0.02263 x 14) = 0.728, gives 25.1; RMSSD 34.4 x 0.635 = 21.8; share of changes above 50 ms = 2.2%;
// stress index = 68.0 divided by (2 x 0.811 x 0.120) = 349
expect('man 39, heart rate 74 (by hand 25, 22, 2.2, 349)', tv(39, 'Male', 74), { sdnn_ms: 25, rmssd_ms: 22, pnn50_pct: 2.2, stress_index: 349 });
// pNN50 to one decimal under 10% since version 2.7 (shown as 0 at every heart rate of 80 or more before)
expect('man 39, heart rate 85', tv(39, 'Male', 85), { sdnn_ms: 20, rmssd_ms: 15, pnn50_pct: 0.1, stress_index: 592 });
// no value outside heart rates of 35 to 150, or without an age
expect('heart rate 30: no value', tv(39, 'Male', 30).sdnn_ms, null);
expect('heart rate 160: no value', tv(39, 'Male', 160).stress_index, null);
expect('no age: no value', c.typicalVariation({ sex: 'Male' }, 70).sdnn_ms, null);
expect('no heart rate: no value', tv(39, 'Male', null).rmssd_ms, null);
// direction: older or faster heart gives less variation and a higher stress index; another sex lies between the two
let order = 0, cases = 0;
for (const sex of ['Male', 'Female', 'Other']) for (let a = 18; a <= 85; a += 1) for (let hr = 40; hr <= 140; hr += 5) {
  const x = c.typicalVariation({ age: a, sex: sex }, hr), older = c.typicalVariation({ age: a + 5, sex: sex }, hr), faster = c.typicalVariation({ age: a, sex: sex }, hr + 5); cases++;
  if (!(older.sdnn_ms <= x.sdnn_ms && older.rmssd_ms <= x.rmssd_ms && faster.sdnn_ms <= x.sdnn_ms && faster.rmssd_ms <= x.rmssd_ms && faster.stress_index >= x.stress_index && x.pnn50_pct >= 0 && x.pnn50_pct <= 100)) order++;
  if (sex === 'Other') { const m = c.typicalVariation({ age: a, sex: 'Male' }, hr), f2 = c.typicalVariation({ age: a, sex: 'Female' }, hr); if (!(x.sdnn_ms >= Math.min(m.sdnn_ms, f2.sdnn_ms) && x.sdnn_ms <= Math.max(m.sdnn_ms, f2.sdnn_ms))) order++; }
}
expect('older or faster never gives more variation, over ' + cases + ' cases: cases out of order', order, 0);
const span = [tv(18, 'Female', 40), tv(85, 'Male', 140)];
console.log('Span: woman 18 at heart rate 40 ' + JSON.stringify(span[0]) + ' | man 85 at heart rate 140 ' + JSON.stringify(span[1]));
// The usual breathing rate (calc.js, typicalBreathing): at the usual heart rate (64 for men, 66 for women) it must give the
// middle value of the age group and sex in Rueckert-Eheberg and others, PLOS ONE 2025 (KORA-FF4), as a whole breath; and it
// must move by 0.1 breaths for each beat of heart rate, staying between 12 and 20.
const tb = (age, sex, hr) => c.typicalBreathing({ age: age, sex: sex }, hr);
console.log('\nUsual breathing rate for age, sex and heart rate');
[[39, 'Male', 15.37], [48, 'Male', 15.37], [49, 'Male', 15.16], [58, 'Male', 15.16], [59, 'Male', 15.68], [69, 'Male', 16.26], [79, 'Male', 16.91], [88, 'Male', 16.91],
 [39, 'Female', 15.80], [49, 'Female', 15.33], [59, 'Female', 15.92], [69, 'Female', 16.06], [79, 'Female', 17.07]].forEach(function (x) {
  expect(x[1] + ' aged ' + x[0] + ' at the usual heart rate: the middle value of the group, ' + x[2] + ', as a whole breath', tb(x[0], x[1], x[1] === 'Male' ? 64 : 66), Math.round(x[2]));
});
expect('man of 39 at heart rate 85: 15.37 + 0.1 x (85 - 64) = 17.47', tb(39, 'Male', 85), 17);
expect('man of 39 at heart rate 100: 15.37 + 3.6 = 18.97', tb(39, 'Male', 100), 19);
expect('man of 39 at heart rate 50: 15.37 - 1.4 = 13.97', tb(39, 'Male', 50), 14);
expect('woman of 60 at heart rate 76: 15.92 + 1.0 = 16.92', tb(60, 'Female', 76), 17);
expect('never above 20 (man of 80 at heart rate 140)', tb(80, 'Male', 140), 20);
expect('never below 12 (man of 50 at heart rate 35: 15.16 - 2.9 = 12.26)', tb(50, 'Male', 35), 12);
expect('under 39: the value of the youngest group (man of 25 at 64)', tb(25, 'Male', 64), 15);
expect('above 88: the value of the oldest group (man of 95 at 64)', tb(95, 'Male', 64), 17);
expect('another sex: between the two (aged 40 at 65: 15.585)', tb(40, 'Other', 65), 16);
expect('no age: no value', c.typicalBreathing({ sex: 'Male' }, 70), null);
expect('no heart rate: no value', tb(39, 'Male', null), null);
expect('under 18: no value', tb(17, 'Male', 70), null);
let outside = 0, down = 0, n3 = 0;
for (const sex of ['Male', 'Female', 'Other']) for (let a = 18; a <= 95; a++) for (let hr = 35; hr <= 150; hr += 5) {
  const v = tb(a, sex, hr), faster = tb(a, sex, Math.min(150, hr + 5)); n3++;
  if (!(v >= 12 && v <= 20)) outside++; if (faster < v) down++;
}
expect('always from 12 to 20, over ' + n3 + ' cases: cases outside', outside, 0);
expect('a faster heart never gives a lower value: cases out of order', down, 0);

// Twin Composite Health Score (calc.js, compositeScore; since page version 3.0): 75 minus the points taken off,
// checked against sums worked out by hand.
const cs = (hr, breathing, stress, spo2, vo2) => c.compositeScore({ hr: hr, breathing: breathing, stress: stress, spo2: spo2, vo2: vo2 });
console.log('\nTwin Composite Health Score');
expect('every reading in its best band: 75, Building', [cs(68, 14, 0.5, 99, 40).score, cs(68, 14, 0.5, 99, 40).band], [75, 'Building']);
// heart rate 94: 0.12 x 19 = 2.28; breathing 21: 0.5 x 5 = 2.5; stress 0.68: 29.5 x 0.13 = 3.835; oxygen 99: 0; VO2 max 27.51: 0.37 x 7.49 = 2.7713
// 75 - 11.3863 = 63.61, so 64 (one of the vendor scans, whose own score was 65)
expect('heart rate 94, breathing 21, stress 0.68, oxygen 99, VO2 max 27.51 (by hand 63.61)', cs(94, 21, 0.68, 99, 27.51),
  { score: 64, band: 'Building', off: { heart_rate: 2.28, breathing: 2.5, stress: 3.84, oxygen: 0, vo2_max: 2.77 } });
// heart rate 80: 0.6; breathing 7: 3.9 x 5 = 19.5; stress 0.68: 3.835; 75 - 23.935 = 51.07, so 51 (vendor's own score 62)
expect('heart rate 80, breathing 7, stress 0.68, oxygen 99, VO2 max 37.29 (by hand 51.07): Low', [cs(80, 7, 0.68, 99, 37.29).score, cs(80, 7, 0.68, 99, 37.29).band], [51, 'Low']);
// heart rate 57: 1.8 x 3 = 5.4; oxygen 96: 0.65 x 2 = 1.3
expect('heart rate 57, oxygen 96, the rest in band (by hand 68.3)', cs(57, 14, 0.55, 96, 40).score, 68);
expect('a half goes up: breathing 17 takes off 0.5, so 74.5 gives 75', cs(70, 17, 0.55, 98, 35).score, 75);
expect('heart rate 52 takes off 1.8 x 8 = 14.4: 61, Building', [cs(52, 14, 0.5, 99, 40).score, cs(52, 14, 0.5, 99, 40).band], [61, 'Building']);
expect('heart rate 51 takes off 1.8 x 9 = 16.2: 59, Low', [cs(51, 14, 0.5, 99, 40).score, cs(51, 14, 0.5, 99, 40).band], [59, 'Low']);
expect('a missing reading takes nothing off: heart rate 68 alone gives 75', cs(68, null, null, null, null).score, 75);
expect('no heart rate: no score', cs(null, 14, 0.6, 97, 40), null);
expect('never below 0 (heart rate 20, breathing 2)', cs(20, 2, 1, 80, 5).score, 0);
let above = 0;
for (let hr = 40; hr <= 140; hr += 2) for (let br = 4; br <= 30; br += 2) for (const st of [0.5, 0.64, 0.71]) for (const o2 of [94, 96, 98, 100]) for (const vo of [15, 30, 45]) {
  const x = cs(hr, br, st, o2, vo); if (x.score > 75) above++;
}
expect('never above 75 over every combination tried: cases above', above, 0);
// stress value of the score from the stress index (Baevsky), by band
expect('stress index 50, 150, 151, 349, 500, 501, 592, 1088 give', [50, 150, 151, 349, 500, 501, 592, 1088].map(c.stressForScore), [0.55, 0.55, 0.64, 0.64, 0.64, 0.71, 0.71, 0.71]);
expect('stress index 150.4 is taken as 150', c.stressForScore(150.4), 0.55);
expect('no stress index: no value', c.stressForScore(null), null);
process.exit(bad ? 1 : 0);
