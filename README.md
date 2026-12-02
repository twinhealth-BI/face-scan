# Twin face scan

A web page that reads heart rate from a 60-second face scan on a phone or laptop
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
| Heart rate | Measured by the scan (colour of the skin of the forehead, cheeks and chin) |
| Breathing rate | Read by the scan from the small movement of the face with each breath. Marked "Estimate" until it has been checked against counted breaths |
| SDNN, stress index | Measured by the scan, shown only when beat timing is steady enough |
| RMSSD, pNN50 | Measured by the scan, shown only on a very clean signal |
| Max, target and reserve heart rate, heart utilisation, VO2 max | Worked out from heart rate and age |
| BMI, waist-to-height, ABSI, body fat, lean mass, body water, blood volume, ideal weight, resting energy | Worked out from the details typed in |
| Blood pressure, oxygen level, mean arterial pressure | From a device when typed in. Otherwise worked out by formula and marked "Estimate". The scan does not measure them (see Estimates by formula) |
| Cardiac output, stroke volume | Worked out by formula from heart rate, age, height and weight (see Estimates by formula) |

Three kinds of reading are kept apart on the screen and in the PDF: measured (with a typical range and
a verdict), worked out from the details typed in (small tiles), and estimates (the word "Estimate", no
verdict, not counted in "readings in the typical range"). A reading with nothing behind it is shown as
"Not available" with what is needed to get it.
Every formula is written out in words in `js/calc.js`, and the ranges behind the bars in `js/report.js`.

## Estimates by formula

Blood pressure, mean arterial pressure, cardiac output, stroke volume and oxygen level are not
measured by the scan. They are worked out by formula so the report is complete, and they are marked
as estimates. A reading typed in from a BP monitor or pulse oximeter always takes their place.
`SHOW_ESTIMATES: false` in `js/config.js` hides all of them, and the breathing rate estimate.

**Blood pressure, stroke volume, cardiac output** (`js/calc.js`, `circulation`). From the heart rate
read by the scan and from age, height and weight. The formula is the one in US patent 9,485,345
("911 services and vital sign measurement utilizing mobile phone sensors and applications"), as used
in open-source camera apps such as HealthWatcher:

| Value | How it is worked out |
|---|---|
| Ejection time (ms) | 364.5 − 1.23 × heart rate |
| Body surface area (m2) | 0.007184 × weight in kg to the power 0.425 × height in cm to the power 0.725 |
| Stroke volume (ml) | 0.25 × (ejection time − 35) − 0.62 × heart rate + 40.4 × body surface area − 0.51 × age − 6.6 |
| Cardiac output (L/min) | stroke volume × heart rate ÷ 1000 |
| Pulse pressure (mmHg) | stroke volume ÷ (0.013 × weight − 0.007 × age − 0.004 × heart rate + 1.307) |
| Mean pressure (mmHg) | 83.25 for everyone (4.5 litres a minute × 18.5, fixed in the formula) |
| Systolic (mmHg) | mean pressure + two thirds of the pulse pressure |
| Diastolic (mmHg) | mean pressure − one third of the pulse pressure |

What these estimates can and cannot tell (`node tests/test_calc.js` prints the figures):

- The blood pressure estimate stays in a narrow band for everybody. Over heart rates 45 to 120, ages
  20 to 80, 45 to 120 kg and 145 to 190 cm it runs from 93/64 to 121/78. It cannot show high or low
  blood pressure.
- It falls when the heart rate rises (in all 1,894 pairs tried).
- Mean arterial pressure is 83 for everyone.
- For about a quarter of that range of people the formula gives no answer (stroke volume below 30 ml
  or above 130 ml); the reading then says "Not available".
- Checked against one Aurae report (heart rate 53, age 38, 168 cm, 73 kg): the formula gives systolic
  113.6 where the report shows 114, and cardiac output 4.29 L/min where the report shows 8.6 (twice as
  much). Its diastolic is 68 where the report shows 74.

For scale: a 2025 study trained a model on face video of 134 heart patients, filmed with a DSLR
camera at 60 frames a second, and still reported an average systolic error of about 11 mmHg and found
about half of the patients with raised pressure ([arXiv 2503.00890](https://arxiv.org/abs/2503.00890)).
A formula with no signal from the blood pressure itself cannot do better.

**Oxygen level** (`js/engine.js`, `oxygenEstimate`): 100 − 5 × (size of the pulse in red ÷ size of the
pulse in blue), each size taken as a share of its colour level. This is the estimate used by
phone-camera apps with a finger on the lens; the numbers 100 and 5 were not fitted for a face. It is
kept only when it lies between 94 and 100. On 380 synthetic scans it gave 93 to 98 (mostly 95 and 96)
whatever the true level, and on test videos made with a red-to-blue ratio that should give 97 it gave
95 or 96. It cannot show a low oxygen level.

**Breathing rate** (`js/engine.js`, `breathingRate`) is read from the scan itself, not from a formula:
the face comes nearer and moves away with each breath (seen as a change of its size), the head rises
and falls, the brightness of the face drifts, and the heartbeat gaps lengthen and shorten. A rate is
given when two of these signs show the same steady rhythm within 1.5 a minute. Checks so far: 250
synthetic scans with a known rate of 10 to 23 a minute: given for 206, average error 0.1, none more
than 2 off. Fifteen realistic test videos, where slow head drift is far stronger than the breathing
movement: not given. The first real scan (2026-12-02): face size and brightness both at 21 a minute.
It stays marked as an estimate until real scans have been checked against counted breaths.

**Checking the estimates against devices.** The sheet keeps each estimate in its own column, next to
the device reading when one was typed in. The Accuracy check tab compares them: average gap between
estimate and cuff, share within 10 mmHg, and how many cuff readings of 140 or above also had an
estimate of 140 or above.

## How the scan reads the pulse

A heartbeat changes the colour of facial skin by a few hundredths of one percent. To see that, the page

1. reads one window around the face, and the top corners of the picture as background, from every
   camera frame (`js/camera.js`), with the camera's own time for the frame;
2. keeps 36 small cells (forehead, cheeks, chin) on exactly the same skin for the whole scan, by
   matching each frame against a remembered picture of the face (`js/track.js`);
3. after the scan, lets each cell count by how steady its colour was, leaves out cells that are not
   skin, and deals the rest into three separate sets of skin (`js/engine.js`);
4. reads the pulse three ways on each set, follows the heart rate through the scan in 20-second
   windows, and shows a reading only when two of the three ways and two of the three sets agree and
   the rate stands clear of every other candidate. Otherwise the person is asked to scan again.

Changes of room light and camera exposure move the colour of the background as well as the skin, so
the part of the skin colour that moves with the background is taken out first. That only works well
when background and skin are read from the same frame.

## Accuracy on test scans

**Real scans.** The first three real scans (2026-12-02, page version 1.1, an Android phone and a
laptop) gave no reading. Their saved signals showed why: on a real camera the colour signal of the
skin was about 10 times noisier than in the test scans used until then. Version 1.1 kept only 20 to
23 of the camera's 30 frames a second, and its three skin boxes shifted a little each time the face
was found again. Version 2.0 (steps 1 to 4 above) was built from those measurements. A check of
version 2.0 against a pulse device on real faces is still to be done; the Accuracy check tab of the
sheet does it whenever a device pulse is typed in before the scan.

**First real scan with version 2.0** (2026-12-02, laptop camera, all 36 cells saved with `&diag`):
heart rate 85, signal Fair. The pulse was 0.047% of the skin level in green, with red, green and blue
in the proportions 0.39 : 1 : 0.74 (blood gives about 0.43 : 1 : 0.69). No device pulse was typed in,
so the 85 is not yet checked against a device. Two things were learned and changed in version 2.1:

- 135 of the 1,800 camera frames were lost, one for each run of the face finder, although a run took
  only 13 ms. During the scan the face finder now runs every 2 seconds instead of every 0.4.
- The reading was close to the line: with 2% of its frames left out at random it came 12 times in 16.
  A second reading with 30-second windows made it firm (16 in 16), but on made-up scans with no pulse
  it let wrong readings through (1 in 2,300, and 9 in 500 with strong movement), so it is not used.

**Realistic test videos.** A face picture moved, lit and filmed with the noise measured on the real
scans (`tests/make_test_video.py`), with a pulse of known rate and size, as a laptop, a steady phone
and a shaky phone.

| Camera | Pulse size in green, % of skin level | True heart rate | Shown | Off by | Signal |
|---|---|---|---|---|---|
| Laptop | 0.04 | 57.9 | No reading | | |
| Steady phone | 0.04 | 66.1 | No reading | | |
| Laptop | 0.06 | 72.3 | 72.7 | 0.4 | Good |
| Laptop | 0.06 | 110.3 | 109.7 | 0.6 | Fair |
| Steady phone | 0.06 | 83.8 | 83.6 | 0.2 | Fair |
| Shaky phone | 0.06 | 81.8 | 81.6 | 0.2 | Good |
| Laptop | 0.08 | 64.6 | 65.1 | 0.5 | Good |
| Steady phone | 0.08 | 89.9 | 90.0 | 0.1 | Good |
| Laptop | 0.10 | 95.8 | 95.9 | 0.1 | Good |
| Shaky phone | 0.10 | 75.5 | 75.9 | 0.4 | Good |

Ten videos: eight got a heart rate, all within 0.6 bpm. The two with the weakest pulse got no reading
and no wrong number. These figures are from `tests/run_video.js` (capture and engine on the video
file). Run through the whole page in a browser (`tests/e2e.js`), the two 0.08% videos read 65.1 and
89.8, and the first 0.06% laptop video came out just under the line: no reading, closest rate 72.

**Scans with no pulse at all.** None of 2,300 made-up scans with no pulse (`tests/signal_bench.js`)
got a reading, and none of three test videos with no pulse (laptop, steady phone, shaky phone). With
movement three times as strong as on the test videos, 2 of 500 scans with no pulse did get a reading.
Steady, rhythmic movement is the weak spot that is left; the plan is to take the measured movement of
the face out of the colour signal.

**Made-up scans with a weak pulse** (`tests/signal_bench.js`, 100 scans at each size):

| Pulse size in green, % of skin level | Reading shown | Largest error |
|---|---|---|
| 0.04 | 1 of 100 | 0.2 bpm |
| 0.06 | 20 of 100 | 2.5 bpm |
| 0.08 | 66 of 100 | 1.0 bpm |
| 0.10 | 90 of 100 | 1.4 bpm |

The real scans pointed to a pulse of about 0.06% for that person in that light. More light on the
face lowers the camera noise, which has the same effect as a larger pulse.

In 65 of the 80 scans with a 0.06% pulse that got no reading, the closest rate the engine found was
within 3 bpm of the true one: it was right but could not be sure. Making it surer at this pulse size is
the next step, and needs full scans of real faces (`&diag`, see below).

**Earlier test set** (synthetic videos with a strong pulse, three-box format, 250 of the 1,000). Taken
from the uncompressed videos: a heart rate was given for 238, all within 1.1 bpm; SDNN for 56 scans
with an average error of 2.6 ms. Taken from the same videos after video compression, which removes
much of the pulse: a heart rate for 122, all within 1.7 bpm. (The page reads the camera directly, with
no video compression in between.)

Raw readings of SDNN and RMSSD from a camera come out too high, because every small error in timing a
beat adds to them. The engine takes that added amount off and shows the reading only when what is
left can be trusted; with a weak pulse they are shown as "Not available".

## Where the data goes

Google Sheet "Twin Face Scan":

| Tab | What it holds |
|---|---|
| Scans | One row per scan attempt, with or without a reading (84 columns) |
| Accuracy check | Counts, reasons for no reading, scan heart rate against device pulse, formula estimates against device readings |
| Column guide | What every column holds and how it is worked out |
| Raw data | Exactly what the page sent, including the colour signal, so any reading can be worked out again |

Formula estimates have their own block of columns at the end of the Scans tab, each headed
"formula estimate", so they are never mixed with device readings.

How a scan travels: the page sends it through a Google Form that members never see. The form writes
into the Raw data tab, and the script inside the sheet (`backend/Code.gs`) checks it and adds the row
to Scans. The form takes about 32,000 characters at a time, so one scan arrives as four or five
deliveries: the scan record, then the colour signal in pieces. If there is no connection, the scan is
kept in the browser and sent the next time the page is opened.

What is saved as the colour signal: for every frame, its time, the colour of the three sets of skin,
the colour of the background and the place of the face. With `&diag` added to the link (for example
`?org=TEST&diag`) the colour of all 36 cells for every frame is sent as well, about 20 more
deliveries, so a scan can be studied in full. Use it for test scans only. With `&diag` the results
screen also shows a "Test link" box: how far the sending is, frames read and missed, time taken per
frame, how clear the pulse was, and the closest rate found even when no reading is shown.

To join the signal of one scan again: in Raw data, take the rows whose record says `"kind":"signal"`
with that Scan ID (and without `"what":"cells"`), order them by `part`, and join column D.

## Files

| File | What it does |
|---|---|
| `index.html`, `css/style.css` | The page |
| `js/config.js` | Settings: scan length, where scans are sent |
| `js/camera.js` | Camera, face finding, reading the face window for every frame |
| `js/track.js` | Keeping 36 skin cells on the same skin, to a small part of a pixel |
| `js/engine.js` | Which cells count, heart rate, beat timing, variation readings, quality grade, breathing rate, oxygen estimate |
| `js/calc.js` | Body and heart calculations, and the formula estimates of blood pressure and cardiac output |
| `js/report.js` | Results screen and PDF report |
| `js/store.js` | Sending a scan to the sheet |
| `js/app.js` | The flow from details to results |
| `backend/Code.gs` | The script inside the Google Sheet (copy of what is installed there) |
| `models/`, `vendor/`, `fonts/`, `img/` | Face finder, PDF maker, font, logo |

## Changing things

- Scan length: `SCAN_SECONDS` in `js/config.js`.
- After any change to the page: raise `PAGE_VERSION` in `js/config.js` and the `?v=` on the stylesheet
  and script lines of `index.html` to the same number, so a browser that has been here before never
  mixes old and new files.
- A new column: add a line at the end of the last section in `backend/Code.gs`, paste the file into
  the sheet's script editor (Extensions > Apps Script), run `setup`, and send a value with the same
  key from `saveToSheet` in `js/app.js`.
- Range bars: `BANDS` in `js/report.js`.

## Checks

```
node tests/test_backend.js      sheet script: tabs, typed rows, no formulas from typed text, no double rows
node tests/test_calc.js         body and heart calculations and the formula estimates against a sample report
node tests/signal_bench.js js/engine.js --n 300 --A 0,0.06,0.1      engine on made-up cell signals: none shown without a pulse, how many with a weak one
python3 tests/make_test_video.py <folder> <name> --picture face.png --kind mac --hr 72 --pulse 0.06      a realistic test video with a known pulse
node tests/run_video.js <folder> <name>                  capture and engine on such a video
node tests/e2e.js <camera file .y4m> <expected bpm> <pictures folder>     whole page in a browser with the video as the camera (NO_DEVICE=1 in front: no device readings typed in, so the estimates show)
node tests/run_engine.js <traces folder> <scans.csv>     engine against the earlier synthetic scans (three-box format)
node tests/shot_results.js <pictures folder>             pictures of the screens and two PDFs: with device readings, and with estimates
node tests/width_check.js <pictures folder>              every screen at nine widths, 320 to 1280: nothing may stick out sideways
node tests/wording_check.js <pictures folder>            phone or computer wording on phones, a tablet and laptops
```

No face picture and no test video is kept in this repository; `make_test_video.py` needs one still
picture of a face (a computer-generated one works well). `e2e`, `shot_results`, `width_check` and
`wording_check` open the page from a local server: run `python3 -m http.server 8765` in this folder first.

For wellness information only. Not a medical diagnosis.
