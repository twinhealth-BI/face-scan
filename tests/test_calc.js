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
expect('man 39, heart rate 74 (by hand 25, 22, 2, 349)', tv(39, 'Male', 74), { sdnn_ms: 25, rmssd_ms: 22, pnn50_pct: 2, stress_index: 349 });
expect('man 39, heart rate 85', tv(39, 'Male', 85), { sdnn_ms: 20, rmssd_ms: 15, pnn50_pct: 0, stress_index: 592 });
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
process.exit(bad ? 1 : 0);
