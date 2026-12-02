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
| Breathing rate | Not shown for now (see below). Worked out from the rise and fall of the head and saved with the scan |
| SDNN, stress index | Measured by the scan, shown only when beat timing is steady enough |
| RMSSD, pNN50 | Measured by the scan, shown only on a very clean signal |
| Max, target and reserve heart rate, heart utilisation, VO2 max | Worked out from heart rate and age |
| BMI, waist-to-height, ABSI, body fat, lean mass, body water, blood volume, ideal weight, resting energy | Worked out from the details typed in |
| Blood pressure, oxygen level, mean arterial pressure | Only when typed in from a device. The scan does not measure them. |

A reading that cannot be trusted is shown as "Not available" with what is needed to get it.
Every formula is written out in words in `js/calc.js`, and the ranges behind the bars in `js/report.js`.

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

**Breathing rate is held back.** On the realistic test videos the slow drift of the head was taken
for breathing: of 15 videos with 16 breaths a minute, 5 got a breathing rate and none was within 2.
The rate is still worked out and saved with each scan, and will be shown again once it has been
checked on real scans against counted breaths.

Raw readings of SDNN and RMSSD from a camera come out too high, because every small error in timing a
beat adds to them. The engine takes that added amount off and shows the reading only when what is
left can be trusted; with a weak pulse they are shown as "Not available".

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
| `js/engine.js` | Which cells count, heart rate, beat timing, variation readings, quality grade |
| `js/calc.js` | Body and heart calculations |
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
node tests/test_calc.js         body and heart calculations against a sample report
node tests/signal_bench.js js/engine.js --n 300 --A 0,0.06,0.1      engine on made-up cell signals: none shown without a pulse, how many with a weak one
python3 tests/make_test_video.py <folder> <name> --picture face.png --kind mac --hr 72 --pulse 0.06      a realistic test video with a known pulse
node tests/run_video.js <folder> <name>                  capture and engine on such a video
node tests/e2e.js <camera file .y4m> <expected bpm> <pictures folder>     whole page in a browser with the video as the camera
node tests/run_engine.js <traces folder> <scans.csv>     engine against the earlier synthetic scans (three-box format)
node tests/shot_results.js <pictures folder>             pictures of the screens and the PDF
node tests/width_check.js <pictures folder>              every screen at nine widths, 320 to 1280: nothing may stick out sideways
node tests/wording_check.js <pictures folder>            phone or computer wording on phones, a tablet and laptops
```

No face picture and no test video is kept in this repository; `make_test_video.py` needs one still
picture of a face (a computer-generated one works well). `e2e`, `shot_results`, `width_check` and
`wording_check` open the page from a local server: run `python3 -m http.server 8765` in this folder first.

For wellness information only. Not a medical diagnosis.
