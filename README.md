# Twin face scan

A web page that reads heart rate and breathing rate from a 60-second face scan on a phone or laptop
camera, shows the results with a Twin body vitals report (on screen and as a PDF), and saves every
scan to a Google Sheet.

Link: https://twinhealth-bi.github.io/face-scan/

Add an org code to the link to tag where scans come from, for example
`https://twinhealth-bi.github.io/face-scan/?org=CAMP-01`. Only the code goes in the link, never a
person's details.

## What a person does

1. Details: name, mobile, email, age, sex, height, weight, waist. Optional: Twin member ID, and
   readings from a BP monitor or pulse oximeter if one is at hand. Consent tick.
2. Get ready: position (sitting, standing, after a walk, after exercise) and three tips.
3. Scan: face inside the oval, 60 seconds, progress shown in percent.
4. Results: how many readings are in their typical range, then four tabs (Key vitals, Heart, Stress,
   Body) with a range bar for each reading. Download the PDF report, or scan again.

The video never leaves the phone or computer. Only the readings and the colour signal of the skin
are sent. The page works in a phone browser and a computer browser; the few sentences that name the
device ("hold the phone", "tilt the screen") change to match.

## What is measured and what is worked out

| Reading | Where it comes from |
|---|---|
| Heart rate | Measured by the scan (colour of the forehead and cheeks) |
| Breathing rate | Measured by the scan (rise and fall of the head, confirmed by a second sign) |
| SDNN, stress index | Measured by the scan, shown only when beat timing is steady enough |
| RMSSD, pNN50 | Measured by the scan, shown only on a very clean signal |
| Max, target and reserve heart rate, heart utilisation, VO2 max | Worked out from heart rate and age |
| BMI, waist-to-height, ABSI, body fat, lean mass, body water, blood volume, ideal weight, resting energy | Worked out from the details typed in |
| Blood pressure, oxygen level, mean arterial pressure | Only when typed in from a device. The scan does not measure them. |

A reading that cannot be trusted is shown as "Not available" with what is needed to get it.
Every formula is written out in words in `js/calc.js`, and the ranges behind the bars in `js/report.js`.

## Accuracy on test scans

The scan engine (`js/engine.js`) was checked on 1,000 synthetic scans with known heart rate, beat
times and breathing rate, each in two forms.

| Test set | Scans given a heart rate | Average error | Within 2 bpm | Within 3 bpm | Largest error |
|---|---|---|---|---|---|
| Camera frames as a browser delivers them (no video compression) | 935 of 1,000 | 0.17 bpm | 99.8% | 100% | 2.7 bpm |
| The same scans after heavy video compression (hardest case) | 470 of 1,000 | 0.56 bpm | 97.9% | 99.6% | 34 bpm (1 scan) |

On the first set: breathing rate was given for 69% of scans, all within 2 breaths a minute; SDNN was
given for 128 scans with an average error of 3.4 ms, and the stress level matched in 85% of them and
was never more than one level away; RMSSD was given for 1 scan.

Scans without a clear pulse get no reading and the person is asked to scan again. Raw readings of
SDNN and RMSSD from a camera come out too high (by 8 ms and 14 ms on average in the cleanest test
scans, and far more in noisy ones), because every small error in timing a beat adds to them. The
engine takes that added amount off and shows the reading only when what is left can be trusted.

These are synthetic scans. The Accuracy check tab of the sheet compares real scans with a pulse
device whenever a device pulse is typed in before the scan.

## Where the data goes

Google Sheet "Twin Face Scan":

| Tab | What it holds |
|---|---|
| Scans | One row per scan attempt, with or without a reading (77 columns) |
| Accuracy check | Counts, reasons for no reading, and scan heart rate against device pulse |
| Column guide | What every column holds and how it is worked out |
| Raw data | Exactly what the page sent, including the colour signal, so any reading can be worked out again |

How a scan travels: the page sends it through a Google Form that members never see. The form writes
into the Raw data tab, and the script inside the sheet (`backend/Code.gs`) checks it and adds the row
to Scans. The form takes about 32,000 characters at a time, so one scan arrives as four deliveries:
the scan record, then the colour signal in three pieces. If there is no connection, the scan is kept
in the browser and sent the next time the page is opened.

To join the signal of one scan again: in Raw data, take the rows whose record says `"kind":"signal"`
with that Scan ID, order them by `part`, and join column D.

## Files

| File | What it does |
|---|---|
| `index.html`, `css/style.css` | The page |
| `js/config.js` | Settings: scan length, where scans are sent |
| `js/camera.js` | Camera, face finding, colour of the skin areas for every frame |
| `js/engine.js` | Heart rate, beat timing, variation readings, breathing rate, quality grade |
| `js/calc.js` | Body and heart calculations |
| `js/report.js` | Results screen and PDF report |
| `js/store.js` | Sending a scan to the sheet |
| `js/app.js` | The flow from details to results |
| `backend/Code.gs` | The script inside the Google Sheet (copy of what is installed there) |
| `models/`, `vendor/`, `fonts/`, `img/` | Face finder, PDF maker, font, logo |

## Changing things

- Scan length: `SCAN_SECONDS` in `js/config.js`.
- A new column: add a line at the end of the last section in `backend/Code.gs`, paste the file into
  the sheet's script editor (Extensions > Apps Script), run `setup`, and send a value with the same
  key from `saveToSheet` in `js/app.js`.
- Range bars: `BANDS` in `js/report.js`.

## Checks

```
node tests/test_backend.js      sheet script: tabs, typed rows, no formulas from typed text, no double rows
node tests/test_calc.js         body and heart calculations against a sample report
node tests/run_engine.js <traces folder> <scans.csv>     engine against scans with known answers
node tests/e2e.js <camera file .y4m> <expected bpm> <pictures folder>     whole page with a simulated camera
node tests/shot_results.js <pictures folder>             pictures of the screens and the PDF
node tests/width_check.js <pictures folder>              every screen at nine widths, 320 to 1280: nothing may stick out sideways
node tests/wording_check.js <pictures folder>            phone or computer wording on phones, a tablet and laptops
```

`run_engine` and `e2e` need the synthetic scan set, which is not kept in this repository. The last
four open the page from a local server: run `python3 -m http.server 8765` in this folder first.

For wellness information only. Not a medical diagnosis.
