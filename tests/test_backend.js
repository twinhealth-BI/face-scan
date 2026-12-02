/*
 * Checks the sheet script (backend/Code.gs) without Google: the script runs here against a small
 * stand-in for the spreadsheet. It checks that setup builds the tabs, that a scan delivered by the
 * form becomes one correctly typed row, that text can never turn into a formula, and that a repeat
 * is not saved twice.
 *
 * Run: node tests/test_backend.js
 */
const fs = require('fs'), path = require('path'), vm = require('vm');
const code = fs.readFileSync(path.join(__dirname, '..', 'backend', 'Code.gs'), 'utf8');

const used = new Set();
function a1ToRect(a1) {
  const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(a1); if (!m) throw new Error('range not understood: ' + a1);
  const col = s => s.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const r1 = +m[2], c1 = col(m[1]), r2 = m[4] ? +m[4] : r1, c2 = m[3] ? col(m[3]) : c1;
  return [r1, c1, r2 - r1 + 1, c2 - c1 + 1];
}
function store(v) {                      // what the sheet does with a value handed to setValues
  if (typeof v === 'string') {
    if (v[0] === "'") return { text: v.slice(1) };
    if (v[0] === '=') return { formula: v };
    if (v === '') return undefined;
    if (/^[+-]?\d+(\.\d+)?$/.test(v)) return { number: Number(v), parsedFromText: true };
    return { text: v };
  }
  return { number: v };
}
class Range {
  constructor(sheet, r, c, nr, nc) { Object.assign(this, { sheet, r, c, nr, nc }); 
    return new Proxy(this, { get: (t, p) => { if (p in t) return t[p]; if (typeof p === 'string' && /^(set|clear)/.test(p)) { used.add('Range.' + p); return () => t._proxy; } return undefined; } }); }
  get _proxy() { return this.sheet.getRange(this.r, this.c, this.nr, this.nc); }
  setValues(rows) {
    used.add('Range.setValues');
    if (rows.length !== this.nr || rows.some(x => x.length !== this.nc)) throw new Error(`setValues size ${rows.length}x${rows[0].length} does not fit range ${this.nr}x${this.nc} on ${this.sheet.name}`);
    rows.forEach((row, i) => row.forEach((v, j) => { const s = store(v); const k = (this.r + i) + ',' + (this.c + j); if (s === undefined) this.sheet.cells.delete(k); else this.sheet.cells.set(k, s); }));
    return this._proxy;
  }
  getValues() { used.add('Range.getValues'); const out = []; for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) { const v = this.sheet.cells.get((this.r + i) + ',' + (this.c + j)); row.push(v === undefined ? '' : v.text != null ? v.text : v.formula != null ? v.formula : v.number); } out.push(row); } return out; }
  getValue() { return this.getValues()[0][0]; }
  setValue(v) { used.add('Range.setValue'); return this.setValues([[v]]); }
  getSheet() { return this.sheet; } getRow() { return this.r; }
  setNotes(rows) { used.add('Range.setNotes'); if (rows.length !== this.nr || rows[0].length !== this.nc) throw new Error('setNotes size'); return this._proxy; }
  setNumberFormats(rows) { used.add('Range.setNumberFormats'); if (rows.length !== this.nr || rows[0].length !== this.nc) throw new Error('setNumberFormats size'); return this._proxy; }
  setBackgrounds(rows) { used.add('Range.setBackgrounds'); if (rows.length !== this.nr || rows[0].length !== this.nc) throw new Error('setBackgrounds size'); return this._proxy; }
  clearContent() { used.add('Range.clearContent'); for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) this.sheet.cells.delete((this.r + i) + ',' + (this.c + j)); return this._proxy; }
  createTextFinder(text) { used.add('Range.createTextFinder'); const self = this; let whole = false;
    return { matchEntireCell(b) { whole = b; return this; }, findNext() { for (let i = 0; i < self.nr; i++) { const v = self.sheet.cells.get((self.r + i) + ',' + self.c); const s = v ? String(v.text != null ? v.text : v.number) : ''; if (whole ? s === text : s.includes(text)) return {}; } return null; } }; }
}
class Sheet {
  constructor(name, formUrl) { this.name = name; this.formUrl = formUrl || null; this.cells = new Map(); this.maxRows = 1000; this.maxCols = 26; }
  getName() { return this.name; } setName(n) { used.add('Sheet.setName'); this.name = n; } getFormUrl() { used.add('Sheet.getFormUrl'); return this.formUrl; }
  getRange(a, b, c, d) { let rect = typeof a === 'string' ? a1ToRect(a) : [a, b, c || 1, d || 1];
    if (rect[0] < 1 || rect[1] < 1 || rect[2] < 1 || rect[3] < 1) throw new Error('bad range ' + JSON.stringify(rect) + ' on ' + this.name);
    if (rect[0] + rect[2] - 1 > this.maxRows || rect[1] + rect[3] - 1 > this.maxCols) throw new Error(`range ${JSON.stringify(rect)} is outside the grid of ${this.name} (${this.maxRows}x${this.maxCols})`);
    return new Range(this, ...rect); }
  getLastRow() { let m = 0; for (const k of this.cells.keys()) m = Math.max(m, +k.split(',')[0]); return m; }
  getMaxRows() { return this.maxRows; } getMaxColumns() { return this.maxCols; }
  insertColumnsAfter(c, n) { used.add('Sheet.insertColumnsAfter'); this.maxCols += n; } insertRowsAfter(r, n) { used.add('Sheet.insertRowsAfter'); this.maxRows += n; }
  setFrozenRows() { used.add('Sheet.setFrozenRows'); } setFrozenColumns() { used.add('Sheet.setFrozenColumns'); } setRowHeight() { used.add('Sheet.setRowHeight'); }
  setColumnWidth() { used.add('Sheet.setColumnWidth'); } setColumnWidths() { used.add('Sheet.setColumnWidths'); }
  cell(r, c) { return this.cells.get(r + ',' + c); }
}
const book = { sheets: [new Sheet('Form Responses 1', 'https://docs.google.com/forms/d/x/viewform'), new Sheet('Signals')], active: null,
  deleteSheet(sh) { used.add('Spreadsheet.deleteSheet'); this.sheets.splice(this.sheets.indexOf(sh), 1); },
  getSheetByName(n) { return this.sheets.find(s => s.name === n) || null; },
  insertSheet(n, i) { used.add('Spreadsheet.insertSheet'); const s = new Sheet(n); this.sheets.splice(i, 0, s); return s; },
  getSheets() { return this.sheets; }, setActiveSheet(s) { this.active = s; return s; },
  moveActiveSheet(pos) { used.add('Spreadsheet.moveActiveSheet'); const i = this.sheets.indexOf(this.active); this.sheets.splice(i, 1); this.sheets.splice(pos - 1, 0, this.active); } };
const props = {};
const sandbox = {
  SpreadsheetApp: { getActiveSpreadsheet: () => book, flush() {}, WrapStrategy: { CLIP: 'CLIP' } },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
  ScriptApp: { triggers: [], getProjectTriggers() { return this.triggers; }, deleteTrigger(t) { this.triggers.splice(this.triggers.indexOf(t), 1); },
    newTrigger(fn) { const self = this; return { forSpreadsheet() { return this; }, onFormSubmit() { return this; }, create() { self.triggers.push({ getHandlerFunction: () => fn }); } }; } },
  Utilities: { formatDate(d, tz, f) { const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(d).reduce((o, x) => (o[x.type] = x.value, o), {});
      return f === 'yyyyMMdd' ? p.year + p.month + p.day : `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`; } }
};
vm.createContext(sandbox); vm.runInContext(code, sandbox);

let fails = 0;
function ok(cond, what) { if (!cond) { fails++; console.log('  FAIL  ' + what); } else console.log('  ok    ' + what); }
// what the form does: writes a new row into its own tab, then the trigger runs
function deliver(recordText, signal1, signal2) {
  const raw = book.sheets.find(s => s.formUrl), row = raw.getLastRow() + 1;
  [['2026-12-02 10:46:00'], [recordText], ['{"ok":true}'], [signal1 || ''], [signal2 || '']].forEach((v, j) => raw.cells.set(row + ',' + (j + 1), { text: v[0] }));
  if (!signal2) raw.cells.delete(row + ',5');
  sandbox.onScanReceived({ range: raw.getRange(row, 1, 1, 5) });
  return raw.getRange(row, 6).getValue();
}

sandbox.setup();
const cols = sandbox.columns_(), scans = book.getSheetByName('Scans'), raw = book.sheets.find(s => s.formUrl);
ok(book.sheets.map(s => s.name).join() === 'Scans,Accuracy check,Column guide,Raw data', 'tabs are in order: ' + book.sheets.map(s => s.name).join(', '));
ok(raw.name === 'Raw data' && raw.cell(1, 6).text === 'Result', 'the form tab is named Raw data and has a Result column');
ok(new Set(cols.map(c => c.key)).size === cols.length, cols.length + ' columns, every key used once');
ok(cols.every((c, i) => scans.cell(1, i + 1) && scans.cell(1, i + 1).text === c.header), 'header row of Scans matches the column list');
sandbox.setup();                                      // running setup again must be harmless
ok(scans.getLastRow() === 1 && book.sheets.length === 4, 'running setup twice changes nothing');
sandbox.installTrigger(); sandbox.installTrigger();
ok(sandbox.ScriptApp.triggers.length === 1, 'installTrigger leaves exactly one trigger, however often it is run');

const values = { scan_id: 'TFS-20261202-104512-A7K2', scan_date: '2026-12-02', scan_time: '10:45:12', status: 'Reading given', grade: 'High', reason: '',
  attempt: 1, org: 'TEST-01', posture: 'Sitting', name: '=IMPORTXML("http://x","//a")', mobile: '+91 98765 43210', email: 'test.member@example.com', member_id: '00123',
  age: 38, sex: 'Male', height_cm: 168, weight_kg: 73, waist_cm: 86.4, consent: 'Yes', heart_rate: 65, breathing_rate: '', sdnn: 41.2, bmi: 25.9,
  pulse_gap: -0.4, device_pulse: 65, start_epoch_ms: 1796188512000, engine: 'twin-pulse-1.2', page: 'twin-face-scan-1.1', unknown_key: 'ignored' };
const record = JSON.stringify({ app: 'twin-face-scan', kind: 'scan', values });
let res = deliver(record, 'v1;frames=3;step=1;AAAA');
ok(res === 'Scans row 2', 'a delivered scan is added to Scans: "' + res + '"');
const at = k => scans.cell(2, cols.findIndex(c => c.key === k) + 1);
ok(at('name').text === '=IMPORTXML("http://x","//a")' && !at('name').formula, 'a name that looks like a formula is stored as plain text');
ok(at('mobile').text === '+91 98765 43210', 'mobile keeps its + and spaces as text');
ok(at('member_id').text === '00123', 'member ID keeps its leading zeros');
ok(at('age').number === 38 && at('sdnn').number === 41.2 && at('pulse_gap').number === -0.4, 'numbers are stored as numbers');
ok(at('breathing_rate') === undefined && at('reason') === undefined, 'missing values are left empty');
ok(Math.abs(at('scan_date').number - 46358) < 1e-9, 'scan date 2026-12-02 is stored as day number 46358');
ok(Math.abs(at('scan_time').number - (10 * 3600 + 45 * 60 + 12) / 86400) < 1e-9, 'scan time is stored as a fraction of a day');
ok(at('saved_at').number > 46000, 'saved-at stamp is filled by the script');
let anyFormula = false; for (let c = 1; c <= cols.length; c++) if (scans.cell(2, c) && scans.cell(2, c).formula) anyFormula = true;
ok(!anyFormula, 'no cell of the scan row is a formula');
res = deliver(record);
ok(res === 'Already in Scans' && scans.getLastRow() === 2, 'the same scan delivered again is not written twice: "' + res + '"');
res = deliver(JSON.stringify({ app: 'something-else', values }));
ok(/^Not added: not a scan record/.test(res), 'a record from anything else is refused: "' + res + '"');
res = deliver(JSON.stringify({ app: 'twin-face-scan', values: Object.assign({}, values, { scan_id: 'x' }) }));
ok(/^Not added: Scan ID/.test(res), 'a record without a proper Scan ID is refused: "' + res + '"');
res = deliver(JSON.stringify({ app: 'twin-face-scan', kind: 'signal', scan_id: values.scan_id, part: 2, parts: 3 }), 'AAAA');
ok(res === 'Signal piece 2 of 3 for TFS-20261202-104512-A7K2' && scans.getLastRow() === 2, 'a piece of signal is labelled and adds nothing to Scans: "' + res + '"');
res = deliver('not json');
ok(/^Not added:/.test(res) && scans.getLastRow() === 2, 'a record that is not JSON is marked, and nothing is added: "' + res.slice(0, 40) + '"');
// catch-up: a record that arrived while the trigger was off
const late = raw.getLastRow() + 1;
raw.cells.set(late + ',1', { text: '2026-12-02 10:50:00' });
raw.cells.set(late + ',2', { text: JSON.stringify({ app: 'twin-face-scan', values: Object.assign({}, values, { scan_id: 'TFS-20261202-105000-B1C2', name: 'Late Arrival' }) }) });
sandbox.processPending();
ok(raw.getRange(late, 6).getValue() === 'Scans row 3' && scans.getLastRow() === 3, 'processPending picks up a record that has no result yet');
sandbox.processPending();
ok(scans.getLastRow() === 3, 'processPending does not touch records that already have a result');

// formulas of the Accuracy check point at the right columns
const check = book.getSheetByName('Accuracy check'), L = k => sandbox.letter_(cols.findIndex(c => c.key === k) + 1);
const f = (r, c) => (check.cell(r, c) || {}).formula || '';
ok(f(5, 2) === `=COUNTA(Scans!${L('scan_id')}$2:${L('scan_id')})`, 'row 5 counts Scan IDs: ' + f(5, 2));
ok(f(23, 2) === `=COUNT(Scans!${L('pulse_gap')}$2:${L('pulse_gap')})`, 'row 23 counts pulse gaps: ' + f(23, 2));
ok(check.cell(27, 2).number === 3 && check.cell(29, 2).number === 5, 'limits are 3 and 5 bpm in B27 and B29');
let bal = true; for (let r = 1; r <= 34; r++) for (let c = 1; c <= 4; c++) { const s = f(r, c); if (s && s.split('(').length !== s.split(')').length) bal = false; }
ok(bal, 'every formula has matching brackets');
ok(sandbox.letter_(1) === 'A' && sandbox.letter_(26) === 'Z' && sandbox.letter_(27) === 'AA' && sandbox.letter_(52) === 'AZ' && sandbox.letter_(53) === 'BA', 'column letters are right');

console.log('\nSheet calls used by the script: ' + [...used].sort().join(', '));
console.log(fails ? `\n${fails} check(s) failed` : '\nAll checks passed');
process.exit(fails ? 1 : 0);
