/**
 * Twin face scan: saving scans to this Google Sheet
 *
 * This script belongs to the Google Sheet "Twin Face Scan". The scan page sends every scan here
 * the moment it finishes. The script checks what arrived and adds one row to the "Scans" tab.
 * The video never leaves the phone; only the readings and the colour signal are sent.
 *
 * Tabs
 *   Scans           one row per scan attempt, with or without a reading. Columns are listed in SECTIONS below.
 *   Accuracy check  counts, and the comparison of scan heart rate with a pulse device, worked out by
 *                   sheet formulas from "Scans".
 *   Column guide    what every column of "Scans" holds and how it is worked out (written from SECTIONS).
 *   Signals         the colour signal of each scan, so any reading can be worked out again later.
 *
 * To set up or repair the tabs: pick "setup" in the function list above the code and press Run.
 * It only writes headers, formats and formulas. It never deletes scan rows.
 *
 * To add a column: add a line at the END of the last section, run setup, and send a value with the
 * same key from the page (saveToSheet in js/app.js).
 *
 * After changing this file: Deploy > Manage deployments > edit > Version "New version" > Deploy.
 * The web address of the script stays the same.
 *
 * @OnlyCurrentDoc
 */

var APP = 'twin-face-scan';
var SCANS = 'Scans', CHECK = 'Accuracy check', GUIDE = 'Column guide', SIGNALS = 'Signals';
var MAX_ROWS_A_DAY = 3000;          // stops the sheet being flooded if the web address is misused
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
    ['grade', 'Signal quality', 'text', 'High, Medium or Low. Readings are given at High and Medium. Low gives no reading.'],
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
    ['heart_rate', 'Heart rate (bpm)', 'int', 'Beats a minute over the whole scan, read from the colour of the forehead and cheeks.'],
    ['heart_rate_start', 'Heart rate, first 10 s (bpm)', 'int', 'Heart rate at the start of the scan. Shows whether the rate drifted during the scan.'],
    ['heart_rate_end', 'Heart rate, last 10 s (bpm)', 'int', 'Heart rate at the end of the scan.'],
    ['breathing_rate', 'Breathing rate (breaths/min)', 'int', 'Filled only when at least two of the three breathing signs agree.'],
    ['sdnn', 'SDNN (ms)', 'num1', 'Spread of the times between heartbeats. Filled only when beat timing is steady enough.'],
    ['rmssd', 'RMSSD (ms)', 'num1', 'Typical change from one heartbeat gap to the next. Filled only when beat timing is steady enough.'],
    ['pnn50', 'pNN50 (%)', 'num1', 'Share of neighbouring heartbeat gaps that differ by more than 50 ms.'],
    ['stress_index', 'Stress index', 'int', 'Baevsky stress index from the heartbeat gaps. Below 50 low, 50 to 150 normal, 150 to 500 elevated, above 500 high.'],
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
    ['light_check', 'Light check', 'text', 'What the light looked like for most of the scan: ok, dark, backlit or bright.'],
    ['face_brightness', 'Face brightness (0-255)', 'int', 'Average brightness of the skin areas.'],
    ['background_brightness', 'Background brightness (0-255)', 'int', 'Average brightness of the top corners of the picture.'],
    ['skin_tone_group', 'Skin tone group (camera estimate)', 'text', 'From the average skin colour seen by the camera. Light and exposure shift it, so use it for groups only.'],
    ['movement_pct', 'Scan with movement (%)', 'int', 'Share of the scan set aside because the head moved.'],
    ['usable_pct', 'Scan usable (%)', 'int', 'Share of the scan that was used for the readings.'],
    ['strength_db', 'Pulse strength (dB)', 'num1', 'How far the pulse stands above the noise. 6.5 or more is needed for High quality.'],
    ['margin', 'Margin over next-best rate', 'num2', 'How clearly the chosen heart rate beats the next candidate. Higher is safer.'],
    ['readings_agree', 'Readings agreeing (of 3)', 'int', 'How many of the three ways of reading the pulse give the same rate.'],
    ['areas_agree', 'Skin areas agreeing', 'int', 'How many of the skin areas (forehead, two cheeks) give the same rate.'],
    ['beat_gap_bpm', 'Counted beats vs followed rate (bpm)', 'num1', 'Rate from counting single beats minus the followed rate. Near zero when the beats are clean.'],
    ['beat_timing_error_ms', 'Beat timing error (ms)', 'num1', 'How far the forehead and the cheeks disagree on when each beat happens. Small values mean the variation readings can be trusted.'],
    ['start_epoch_ms', 'Scan start (epoch ms)', 'int', 'Scan start as milliseconds since 1970-01-01 UTC, for joining with device files.'],
    ['engine', 'Engine version', 'text', 'Version of the pulse reading code.'],
    ['page', 'Page version', 'text', 'Version of the scan page.']
  ]],
  ['Added by this script', [
    ['saved_at', 'Saved at (IST)', 'stamp', 'When the row reached the sheet, India time.']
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

function doGet() {
  return reply_({ ok: true, service: 'Twin face scan' });
}

function doPost(e) {
  var out;
  try {
    out = save_(JSON.parse(e.postData.contents));
  } catch (err) {
    out = { ok: false, error: String(err && err.message ? err.message : err).slice(0, 200) };
  }
  return reply_(out);
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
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

function save_(data) {
  if (!data || data.app !== APP || !data.values) throw new Error('not_a_scan');
  var v = data.values, id = String(v.scan_id || '');
  if (!/^TFS-\d{8}-\d{6}-[A-Z0-9]{4}$/.test(id)) throw new Error('bad_scan_id');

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
  var signal = data.signal || [];

  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var scans = ss.getSheetByName(SCANS);
    if (!scans) throw new Error('scans_tab_missing');

    // the phone sends a scan again if it did not hear back; the same scan is never written twice
    if (scans.getLastRow() > 1 &&
        scans.getRange(2, 1, scans.getLastRow() - 1, 1).createTextFinder(id).matchEntireCell(true).findNext()) {
      return { ok: true, saved: false, duplicate: true };
    }

    var props = PropertiesService.getScriptProperties();
    var dayKey = 'rows_' + Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyyMMdd');
    var today = Number(props.getProperty(dayKey) || 0);
    if (today >= MAX_ROWS_A_DAY) throw new Error('daily_limit');

    var r = scans.getLastRow() + 1;
    if (r > scans.getMaxRows()) scans.insertRowsAfter(scans.getMaxRows(), 500);
    scans.getRange(r, 1, 1, row.length).setNumberFormats([formats]).setValues([row]);

    var sig = ss.getSheetByName(SIGNALS);
    if (sig) {
      var sr = sig.getLastRow() + 1;
      if (sr > sig.getMaxRows()) sig.insertRowsAfter(sig.getMaxRows(), 500);
      sig.getRange(sr, 1, 1, 5).setNumberFormats([['General', FORMATS.stamp, 'General', 'General', 'General']])
        .setValues([[text_(id), stamp, text_(signal[0], 49000), text_(signal[1], 49000), text_(data.details, 49000)]]);
    }
    props.setProperty(dayKey, String(today + 1));
    SpreadsheetApp.flush();
    return { ok: true, saved: true, row: r };
  } finally {
    lock.releaseLock();
  }
}

// ------------------------------------------------------------------ setting up the tabs

function tab_(ss, name) { return ss.getSheetByName(name) || ss.insertSheet(name, ss.getSheets().length); }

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

  // ---- Signals
  var sig = tab_(ss, SIGNALS);
  grow_(sig, 5);
  var sh = sig.getRange(1, 1, 1, 5);
  sh.setValues([['Scan ID', 'Saved at (IST)', 'Signal, part 1', 'Signal, part 2', 'Reading details']]);
  sh.setNotes([['Same Scan ID as in the Scans tab.', 'When the row reached the sheet, India time.',
    'Colour signal of the scan, packed. Starts with "v1;frames=N;step=K;" and then, for every frame, 32 bytes written as URL-safe base64: ' +
    'time since the previous frame in tenths of a millisecond (2 bytes), then red, green, blue of the forehead, cheek 1, cheek 2 and the background ' +
    '(each value times 256, 2 bytes each), then face x, face y and face width in pixels times 16 (2 bytes each).',
    'Continues part 1 when the signal is longer than one cell can hold.',
    'Everything the pulse reading code reported for this scan, as JSON: quality numbers, heart-rate track and beat times.']]);
  headerStyle_(sh);
  sig.setFrozenRows(1);
  sig.setColumnWidth(1, 190); sig.setColumnWidth(2, 160); sig.setColumnWidths(3, 3, 260);
  sig.getRange(2, 1, Math.max(1, sig.getMaxRows() - 1), 5).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
  sig.getRange(2, 2, Math.max(1, sig.getMaxRows() - 1), 1).setNumberFormat(FORMATS.stamp);

  // ---- Column guide
  var guide = tab_(ss, GUIDE);
  grow_(guide, 4);
  guide.getRange(1, 1, guide.getMaxRows(), 4).clearContent();
  var gh = guide.getRange(1, 1, 1, 4);
  gh.setValues([['Column', 'Header in Scans', 'Group', 'What it holds']]);
  headerStyle_(gh);
  if (guide.getMaxRows() < n + 1) guide.insertRowsAfter(guide.getMaxRows(), n + 1 - guide.getMaxRows());
  guide.getRange(2, 1, n, 4).setValues(cols.map(function (c, i) { return [letter_(i + 1), c.header, c.section, c.note]; }))
    .setVerticalAlignment('top').setWrap(true);
  guide.setFrozenRows(1);
  guide.setColumnWidth(1, 70); guide.setColumnWidth(2, 240); guide.setColumnWidth(3, 250); guide.setColumnWidth(4, 620);

  // ---- Accuracy check
  check_(ss, cols);

  // tab order: Scans, Accuracy check, Column guide, Signals
  [SCANS, CHECK, GUIDE, SIGNALS].forEach(function (name, i) {
    ss.setActiveSheet(ss.getSheetByName(name));
    ss.moveActiveSheet(i + 1);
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
  if (sheet.getMaxRows() < 40) sheet.insertRowsAfter(sheet.getMaxRows(), 40 - sheet.getMaxRows());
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
  sheet.getRange(1, 1, rows.length, 4).setValues(rows);

  sheet.getRange('A1').setFontSize(14).setFontWeight('bold').setFontColor(NAVY);
  sheet.getRange('A2').setFontColor('#6A6F8A');
  sheet.getRange('A22').setFontColor('#6A6F8A');
  ['A4:D4', 'A12:D12', 'A21:D21', 'A32:D32'].forEach(function (a) { headerStyle_(sheet.getRange(a)); });
  sheet.getRange('B5:B34').setHorizontalAlignment('right');
  sheet.getRange('B7').setNumberFormat('0%'); sheet.getRange('B28').setNumberFormat('0%'); sheet.getRange('B30').setNumberFormat('0%');
  sheet.getRange('D33:D34').setNumberFormat('0%');
  sheet.getRange('B24:B26').setNumberFormat('0.0'); sheet.getRange('C33:C34').setNumberFormat('0.0');
  sheet.getRange('B27').setBackground(INPUT).setNote('Limit chosen for this check: a scan within 3 bpm of the device counts as a close match. Change it if another limit is wanted.');
  sheet.getRange('B29').setBackground(INPUT).setNote('Source: ANSI/AAMI EC13 allows heart rate meters an error of 5 bpm or 10 percent, whichever is larger.');
  sheet.getRange('B25').setNote('Above zero means the scan reads higher than the device. Below zero means it reads lower.');
  sheet.setColumnWidth(1, 420); sheet.setColumnWidth(2, 150); sheet.setColumnWidth(3, 280); sheet.setColumnWidth(4, 260);
}
