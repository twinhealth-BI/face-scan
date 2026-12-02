/*
 * Twin face scan - report calculations
 *
 * Everything here is arithmetic on what the person typed (age, sex, height, weight, waist)
 * and on what the scan measured (resting heart rate). Each formula is a published one and is
 * written out in words next to the code, so the sheet and the report can be checked by hand.
 * The estimates of blood pressure and cardiac output (circulation, below) are formulas too, not
 * measurements; read the notes above that function before relying on them.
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

  /*
   * Estimates of the circulation by formula. These are NOT measurements: they are worked out from the
   * heart rate read by the scan and from age, height and weight, with the formula of US patent 9,485,345
   * ("vital sign measurement utilizing mobile phone sensors") as used in open-source camera apps. The page
   * shows them marked "Estimate", apart from readings taken with a BP monitor.
   *
   *   Ejection time in ms           = 364.5 - 1.23 x heart rate
   *   Body surface area in m2       = 0.007184 x (weight in kg to the power 0.425) x (height in cm to the power 0.725)
   *   Stroke volume in ml           = 0.25 x (ejection time - 35) - 0.62 x heart rate + 40.4 x body surface area - 0.51 x age - 6.6
   *   Cardiac output in litres/min  = stroke volume x heart rate divided by 1000
   *   Pulse pressure in mmHg        = stroke volume divided by (0.013 x weight - 0.007 x age - 0.004 x heart rate + 1.307)
   *   Mean pressure in mmHg         = 83.25 for everyone (4.5 litres a minute x 18.5, the fixed values of the formula)
   *   Systolic in mmHg              = mean pressure + two thirds of the pulse pressure
   *   Diastolic in mmHg             = mean pressure - one third of the pulse pressure
   *
   * What to know about them:
   *   - Blood pressure by this formula stays in a narrow band for everybody (for men about 97/68 to 115/76)
   *     and falls when the heart rate rises. It cannot show high or low blood pressure.
   *   - The mean pressure is the same number for everyone.
   *   - Checked against one Aurae report (heart rate 53, age 38, 168 cm, 73 kg): the formula gives systolic
   *     113.6 where the report shows 114, and cardiac output 4.29 where the report shows 8.6 (twice as much).
   * No estimate is given when the stroke volume comes out below 30 ml or above 130 ml (inputs the formula
   * was not made for).
   */
  function circulation(p, restingHr) {
    var none = { stroke_volume_ml: null, cardiac_output_l: null, pulse_pressure: null, bp_sys: null, bp_dia: null, map: null };
    var hr = restingHr, w = p.weight_kg, h = p.height_cm, a = p.age;
    if (!hr || !w || !h || !a) return none;
    var et = 364.5 - 1.23 * hr;
    var bsa = 0.007184 * Math.pow(w, 0.425) * Math.pow(h, 0.725);
    var sv = 0.25 * (et - 35) - 0.62 * hr + 40.4 * bsa - 0.51 * a - 6.6;
    if (!(sv >= 30 && sv <= 130)) return none;
    var pp = sv / (0.013 * w - 0.007 * a - 0.004 * hr + 1.307), mean = 4.5 * 18.5;
    if (!(pp > 0 && pp < 100)) return none;
    return {
      stroke_volume_ml: r(sv, 0), cardiac_output_l: r(sv * hr / 1000, 1), pulse_pressure: r(pp, 0),
      bp_sys: r(mean + 2 * pp / 3, 0), bp_dia: r(mean - pp / 3, 0), map: r(mean, 0)
    };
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

  return { body: body, heart: heart, circulation: circulation, meanArterialPressure: meanArterialPressure, pnn50FromRmssd: pnn50FromRmssd, round: r };
});
