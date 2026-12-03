/*
 * Twin face scan - the results
 *
 * build()   turns the person's details, the scan result and the calculations into the list of
 *           sections and readings (one place, used by both the screen and the PDF)
 * render()  draws the results on the page: a summary, tabs, and one card per reading
 * pdf()     makes the same readings as an A4 PDF report
 *
 * Three kinds of reading, kept apart on the screen and in the PDF:
 *   measured   read by the scan (heart rate; the breathing rate when the breaths can be counted; the variation
 *              readings when single heartbeats can be timed closely enough) or typed in from a device (the
 *              form has not asked for device readings since version 2.8; the code still takes them); shown
 *              with its typical range and a verdict, and counted in the summary
 *   worked out body and heart numbers from published formulas on the details typed in; shown as tiles
 *   calculated blood pressure, mean arterial pressure and oxygen level when no device reading was typed in;
 *              SDNN, RMSSD, pNN50, the stress index and the breathing rate when the scan could not measure them
 *              (then the usual value for the person's age, sex and heart rate). Shown in place like the others,
 *              with no typical range and no verdict: the blood pressure formula gives between 93 and 121 for
 *              everybody, so it must never tell anyone that their blood pressure is in the typical range. The note
 *              at the top of each tab says which of its values were worked out and not measured. Not counted in
 *              the summary. The
 *              formulas are in calc.js (circulation, typicalVariation, typicalBreathing) and engine.js
 *              (oxygenEstimate), each with what it can and cannot tell. A measured reading, or one typed in from
 *              a device, always takes the place of a calculated one. SHOW_ESTIMATES: false in config.js hides
 *              them all.
 *              Up to version 2.4 a calculated value also carried the word "Estimate" in a grey pill and a grey
 *              box. In 2.5 and 2.6 a line under each number said where it came from; since 2.7 the note at the
 *              top of the tab says it once, and the cards carry the number alone.
 * A weak reading of the heart rate (since version 2.6; engine.js, WEAK) is shown the same way as a calculated
 * value, with no typical range, no verdict and not counted in the summary, and it is the one number that keeps
 * a line under it: "Read from a weak pulse signal, so it may be off." So is the heart utilisation worked out
 * from it (without the line).
 * A value that is neither measured nor calculated says what is needed to get it.
 *
 * Since version 3.0 the top of the results, and a box at the top of the PDF, is the Twin Composite Health Score
 * (calc.js, compositeScore): 0 to 100, worked out from the heart rate, breathing rate, stress index, oxygen level and
 * VO2 max as this report shows them, with its band (Strong, Building, Low) and a line saying what it is worked out from.
 * With a weak heart rate it has no band and the line says the score may be off. The count of readings in their typical
 * range, the top up to version 2.9, is the line under it, and the whole top again when there is no heart rate.
 */
window.TwinReport = (function () {
  'use strict';
  var calc = window.TwinCalc, cfg = window.TWIN_CONFIG || {};
  // the one line kept under a number: a weak reading of the heart rate (engine.js, WEAK). Where the other
  // calculated values come from is said once, in the note at the top of their tab (see the top of this file).
  var CALC = { hr_weak: 'Read from a weak pulse signal, so it may be off.' };

  function has(v) { return v != null && v !== '' && isFinite(v); }

  /*
   * Range bars. A reading that has a typical range gets a bar made of bands, in rising order.
   * A reading belongs to the last band whose "from" it reaches; "ok" marks the typical band.
   * "max" is the right end of the bar. The bands are drawn equally wide, so the bar shows which
   * band a reading is in and how far along that band it sits.
   *
   * Where the numbers come from
   *   heart rate, breathing rate   usual adult resting ranges: 60 to 100 beats, 12 to 20 breaths a minute
   *   blood pressure               below 120 and below 80 typical; 120 to 139 or 80 to 89 raised; 140 or 90 and above high
   *   oxygen level                 95 percent and above typical; 90 to 94 below typical; under 90 low
   *   SDNN, RMSSD                  ranges of short resting recordings in healthy adults (Nunan 2010): 32 to 93 ms, 19 to 75 ms
   *   stress index                 Baevsky: under 50 low, 50 to 150 normal, 151 to 500 elevated, above 500 high
   *   mean arterial pressure       70 to 100 mmHg
   *   heart utilisation            resting heart rate is usually 33 to 55 percent of the maximum heart rate
   *   BMI                          WHO: 18.5 to 24.9 typical, 25 to 29.9 high, 30 and above very high
   *   waist-to-height ratio        0.40 to 0.49 typical, 0.50 to 0.59 raised, 0.60 and above high
   *   body fat                     men 14 to 24 percent, women 21 to 31 percent
   *   body water                   men 50 to 65 percent, women 45 to 60 percent
   */
  var BANDS = {
    heart_rate: { max: 130, bands: [{ from: 30, label: 'Low' }, { from: 60, label: 'Typical', ok: true }, { from: 101, label: 'High' }] },
    breathing: { max: 36, bands: [{ from: 4, label: 'Low' }, { from: 12, label: 'Typical', ok: true }, { from: 21, label: 'High' }] },
    systolic: { max: 190, bands: [{ from: 70, label: 'Low' }, { from: 90, label: 'Typical', ok: true }, { from: 120, label: 'Raised' }, { from: 140, label: 'High' }] },
    diastolic: { max: 120, bands: [{ from: 40, label: 'Low' }, { from: 60, label: 'Typical', ok: true }, { from: 80, label: 'Raised' }, { from: 90, label: 'High' }] },
    spo2: { max: 100, closed: true, bands: [{ from: 85, label: 'Low' }, { from: 90, label: 'Below typical' }, { from: 95, label: 'Typical', ok: true }] },
    sdnn: { max: 150, bands: [{ from: 0, label: 'Low' }, { from: 32, label: 'Typical', ok: true }, { from: 94, label: 'High' }] },
    rmssd: { max: 120, bands: [{ from: 0, label: 'Low' }, { from: 19, label: 'Typical', ok: true }, { from: 76, label: 'High' }] },
    stress: { max: 900, bands: [{ from: 0, label: 'Low', ok: true }, { from: 50, label: 'Normal', ok: true }, { from: 151, label: 'Elevated' }, { from: 501, label: 'High' }] },
    map: { max: 130, bands: [{ from: 50, label: 'Low' }, { from: 70, label: 'Typical', ok: true }, { from: 101, label: 'High' }] },
    heart_use: { max: 80, bands: [{ from: 20, label: 'Low' }, { from: 33, label: 'Typical', ok: true }, { from: 56, label: 'High' }] },
    bmi: { max: 42, bands: [{ from: 12, label: 'Low' }, { from: 18.5, label: 'Typical', ok: true }, { from: 25, label: 'High' }, { from: 30, label: 'Very high' }] },
    waist_height: { max: 0.75, bands: [{ from: 0.3, label: 'Low' }, { from: 0.4, label: 'Typical', ok: true }, { from: 0.5, label: 'Raised' }, { from: 0.6, label: 'High' }] },
    fat_male: { max: 45, bands: [{ from: 3, label: 'Low' }, { from: 14, label: 'Typical', ok: true }, { from: 25, label: 'High' }] },
    fat_female: { max: 50, bands: [{ from: 8, label: 'Low' }, { from: 21, label: 'Typical', ok: true }, { from: 32, label: 'High' }] },
    water_male: { max: 75, bands: [{ from: 40, label: 'Low' }, { from: 50, label: 'Typical', ok: true }, { from: 66, label: 'High' }] },
    water_female: { max: 70, bands: [{ from: 35, label: 'Low' }, { from: 45, label: 'Typical', ok: true }, { from: 61, label: 'High' }] }
  };

  // Where a reading sits on its bar: which band, and how far along the bar (0 = left end, 1 = right end).
  function place(v, def) {
    if (!has(v)) return null;
    var n = def.bands.length, i = 0, k;
    for (k = 0; k < n; k++) if (v >= def.bands[k].from) i = k;
    var lo = def.bands[i].from, hi = i + 1 < n ? def.bands[i + 1].from : def.max;
    var f = Math.max(0.07, Math.min(0.93, (v - lo) / (hi - lo)));
    return { index: i, label: def.bands[i].label, ok: !!def.bands[i].ok, at: (i + f) / n };
  }

  var STRESS_TIP = {
    Low: 'Your heartbeat pattern shows a calm, rested state.',
    Normal: 'Your heartbeat pattern shows a balanced state.',
    Elevated: 'Your heartbeat pattern shows some strain. A few slow breaths, a short walk or a break can help.',
    High: 'Your heartbeat pattern shows strong strain right now. Rest, breathe slowly and scan again later. If you often feel this way, speak to your Twin care team.'
  };

  /*
   * person:  { name, age, sex, height_cm, weight_kg, waist_cm, bp_sys, bp_dia, spo2, device_pulse }
   * res:     result of TwinPulse.analyze
   * Returns { sections: [{ id, title, note, rows: [...] }], summary: { inRange, counted }, score: { value, band, weak, stress, off } or null, flat: {...} }
   *   a row:  { name, about, value, unit, typical, state, missing, source, badge, tip, tile, parts }
   *   state:  'in' = inside the typical range, 'out' = outside it, '' = no typical range applies
   *   parts:  the bars of the row, [{ label, value, unit, bar, place }]; one bar for most rows, two for blood pressure
   *   tile:   true for readings without a typical range (shown as small tiles)
   */
  function build(person, res) {
    var male = person.sex === 'Male';
    var hr = res && res.ok ? Math.round(res.heart_rate) : null;
    // a weak reading (since version 2.6): shown like a calculated value, with no typical range and no verdict
    var weak = !!(res && res.ok && res.weak);
    var body = calc.body(person), heart = calc.heart(person, hr);
    var hrv = res && res.ok && res.hrv ? res.hrv : null;
    var map = calc.meanArterialPressure(person.bp_sys, person.bp_dia);
    // estimates (see the top of this file): only with a heart rate from the scan, and only when switched on
    var showEst = cfg.SHOW_ESTIMATES !== false;
    // the breathing rate counted by the scan is a reading of the scan, like the heart rate (since version 2.5)
    var br = res && res.ok && res.breathing && res.breathing.ok ? Math.round(res.breathing.rate) : null;
    // usual breathing rate for age, sex and heart rate: shown only where the scan gave a heart rate but could not count the breaths
    var brUsual = calc.typicalBreathing(person, showEst ? hr : null);
    var circ = calc.circulation(person, showEst ? hr : null);
    var usual = calc.typicalVariation(person, showEst ? hr : null);      // usual variation for age, sex and heart rate; shown only where the scan measured none
    var o2 = res && res.ok && showEst && res.spo2_estimate ? res.spo2_estimate.value : null;
    var o2Est = has(o2) && o2 >= 94 && o2 <= 100 ? o2 : null;       // outside this the formula has most likely failed
    var clearer = 'Needs a clearer signal. Scan again in good light, sitting still.';
    var hrvMissing = 'Needs very steady beat timing. Scan again in bright, even light, resting your elbows on a table.';

    // a reading with one range bar
    function banded(name, about, value, unit, def, typical, extra) {
      var p = place(value, def), row = { name: name, about: about, value: has(value) ? value : null, unit: unit, typical: typical,
        state: p ? (p.ok ? 'in' : 'out') : '', parts: [{ label: '', value: has(value) ? value : null, unit: unit, bar: def, place: p }] };
      if (extra) Object.keys(extra).forEach(function (k) { row[k] = extra[k]; });
      return row;
    }
    // a calculated value: the number and the line saying where it comes from; no range bar, no verdict, no label
    function estimate(name, about, parts, unit, note, missing) {
      var got = parts.every(function (p) { return has(p.value); });
      return { name: name, about: about, value: got ? parts.map(function (p) { return p.value; }).join('/') : null, unit: unit, typical: '', state: '',
        estimate: true, badge: '', source: note, missing: missing,
        parts: parts.map(function (p) { return { label: p.label || '', value: has(p.value) ? p.value : null, unit: unit, bar: null, place: null }; }) };
    }
    // a reading without a typical range
    function tile(name, about, value, unit, extra) {
      var row = { name: name, about: about, value: has(value) || (typeof value === 'string' && value) ? value : null, unit: unit, typical: '', state: '', tile: true };
      if (extra) Object.keys(extra).forEach(function (k) { row[k] = extra[k]; });
      return row;
    }

    var hasBp = has(person.bp_sys) && has(person.bp_dia);
    var pSys = hasBp ? place(person.bp_sys, BANDS.systolic) : null, pDia = hasBp ? place(person.bp_dia, BANDS.diastolic) : null;
    var bp = { name: 'Blood pressure', about: 'Force of the blood on the walls of the arteries.',
      value: hasBp ? person.bp_sys + '/' + person.bp_dia : null, unit: 'mmHg', typical: 'Below 120/80 mmHg',
      state: hasBp ? (pSys.ok && pDia.ok ? 'in' : 'out') : '',
      missing: 'Needs a heart rate from the scan.',
      parts: [{ label: 'Systolic', value: hasBp ? person.bp_sys : null, unit: 'mmHg', bar: BANDS.systolic, place: pSys },
        { label: 'Diastolic', value: hasBp ? person.bp_dia : null, unit: 'mmHg', bar: BANDS.diastolic, place: pDia }] };
    if (!hasBp && has(circ.bp_sys)) {
      bp = estimate('Blood pressure', bp.about, [{ label: 'Systolic', value: circ.bp_sys }, { label: 'Diastolic', value: circ.bp_dia }], 'mmHg', '', bp.missing);
    }

    var vitals = [
      weak
        ? estimate('Heart rate', 'Number of heartbeats a minute at rest.', [{ value: hr }], 'bpm', CALC.hr_weak, clearer)
        : banded('Heart rate', 'Number of heartbeats a minute at rest.', hr, 'bpm', BANDS.heart_rate, '60 to 100 bpm', { missing: clearer }),
      has(br) || !has(brUsual)
        ? banded('Breathing rate', 'Number of breaths a minute.', br, 'breaths/min', BANDS.breathing, '12 to 20 breaths/min',
          { missing: 'No steady breathing rhythm was seen in this scan. Sit still and breathe normally for the whole scan.' })
        : estimate('Breathing rate', 'Number of breaths a minute.', [{ value: brUsual }], 'breaths/min', '', ''),
      bp,
      has(person.spo2) || !has(o2Est)
        ? banded('Oxygen level', 'How much oxygen the blood is carrying (SpO2).', has(person.spo2) ? person.spo2 : null, '%', BANDS.spo2, '95% to 100%',
          { missing: 'Needs a clear pulse from the scan.' })
        : estimate('Oxygen level', 'How much oxygen the blood is carrying (SpO2).', [{ value: o2Est }], '%', '', '')
    ];

    var gotRmssd = !!(hrv && hrv.rmssd_ms != null), gotPnn = !!(hrv && hrv.pnn50_pct != null);
    var cardio = [
      hrv || !has(usual.sdnn_ms)
        ? banded('SDNN', 'How much the time between heartbeats varies. Reflects the balance between stress and recovery.',
          hrv ? Math.round(hrv.sdnn_ms) : null, 'ms', BANDS.sdnn, '32 to 93 ms', { missing: hrvMissing })
        : estimate('SDNN', 'How much the time between heartbeats varies. Reflects the balance between stress and recovery.', [{ value: usual.sdnn_ms }], 'ms', '', hrvMissing),
      gotRmssd || !has(usual.rmssd_ms)
        ? banded('RMSSD', 'Change from one heartbeat to the next. Reflects how well the body recovers.',
          gotRmssd ? Math.round(hrv.rmssd_ms) : null, 'ms', BANDS.rmssd, '19 to 75 ms', { missing: hrvMissing })
        : estimate('RMSSD', 'Change from one heartbeat to the next. Reflects how well the body recovers.', [{ value: usual.rmssd_ms }], 'ms', '', hrvMissing),
      weak
        ? estimate('Heart utilisation', 'Resting heart rate as a share of the maximum heart rate.', [{ value: heart.heart_use_pct }], '%', '', clearer)
        : banded('Heart utilisation', 'Resting heart rate as a share of the maximum heart rate.',
          heart.heart_use_pct, '%', BANDS.heart_use, '33% to 55% at rest', { missing: clearer }),
      has(map) || !has(circ.map)
        ? banded('Mean arterial pressure', 'Average pressure in the arteries through one heartbeat.',
          map, 'mmHg', BANDS.map, '70 to 100 mmHg', { missing: 'Needs a blood pressure reading.' })
        : estimate('Mean arterial pressure', 'Average pressure in the arteries through one heartbeat.', [{ value: circ.map }], 'mmHg', '', ''),
      gotPnn || !has(usual.pnn50_pct)
        ? tile('pNN50', 'Share of neighbouring heartbeats that differ by more than 50 ms.', gotPnn ? Math.round(hrv.pnn50_pct) : null, '%', { missing: hrvMissing })
        : estimate('pNN50', 'Share of neighbouring heartbeats that differ by more than 50 ms.', [{ value: usual.pnn50_pct }], '%', '', hrvMissing),
      tile('VO2 max', 'Fitness level.', heart.vo2_max, 'ml/kg/min', { missing: clearer }),
      tile('Cardiac output', 'Blood pumped by the heart in a minute.', circ.cardiac_output_l, 'L/min',
        { missing: hr ? 'The formula does not cover this heart rate, age and body size.' : clearer }),
      tile('Stroke volume', 'Blood pumped with each heartbeat.', circ.stroke_volume_ml, 'ml',
        { missing: hr ? 'The formula does not cover this heart rate, age and body size.' : clearer }),
      tile('Maximum heart rate', 'Highest heart rate in all-out exercise, not at rest.', heart.max_hr, 'bpm'),
      tile('Target heart rate', 'Upper limit to aim for during exercise.', has(heart.target_hr) ? 'Up to ' + heart.target_hr : null, 'bpm'),
      tile('Heart rate reserve', 'Room between resting and maximum heart rate.', heart.hr_reserve, 'bpm', { missing: clearer })
    ];

    var level = hrv ? hrv.stress_level : null;
    var stressAbout = 'From how much the time between heartbeats varies. A lower number means a calmer state.';
    var stress = [
      hrv || !has(usual.stress_index)
        ? banded('Stress index', stressAbout, hrv ? Math.round(hrv.stress_index) : null, '', BANDS.stress, '50 to 150 is normal', { badge: level, tip: level ? STRESS_TIP[level] : '', missing: hrvMissing })
        : estimate('Stress index', stressAbout, [{ value: usual.stress_index }], '', '', hrvMissing)
    ];

    var bodyRows = [
      banded('BMI', 'Weight for height.', body.bmi, 'kg/m2', BANDS.bmi, '18.5 to 24.9'),
      banded('Waist-to-height ratio', 'Waist divided by height. Shows fat carried around the middle.', body.waist_to_height, '', BANDS.waist_height, '0.40 to 0.49'),
      banded('Body fat', 'Share of body weight that is fat.', body.body_fat_pct, '%', male ? BANDS.fat_male : BANDS.fat_female,
        male ? '14% to 24% for men' : '21% to 31% for women'),
      banded('Body water', 'Water as a share of body weight.', body.body_water_pct, '%', male ? BANDS.water_male : BANDS.water_female,
        male ? '50% to 65% for men' : '45% to 60% for women'),
      tile('ABSI', 'Body shape index from waist, height and weight.', body.absi, ''),
      tile('Lean body mass', 'Body weight without fat.', body.lean_mass_kg, 'kg'),
      tile('Total body water', 'Water in the body.', body.body_water_l, 'litres'),
      tile('Blood volume', 'Amount of blood in the body.', body.blood_volume_ml, 'ml'),
      tile('Ideal body weight', 'Reference weight for your height.', body.ideal_weight_kg, 'kg'),
      tile('Resting energy use', 'Energy the body uses in a day at complete rest.', body.resting_energy_kcal, 'kcal/day')
    ];

    // The note at the top of Key vitals: what the scan read, and what was worked out. Since version 2.7 this is
    // the one place that says so; up to 2.6 every worked-out value also had a line under its number.
    function vitalsNote() {
      var out = [has(br) ? 'Heart rate and breathing rate are read by the scan.' : 'Heart rate is read by the scan.'];
      if (!has(br) && has(brUsual)) out.push('The breathing rate is the usual value for your age, sex and heart rate this time.');
      var bpWorked = !hasBp && has(circ.bp_sys), o2Worked = !has(person.spo2) && has(o2Est);
      if (bpWorked && o2Worked) out.push('Blood pressure and oxygen level are worked out, not measured.');
      else if (bpWorked) out.push('Blood pressure is worked out, not measured.');
      else if (o2Worked) out.push('Oxygen level is worked out, not measured.');
      return out.join(' ');
    }

    var sections = [
      { id: 'vitals', title: 'Key vitals', note: vitalsNote(), rows: vitals },
      { id: 'heart', title: 'Heart', note: (hrv && gotRmssd && gotPnn) || !has(usual.sdnn_ms) ? 'Variation readings come from the scan. The others are worked out from your heart rate, age and body size.'
        : hrv ? 'SDNN comes from the scan. RMSSD and pNN50 are usual values for your age, sex and heart rate this time. The others are worked out from your heart rate, age and body size.'
        : 'SDNN, RMSSD and pNN50 are usual values for your age, sex and heart rate this time. The others are worked out from your heart rate, age and body size.', rows: cardio },
      { id: 'stress', title: 'Stress', note: hrv || !has(usual.stress_index) ? 'Read from the pattern of your heartbeats during the scan.'
        : 'The usual value for your age, sex and heart rate this time. Measuring it needs a very clear pulse signal: bright, even light, with the phone or computer resting on a table.', rows: stress },
      { id: 'body', title: 'Body', note: 'Worked out from the height, weight, waist, age and sex you entered.', rows: bodyRows }
    ];
    var inRange = 0, counted = 0;
    sections.forEach(function (sec) { sec.rows.forEach(function (r) { if (r.state) { counted++; if (r.state === 'in') inRange++; } }); });

    // Twin Composite Health Score (since version 3.0; calc.js, compositeScore), from the readings as this report shows
    // them: the breathing rate counted by the scan or else its usual value, the stress index measured by the scan or else
    // its usual value, the oxygen level from a device or else the formula estimate. With a weak heart rate the score is
    // shown with no band, like the heart rate itself.
    var stressUsed = calc.stressForScore(hrv ? hrv.stress_index : usual.stress_index);
    var cs = calc.compositeScore({ hr: hr, breathing: has(br) ? br : brUsual, stress: stressUsed,
      spo2: has(person.spo2) ? person.spo2 : o2Est, vo2: heart.vo2_max });
    var score = cs ? { value: cs.score, band: weak ? '' : cs.band, weak: weak, stress: stressUsed, off: cs.off } : null;

    return { sections: sections, summary: { inRange: inRange, counted: counted }, score: score,
      flat: { hr: hr, breathing: br, hrv: hrv, body: body, heart: heart, map: map, score: score,
        // the estimates, kept apart from device readings all the way to the sheet
        est: { bp_sys: circ.bp_sys, bp_dia: circ.bp_dia, map: circ.map, cardiac_output_l: circ.cardiac_output_l, stroke_volume_ml: circ.stroke_volume_ml, spo2: o2Est,
          sdnn: usual.sdnn_ms, rmssd: usual.rmssd_ms, pnn50: usual.pnn50_pct, stress_index: usual.stress_index, breathing: brUsual } } };
  }

  // ---------------------------------------------------------------- on screen
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function show(v) { return typeof v === 'number' ? v.toLocaleString('en-IN') : String(v); }

  function barHtml(part) {
    var def = part.bar, p = part.place, n = def.bands.length, h = '<div class="bar" aria-hidden="true"><div class="bar-names">';
    def.bands.forEach(function (b, i) { h += '<span' + (i === p.index ? ' class="on"' : '') + '>' + esc(b.label) + '</span>'; });
    h += '</div><div class="bar-track">';
    def.bands.forEach(function (b, i) { h += '<i' + (i === p.index ? ' class="on ' + (p.ok ? 'is-in' : 'is-out') + '"' : '') + '></i>'; });
    h += '<b class="pin ' + (p.ok ? 'is-in' : 'is-out') + '" style="left:' + (p.at * 100).toFixed(1) + '%"></b></div><div class="bar-ticks">';
    for (var i = 0; i <= n; i++) {
      var t = i < n ? def.bands[i].from : def.max + (def.closed ? '' : '+');
      h += '<span style="left:' + (100 * i / n).toFixed(2) + '%">' + esc(t) + '</span>';
    }
    return h + '</div></div>';
  }

  function cardHtml(r) {
    var got = r.value != null && r.value !== '', h = '<article class="card' + (got ? (r.estimate ? ' card-est' : '') : ' card-missing') + '">';
    h += '<header class="card-head"><h3>' + esc(r.name) + '</h3><p>' + esc(r.about) + '</p></header>';
    if (!got) return h + '<div class="none">Not available</div><p class="need">' + esc(r.missing || '') + '</p></article>';
    r.parts.forEach(function (part, i) {
      if (!part.place) {                 // a calculated value: the number alone, no bar and no verdict
        h += '<div class="reading is-est">' + (part.label ? '<span class="part">' + esc(part.label) + '</span>' : '') +
          '<span class="num">' + esc(show(part.value)) + '</span>' + (part.unit ? '<span class="unit">' + esc(part.unit) + '</span>' : '') + '</div>';
        return;
      }
      var tone = part.place.ok ? 'is-in' : 'is-out';
      h += '<div class="reading ' + tone + '">' + (part.label ? '<span class="part">' + esc(part.label) + '</span>' : '') +
        '<span class="num">' + esc(show(part.value)) + '</span>' + (part.unit ? '<span class="unit">' + esc(part.unit) + '</span>' : '') +
        '<span class="band">' + esc(r.badge && !part.label ? r.badge : part.place.label) + '</span></div>' + barHtml(part);
    });
    if (r.tip) h += '<p class="tip">' + esc(r.tip) + '</p>';
    if (r.source) h += '<p class="src' + (r.estimate ? ' src-est' : '') + '">' + esc(r.source) + '</p>';
    return h + '</article>';
  }

  function tileHtml(r) {
    var got = r.value != null && r.value !== '';
    return '<div class="tile' + (got ? '' : ' tile-missing') + '"><h3>' + esc(r.name) + '</h3>' +
      (got ? '<div class="num">' + esc(show(r.value)) + (r.unit ? ' <span class="unit">' + esc(r.unit) + '</span>' : '') + '</div>'
        : '<div class="none">Not available</div>') +
      ((got ? r.about : (r.missing || r.about)) ? '<p>' + esc(got ? r.about : (r.missing || r.about)) + '</p>' : '') + '</div>';
  }

  // the ring at the top: an arc for a share (0 to 1), a number in the middle and a word under it
  function ringSvg(share, num, under, tone) {
    var C = 2 * Math.PI * 50;
    return '<svg class="sum-ring" viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="50" class="sum-track"/>' +
      (share > 0 ? '<circle cx="60" cy="60" r="50" class="sum-arc' + (tone ? ' ' + tone : '') + '" stroke-dasharray="' + (C * share).toFixed(1) + ' ' + C.toFixed(1) + '" transform="rotate(-90 60 60)"/>' : '') +
      '<text x="60" y="58" class="sum-num">' + esc(num) + '</text><text x="60" y="78" class="sum-of">' + esc(under) + '</text></svg>';
  }
  var BAND_TONE = { Strong: 'is-strong', Building: 'is-building', Low: 'is-low' };
  // the line under the score (also on the PDF): what it is worked out from
  function scoreNote(sc) {
    return 'Worked out from your heart rate, breathing rate, stress index, oxygen level and VO2 max.' +
      (sc.weak ? ' The heart rate is from a weak pulse signal, so the score may be off.' : '');
  }
  function countLine(s) {
    return s.inRange + ' of ' + s.counted + (s.counted === 1 ? ' reading is' : ' readings are') + ' in the typical range.';
  }

  /*
   * head: [[label, value], ...] with the name first, as used on the PDF.
   * note: one line shown under the summary (how good the scan signal was).
   */
  function render(container, model, head, note) {
    var s = model.summary, sc = model.score, share = s.counted ? s.inRange / s.counted : 0, h = '';
    if (sc) {
      // since version 3.0 the top of the results is the Twin Composite Health Score (calc.js, compositeScore); the count
      // of readings in their typical range, the top up to 2.9, is the line under it
      var tone = sc.band ? BAND_TONE[sc.band] : 'is-weak';
      h += '<section class="summary">' + ringSvg(sc.value / 100, sc.value, 'of 100', tone) +
        '<div class="sum-text"><h2>Twin Composite Health Score</h2>' +
        (sc.band ? '<p class="sum-band ' + tone + '">' + esc(sc.band) + '</p>' : '') +
        '<p>' + esc(scoreNote(sc)) + '</p>' + (s.counted ? '<p class="sum-count">' + esc(countLine(s)) + '</p>' : '') + '</div></section>';
    } else {
      h += '<section class="summary">' + ringSvg(share, s.inRange, 'of ' + s.counted, '') +
        '<div class="sum-text"><h2>' + s.inRange + ' of ' + s.counted + ' readings are in the typical range</h2>' +
        '<p>' + (s.inRange === s.counted ? 'Every reading that has a typical range is inside it.' : 'The ' + (s.counted - s.inRange === 1 ? 'other is' : 'others are') + ' marked in amber below.') + '</p></div></section>';
    }
    h += '<p class="who"><strong>' + esc(head[0][1]) + '</strong>' + head.slice(1).map(function (p) { return ' <span>' + esc(p[1]) + '</span>'; }).join('') + '</p>';
    if (note) h += '<p class="signal ' + esc(note.tone) + '"><span class="q-dot"></span>' + esc(note.text) + '</p>';
    h += '<div class="tabs" role="tablist" aria-label="Results">';
    model.sections.forEach(function (sec, i) {
      h += '<button type="button" role="tab" class="tab' + (i ? '' : ' is-on') + '" id="tab-' + sec.id + '" aria-controls="panel-' + sec.id + '" aria-selected="' + (i ? 'false' : 'true') + '"' + (i ? ' tabindex="-1"' : '') + '>' + esc(sec.title) + '</button>';
    });
    h += '</div>';
    model.sections.forEach(function (sec, i) {
      h += '<section class="panel" role="tabpanel" id="panel-' + sec.id + '" aria-labelledby="tab-' + sec.id + '"' + (i ? ' hidden' : '') + '><p class="panel-note">' + esc(sec.note) + '</p>';
      sec.rows.filter(function (r) { return !r.tile; }).forEach(function (r) { h += cardHtml(r); });
      var tiles = sec.rows.filter(function (r) { return r.tile; });
      if (tiles.length) h += '<div class="tiles">' + tiles.map(tileHtml).join('') + '</div>';
      h += '</section>';
    });
    h += '<section class="rep-disclaimer"><h2>Please note</h2><p>' + esc(DISCLAIMER) + '</p></section>';
    container.innerHTML = h;
    if (!container.dataset.tabsReady) {
      container.dataset.tabsReady = '1';
      container.addEventListener('click', function (ev) { var t = ev.target.closest('.tab'); if (t) pick(container, t); });
      container.addEventListener('keydown', function (ev) {
        if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return;
        var tabs = Array.prototype.slice.call(container.querySelectorAll('.tab')), at = tabs.indexOf(document.activeElement);
        if (at < 0) return;
        var to = tabs[(at + (ev.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
        pick(container, to); to.focus();
      });
    }
  }
  function pick(container, tab) {
    Array.prototype.forEach.call(container.querySelectorAll('.tab'), function (t) {
      var on = t === tab;
      t.classList.toggle('is-on', on); t.setAttribute('aria-selected', on ? 'true' : 'false'); t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    });
    if (tab.scrollIntoView) tab.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }

  var DISCLAIMER = 'This report is for wellness information only. It is not a medical diagnosis and does not replace advice from a doctor. ' +
    'The readings come from a camera scan and from the details you entered. Speak to your Twin care team before making any health decision.';

  // ---------------------------------------------------------------- PDF (A4, millimetres)
  var jsPdfPromise = null;
  function loadJsPdf() {
    if (window.jspdf && window.jspdf.jsPDF) return Promise.resolve(window.jspdf.jsPDF);
    if (!jsPdfPromise) {
      jsPdfPromise = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = 'vendor/jspdf.umd.min.js';
        s.onload = function () { resolve(window.jspdf.jsPDF); };
        s.onerror = function () { jsPdfPromise = null; reject(new Error('pdf_library_failed')); };
        document.head.appendChild(s);
      });
    }
    return jsPdfPromise;
  }
  function logoData() {
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () {
        var c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
        c.getContext('2d').drawImage(img, 0, 0);
        try { resolve({ url: c.toDataURL('image/png'), w: img.naturalWidth, h: img.naturalHeight }); } catch (e) { resolve(null); }
      };
      img.onerror = function () { resolve(null); };
      img.src = 'img/twin-logo.png';
    });
  }
  // the built-in PDF font covers Latin letters only
  function latin(s) { return String(s == null ? '' : s).replace(/[^\x20-\x7E\xA0-\xFF]/g, '').trim(); }

  function pdf(model, head, fileName) {
    return Promise.all([loadJsPdf(), logoData()]).then(function (got) {
      var JsPDF = got[0], logo = got[1];
      var doc = new JsPDF({ unit: 'mm', format: 'a4' });
      var PW = 210, PH = 297, M = 16, y = M;
      var NAVY = [45, 64, 121], MAG = [173, 37, 118], INK = [55, 48, 73], MUTED = [106, 111, 138], MIST = [244, 241, 246],
        GREEN = [31, 143, 78], AMBER = [183, 121, 31], GREY = [222, 224, 233];
      function color(c) { doc.setTextColor(c[0], c[1], c[2]); }
      function fill(c) { doc.setFillColor(c[0], c[1], c[2]); }
      function footer() {
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8); color(MUTED);
        doc.text('Twin Health', M, PH - 9);
        doc.text('twinhealth.com', PW - M, PH - 9, { align: 'right' });
      }
      function need(h) { if (y + h > PH - 18) { footer(); doc.addPage(); y = M; } }

      // ---- top: logo, title, who
      if (logo) { var lw = 40, lh = lw * logo.h / logo.w; doc.addImage(logo.url, 'PNG', M, y, lw, lh); }
      doc.setFont('helvetica', 'bold'); doc.setFontSize(19); color(NAVY);
      doc.text('Body vitals report', PW - M, y + 9, { align: 'right' });
      y += 20;
      var rowsWho = Math.ceil(head.length / 2), boxH = 6 + rowsWho * 7;
      fill(MIST); doc.roundedRect(M, y, PW - 2 * M, boxH, 3, 3, 'F');
      head.forEach(function (p, i) {
        var cx = M + 6 + (i % 2) * ((PW - 2 * M) / 2), cy = y + 8 + Math.floor(i / 2) * 7;
        doc.setFont('helvetica', 'normal'); doc.setFontSize(9); color(MUTED); doc.text(latin(p[0]) + ':', cx, cy);
        doc.setFont('helvetica', 'bold'); color(INK); doc.text(latin(p[1]) || '-', cx + doc.getTextWidth(latin(p[0]) + ':  '), cy);
      });
      y += boxH + 9;

      // ---- the Twin Composite Health Score (since version 3.0): name and what it is worked out from on the left,
      // the number and its band on the right
      var sc = model.score;
      if (sc) {
        var rx = PW - M - 6, bandTone = sc.band === 'Strong' ? GREEN : sc.band === 'Low' ? AMBER : sc.band ? NAVY : MUTED;
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
        var scLines = doc.splitTextToSize(latin(scoreNote(sc)), PW - 2 * M - 60);
        var scH = Math.max(23, 15 + scLines.length * 3.8);
        doc.setDrawColor(210, 214, 228); doc.setLineWidth(0.3); fill([255, 255, 255]);
        doc.roundedRect(M, y, PW - 2 * M, scH, 3, 3, 'FD');
        doc.setFont('helvetica', 'bold'); doc.setFontSize(12.5); color(NAVY); doc.text('Twin Composite Health Score', M + 6, y + 8.5);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); color(MUTED); doc.text(scLines, M + 6, y + 14);
        doc.setFontSize(9.5); doc.text('of 100', rx, y + 12, { align: 'right' });
        var ofW = doc.getTextWidth('of 100');
        doc.setFont('helvetica', 'bold'); doc.setFontSize(26); color(INK); doc.text(String(sc.value), rx - ofW - 2, y + 12, { align: 'right' });
        if (sc.band) { doc.setFontSize(10.5); color(bandTone); doc.text(latin(sc.band), rx, y + 18.5, { align: 'right' }); }
        y += scH + 9;
      }

      // one range bar inside a value box: equal bands, the reading's band coloured, a pin at the reading
      function drawBar(part, x, top, w) {
        var def = part.bar, p = part.place, n = def.bands.length, gap = 0.8, bw = (w - gap * (n - 1)) / n, tone = p.ok ? GREEN : AMBER;
        for (var i = 0; i < n; i++) { fill(i === p.index ? tone : GREY); doc.roundedRect(x + i * (bw + gap), top, bw, 1.6, 0.8, 0.8, 'F'); }
        fill([255, 255, 255]); doc.circle(x + p.at * w, top + 0.8, 1.5, 'F');
        fill(tone); doc.circle(x + p.at * w, top + 0.8, 1.05, 'F');
      }

      // ---- sections
      model.sections.forEach(function (sec) {
        need(30);
        doc.setFont('helvetica', 'bold'); doc.setFontSize(14); color(NAVY); doc.text(latin(sec.title), M, y);
        doc.setDrawColor(MAG[0], MAG[1], MAG[2]); doc.setLineWidth(0.8); doc.line(M, y + 2.2, M + 14, y + 2.2);
        // the note under the section title, wrapped to the page width (a long note ran off the page in version 2.5's first try)
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); color(MUTED);
        var noteLines = doc.splitTextToSize(latin(sec.note), PW - 2 * M);
        doc.text(noteLines, M, y + 7.5);
        y += 14 + (noteLines.length - 1) * 3.6;
        sec.rows.forEach(function (r) {
          var got = r.value != null && r.value !== '';
          var textW = 108, boxW = 62, boxX = PW - M - boxW;
          var bars = got && r.parts ? r.parts.filter(function (p) { return p.place; }) : [];
          doc.setFont('helvetica', 'normal'); doc.setFontSize(8.8);
          var aboutLines = doc.splitTextToSize(latin(r.about), textW);
          var small = got ? (r.typical ? 'Typical: ' + latin(r.typical) : '') : latin(r.missing || '');
          doc.setFontSize(7.6);
          var smallLines = small ? doc.splitTextToSize(small, boxW - 8) : [];
          var srcLines = got && r.source ? doc.splitTextToSize(latin(r.source), boxW - 8) : [];
          var boxH2 = 8 + bars.length * 4.2 + smallLines.length * 3.4 + srcLines.length * 3.4 + (smallLines.length || srcLines.length ? 1.6 : 0);
          var rowH = Math.max(6 + aboutLines.length * 4.1, boxH2) + 5;
          need(rowH);
          // left: name and what it is
          doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); color(NAVY); doc.text(latin(r.name), M, y + 4);
          doc.setFont('helvetica', 'normal'); doc.setFontSize(8.8); color(INK); doc.text(aboutLines, M, y + 9);
          // right: value box
          doc.setDrawColor(210, 214, 228); doc.setLineWidth(0.3);
          if (got) fill([255, 255, 255]); else fill(MIST);
          doc.roundedRect(boxX, y - 1, boxW, boxH2, 2.5, 2.5, 'FD');
          if (got) {
            doc.setFont('helvetica', 'bold'); doc.setFontSize(12.5); color(INK);
            doc.text(latin(show(r.value)) + (r.unit ? ' ' + latin(r.unit) : ''), boxX + 4, y + 5.2);
            var word = r.badge || (bars.length === 1 ? bars[0].place.label : (r.state === 'in' ? 'Typical' : r.state === 'out' ? 'Outside typical' : ''));
            if (word) { doc.setFontSize(8.5); color(r.state === 'out' ? AMBER : r.state === 'in' ? GREEN : MUTED); doc.text(latin(word), boxX + boxW - 4, y + 5.2, { align: 'right' }); }
            var by = y + 7.6;
            bars.forEach(function (part) { drawBar(part, boxX + 4, by, boxW - 8); by += 4.2; });
            doc.setFont('helvetica', 'normal'); doc.setFontSize(7.6); color(MUTED);
            if (smallLines.length) { doc.text(smallLines, boxX + 4, by + 2.2); by += smallLines.length * 3.4; }
            if (srcLines.length) doc.text(srcLines, boxX + 4, by + 2.2);
          } else {
            doc.setFont('helvetica', 'bold'); doc.setFontSize(10); color(MUTED); doc.text('Not available', boxX + 4, y + 5);
            doc.setFont('helvetica', 'normal'); doc.setFontSize(7.6); doc.text(smallLines, boxX + 4, y + 9.4);
          }
          y += rowH;
          doc.setDrawColor(232, 229, 238); doc.setLineWidth(0.2); doc.line(M, y - 2.6, PW - M, y - 2.6);
        });
        y += 4;
      });

      // ---- note at the end
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8.3);
      var dl = doc.splitTextToSize(DISCLAIMER, PW - 2 * M - 10);
      need(14 + dl.length * 3.8);
      fill(MIST); doc.roundedRect(M, y, PW - 2 * M, 11 + dl.length * 3.8, 3, 3, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); color(NAVY); doc.text('Please note', M + 5, y + 6.5);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8.3); color(INK); doc.text(dl, M + 5, y + 11.5);
      footer();
      return { blob: doc.output('blob'), name: fileName };
    });
  }

  return { build: build, render: render, pdf: pdf, place: place, BANDS: BANDS, DISCLAIMER: DISCLAIMER };
})();
