/*
 * Twin face scan - report calculations
 *
 * Everything here is arithmetic on what the person typed (age, sex, height, weight, waist)
 * and on what the scan measured (resting heart rate). Each formula is a published one and is
 * written out in words next to the code, so the sheet and the report can be checked by hand.
 *
 * Works in the browser (window.TwinCalc) and in Node (require).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TwinCalc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function r(v, d) { if (v == null || !isFinite(v)) return null; var p = Math.pow(10, d == null ? 1 : d); return Math.round(v * p) / p; }

  /*
   * p = { age (years), sex ('Male' | 'Female'), height_cm, weight_kg, waist_cm }
   * Returns the body numbers. Any value that needs a missing input comes back as null.
   */
  function body(p) {
    var male = p.sex === 'Male', h = p.height_cm, w = p.weight_kg, a = p.age, waist = p.waist_cm;
    var hm = h / 100, out = {};

    // BMI = weight in kg divided by (height in metres x height in metres)
    out.bmi = r(w / (hm * hm), 1);
    out.bmi_band = out.bmi == null ? null : out.bmi < 18.5 ? 'Below range' : out.bmi < 25 ? 'In range' : out.bmi < 30 ? 'Above range' : 'Well above range';

    // Waist-to-height ratio = waist divided by height (same unit). Below 0.5 is the healthy side.
    out.waist_to_height = waist ? r(waist / h, 2) : null;

    // ABSI (A Body Shape Index, Krakauer 2012) = waist in metres
    //        divided by (BMI to the power two-thirds x square root of height in metres)
    out.absi = waist ? r((waist / 100) / (Math.pow(w / (hm * hm), 2 / 3) * Math.sqrt(hm)), 3) : null;

    // Ideal body weight (Devine 1974) = 50 kg for men, 45.5 kg for women,
    //        plus 2.3 kg for every inch of height above 60 inches
    var inchesOver = Math.max(0, h / 2.54 - 60);
    out.ideal_weight_kg = r((male ? 50 : 45.5) + 2.3 * inchesOver, 0);

    // Body fat % (Deurenberg 1991) = 1.20 x BMI + 0.23 x age - 10.8 (men only) - 5.4
    var bf = 1.20 * (w / (hm * hm)) + 0.23 * a - (male ? 10.8 : 0) - 5.4;
    out.body_fat_pct = r(Math.max(3, Math.min(60, bf)), 1);

    // Lean body mass = weight x (1 - body fat % divided by 100)
    out.lean_mass_kg = r(w * (1 - out.body_fat_pct / 100), 1);

    // Total body water in litres (Watson 1980)
    //   men:   2.447 - 0.09156 x age + 0.1074 x height in cm + 0.3362 x weight in kg
    //   women: -2.097 + 0.1069 x height in cm + 0.2466 x weight in kg
    var tbw = male ? 2.447 - 0.09156 * a + 0.1074 * h + 0.3362 * w : -2.097 + 0.1069 * h + 0.2466 * w;
    out.body_water_l = r(tbw, 1);
    // Body water % = total body water divided by weight x 100
    out.body_water_pct = r(tbw / w * 100, 1);

    // Blood volume in ml (Nadler 1962), height in metres, weight in kg
    //   men:   (0.3669 x height cubed + 0.03219 x weight + 0.6041) x 1000
    //   women: (0.3561 x height cubed + 0.03308 x weight + 0.1833) x 1000
    var bv = male ? 0.3669 * hm * hm * hm + 0.03219 * w + 0.6041 : 0.3561 * hm * hm * hm + 0.03308 * w + 0.1833;
    out.blood_volume_ml = r(bv * 1000, -1);

    // Resting energy use in kcal a day (Mifflin-St Jeor 1990)
    //   = 10 x weight in kg + 6.25 x height in cm - 5 x age, then + 5 for men or - 161 for women
    out.resting_energy_kcal = r(10 * w + 6.25 * h - 5 * a + (male ? 5 : -161), -1);
    return out;
  }

  /*
   * Heart numbers that follow from age and the resting heart rate measured by the scan.
   */
  function heart(p, restingHr) {
    var out = {};
    // Maximum heart rate = 220 - age
    out.max_hr = r(220 - p.age, 0);
    // Target heart rate for exercise = up to 85% of the maximum heart rate
    out.target_hr = r(0.85 * out.max_hr, 0);
    if (restingHr) {
      // Heart rate reserve = maximum heart rate - resting heart rate
      out.hr_reserve = r(out.max_hr - restingHr, 0);
      // Heart utilisation % = resting heart rate divided by maximum heart rate x 100
      out.heart_use_pct = r(restingHr / out.max_hr * 100, 0);
      // Estimated VO2 max (Uth 2004) = 15.3 x maximum heart rate divided by resting heart rate
      out.vo2_max = r(15.3 * out.max_hr / restingHr, 1);
    } else {
      out.hr_reserve = null; out.heart_use_pct = null; out.vo2_max = null;
    }
    return out;
  }

  // Mean arterial pressure = diastolic + (systolic - diastolic) divided by 3 (needs a cuff reading)
  function meanArterialPressure(sys, dia) { return sys && dia ? r(dia + (sys - dia) / 3, 1) : null; }

  // pNN50 expected for a given RMSSD when beat-to-beat changes follow the usual bell curve:
  //   share of changes larger than 50 ms = 2 x (1 - Phi(50 divided by RMSSD)) x 100
  function pnn50FromRmssd(rmssd) {
    if (!rmssd || rmssd <= 0) return null;
    var z = 50 / rmssd;
    // Phi by the Abramowitz-Stegun approximation
    var t = 1 / (1 + 0.2316419 * z), d = 0.3989423 * Math.exp(-z * z / 2);
    var upper = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return r(200 * upper, 1);
  }

  return { body: body, heart: heart, meanArterialPressure: meanArterialPressure, pnn50FromRmssd: pnn50FromRmssd, round: r };
});
