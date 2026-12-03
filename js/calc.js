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

  /*
   * Typical heartbeat variation for a person's age, sex and heart rate. These are NOT measurements of the
   * person. They are the middle values of healthy people of the same age and sex, moved to the person's own
   * heart rate, from van den Berg and others, "Normal values of corrected heart-rate variability in 10-second
   * electrocardiograms for all ages", Frontiers in Physiology 2018 (13,943 people without heart disease, high
   * blood pressure or diabetes, lying down, 10-second recordings).
   *
   * The paper gives the middle value (median) of SDNN and RMSSD at a heart rate of 60, by age group and sex
   * (TYPICAL below), and how both change with heart rate:
   *   SDNN at the person's heart rate  = SDNN at 60 x e to the power (-0.02263 x (heart rate - 60))
   *   RMSSD at the person's heart rate = RMSSD at 60 x e to the power (-0.03243 x (heart rate - 60))
   * Between the middle ages of two age groups (18, 25, 35 ... 85) the value is taken on a straight line on a
   * log scale; below 18 and above 85 the nearest group is used. For a sex other than Male or Female the two
   * are averaged.
   *
   * Two more numbers follow from those when the heartbeat gaps follow the usual bell curve:
   *   pNN50        = see pnn50FromRmssd
   *   Stress index = (% of the gaps in the most common 50 ms band)
   *                  divided by (2 x average gap in seconds x (longest gap - shortest gap, in seconds)), where
   *     % of the gaps in the most common 50 ms band = the percent of a bell curve with that SDNN that lies
   *                                                    within 25 ms of its middle (68% when SDNN is 25 ms)
   *     longest gap - shortest gap                   = SDNN x the range expected for as many values of a bell
   *                                                    curve as there are beats in one minute (4.6 x SDNN at
   *                                                    60 beats, 4.9 x SDNN at 90 beats)
   *
   * What to know about them:
   *   - Two people of the same age, sex and heart rate differ widely. In the paper, SDNN of men aged 30 to 39
   *     runs from 11 to 129 ms (2nd to 98th percentile) around the middle value of 37.5. So these numbers say
   *     what is usual, not how this person's heart behaved during the scan.
   *   - They are for 10-second recordings lying down. SDNN over a whole minute is usually somewhat higher.
   *   - A higher heart rate or a higher age gives a lower variation and so a higher stress index, for everyone.
   * The page shows them only when the scan could not measure the variation itself, with no verdict.
   */
  var TYPICAL = {
    age: [18, 25, 35, 45, 55, 65, 75, 85],        // middle of the age groups 16-19, 20-29 ... 80-89
    sdnn: { Male: [60.7, 48.5, 37.5, 30.4, 24.4, 20.4, 17.8, 15.6], Female: [67.3, 56.0, 43.4, 33.3, 25.6, 20.7, 17.9, 16.1] },
    rmssd: { Male: [70.1, 51.9, 37.7, 29.9, 24.1, 20.7, 19.0, 17.9], Female: [80.4, 63.7, 47.7, 35.8, 27.3, 22.6, 20.3, 19.2] }
  };
  // share of a bell curve between -x and +x standard deviations is erf(x divided by the square root of 2); Abramowitz-Stegun 7.1.26
  function erf(x) {
    var s = x < 0 ? -1 : 1, a = Math.abs(x), t = 1 / (1 + 0.3275911 * a);
    return s * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a));
  }
  function bellPoint(q) {      // the point of the standard bell curve below which a share q of the values lie (found by halving)
    var lo = -6, hi = 6;
    for (var i = 0; i < 60; i++) { var mid = (lo + hi) / 2; if (0.5 * (1 + erf(mid / Math.SQRT2)) < q) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  }
  function atAge(list, age) {
    var A = TYPICAL.age, n = A.length;
    if (age <= A[0]) return list[0];
    if (age >= A[n - 1]) return list[n - 1];
    for (var i = 1; i < n; i++) if (age <= A[i]) { var f = (age - A[i - 1]) / (A[i] - A[i - 1]); return Math.exp(Math.log(list[i - 1]) + f * (Math.log(list[i]) - Math.log(list[i - 1]))); }
    return list[n - 1];
  }
  function typicalVariation(p, restingHr) {
    var none = { sdnn_ms: null, rmssd_ms: null, pnn50_pct: null, stress_index: null };
    var hr = restingHr, a = p.age;
    if (!hr || !a || hr < 35 || hr > 150) return none;
    function forSex(table) {
      if (p.sex === 'Male' || p.sex === 'Female') return atAge(table[p.sex], a);
      return Math.sqrt(atAge(table.Male, a) * atAge(table.Female, a));
    }
    var sdnn = forSex(TYPICAL.sdnn) * Math.exp(-0.02263 * (hr - 60)), rmssd = forSex(TYPICAL.rmssd) * Math.exp(-0.03243 * (hr - 60));
    var beats = Math.round(hr), range = 2 * bellPoint((beats - 0.375) / (beats + 0.25));      // range expected for that many values, in SDNNs
    var share = 100 * erf(25 / (sdnn * Math.SQRT2)), gap = 60 / hr;
    // pNN50 to one decimal under 10%: at a heart rate of 80 or more it is usually under 1% (a man of 39 at 85: 0.1%),
    // which up to version 2.6 was shown as 0 every time
    var p50 = pnn50FromRmssd(rmssd);
    return { sdnn_ms: r(sdnn, 0), rmssd_ms: r(rmssd, 0), pnn50_pct: p50 == null ? null : r(p50, p50 < 10 ? 1 : 0),
      stress_index: r(share / (2 * gap * sdnn * range / 1000), 0) };
  }

  /*
   * Usual breathing rate at rest for the person's age, sex and heart rate. Shown marked "Estimate" when the
   * scan could not count the breaths. It is not a reading of this person.
   *
   *   usual breathing rate = middle value for the age group and sex
   *                          + 0.1 x (heart rate - usual heart rate: 64 for men, 66 for women)
   *   kept between 12 and 20, and rounded to a whole breath
   *
   * Source: Rueckert-Eheberg and others, "Respiratory rate and its associations with disease and lifestyle
   * factors in the general population - results from the KORA-FF4 study", PLOS ONE 2025,
   * doi 10.1371/journal.pone.0318502 (2,224 adults aged 39 to 88 in southern Germany; breathing rate worked
   * out from a 5-minute resting ECG). Middle values (medians) of its Table 1:
   *     age         men      women
   *     39 to 48    15.37    15.80
   *     49 to 58    15.16    15.33
   *     59 to 68    15.68    15.92
   *     69 to 78    16.26    16.06
   *     79 to 88    16.91    17.07
   * Below 39 the value of the youngest group is used, and above 88 that of the oldest (the study has nobody of
   * those ages). For a sex other than Male or Female the two are averaged (usual heart rate 65).
   *
   * The 0.1 is not printed in the paper. It is worked out from its figures: heart rate and breathing rate rose
   * and fell together with a rank correlation of 0.368; the middle half of the breathing rates was 3.16 wide,
   * the middle half of the heart rates 11.4 (women) and 13.4 (men). For bell-shaped spreads that comes to
   * 0.094 to 0.098 breaths for each beat. The usual heart rates are the paper's medians (63.9 and 66.0).
   * 12 to 20 is where 9 in 10 people of the study were.
   *
   * What to know about it:
   *   - People of the same age, sex and heart rate still differ by about 2 breaths a minute either way
   *     (2.2 with the heart rate taken in, 2.3 without). So the value says what is usual, not how this person
   *     breathed during the scan.
   *   - The study's people were at rest for an ECG and had been asked to breathe shallowly.
   */
  var BREATHING = { from: [39, 49, 59, 69, 79], Male: [15.37, 15.16, 15.68, 16.26, 16.91], Female: [15.80, 15.33, 15.92, 16.06, 17.07],
    usualHr: { Male: 64, Female: 66 }, perBeat: 0.1, least: 12, most: 20 };
  function typicalBreathing(p, restingHr) {
    var a = p && p.age, hr = restingHr;
    if (!hr || !a || a < 18 || hr < 35 || hr > 150) return null;
    var i = 0;
    for (var k = 0; k < BREATHING.from.length; k++) if (a >= BREATHING.from[k]) i = k;
    var known = p.sex === 'Male' || p.sex === 'Female';
    var mid = known ? BREATHING[p.sex][i] : (BREATHING.Male[i] + BREATHING.Female[i]) / 2;
    var v = mid + BREATHING.perBeat * (hr - (known ? BREATHING.usualHr[p.sex] : 65));
    return r(Math.max(BREATHING.least, Math.min(BREATHING.most, v)), 0);
  }

  /*
   * Twin Composite Health Score, 0 to 100 (since page version 3.0): one number worked out from five readings of the
   * report, with the formula of the Twin Health Score methodology. It starts at 75 and takes points off for every
   * reading that lies outside its best band:
   *
   *   score = 75
   *           - 1.8 x (60 - heart rate)          when the heart rate is below 60
   *           - 0.12 x (heart rate - 75)         when the heart rate is above 75
   *           - 3.9 x (12 - breathing rate)      when the breathing rate is below 12
   *           - 0.5 x (breathing rate - 16)      when the breathing rate is above 16
   *           - 29.5 x (stress - 0.55)           when the stress (0 to 1, see stressForScore) is above 0.55
   *           - 0.65 x (98 - oxygen level)       when the oxygen level is below 98
   *           - 0.37 x (35 - VO2 max)            when the VO2 max is below 35
   *   rounded to a whole number (a half goes up) and kept between 0 and 100.
   *
   *   Bands: Strong 80 and above, Building 60 to 79, Low below 60.
   *
   * The heart rate is needed; without it there is no score. Any other reading that is missing takes nothing off, as
   * in the methodology.
   *
   * What to know about it:
   *   - Nothing can score above 75, so the band Strong cannot be reached. The methodology was fitted on 261 members
   *     whose scores from the vendor went up to 78.
   *   - It follows the readings of the report, and some of those are worked out themselves: when the scan could not
   *     count the breaths or time single heartbeats, the breathing rate and the stress index are the usual values for
   *     the person's age, sex and heart rate, and the oxygen level is the formula estimate. The score then moves
   *     mostly with the heart rate and the age.
   *   - Checked on 38 vendor scans of the Aurae sheet (2026-12-03), with the vendor's own readings put in: where the
   *     vendor's breathing rate was 10 or more (30 scans), the formula was within 2 points of the vendor's score in 17
   *     and within 3 points in 24, at most 7 points off; where it was 6 or 7 breaths (8 scans), the formula was 3 to 12
   *     points under the vendor's score.
   *
   * v = { hr, breathing, stress (0 to 1), spo2, vo2 }. Returns null without a heart rate, otherwise
   * { score, band, off: the points taken off by each reading }.
   */
  var SCORE = { start: 75, bands: [{ from: 80, label: 'Strong' }, { from: 60, label: 'Building' }, { from: -1, label: 'Low' }] };
  function compositeScore(v) {
    function num(x) { return x != null && x !== '' && isFinite(x) ? +x : null; }
    var hr = num(v && v.hr), br = num(v && v.breathing), st = num(v && v.stress), o2 = num(v && v.spo2), vo2 = num(v && v.vo2);
    if (hr == null) return null;
    var off = {
      heart_rate: 1.8 * Math.max(0, 60 - hr) + 0.12 * Math.max(0, hr - 75),
      breathing: br == null ? 0 : 3.9 * Math.max(0, 12 - br) + 0.5 * Math.max(0, br - 16),
      stress: st == null ? 0 : 29.5 * Math.max(0, st - 0.55),
      oxygen: o2 == null ? 0 : 0.65 * Math.max(0, 98 - o2),
      vo2_max: vo2 == null ? 0 : 0.37 * Math.max(0, 35 - vo2)
    };
    var total = off.heart_rate + off.breathing + off.stress + off.oxygen + off.vo2_max;
    var score = Math.min(100, Math.max(0, Math.round(SCORE.start - total)));
    var band = SCORE.bands.filter(function (b) { return score >= b.from; })[0].label;
    Object.keys(off).forEach(function (k) { off[k] = r(off[k], 2); });
    return { score: score, band: band, off: off };
  }

  /*
   * The stress value of the score (0 to 1). The formula was fitted on the vendor's stress index, a number from 0 to 1;
   * in the vendor's scans of the Aurae sheet it ran from 0.57 to 0.71, with a middle value of 0.64 (38 scans,
   * 2026-12-03). The stress index of this page is the Baevsky index, on another scale, so its band (the bands of the
   * report, report.js BANDS.stress) gives the value:
   *     150 or below (low or normal)   0.55   nothing taken off
   *     151 to 500 (elevated)          0.64   the vendor's middle value
   *     above 500 (high)               0.71   the vendor's highest value
   * The stress index is taken as a whole number, as the report shows it.
   */
  function stressForScore(stressIndex) {
    if (stressIndex == null || stressIndex === '' || !isFinite(stressIndex)) return null;
    var si = Math.round(stressIndex);
    return si < 151 ? 0.55 : si < 501 ? 0.64 : 0.71;
  }

  return { body: body, heart: heart, circulation: circulation, meanArterialPressure: meanArterialPressure, pnn50FromRmssd: pnn50FromRmssd,
    typicalVariation: typicalVariation, typicalBreathing: typicalBreathing, compositeScore: compositeScore, stressForScore: stressForScore, round: r };
});
