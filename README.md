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
| Breathing rate | Read by the scan from the small movement of the face with each breath, and counted. Marked "Estimate" until it has been checked against counted breaths |
| SDNN, stress index | Measured by the scan when single heartbeats can be timed closely enough. Otherwise the usual value for the person's age, sex and heart rate, marked "Estimate" (see Estimates by formula) |
| RMSSD, pNN50 | The same; measured only on a very clean signal |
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
SDNN, RMSSD, pNN50 and the stress index are measured when the scan allows it; when it does not, the
usual value for the person is shown, also marked as an estimate.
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

**Heartbeat variation and stress index** (`js/calc.js`, `typicalVariation`). Measuring SDNN, RMSSD,
pNN50 and the stress index needs every single heartbeat timed to about 20 ms. The real scans so far
timed a beat to about 100 ms (see Accuracy on test scans), so on such scans the page shows the usual
value for the person: the middle value of healthy people of the same age and sex, moved to the heart
rate the scan read. Source: van den Berg and others, "Normal values of corrected heart-rate
variability in 10-second electrocardiograms for all ages", Frontiers in Physiology 2018, 13,943
people without heart disease, high blood pressure or diabetes
([full text](https://pmc.ncbi.nlm.nih.gov/articles/PMC5934689)).

| Value | How it is worked out |
|---|---|
| SDNN (ms) | middle value at 60 beats a minute for the age and sex × e to the power (−0.02263 × (heart rate − 60)) |
| RMSSD (ms) | middle value at 60 beats a minute for the age and sex × e to the power (−0.03243 × (heart rate − 60)) |
| pNN50 (%) | share of beat-to-beat changes above 50 ms, when the changes follow the bell curve with that RMSSD |
| Stress index | Baevsky's index when the heartbeat gaps follow the bell curve with that SDNN: (percent of the gaps within 25 ms of the average gap) ÷ (2 × average gap in seconds × (longest gap − shortest gap, in seconds)) |

The middle values at 60 beats a minute are the paper's, by age group and sex (SDNN of men: 60.7 ms
at 16 to 19 years, 37.5 at 30 to 39, 24.4 at 50 to 59, 17.8 at 70 to 79); the table is in
`js/calc.js`. What these estimates can and cannot tell (`node tests/test_calc.js` checks them):

- They say what is usual for such a person, not how this person's heart behaved during the scan.
  People of the same age, sex and heart rate differ widely: in the paper, SDNN of men aged 30 to 39
  runs from 11 to 129 ms around the middle value of 37.5.
- A higher heart rate or a higher age gives lower values and a higher stress index, for everyone. So
  no stress level (low, normal, elevated, high) is shown with the estimate.
- The paper used 10-second recordings lying down. Over a whole minute SDNN is usually somewhat higher.
- Example, a man of 39 with a heart rate of 74: SDNN 25 ms, RMSSD 22 ms, pNN50 2%, stress index 349.
  For scale: an Aurae report of the same person on another day, at a heart rate of 53, shows SDNN
  91 ms, RMSSD 74 ms and pNN50 44%, where the usual values at that heart rate are 41 ms, 44 ms and
  26%. Which is nearer the truth for him can only be told with a chest strap or an ECG.
- The sheet keeps them in their own columns ("usual value estimate"), filled on every scan with a
  heart rate, so they can be compared with measured values when there are some.

**Breathing rate** (`js/engine.js`, breathing) is read from the scan itself, not from a formula.
With each breath the face comes a little nearer and moves away again (its size changes by a few
hundredths of a percent), the head rises and falls, the brightness of the face shifts, and the
heartbeat gaps lengthen and shorten. Each of these four signs is judged against its own drift: how
many times stronger is the movement at one pace than a straight line through the movement at all
paces says drift alone would be there? A rate between 9.5 and 30 a minute is given when

- the face size shows a rhythm at least 6.3 times above its drift, and at least 3.1 times in the
  first two thirds and in the last two thirds of the scan (it must hold through the scan), or
- two signs show the same rhythm, each at least 5 times above its drift (2.5 times in both parts),
  and one of them is a movement of the head.

In both cases the rhythm must also be at least 3 times stronger than the movement at the paces right
beside it, which guards against drift that a straight line does not describe.

The rate shown is the number of breaths counted on that rhythm over the scan, which is what a person
counting would get, also when the breaths are not all the same length.

Checks on made-up signs with drift of the size measured on the real scans
(`node tests/breath_bench.js js/engine.js`):

| Case | Scans | Rate given | Of the rates given |
|---|---|---|---|
| No breathing in any sign, drift only | 20,000 | 0.23% | all made up |
| No breathing, drift with sudden shifts of posture | 20,000 | 0.18% | all made up |
| No breathing, face size swaying around one pace of its own | 20,000 | 5.5% | all made up |
| Breathing, breaths very even (3% apart in length) | 6,000 | 74% | middle error 0.3; none more than 2 off |
| Breathing as usual at rest (breaths 12% apart) | 6,000 | 52% | middle error 0.3; 0.3% more than 2 off |
| Breathing uneven (breaths 20% apart) | 6,000 | 24% | middle error 0.4; 2.2% more than 2 off |
| Slow breathing, 6 to 9.5 a minute | 6,000 | 4.4% | below the range that is read |

What that means:

- Where the breathing cannot be seen, about 2 scans in 1,000 still get a rate. The weak spot is a
  head or hand that sways at one steady pace of its own: that looks like breathing.
- About half of the people breathing as usual get a rate. How many really do depends on how far the
  face moves with a breath, which is known from two real scans of one person only. The others see
  "No steady breathing rhythm was seen in this scan".
- Breathing slower than 9.5 a minute is not read.
- Real scans (2026-12-02, one person): on the phone 22 a minute, from the face size alone (17 times
  above its drift); on the laptop 21, from the face size (30 times) and the brightness (14 times).
  An Aurae report of the same person on another day shows 20.
- On the 15 realistic test videos, where slow head drift is far stronger than the breathing
  movement, a rate was given for 2 of the 10 with a heart rate: 15.7 and 15.5 a minute, where the true
  rate was 16.2.
- The first rule tried in version 2.2 judged a rhythm against the movement right beside it only, took
  sideways movement of the head as a fifth sign, and read the rate off the strongest rhythm. On
  1,200 made-up scans with no breathing it gave a made-up rate in 29 (2.4%), and it found fewer of
  the real ones, so it was replaced before release. (Sideways movement showed a clear rhythm at 29 a
  minute on the real phone scan that was not the breathing.)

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
   the rate stands clear of every other candidate. A rate at the very edge of the range searched (42
   to 190 beats a minute) is not shown: the rhythm may lie outside the range. Otherwise the person is
   asked to scan again.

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

**Real scans with version 2.1** (2026-12-02, an Android phone held in the hand, all 36 cells saved):
heart rate 74, signal Good, but breathing rate, SDNN, RMSSD, pNN50 and the stress index were blank.
The saved scan, and the laptop scan before it, showed why. Version 2.2 was built from them:

- Single heartbeats could be timed to about 100 ms only: two separate patches of skin placed the same
  beat 100 to 190 ms apart. Measuring the variation needs about 20 ms, which at this camera noise
  takes a pulse about ten times clearer (0.5% of the skin level, against 0.05% on these scans). Taken
  straight from such beat times, SDNN and RMSSD would have read 110 to 120 ms and 180 to 190 ms, all
  of it timing error. Version 2.2 shows the usual value for the person, marked as an estimate (see
  Estimates by formula), and measures only when the timing is shown to be close enough.
- Every missing frame was treated as a hole in the signal. Phones and laptops miss a frame about
  twice a second, so four fifths of every real scan was left out of the beat timing. Now only holes
  of 150 ms or more are left out.
- The breathing showed in the size of the face only (22 a minute), and the rule of version 2.1 wanted
  two signs to agree. The new rule is under Estimates by formula.
- The camera kept adjusting its exposure and white balance through the scan, which adds colour noise
  shared by all the skin. With `&diag` the page now asks the camera to hold both from the countdown
  on, where the browser allows it (`HOLD_CAMERA` in `js/config.js`). Whether that helps on real
  phones is not yet known, so it is on for the test link only.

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

**Scans with no pulse at all.** Of 3,500 made-up scans with no pulse (`tests/signal_bench.js`), one
got a reading under the rule of version 2.1: a heart rate of 190, the top of the range searched, from
a rhythm that lay just outside the range. Since version 2.2 a rate at the edge of the range is not
shown, and none of the 3,500 gets a reading. None of three test videos with no pulse did (laptop,
steady phone, shaky phone). With movement three times as strong as on the test videos, 5 of 1,000
scans with no pulse did get a reading. Steady, rhythmic movement is the weak spot that is left; the
plan is to take the measured movement of the face out of the colour signal.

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

**Earlier test set** (1,000 synthetic videos with a strong pulse and known heartbeats, three-box
format, taken from the uncompressed videos; `tests/run_engine.js`). A heart rate was given for 956,
954 of them within 2 bpm, the worst 4.8 off. A breathing rate was given for 847, all within 2 a minute
of the true rate (these videos show the breathing as a rise and fall of the head, far clearer than on
a real face). Taken from 250 of the same videos after video compression, which removes much of the
pulse, a heart rate was given for 122, all within 1.7 bpm. (The page reads the camera directly, with no video compression in between.)

**SDNN, RMSSD, pNN50 and the stress index, when measured.** Taken straight from the beat times of a
camera they come out too high, because every small error in timing a beat adds to them. The engine
takes that added amount off, in two separate ways, and shows a reading only when what is left can be
trusted: the expected error of SDNN is 5 ms or less and two separate patches of skin time the same
beats to within 20 ms of each other; for RMSSD and pNN50 the expected error is 4 ms or less and the
two patches are within 10 ms. Otherwise the usual value is shown as an estimate.

| Scans | SDNN measured | How close | RMSSD measured | How close |
|---|---|---|---|---|
| 1,000 synthetic videos (956 with a heart rate) | 271 | half within 2 ms, 9 in 10 within 5, worst 13 | 10 | worst 5 ms |
| Made-up scans, pulse 0.2% of skin level (150) | 0 | | 0 | |
| Made-up scans, pulse 0.3% (150) | 1 | 6 ms off | 0 | |
| Made-up scans, pulse 0.5% (300) | 113 | half within 2 ms, worst 8 | 0 | |
| Made-up scans, pulse 0.8% (300) | 269 | half within 1 ms, worst 7 | 14 | half within 2 ms, worst 8 |

(`node tests/signal_bench.js js/engine.js --n 300 --A 0.5,0.8 --broad`.) On the synthetic videos the
stress level matched the true one in 228 of 271 scans and was never more than one level away. The
real scans so far had a pulse of about 0.05%, a tenth of what the first measured readings need.

## Where the data goes

Google Sheet "Twin Face Scan":

| Tab | What it holds |
|---|---|
| Scans | One row per scan attempt, with or without a reading (88 columns) |
| Accuracy check | Counts, reasons for no reading, scan heart rate against device pulse, formula estimates against device readings |
| Column guide | What every column holds and how it is worked out |
| Raw data | Exactly what the page sent, including the colour signal, so any reading can be worked out again |

Estimates have their own block of columns at the end of the Scans tab, each headed "formula
estimate" or "usual value estimate", so they are never mixed with measured or device readings.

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
| `js/calc.js` | Body and heart calculations, the formula estimates of blood pressure and cardiac output, and the usual heartbeat variation for age, sex and heart rate |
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
- Estimates on or off: `SHOW_ESTIMATES` in `js/config.js`.
- Holding the camera's exposure and white balance during the scan: `HOLD_CAMERA` in `js/config.js`
  (`'test'` = only with `&diag`, `'on'` = for everyone, `'off'`).

## Checks

```
node tests/test_backend.js      sheet script: tabs, typed rows, no formulas from typed text, no double rows
node tests/test_calc.js         body and heart calculations and the formula estimates against a sample report; usual heartbeat variation against the published table
node tests/signal_bench.js js/engine.js --n 300 --A 0,0.06,0.1      engine on made-up cell signals: none shown without a pulse, how many with a weak one
node tests/signal_bench.js js/engine.js --n 300 --A 0.5,0.8 --broad      the same with a strong pulse: when SDNN and RMSSD are measured, and how close
node tests/breath_bench.js js/engine.js      breathing rate on made-up signs: how often a rate is given without breathing, how often and how close with it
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
