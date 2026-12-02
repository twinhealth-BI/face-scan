/*
 * Runs the pulse engine on the synthetic scans (colour signals already taken from each video)
 * and compares every output with the known truth in scans.csv.
 *
 * Usage: node run_engine.js <traces folder> <scans.csv> [--limit N] [--out results.csv] [--ids SYN-0001,SYN-0002] [--verbose]
 */
const fs = require('fs');
const path = require('path');
const engine = require('../js/engine.js');

const args = process.argv.slice(2);
const tracesDir = args[0], truthCsv = args[1];
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const limit = parseInt(opt('--limit', '0'), 10);
const outCsv = opt('--out', '');
const onlyIds = opt('--ids', '');
const verbose = args.includes('--verbose');

function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  const head = rows.shift();
  return rows.filter(r => r.length === head.length).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

const truth = Object.fromEntries(parseCsv(fs.readFileSync(truthCsv, 'utf8')).map(r => [r.person_id, r]));
let files = fs.readdirSync(tracesDir).filter(f => f.endsWith('.json')).sort();
if (onlyIds) { const want = new Set(onlyIds.split(',')); files = files.filter(f => want.has(f.replace('.json', ''))); }
if (limit) files = files.slice(0, limit);

const results = [];
const t0 = Date.now();
for (const f of files) {
  const tr = JSON.parse(fs.readFileSync(path.join(tracesDir, f), 'utf8'));
  const tru = truth[tr.id];
  if (!tru) continue;
  const scan = { t: tr.t, rois: { fh: tr.fh, cl: tr.cl, cr: tr.cr }, bg: tr.bg, pos: tr.box };
  let r;
  try { r = engine.analyze(scan); } catch (e) { r = { ok: false, reason: 'error: ' + e.message }; }
  const num = v => (v === '' || v == null ? NaN : parseFloat(v));
  const row = {
    id: tr.id, ok: r.ok ? 1 : 0, reason: r.reason || '', grade: r.grade || '',
    hr: r.ok ? r.heart_rate : NaN, hr_unconfirmed: r.hr_unconfirmed || NaN, hr_true: num(tru.heart_rate_true_bpm),
    hr_start: r.heart_rate_start, hr_start_true: num(tru.heart_rate_first_10s_bpm), hr_end: r.heart_rate_end, hr_end_true: num(tru.heart_rate_last_10s_bpm),
    margin: r.quality ? r.quality.margin : NaN, strength_db: r.quality ? r.quality.strength_db : NaN,
    readings_agree: r.quality ? r.quality.readings_agree : NaN, areas_agree: r.quality ? r.quality.areas_agree : NaN,
    beat_gap: r.quality && r.quality.beat_gap_bpm != null ? r.quality.beat_gap_bpm : NaN, clean_share: r.beats_clean_share,
    hr_source: r.hr_source || '',
    sdnn: r.hrv ? r.hrv.sdnn_ms : NaN, sdnn_true: num(tru.sdnn_ref_ms), rmssd: r.hrv ? r.hrv.rmssd_ms : NaN, rmssd_true: num(tru.rmssd_ref_ms),
    pnn50: r.hrv ? r.hrv.pnn50_pct : NaN, pnn50_true: num(tru.pnn50_ref_pct),
    stress: r.hrv ? r.hrv.stress_index : NaN, stress_true: num(tru.stress_index_ref), stress_level: r.hrv ? r.hrv.stress_level : '', stress_level_true: tru.stress_level,
    rr: r.breathing && r.breathing.ok ? r.breathing.rate : NaN, rr_any: r.breathing ? (r.breathing.ok ? r.breathing.rate : (r.breathing.unconfirmed != null ? r.breathing.unconfirmed : NaN)) : NaN, rr_true: num(tru.respiratory_rate_true),
    state: tru.scan_state, quality: tru.scan_quality, tone: tru.skin_tone_fitzpatrick, light: tru.lighting_type, fps: tru.container_fps,
    flicker: tru.flicker_present, movement: tru.movement, device: tru.device_model,
    measured_fps: r.timing ? r.timing.measured_fps : NaN, usable: r.usable_share, bg_rhythm: r.background_rhythm
  };
  results.push(row);
  if (verbose) console.log(tr.id, r.ok ? 'OK ' : 'NO ', (r.reason || '').padEnd(16), 'hr', String(r.ok ? row.hr : row.hr_unconfirmed).padStart(6), 'true', row.hr_true, 'grade', row.grade, 'margin', row.margin, 'db', row.strength_db, 'agree', row.readings_agree, row.areas_agree, 'gap', row.beat_gap, tru.scan_state, tru.scan_quality, 'tone', tru.skin_tone_fitzpatrick, tru.lighting_type, 'rr', row.rr_any, row.rr_true, 'rmssd', row.rmssd, row.rmssd_true);
}
const secs = (Date.now() - t0) / 1000;

function line(label, rs) {
  const rep = rs.filter(r => r.ok);
  const err = rep.map(r => Math.abs(r.hr - r.hr_true));
  const within = lim => (err.length ? (100 * err.filter(e => e <= lim).length / err.length) : NaN);
  const mae = err.length ? err.reduce((a, b) => a + b, 0) / err.length : NaN;
  const worst = err.length ? Math.max(...err) : NaN;
  console.log('  ' + label.padEnd(34) + String(rs.length).padStart(6) + (100 * rep.length / Math.max(rs.length, 1)).toFixed(0).padStart(9) + '%' +
    mae.toFixed(2).padStart(9) + within(2).toFixed(0).padStart(8) + '%' + within(3).toFixed(0).padStart(7) + '%' + within(5).toFixed(0).padStart(7) + '%' + worst.toFixed(1).padStart(9));
}
function group(title, key) {
  console.log('  ' + title);
  const keys = [...new Set(results.map(r => r[key]))].sort();
  for (const k of keys) line('  ' + k, results.filter(r => r[key] === k));
}

console.log(`\nEngine ${engine.version}: ${results.length} scans in ${secs.toFixed(1)} s (${(1000 * secs / Math.max(results.length, 1)).toFixed(0)} ms a scan)`);
console.log('\nHeart rate: share of scans given a reading, and error of the readings given (bpm)');
console.log('  ' + ''.padEnd(34) + 'scans'.padStart(6) + 'reading'.padStart(10) + 'avg err'.padStart(9) + '<=2'.padStart(9) + '<=3'.padStart(8) + '<=5'.padStart(8) + 'worst'.padStart(9));
line('All scans', results);
group('Scan state', 'state');
group('Scan quality label', 'quality');
group('Skin tone', 'tone');
group('Lighting', 'light');
group('Frame rate in file', 'fps');
group('Flicker', 'flicker');
group('Movement', 'movement');
group('Engine grade', 'grade');

// what the engine would have said for the scans it withheld
const held = results.filter(r => !r.ok && isFinite(r.hr_unconfirmed));
if (held.length) {
  const e = held.map(r => Math.abs(r.hr_unconfirmed - r.hr_true));
  console.log(`\nWithheld scans: ${results.filter(r => !r.ok).length}; of the ${held.length} with an unconfirmed value, ${e.filter(x => x <= 5).length} were within 5 bpm (so ${e.filter(x => x > 5).length} wrong readings were correctly held back)`);
  const reasons = {};
  results.filter(r => !r.ok).forEach(r => { reasons[r.reason] = (reasons[r.reason] || 0) + 1; });
  console.log('  reasons: ' + JSON.stringify(reasons));
}

function pairStats(label, a, b, unit) {
  const rs = results.filter(r => isFinite(r[a]) && isFinite(r[b]));
  if (!rs.length) { console.log(`  ${label}: none`); return; }
  const d = rs.map(r => r[a] - r[b]);
  const mae = d.reduce((s, v) => s + Math.abs(v), 0) / d.length, bias = d.reduce((s, v) => s + v, 0) / d.length;
  const mx = rs.reduce((s, r) => s + r[a], 0) / rs.length, my = rs.reduce((s, r) => s + r[b], 0) / rs.length;
  let sxy = 0, sxx = 0, syy = 0;
  rs.forEach(r => { sxy += (r[a] - mx) * (r[b] - my); sxx += (r[a] - mx) ** 2; syy += (r[b] - my) ** 2; });
  console.log(`  ${label.padEnd(26)} scans ${String(rs.length).padStart(4)}   avg error ${mae.toFixed(1)} ${unit}   bias ${bias >= 0 ? '+' : ''}${bias.toFixed(1)}   correlation ${(sxy / Math.sqrt(sxx * syy)).toFixed(2)}`);
}
console.log('\nOther readings (only where the engine reported them)');
pairStats('Heart rate, start of scan', 'hr_start', 'hr_start_true', 'bpm');
pairStats('Heart rate, end of scan', 'hr_end', 'hr_end_true', 'bpm');
pairStats('SDNN', 'sdnn', 'sdnn_true', 'ms');
pairStats('RMSSD', 'rmssd', 'rmssd_true', 'ms');
pairStats('pNN50', 'pnn50', 'pnn50_true', '%');
pairStats('Stress index', 'stress', 'stress_true', '');
pairStats('Breathing rate (reported)', 'rr', 'rr_true', 'br/min');
pairStats('Breathing rate (any)', 'rr_any', 'rr_true', 'br/min');
const rrRep = results.filter(r => isFinite(r.rr));
if (rrRep.length) console.log(`  breathing within 2 a minute: ${(100 * rrRep.filter(r => Math.abs(r.rr - r.rr_true) <= 2).length / rrRep.length).toFixed(0)}%, within 3: ${(100 * rrRep.filter(r => Math.abs(r.rr - r.rr_true) <= 3).length / rrRep.length).toFixed(0)}%, reported for ${(100 * rrRep.length / results.length).toFixed(0)}% of scans`);
const st = results.filter(r => r.stress_level);
if (st.length) console.log(`  stress level matches truth: ${(100 * st.filter(r => r.stress_level === r.stress_level_true).length / st.length).toFixed(0)}% of ${st.length} scans with HRV reported (${(100 * st.length / results.length).toFixed(0)}% of all)`);

if (outCsv) {
  const head = Object.keys(results[0]);
  fs.writeFileSync(outCsv, head.join(',') + '\n' + results.map(r => head.map(h => r[h]).join(',')).join('\n') + '\n');
  console.log('\nsaved ' + outCsv);
}
