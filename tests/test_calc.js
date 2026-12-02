// Checks the report calculations against the values printed on a sample body vitals report
// (male, 38 years, 168 cm, 73 kg, waist 86.36 cm, heart rate 53, blood pressure 114/74).
// Blood volume is expected to differ: this page uses the Nadler formula, the sample uses another one.
// The formula estimates (calc.js, circulation) are checked against the same report: its systolic 114 is what
// the formula gives; its cardiac output 8.6 is twice what the formula gives; its diastolic 74 is 6 higher.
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
process.exit(bad ? 1 : 0);
