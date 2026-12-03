/**
 * Twin face scan: saving scans to this Google Sheet
 *
 * This script belongs to the Google Sheet "Twin Face Scan".
 *
 * How a scan gets here
 *   The scan page sends every scan, the moment it finishes, through a Google Form that members
 *   never see (it is only the pipe into this sheet). The form writes what it receives into the
 *   "Raw data" tab. That arrival starts onScanReceived below, which checks the scan and adds one
 *   row to the "Scans" tab. The video never leaves the phone; only the readings and the colour
 *   signal are sent.
 *
 * Tabs
 *   Scans           one row per scan attempt, with or without a reading. Columns are listed in SECTIONS below.
 *   Accuracy check  counts, the comparison of scan heart rate with a pulse device, and the comparison of
 *                   the formula estimates (blood pressure, oxygen) with device readings, worked out by
 *                   sheet formulas from "Scans".
 *   Column guide    what every column holds and how it is worked out (written from SECTIONS).
 *   Raw data        exactly what the page sent for each scan, including the colour signal, so any
 *                   reading can be worked out again later. Filled by the form, not by people.
 *
 * To set up or repair the tabs: pick "setup" in the function list above the code and press Run.
 * It only writes headers, formats and formulas. It never deletes scan rows.
 *
 * To switch on the automatic step: run "installTrigger" once. To catch up on scans that arrived
 * while it was off, run "processPending".
 *
 * To add a column: add a line at the END of the last section, run setup, and send a value with the
 * same key from the page (saveToSheet in js/app.js). Columns are never put in the middle: the rows
 * already in the sheet would no longer sit under their headers.
 *
 * @OnlyCurrentDoc
 */

var APP = 'twin-face-scan';
var SCANS = 'Scans', CHECK = 'Accuracy check', GUIDE = 'Column guide', RAW = 'Raw data';
var MAX_ROWS_A_DAY = 3000;          // stops the Scans tab being flooded if the form address is misused
var NAVY = '#2D4079', MID = '#4F62A0', PALE = '#F4F1F6', INPUT = '#FFF4CC';

/*
 * The columns of "Scans", in order. Each line: key sent by the page, header, kind of value, what it holds.
 * Kinds: text, int (whole number), num1 / num2 / num3 (one, two, three decimals), date, time.
 */
var SECTIONS = [
  ['The scan', [
    ['scan_id', 'Scan ID', 'text', 'Made by the page: TFS, the date, the time and 4 random characters. One per scan attempt.'],
    ['scan_date', 'Scan date', 'date', 'Date the scan started, India time.'],
    ['scan_time', 'Scan start time (IST)', 'time', 'Time the scan started, India time.'],
    ['status', 'Result', 'text', '"Reading given" or "No reading". A reading is given only when the pulse signal passes the quality checks.'],
    ['grade', 'Signal quality', 'text', 'High, Medium, Weak or Low. Readings are given at High and Medium. Weak (since page version 2.6): the pulse was too faint for a reading, and the heart rate shown is the one that stood somewhat clear within the resting range, 45 to 115; it may be off and is shown with no verdict. Low gives no reading.'],
    ['reason', 'Why no reading', 'text', 'Filled only when there was no reading, for example "Too much movement".'],
    ['attempt', 'Attempt number', 'int', '1 for the first scan of a visit, 2 for a repeat scan, and so on.'],
    ['org', 'Org code', 'text', 'Taken from the link, for example ...?org=CAMP-01. Empty when the link has no code.'],
    ['posture', 'Position during scan', 'text', 'What the person chose before the scan: Sitting, Standing, After a walk or After exercise.']
  ]],
  ['The person (typed in before the scan)', [
    ['name', 'Name', 'text', 'As typed.'],
    ['mobile', 'Mobile', 'text', 'Stored with the country code, like +91 98765 43210.'],
    ['email', 'Email', 'text', 'As typed, in small letters.'],
    ['member_id', 'Member ID', 'text', 'Twin member ID, if the person gave one.'],
    ['age', 'Age (years)', 'int', 'As typed.'],
    ['sex', 'Sex', 'text', 'Male or Female. Used by the body calculations.'],
    ['height_cm', 'Height (cm)', 'num1', 'As typed. Feet and inches are converted: 1 inch = 2.54 cm.'],
    ['weight_kg', 'Weight (kg)', 'num1', 'As typed.'],
    ['waist_cm', 'Waist (cm)', 'num1', 'As typed. Inches are converted: 1 inch = 2.54 cm.'],
    ['consent', 'Consent given', 'text', 'Yes. The scan cannot start without the consent tick.']
  ]],
  ['Measured by the scan', [
    ['heart_rate', 'Heart rate (bpm)', 'int', 'Beats a minute over the whole scan, read from the colour of the skin of the forehead, cheeks and chin.'],
    ['heart_rate_start', 'Heart rate, first 10 s (bpm)', 'int', 'Heart rate at the start of the scan. Shows whether the rate drifted during the scan.'],
    ['heart_rate_end', 'Heart rate, last 10 s (bpm)', 'int', 'Heart rate at the end of the scan.'],
    ['breathing_rate', 'Breathing rate (breaths/min)', 'int', 'From the small movement of the face with each breath. Four signs are looked at: face size, head rise and fall, brightness and heartbeat gaps. Filled when the face size shows a steady rhythm that stands at least 6.3 times above its own drift and holds through the scan, or when two signs show the same rhythm, each at least 5 times above its drift (the rule is written out in js/engine.js, breathing). The number is the breaths counted on that rhythm over the scan. Shown on the report as an estimate until it has been checked against counted breaths on real scans. Page version 2.1 used a looser rule and read the rate off the strongest rhythm. Empty for page version 2.0.'],
    ['sdnn', 'SDNN (ms)', 'num1', 'MEASURED by the scan: spread of the gaps between heartbeats, after taking off what camera noise adds. Filled only when its expected error is 5 ms or less and two separate patches of skin time the same heartbeats to within 20 ms of each other, which needs a strong, clean pulse signal. Empty otherwise; the usual value for the person is then in the column "SDNN, usual value estimate".'],
    ['rmssd', 'RMSSD (ms)', 'num1', 'MEASURED by the scan: typical change from one heartbeat gap to the next, after taking off what camera noise adds. Filled only when SDNN is filled, its own expected error is 4 ms or less and the two patches of skin time the same heartbeats to within 10 ms of each other, which needs a very clean signal. Empty otherwise; the usual value for the person is then in the column "RMSSD, usual value estimate".'],
    ['pnn50', 'pNN50 (%)', 'num1', 'Share of neighbouring heartbeat gaps that differ by more than 50 ms. Filled together with RMSSD.'],
    ['stress_index', 'Stress index', 'int', 'Baevsky stress index from the heartbeat gaps. Below 50 low, 50 to 150 normal, 151 to 500 elevated, above 500 high. Filled together with SDNN.'],
    ['stress_level', 'Stress level', 'text', 'Low, Normal, Elevated or High, from the stress index.']
  ]],
  ['Worked out from heart rate and age', [
    ['max_hr', 'Max heart rate (bpm)', 'int', '220 minus age.'],
    ['hr_reserve', 'Heart rate reserve (bpm)', 'int', 'Max heart rate minus the heart rate from the scan.'],
    ['target_hr', 'Target heart rate (bpm)', 'int', '85 percent of max heart rate.'],
    ['heart_use_pct', 'Heart utilisation (%)', 'int', 'Heart rate from the scan divided by max heart rate, times 100.'],
    ['vo2_max', 'VO2 max (estimated)', 'num1', '15.3 times max heart rate divided by the heart rate from the scan (Uth 2004).']
  ]],
  ['Worked out from body measurements', [
    ['bmi', 'BMI', 'num1', 'Weight in kg divided by height in metres, divided by height in metres again.'],
    ['bmi_band', 'BMI band', 'text', 'Below 18.5 below range, 18.5 to 24.9 in range, 25 to 29.9 above range, 30 and over well above range.'],
    ['waist_to_height', 'Waist-to-height ratio', 'num2', 'Waist divided by height. Below 0.50 is the healthy side.'],
    ['absi', 'ABSI', 'num3', 'Body shape index (Krakauer 2012) from waist, BMI and height.'],
    ['body_fat_pct', 'Body fat (%)', 'num1', 'Estimate from BMI, age and sex (Deurenberg 1991).'],
    ['lean_mass_kg', 'Lean body mass (kg)', 'num1', 'Weight minus the estimated fat.'],
    ['body_water_l', 'Total body water (litres)', 'num1', 'Estimate from age, height, weight and sex (Watson 1980).'],
    ['body_water_pct', 'Body water (%)', 'num1', 'Total body water divided by weight, times 100.'],
    ['blood_volume_ml', 'Blood volume (ml)', 'int', 'Estimate from height, weight and sex (Nadler 1962).'],
    ['ideal_weight_kg', 'Ideal body weight (kg)', 'int', 'Reference weight for the height (Devine 1974).'],
    ['resting_energy_kcal', 'Resting energy (kcal/day)', 'int', 'Estimate from weight, height, age and sex (Mifflin-St Jeor 1990).']
  ]],
  ['Typed in from a device (optional)', [
    ['bp_sys', 'Systolic BP, cuff (mmHg)', 'int', 'From a BP monitor. The scan does not measure blood pressure.'],
    ['bp_dia', 'Diastolic BP, cuff (mmHg)', 'int', 'From a BP monitor.'],
    ['map', 'Mean arterial pressure (mmHg)', 'num1', 'Diastolic plus one third of (systolic minus diastolic). Needs the cuff reading.'],
    ['spo2', 'SpO2, oximeter (%)', 'int', 'From a pulse oximeter. The scan does not measure oxygen level.'],
    ['device_pulse', 'Pulse, device (bpm)', 'int', 'Pulse shown by the BP monitor or oximeter at the time of the scan.'],
    ['pulse_gap', 'Scan minus device pulse (bpm)', 'num1', 'Heart rate from the scan minus the device pulse. Used by the Accuracy check tab.']
  ]],
  ['Phone and camera', [
    ['device', 'Device', 'text', 'Kind of phone or computer, as the browser reports it.'],
    ['browser', 'Browser', 'text', 'Browser and version.'],
    ['camera_label', 'Camera', 'text', 'Name of the camera, as the browser reports it.'],
    ['resolution', 'Resolution', 'text', 'Width x height of the camera picture in pixels.'],
    ['fps_reported', 'Frame rate reported (fps)', 'num1', 'Frames a second the camera says it delivers.'],
    ['fps_measured', 'Frame rate measured (fps)', 'num1', 'Frames a second the page received, from the frame times.'],
    ['frames', 'Frames captured', 'int', 'Number of camera frames used.'],
    ['longest_gap_ms', 'Longest frame gap (ms)', 'int', 'Longest wait between two frames. A long gap means the camera paused.'],
    ['scan_seconds', 'Scan length (s)', 'num1', 'Seconds of signal captured.'],
    ['frame_clock', 'Frame clock used', 'text', 'Which clock gave the frame times: camera capture time, stream time or display time.'],
    ['tracking', 'Face tracking', 'text', '"detector" when the face was found in the picture, "guide" when the oval on screen was used.']
  ]],
  ['Conditions and signal quality', [
    ['light_check', 'Light check', 'text', 'What the light looked like for most of the scan: Good, Dim, Backlit or Very bright.'],
    ['face_brightness', 'Face brightness (0-255)', 'int', 'Average brightness of the skin of the cheeks.'],
    ['background_brightness', 'Background brightness (0-255)', 'int', 'Average brightness of the top corners of the picture.'],
    ['skin_tone_group', 'Skin tone group (camera estimate)', 'text', 'From the average skin colour seen by the camera. Light and exposure shift it, so use it for groups only.'],
    ['movement_pct', 'Scan with movement (%)', 'int', 'Share of the scan set aside because the head moved.'],
    ['usable_pct', 'Scan usable (%)', 'int', 'Share of the scan that was used for the readings.'],
    ['strength_db', 'Pulse strength (dB)', 'num1', 'How far the pulse stands above the noise in a 20-second stretch of the scan. Recorded only: it does not decide the signal quality.'],
    ['margin', 'Margin over next-best rate', 'num2', 'How clearly the chosen heart rate beats the next candidate. 1.3 or more is needed for a reading (Medium), 1.6 or more for High. For a Weak reading this is the margin within the resting range, 45 to 115, where 0.3 or more is needed.'],
    ['readings_agree', 'Readings agreeing (of 3)', 'int', 'How many of the three ways of reading the pulse give the same rate. At least 2 are needed for a reading.'],
    ['areas_agree', 'Skin areas agreeing', 'int', 'How many of the three separate sets of skin give the same rate. At least 2 are needed for a reading.'],
    ['beat_gap_bpm', 'Counted beats vs followed rate (bpm)', 'num1', 'Rate from counting single beats minus the followed rate. Near zero when the beats are clean.'],
    ['beat_timing_error_ms', 'Beat timing error (ms)', 'num1', 'Typical error in timing one heartbeat, worked out from how far the pulse stands above the noise next to it. SDNN needs roughly 16 ms or less, RMSSD roughly 7 ms or less.'],
    ['start_epoch_ms', 'Scan start (epoch ms)', 'int', 'Scan start as milliseconds since 1970-01-01 UTC, for joining with device files.'],
    ['engine', 'Engine version', 'text', 'Version of the pulse reading code.'],
    ['page', 'Page version', 'text', 'Version of the scan page.']
  ]],
  ['Added by this script', [
    ['saved_at', 'Saved at (IST)', 'stamp', 'When the row reached the sheet, India time.']
  ]],
  ['Estimates by formula (not measured)', [
    ['bp_sys_est', 'Systolic BP, formula estimate (mmHg)', 'int', 'NOT a measurement. Worked out from the scan heart rate, age, height and weight (formula of US patent 9,485,345): 83.25 plus two thirds of the pulse pressure. Pulse pressure = stroke volume estimate divided by (0.013 x weight - 0.007 x age - 0.004 x heart rate + 1.307). It stays between about 93 and 121 for everybody and falls when heart rate rises, so it cannot show high blood pressure. Filled whenever the scan gave a heart rate and the formula covers the inputs, also when a cuff reading was typed in, so the two can be compared on the Accuracy check tab.'],
    ['bp_dia_est', 'Diastolic BP, formula estimate (mmHg)', 'int', 'NOT a measurement. 83.25 minus one third of the pulse pressure (same formula as the systolic estimate). Stays between about 64 and 78 for everybody.'],
    ['map_est', 'Mean arterial pressure, formula estimate (mmHg)', 'int', 'NOT a measurement. The formula takes 83 for everybody (4.5 litres a minute x 18.5).'],
    ['stroke_volume_est', 'Stroke volume, formula estimate (ml)', 'int', 'NOT a measurement. 0.25 x (ejection time - 35) - 0.62 x heart rate + 40.4 x body surface area - 0.51 x age - 6.6. Ejection time in ms = 364.5 - 1.23 x heart rate. Body surface area in m2 = 0.007184 x weight to the power 0.425 x height in cm to the power 0.725. Empty when it comes out below 30 or above 130.'],
    ['cardiac_output_est', 'Cardiac output, formula estimate (L/min)', 'num1', 'NOT a measurement. Stroke volume estimate x heart rate divided by 1000.'],
    ['spo2_est', 'SpO2, formula estimate (%)', 'int', 'NOT a measurement. 100 minus 5 x (size of the pulse in red divided by size of the pulse in blue, each as a share of its colour level). The two numbers were fitted for a finger on a phone camera, not for a face. Kept only when it lies between 94 and 100. On test scans it lands between 93 and 98 whatever the true oxygen level.'],
    ['breathing_how', 'Breathing rate read from', 'text', 'Which signs of breathing gave the breathing rate in this row, for example "face size and brightness" or "face size alone".'],
    ['sdnn_est', 'SDNN, usual value estimate (ms)', 'int', 'NOT a measurement of this person. The middle value of SDNN in healthy people of the same age and sex (van den Berg and others 2018, 10-second recordings lying down), moved to the heart rate read by the scan: value at 60 beats a minute x e to the power (-0.02263 x (heart rate - 60)). People of the same age, sex and heart rate differ widely: for men aged 30 to 39 from 11 to 129 ms. Filled whenever the scan gave a heart rate, also when SDNN was measured, so the two can be compared. Shown on the report, marked Estimate, only when SDNN was not measured.'],
    ['rmssd_est', 'RMSSD, usual value estimate (ms)', 'int', 'NOT a measurement of this person. As the SDNN usual value, from the same paper: value at 60 beats a minute x e to the power (-0.03243 x (heart rate - 60)).'],
    ['pnn50_est', 'pNN50, usual value estimate (%)', 'int', 'NOT a measurement of this person. What follows from the RMSSD usual value when beat-to-beat changes follow the bell curve: 2 x (1 - share of the bell curve below 50 divided by RMSSD) x 100.'],
    ['stress_index_est', 'Stress index, usual value estimate', 'int', 'NOT a measurement of this person. The Baevsky stress index that follows from the SDNN usual value when the heartbeat gaps follow the bell curve: (percent of the gaps that lie within 25 ms of the average gap) divided by (2 x average gap in seconds x (longest gap - shortest gap, in seconds)), where longest gap - shortest gap is taken as SDNN x the range expected for one minute of beats (4.6 x SDNN at 60 beats a minute, 4.9 x SDNN at 90). It rises with heart rate and with age for everyone, so no stress level is given for it.'],
    ['breathing_est', 'Breathing rate, usual value estimate (breaths/min)', 'int', 'NOT a measurement of this person. The middle value of the breathing rate at rest in people of the same age group and sex, moved with the heart rate read by the scan: middle value + 0.1 x (heart rate - 64 for men, 66 for women), kept between 12 and 20 and rounded to a whole breath. Middle values from Rueckert-Eheberg and others, PLOS ONE 2025 (KORA-FF4 study: 2,224 adults aged 39 to 88, breathing rate from a 5-minute resting ECG). Men: 15.4 at 39 to 48 years, 15.2 at 49 to 58, 15.7 at 59 to 68, 16.3 at 69 to 78, 16.9 at 79 to 88. Women: 15.8, 15.3, 15.9, 16.1, 17.1. Under 39 the value of the youngest group is used. The 0.1 is worked out from the correlation between heart rate and breathing rate in the same study (0.368). People of the same age, sex and heart rate still differ by about 2 breaths either way, so it says what is usual, not how this person breathed. The results screen shows it, marked Estimate, only when the scan could not count the breaths; the column Breathing rate (breaths/min) holds only rates counted from the scan.']
  ]],
  ['Twin Composite Health Score (since page version 3.0)', [
    ['composite_score', 'Twin Composite Health Score', 'int', '0 to 100, worked out from the heart rate, breathing rate, stress, oxygen level and VO2 max of this row: 75, minus 1.8 for every beat below 60 and 0.12 for every beat above 75, minus 3.9 for every breath below 12 and 0.5 for every breath above 16, minus 29.5 x (stress - 0.55) when the stress is above 0.55, minus 0.65 for every point of oxygen below 98, minus 0.37 for every point of VO2 max below 35; rounded to a whole number (a half goes up) and kept between 0 and 100. It takes the breathing rate counted by the scan or else its usual value, the stress index measured by the scan or else its usual value, and the oxygen level from an oximeter or else the formula estimate. A missing reading takes nothing off. Empty when the scan gave no heart rate. It cannot go above 75.'],
    ['composite_band', 'Score band', 'text', 'Strong 80 and above, Building 60 to 79, Low below 60. Empty when the heart rate was a weak reading: the score is then shown with no band.'],
    ['composite_stress', 'Stress used in the score (0 to 1)', 'num2', 'The stress index of this row (measured, or else the usual value) put on the 0-to-1 scale of the formula: 0.55 at 150 or below (nothing taken off), 0.64 at 151 to 500, 0.71 above 500.']
  ]]
];

var FORMATS = { int: '0', num1: '0.0', num2: '0.00', num3: '0.000', date: 'yyyy-mm-dd', time: 'hh:mm:ss', stamp: 'yyyy-mm-dd hh:mm:ss' };

var REASONS = ['Face left the oval', 'Too much movement', 'Light too low or too strong', 'Camera paused or slowed',
  'Pulse signal not clear enough', 'Skin not seen', 'Page error'];

function columns_() {
  var out = [];
  SECTIONS.forEach(function (sec) { sec[1].forEach(function (c) { out.push({ key: c[0], header: c[1], kind: c[2], note: c[3], section: sec[0] }); }); });
  return out;
}

// 1 -> A, 27 -> AA
function letter_(n) { var s = ''; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = (n - m - 1) / 26; } return s; }

// ------------------------------------------------------------------ receiving a scan

/*
 * The "Raw data" tab is the form's own tab. The form accepts about 32,000 characters at a time,
 * so the page sends one scan as several deliveries, each of which becomes one row here:
 *   first the scan record (kind "scan"), then the colour signal in pieces (kind "signal").
 * Columns, as the form writes them:
 *   A  time the form received the delivery
 *   B  what the delivery is, as JSON. For a scan record: every value of the Scans row, by key.
 *      For a piece of signal: the Scan ID it belongs to, its number and how many pieces there are.
 *   C  reading details (scan record only): what the pulse reading code reported, as JSON
 *   D  the piece of colour signal (signal deliveries only)
 *   E  not used
 * and one column filled by this script:
 *   F  what happened ("Scans row 12", "Already in Scans", "Signal piece 2 of 3 for TFS-...", "Cells piece 4 of 13 for TFS-...", or "Not added: reason")
 */
var RAW_RECORD = 2, RAW_RESULT = 6;

// Runs by itself each time the form delivers a scan (see installTrigger).
function onScanReceived(e) {
  var sheet = e.range.getSheet(), row = e.range.getRow();
  sheet.getRange(row, RAW_RESULT).setValue(handle_(sheet.getRange(row, RAW_RECORD).getValue()));
}

// Goes through "Raw data" and handles every record that has no result yet.
function processPending() {
  var raw = rawTab_(SpreadsheetApp.getActiveSpreadsheet());
  if (!raw || raw.getLastRow() < 2) return;
  var n = raw.getLastRow() - 1;
  var records = raw.getRange(2, RAW_RECORD, n, 1).getValues(), results = raw.getRange(2, RAW_RESULT, n, 1).getValues();
  for (var i = 0; i < n; i++) {
    if (records[i][0] !== '' && results[i][0] === '') raw.getRange(i + 2, RAW_RESULT).setValue(handle_(records[i][0]));
  }
}

function handle_(recordText) {
  try {
    var data = JSON.parse(String(recordText));
    if (data && data.app === APP && data.kind === 'signal') {
      return (data.what === 'cells' ? 'Cells piece ' : 'Signal piece ') + Number(data.part) + ' of ' + Number(data.parts) + ' for ' + String(data.scan_id).slice(0, 40);
    }
    return addScan_(data);
  } catch (err) {
    return 'Not added: ' + String(err && err.message ? err.message : err).slice(0, 150);
  }
}

// Text typed by a person is stored as plain text: a leading apostrophe tells the sheet not to read
// it as a formula, a number or a date. The apostrophe itself is not part of the value.
function text_(v, limit) {
  if (v == null) return '';
  var s = String(v).replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit || 200);
  return s ? "'" + s : '';
}

function number_(v) {
  if (v === '' || v == null) return '';
  var n = Number(v);
  return isFinite(n) && Math.abs(n) < 1e15 ? n : '';
}

// Sheets counts days from 1899-12-30. Dates and times are written as those numbers, so they do not
// depend on the time zone or language set for the file.
function dateSerial_(ymd) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 + 25569 : '';
}
function timeFraction_(hms) {
  var m = /^(\d{2}):(\d{2}):(\d{2})$/.exec(String(hms || ''));
  return m ? (+m[1] * 3600 + +m[2] * 60 + +m[3]) / 86400 : '';
}
function nowSerial_() {
  var p = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd HH:mm:ss').split(' ');
  return dateSerial_(p[0]) + timeFraction_(p[1]);
}

// Checks one record and adds it to "Scans". Returns the words written next to the record in "Raw data".
function addScan_(data) {
  if (!data || data.app !== APP || !data.values) throw new Error('not a scan record');
  var v = data.values, id = String(v.scan_id || '');
  if (!/^TFS-\d{8}-\d{6}-[A-Z0-9]{4}$/.test(id)) throw new Error('Scan ID missing or not in the usual form');

  var cols = columns_(), stamp = nowSerial_();
  var row = cols.map(function (c) {
    if (c.key === 'saved_at') return stamp;
    var x = v[c.key];
    if (c.kind === 'text') return text_(x);
    if (c.kind === 'date') return dateSerial_(x);
    if (c.kind === 'time') return timeFraction_(x);
    return number_(x);
  });
  var formats = cols.map(function (c) { return FORMATS[c.kind] || 'General'; });

  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var scans = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SCANS);
    if (!scans) throw new Error('the Scans tab is missing; run setup');

    // the phone sends a scan again if it is not sure the first try went through; the same scan is never written twice
    if (scans.getLastRow() > 1 &&
        scans.getRange(2, 1, scans.getLastRow() - 1, 1).createTextFinder(id).matchEntireCell(true).findNext()) {
      return 'Already in Scans';
    }

    var props = PropertiesService.getScriptProperties();
    var dayKey = 'rows_' + Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyyMMdd');
    var today = Number(props.getProperty(dayKey) || 0);
    if (today >= MAX_ROWS_A_DAY) throw new Error('more than ' + MAX_ROWS_A_DAY + ' scans today; run processPending tomorrow');

    var r = scans.getLastRow() + 1;
    if (r > scans.getMaxRows()) scans.insertRowsAfter(scans.getMaxRows(), 500);
    scans.getRange(r, 1, 1, row.length).setNumberFormats([formats]).setValues([row]);
    props.setProperty(dayKey, String(today + 1));
    SpreadsheetApp.flush();
    return 'Scans row ' + r;
  } finally {
    lock.releaseLock();
  }
}

// Switches on the automatic step: from then on, every scan the form delivers is added to "Scans".
function installTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'onScanReceived') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('onScanReceived').forSpreadsheet(SpreadsheetApp.getActiveSpreadsheet()).onFormSubmit().create();
}

// ------------------------------------------------------------------ setting up the tabs

function tab_(ss, name) { return ss.getSheetByName(name) || ss.insertSheet(name, ss.getSheets().length); }

// the tab the form writes into: the one tab of this file that is linked to a form
function rawTab_(ss) {
  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) if (sheets[i].getFormUrl()) return sheets[i];
  return null;
}

var RAW_HEADERS = ['Timestamp', 'record', 'details', 'signal1', 'signal2', 'Result'];
var RAW_NOTES = [
  'When the form received the delivery. One scan arrives as several deliveries: the scan record first, then the colour signal in pieces.',
  'What the delivery is, as JSON. For a scan record (kind "scan"): every value of the Scans row, by key. ' +
    'For a piece of signal (kind "signal"): the Scan ID it belongs to, its number (part) and how many pieces there are (parts). ' +
    'Pieces marked "what":"cells" hold the colour of every cell (sent only when the link has &diag) and are numbered on their own.',
  'Scan record only. What the pulse reading code reported for this scan, as JSON: quality numbers, heart-rate track and beat times.',
  'Signal deliveries only. One piece of the colour signal. Join the pieces of one Scan ID in order of their number to get the whole signal. ' +
    'It starts with "v2;frames=N;step=K;" and then holds, for every frame, 32 bytes written as URL-safe base64: ' +
    'time since the previous frame in tenths of a millisecond (2 bytes), then red, green, blue of skin set 1, skin set 2, skin set 3 and the background ' +
    '(each value times 256, 2 bytes each), then face x, face y and face width in pixels times 16 (2 bytes each). ' +
    '("v1", page version 1: forehead, cheek 1, cheek 2 in place of the three sets.) ' +
    'A cells signal starts with "c1;cells=36;frames=N;" and holds, for every frame, red, green, blue of each of the 36 cells ' +
    '(each value times 256, 2 bytes each) and then 5 bytes with one bit per cell (1 = the cell was fully inside the picture).',
  'Not used.',
  'Written by the script: the Scans row the record went to, which piece of signal this is, or why a record was not added.'
];

function grow_(sheet, columns) {
  if (sheet.getMaxColumns() < columns) sheet.insertColumnsAfter(sheet.getMaxColumns(), columns - sheet.getMaxColumns());
}

function headerStyle_(range) {
  range.setFontWeight('bold').setFontColor('#FFFFFF').setBackground(NAVY).setVerticalAlignment('middle').setWrap(true);
}

function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var cols = columns_(), n = cols.length;

  // ---- Scans
  var scans = tab_(ss, SCANS);
  grow_(scans, n);
  var head = scans.getRange(1, 1, 1, n);
  head.setValues([cols.map(function (c) { return c.header; })]);
  head.setNotes([cols.map(function (c) { return c.note; })]);
  headerStyle_(head);
  // neighbouring sections get two shades, so the blocks can be told apart
  var shade = {}, k = 0;
  SECTIONS.forEach(function (sec) { shade[sec[0]] = k++ % 2 ? MID : NAVY; });
  head.setBackgrounds([cols.map(function (c) { return shade[c.section]; })]);
  scans.setRowHeight(1, 44);
  scans.setFrozenRows(1);
  scans.setFrozenColumns(1);
  var rows = Math.max(1, scans.getMaxRows() - 1);
  cols.forEach(function (c, i) {
    if (FORMATS[c.kind]) scans.getRange(2, i + 1, rows, 1).setNumberFormat(FORMATS[c.kind]);
    scans.setColumnWidth(i + 1, c.key === 'scan_id' ? 190 : c.key === 'email' || c.key === 'device' || c.key === 'camera_label' ? 200
      : c.key === 'name' || c.key === 'reason' || c.key === 'saved_at' ? 160 : 120);
  });

  // ---- Raw data (the form's own tab)
  var old = ss.getSheetByName('Signals');            // tab made by an earlier version of this script
  if (old && !old.getFormUrl() && old.getLastRow() <= 1) ss.deleteSheet(old);
  var raw = rawTab_(ss);
  if (raw) {
    if (raw.getName() !== RAW) raw.setName(RAW);
    grow_(raw, RAW_RESULT);
    raw.getRange(1, RAW_RESULT).setValue('Result');
    raw.getRange(1, 1, 1, RAW_RESULT).setNotes([RAW_NOTES]);
    raw.setFrozenRows(1);
    raw.setColumnWidth(1, 160); raw.setColumnWidths(2, 4, 240); raw.setColumnWidth(RAW_RESULT, 220);
    raw.getRange(1, 2, raw.getMaxRows(), 4).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
  }

  // ---- Column guide
  var guide = tab_(ss, GUIDE);
  grow_(guide, 4);
  guide.getRange(1, 1, guide.getMaxRows(), 4).clearContent();
  var gh = guide.getRange(1, 1, 1, 4);
  gh.setValues([['Column', 'Header', 'Group', 'What it holds']]);
  headerStyle_(gh);
  var lines = cols.map(function (c, i) { return [letter_(i + 1), c.header, c.section, c.note]; });
  lines.push(['', '', '', '']);
  RAW_NOTES.forEach(function (note, i) { lines.push([letter_(i + 1), RAW_HEADERS[i], 'Raw data tab', note]); });
  if (guide.getMaxRows() < lines.length + 1) guide.insertRowsAfter(guide.getMaxRows(), lines.length + 1 - guide.getMaxRows());
  guide.getRange(2, 1, lines.length, 4).setValues(lines).setVerticalAlignment('top').setWrap(true);
  guide.setFrozenRows(1);
  guide.setColumnWidth(1, 70); guide.setColumnWidth(2, 240); guide.setColumnWidth(3, 250); guide.setColumnWidth(4, 620);

  // ---- Accuracy check
  check_(ss, cols);

  // tab order: Scans, Accuracy check, Column guide, Raw data
  [SCANS, CHECK, GUIDE, RAW].forEach(function (name, i) {
    var tab = ss.getSheetByName(name);
    if (tab) { ss.setActiveSheet(tab); ss.moveActiveSheet(i + 1); }
  });
  ss.setActiveSheet(scans);
}

/*
 * Accuracy check: every number is a sheet formula over the Scans tab, so it follows new scans.
 * The two limits (shaded) can be changed in the sheet.
 */
function check_(ss, cols) {
  var at = {};
  cols.forEach(function (c, i) { at[c.key] = letter_(i + 1); });
  function col(key) { return SCANS + '!' + at[key] + '$2:' + at[key]; }
  var gap = col('pulse_gap'), grade = col('grade'), status = col('status');
  var absGap = 'ARRAYFORMULA(ABS(FILTER(' + gap + ',ISNUMBER(' + gap + '))))';

  var sheet = tab_(ss, CHECK);
  grow_(sheet, 4);
  if (sheet.getMaxRows() < 55) sheet.insertRowsAfter(sheet.getMaxRows(), 55 - sheet.getMaxRows());
  sheet.getRange(1, 1, sheet.getMaxRows(), 4).clearContent().clearFormat();

  var rows = [
    ['Accuracy check', '', '', ''],                                                                      // 1
    ['Worked out from the Scans tab. The two shaded limits can be changed.', '', '', ''],                // 2
    ['', '', '', ''],                                                                                    // 3
    ['Scan attempts', '', '', ''],                                                                       // 4
    ['All scan attempts', '=COUNTA(' + col('scan_id') + ')', '', ''],                                    // 5
    ['Gave a reading', '=COUNTIF(' + status + ',"Reading given")', '', ''],                              // 6
    ['Share that gave a reading', '=IF(B5=0,"",B6/B5)', '', ''],                                         // 7
    ['Readings at High signal quality', '=COUNTIFS(' + status + ',"Reading given",' + grade + ',"High")', '', ''],      // 8
    ['Readings at Medium signal quality', '=COUNTIFS(' + status + ',"Reading given",' + grade + ',"Medium")', '', ''],  // 9
    ['People scanned (different mobile numbers)', '=COUNTUNIQUE(' + col('mobile') + ')', '', ''],        // 10
    ['', '', '', ''],                                                                                    // 11
    ['Why there was no reading', 'Scans', '', '']                                                        // 12
  ];
  REASONS.forEach(function (reason, i) {                                                                 // 13 to 19
    rows.push([reason, '=COUNTIF(' + col('reason') + ',$A' + (13 + i) + ')', '', '']);
  });
  rows.push(['', '', '', '']);                                                                           // 20
  rows.push(['Scan heart rate against a pulse device', '', '', '']);                                     // 21
  rows.push(['Uses the scans where a device pulse was typed in. Gap = scan heart rate minus device pulse.', '', '', '']);  // 22
  rows.push(['Scans compared', '=COUNT(' + gap + ')', '', '']);                                          // 23
  rows.push(['Average gap, ignoring direction (bpm)', '=IF(B23=0,"",AVERAGE(' + absGap + '))', '', '']); // 24
  rows.push(['Average gap, with direction (bpm)', '=IF(B23=0,"",AVERAGE(' + gap + '))', '', '']);        // 25
  rows.push(['Largest gap (bpm)', '=IF(B23=0,"",MAX(' + absGap + '))', '', '']);                         // 26
  rows.push(['Close match limit (bpm)', 3, '', '']);                                                     // 27
  rows.push(['Share within the close match limit', '=IF(B23=0,"",COUNTIFS(' + gap + ',">="&-B27,' + gap + ',"<="&B27)/B23)', '', '']);  // 28
  rows.push(['Wider match limit (bpm)', 5, '', '']);                                                     // 29
  rows.push(['Share within the wider match limit', '=IF(B23=0,"",COUNTIFS(' + gap + ',">="&-B29,' + gap + ',"<="&B29)/B23)', '', '']);  // 30
  rows.push(['', '', '', '']);                                                                           // 31
  rows.push(['By signal quality', 'Scans compared', 'Average gap, ignoring direction (bpm)', 'Share within the close match limit']);    // 32
  ['High', 'Medium'].forEach(function (g, i) {                                                           // 33, 34
    var r = 33 + i;
    rows.push([g,
      '=COUNTIFS(' + grade + ',$A' + r + ',' + gap + ',"<>")',
      '=IF(B' + r + '=0,"",AVERAGE(ARRAYFORMULA(ABS(FILTER(' + gap + ',' + grade + '=$A' + r + ',ISNUMBER(' + gap + '))))))',
      '=IF(B' + r + '=0,"",COUNTIFS(' + grade + ',$A' + r + ',' + gap + ',">="&-$B$27,' + gap + ',"<="&$B$27)/B' + r + ')']);
  });
  // formula estimates against device readings (rows 36 to 50)
  var sysE = col('bp_sys_est'), sysC = col('bp_sys'), diaE = col('bp_dia_est'), diaC = col('bp_dia'), o2E = col('spo2_est'), o2C = col('spo2');
  function both(a, b) { return 'SUMPRODUCT(ISNUMBER(' + a + ')*ISNUMBER(' + b + '))'; }
  function gapOf(a, b) { return 'ARRAYFORMULA(ABS(FILTER(' + a + '-' + b + ',ISNUMBER(' + a + '),ISNUMBER(' + b + '))))'; }
  rows.push(['', '', '', '']);                                                                           // 35
  rows.push(['Formula estimates against device readings', '', '', '']);                                  // 36
  rows.push(['Uses the scans where a cuff or oximeter reading was typed in. The estimates are worked out by formula, not measured.', '', '', '']);  // 37
  rows.push(['Scans with a cuff reading and a blood pressure estimate', '=' + both(sysE, sysC), '', '']); // 38
  rows.push(['Systolic: average gap between estimate and cuff (mmHg)', '=IF(B38=0,"",AVERAGE(' + gapOf(sysE, sysC) + '))', '', '']);   // 39
  rows.push(['Systolic: largest gap (mmHg)', '=IF(B38=0,"",MAX(' + gapOf(sysE, sysC) + '))', '', '']);   // 40
  rows.push(['Diastolic: average gap between estimate and cuff (mmHg)', '=IF(B38=0,"",AVERAGE(' + gapOf(diaE, diaC) + '))', '', '']);  // 41
  rows.push(['Blood pressure match limit (mmHg)', 10, '', '']);                                          // 42
  rows.push(['Share of systolic estimates within the limit', '=IF(B38=0,"",SUMPRODUCT(ISNUMBER(' + sysE + ')*ISNUMBER(' + sysC + ')*(ABS(' + sysE + '-' + sysC + ')<=B42))/B38)', '', '']);   // 43
  rows.push(['Cuff readings of 140 or above (systolic) that also have an estimate', '=SUMPRODUCT(ISNUMBER(' + sysE + ')*ISNUMBER(' + sysC + ')*(' + sysC + '>=140))', '', '']);            // 44
  rows.push(['Of those, estimates that were also 140 or above', '=SUMPRODUCT(ISNUMBER(' + sysE + ')*ISNUMBER(' + sysC + ')*(' + sysC + '>=140)*(' + sysE + '>=140))', '', '']);              // 45
  rows.push(['Scans with an oximeter reading and an oxygen estimate', '=' + both(o2E, o2C), '', '']);    // 46
  rows.push(['Oxygen: average gap between estimate and oximeter (%)', '=IF(B46=0,"",AVERAGE(' + gapOf(o2E, o2C) + '))', '', '']);     // 47
  rows.push(['Oximeter readings below 95 that also have an estimate', '=SUMPRODUCT(ISNUMBER(' + o2E + ')*ISNUMBER(' + o2C + ')*(' + o2C + '<95))', '', '']);                               // 48
  rows.push(['Of those, estimates that were also below 95', '=SUMPRODUCT(ISNUMBER(' + o2E + ')*ISNUMBER(' + o2C + ')*(' + o2C + '<95)*(' + o2E + '<95))', '', '']);                          // 49
  sheet.getRange(1, 1, rows.length, 4).setValues(rows);

  sheet.getRange('A1').setFontSize(14).setFontWeight('bold').setFontColor(NAVY);
  sheet.getRange('A2').setFontColor('#6A6F8A');
  sheet.getRange('A22').setFontColor('#6A6F8A'); sheet.getRange('A37').setFontColor('#6A6F8A');
  ['A4:D4', 'A12:D12', 'A21:D21', 'A32:D32', 'A36:D36'].forEach(function (a) { headerStyle_(sheet.getRange(a)); });
  sheet.getRange('B5:B49').setHorizontalAlignment('right');
  sheet.getRange('B39:B41').setNumberFormat('0.0'); sheet.getRange('B47').setNumberFormat('0.0'); sheet.getRange('B43').setNumberFormat('0%');
  sheet.getRange('B42').setBackground(INPUT).setNote('Limit chosen for this check: an estimate within 10 mmHg of the cuff counts as a match. Change it if another limit is wanted.');
  sheet.getRange('A45').setNote('Shows whether the formula can pick out high blood pressure. The formula stays between about 93 and 121 for everybody, so this is expected to be 0.');
  sheet.getRange('B7').setNumberFormat('0%'); sheet.getRange('B28').setNumberFormat('0%'); sheet.getRange('B30').setNumberFormat('0%');
  sheet.getRange('D33:D34').setNumberFormat('0%');
  sheet.getRange('B24:B26').setNumberFormat('0.0'); sheet.getRange('C33:C34').setNumberFormat('0.0');
  sheet.getRange('B27').setBackground(INPUT).setNote('Limit chosen for this check: a scan within 3 bpm of the device counts as a close match. Change it if another limit is wanted.');
  sheet.getRange('B29').setBackground(INPUT).setNote('Source: ANSI/AAMI EC13 allows heart rate meters an error of 5 bpm or 10 percent, whichever is larger.');
  sheet.getRange('B25').setNote('Above zero means the scan reads higher than the device. Below zero means it reads lower.');
  sheet.setColumnWidth(1, 420); sheet.setColumnWidth(2, 150); sheet.setColumnWidth(3, 280); sheet.setColumnWidth(4, 260);
}
