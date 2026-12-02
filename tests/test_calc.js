// Checks the report calculations against the values printed on a sample body vitals report
// (male, 38 years, 168 cm, 73 kg, waist 86.36 cm, heart rate 53, blood pressure 114/74).
// Blood volume is expected to differ: this page uses the Nadler formula, the sample uses another one.
//
// Run: node tests/test_calc.js
const c = require('../js/calc.js');
const p = { age: 38, sex: 'Male', height_cm: 168, weight_kg: 73, waist_cm: 86.36 };
const b = c.body(p), h = c.heart(p, 53);
const rows = [
  ['BMI', b.bmi, 25.9, 0.05], ['ABSI', b.absi, 0.076, 0.0006], ['Ideal body weight (kg)', b.ideal_weight_kg, 64, 0.5],
  ['Total body fat (%)', b.body_fat_pct, 23.6, 0.05], ['Total body water (l)', b.body_water_l, 41.42, 0.5],
  ['Body water (%)', b.body_water_pct, 56.74, 0.7], ['Blood volume (ml)', b.blood_volume_ml, 5150, 50, 'Nadler formula here, another formula in the sample'],
  ['Heart rate max', h.max_hr, 182, 0.5], ['Heart rate reserve', h.hr_reserve, 129, 0.5], ['Heart utilisation (%)', h.heart_use_pct, 29, 0.5],
  ['Target heart rate', h.target_hr, 155, 0.5], ['VO2 max', h.vo2_max, 52.54, 0.06], ['Mean arterial pressure', c.meanArterialPressure(114, 74), 87.3, 0.05],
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
process.exit(bad ? 1 : 0);
