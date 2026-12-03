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
   Consent tick. (Up to version 2.7 there was also an optional box for readings from a BP monitor or
   pulse oximeter; it was taken out in 2.8.)
2. Get ready: position (sitting, standing, after a walk, after exercise) and three tips.
3. Scan: face inside the oval, 60 seconds, progress shown in percent. If the face shifts during the
   minute, the page says so and the minute starts again (see While the camera is on).
4. Results: the Twin Composite Health Score (0 to 100, since version 3.0) with how many readings are in
   their typical range, then four tabs (Key vitals, Heart, Stress, Body) with a range bar for each
   reading. Download the PDF report, or scan again.

The video never leaves the phone or computer. Only the readings and the colour signal of the skin
are sent. The page works in a phone browser and a computer browser; the few sentences that name the
device ("hold the phone", "tilt the screen") change to match.

## While the camera is on

While the face is lined up, one plain instruction at a time is shown under the picture: closer, back,
centre, straight, too dark, light behind, too bright, hold still. During the minute itself only two can
come: "Hold still", and "Face not found. Look at the camera". Nothing that needs the person to move is
asked for then (see Real scans with version 2.2). Three rules keep the instructions from switching back
and forth (`js/camera.js`, `js/track.js`, `js/app.js`).

**Limits are a little wider once the face is in place.**

| Check | On the way in | Once in place |
|---|---|---|
| Distance between the eyes, as a share of the short side of the picture | 0.15 to 0.30 | 0.135 to 0.32 |
| Window around the face reaching outside the picture | up to 4% of its size | up to 8% |
| Head tilt | up to 14 degrees | up to 18 degrees |
| Brightness of the face (0 to 255) | 55 to 235 | 48 to 240 |
| Light behind: background brighter than the face by | 1.7 times (face under 100) | 1.9 times (face under 92) |

A new instruction must hold for 0.3 seconds before it replaces the one on the screen, and the countdown
goes back to lining up only when the face has been out of place for half a second.

**Hold still.**

| | |
|---|---|
| Movement | Speed of the point between the eyes, in face widths a second, averaged over 0.4 seconds |
| Message comes on | Movement over 0.25 |
| Message goes off | Movement under 0.15 |
| Basis | Real scans of 2026-12-02. A phone scan that gave a clear reading never passed 0.09; the two scans in which the person really moved reached 0.58 and 0.69 |

Up to version 2.2 the message went by the speed between two single camera frames (over 0.2). A phone
held in the hand shakes by a pixel or two from frame to frame without going anywhere, and that alone
reaches 0.2: on the phone scan above the message would have switched on or off 14 times in the minute,
and with a little more shake the line-up never held for the second and a half the countdown needs.

**Starting the minute again.**

| | |
|---|---|
| Place of the face | The average of the first second of the minute, which then follows the face slowly (in about 8 seconds) |
| Shift | The point between the eyes more than 10% of the width of the face away from its place, or the face more than 8% bigger or smaller, for half a second |
| What happens | What was recorded is let go, the message "Your face moved. The minute starts again: keep still" is shown, and the minute starts again once the face has been steady for 1.5 seconds |
| How often | At most twice in one scan; after that the scan runs to its end |
| Basis | Real scans of 2026-12-02. Three steady scans: never more than 4% of the width or 2% of the size from the place. Two scans with no reading because of movement: 26% to 28% of the width away within two seconds |

Slow drift is followed and is not a shift: on made-up traces a drift of 40% of the width over the
minute, or a sway of 4% each way, starts nothing again, and a step of 12% within a second does.
Whether the minute was started again, and the farthest the face went in the minute that was kept, are
saved with the scan.

**Checks of these rules on the whole page** (`tests/e2e.js`; the camera files are test videos changed
with `tests/move_video.py`):

| Camera file | What the page did | Heart rate shown | True heart rate |
|---|---|---|---|
| Laptop video, pulse 0.10%, face shifted by 18% of its width 20 seconds in | "Your face moved" within a second of the shift; minute started again once | 95.9 | 95.8 |
| Phone video, pulse 0.08%, face shifted by 15% of its width 20 seconds in | The same | 90.2 | 89.9 |
| Laptop video, pulse 0.06%, steady | No "Hold still"; minute not started again | 72.6 | 72.3 |
| The same video, shaking by 1 to 2 pixels from frame to frame | No "Hold still" (the rule of version 2.2 would have switched it 178 times in the minute); minute not started again | 72.7 | 72.3 |
| The same video, a bright light coming into the top of the picture 15 seconds in | Nothing about the light during the minute (version 2.2 would have shown "Turn to face a window or a lamp" for 84% of it) | 72.9 | 72.3 |
| Phone video, pulse 0.08%, steady | No "Hold still"; minute not started again | 89.7 | 89.9 |

The 0.06% laptop video shifted the same way was run five times. The minute started again every time.
Four runs gave a heart rate (72.8, 72.8, 72.8, 72.9); in the fifth only one of the three sets of skin
found the rate, so none was shown (closest rate 73). A pulse of 0.06% is at the line for this engine with or
without a shift (see Made-up scans with a weak pulse).

## What is measured and what is worked out

| Reading | Where it comes from |
|---|---|
| Heart rate | Measured by the scan (colour of the skin of the forehead, cheeks and chin). When the pulse is faint, a weak reading: the number with a line saying it may be off, no typical range and no verdict (see Weak readings) |
| Breathing rate | Read by the scan from the small movement of the face with each breath, and counted; shown as a reading with its typical range. When the scan cannot count the breaths: the usual value for the person's age, sex and heart rate, shown with a line saying so (see Estimates by formula) |
| SDNN, stress index | Measured by the scan when single heartbeats can be timed closely enough. Otherwise the usual value for the person's age, sex and heart rate, shown with a line saying so (see Estimates by formula) |
| RMSSD, pNN50 | The same; measured only on a very clean signal |
| Max, target and reserve heart rate, heart utilisation, VO2 max | Worked out from heart rate and age |
| BMI, waist-to-height, ABSI, body fat, lean mass, body water, blood volume, ideal weight, resting energy | Worked out from the details typed in |
| Blood pressure, oxygen level, mean arterial pressure | Worked out by formula; the note at the top of Key vitals says they are not measured. The scan does not measure them (see Estimates by formula) |
| Cardiac output, stroke volume | Worked out by formula from heart rate, age, height and weight (see Estimates by formula) |
| Twin Composite Health Score | Worked out from heart rate, breathing rate, stress index, oxygen level and VO2 max (see Twin Composite Health Score) |

Three kinds of reading are kept apart on the screen and in the PDF: measured (with a typical range and
a verdict), worked out from the details typed in (small tiles), and calculated (see Estimates by
formula: the number, one line under it saying where it comes from, no typical range, no verdict, not
counted in "readings in the typical range"). A reading with nothing behind it is shown as "Not
available" with what is needed to get it.
Every formula is written out in words in `js/calc.js`, and the ranges behind the bars in `js/report.js`.

## Twin Composite Health Score

Since version 3.0 the results open with the Twin Composite Health Score: one number from 0 to 100,
worked out from five readings of the report with the formula of the Twin Health Score methodology
(`compositeScore` in `js/calc.js`). The ring at the top shows it with its band; the count of readings in
their typical range, the top up to version 2.9, is the line under it. The PDF has it in a box under the
name. It is Twin's own score, so since version 3.1 no line says what it is worked out from (3.0 had
one). It is saved with every scan that has a heart rate.

| Part | Points | Basis |
|---|---|---|
| Start | 75 | Methodology |
| Heart rate | 1.8 off for every beat below 60; 0.12 off for every beat above 75 | Methodology |
| Breathing rate | 3.9 off for every breath below 12; 0.5 off for every breath above 16 | Methodology |
| Stress (0 to 1) | 29.5 x (stress - 0.55) off when the stress is above 0.55 | Methodology |
| Oxygen level | 0.65 off for every point below 98 | Methodology |
| VO2 max | 0.37 off for every point below 35 | Methodology |
| Result | Rounded to a whole number (a half goes up), kept between 0 and 100 | Methodology |

Bands: Strong 80 and above, Building 60 to 79, Low below 60.

| Reading | Taken from |
|---|---|
| Heart rate | The scan. A weak reading counts too; the score then has no band |
| Breathing rate | Counted by the scan, or else the usual value for age, sex and heart rate |
| Stress | The stress index measured by the scan, or else its usual value, put on the 0-to-1 scale (below) |
| Oxygen level | The formula estimate |
| VO2 max | Worked out from heart rate and age |

The formula was fitted on the vendor's stress index, a number from 0 to 1. The stress index of this
page (Baevsky) is on another scale, so its band gives the value:

| Stress index | Stress used | Basis |
|---|---|---|
| 150 or below (low or normal) | 0.55, nothing taken off | Top of the formula's best band |
| 151 to 500 (elevated) | 0.64 | Middle value of the vendor's stress index in 38 vendor scans (Aurae sheet, 2026-12-03) |
| Above 500 (high) | 0.71 | Highest value in the same scans |

What to know about it:

- Nothing can score above 75, so the band Strong cannot be reached. The methodology was fitted on 261
  members whose vendor scores went up to 78.
- When the scan cannot count the breaths or time single heartbeats, the breathing rate and the stress
  index are usual values and the oxygen level is a formula estimate. The score then moves mostly with
  the heart rate and the age.
- A missing reading takes nothing off. Without a heart rate there is no score, and the top of the
  results is the count of readings in their typical range, as up to version 2.9.
- Checked on the same 38 vendor scans with the vendor's own readings put in: where the vendor's
  breathing rate was 10 or more (30 scans), the formula came within 2 points of the vendor's score in 17
  and within 3 points in 24, at most 7 off; where it was 6 or 7 breaths (8 scans), the formula was 3 to
  12 points under the vendor's score.

## Estimates by formula

Blood pressure, mean arterial pressure, cardiac output, stroke volume and oxygen level are not
measured by the scan. They are worked out by formula so the report is complete. (Up to version 2.7 a
reading typed in from a BP monitor or pulse oximeter took their place; the form no longer asks for
one.) SDNN, RMSSD, pNN50 and the stress index
are measured when the scan allows it, and the breathing rate is counted when the scan shows it; when
it does not, the usual value for the person is shown.
`SHOW_ESTIMATES: false` in `js/config.js` hides all of them, and the usual breathing rate.

**How they are shown.** Since version 2.5 they look like every other reading on the screen and in the
PDF, as on the Aurae report: name, what it is, and the number. There is no "Estimate" pill or grey box
(versions 2.0 to 2.4 had both). Since version 2.7 there is no line under each number either (2.5 and
2.6 had one, for example "Worked out from your heart rate, age, height and weight, not measured"). Two
things still set them apart:

| On a calculated value | Why |
|---|---|
| The note at the top of its tab says it was worked out and not measured, for example "Blood pressure and oxygen level are worked out, not measured." on Key vitals, and "SDNN, RMSSD and pNN50 are usual values for your age, sex and heart rate this time." on Heart | The number is not a reading of the person, and the page has to say so somewhere next to it |
| No typical range, no verdict (Typical, High, Low), not counted in "readings in the typical range" | The blood pressure formula gives between 93 and 121 for everybody, and the oxygen formula 93 to 98: a verdict would tell a person with high blood pressure or low oxygen that theirs is typical |

The weak heart rate (see Weak readings) is the one number that keeps a line under it. Descriptions no
longer say what a value is worked out from either ("Fitness level." for VO2 max, in place of "Fitness
level, worked out from resting and maximum heart rate."); the tab notes say it.

For scale, the Aurae report of 2026-08-18 shows its numbers without any such line: its systolic 114 is
exactly what the same formula gives for the same heart rate, age, height and weight, and its cardiac
output (8.6 litres a minute at a heart rate of 53) means 162 ml a heartbeat, about twice what a heart
pumps at rest. Its only note is a general disclaimer on the last page.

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
  no stress level (low, normal, elevated, high) is shown with the usual value.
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
  face moves with a breath, which is known from two real scans of one person only. The others get
  the usual value for their age, sex and heart rate (next part).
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

Since version 2.5 a counted rate is shown as a reading of the scan, like the heart rate, with its typical
range (12 to 20) and a verdict. Neither has yet been checked against a device on real faces.

**Breathing rate when the scan cannot count it** (`js/calc.js`, `typicalBreathing`). The card then
shows the usual value for the person, with the line "The usual value for your age, sex and heart
rate. Your breaths could not be counted in this scan."

| Value | How it is worked out |
|---|---|
| Usual breathing rate (breaths a minute) | middle value for the age group and sex + 0.1 × (heart rate − usual heart rate), kept between 12 and 20, rounded to a whole breath |
| Middle value for the age group and sex | Men: 15.4 (39 to 48 years), 15.2 (49 to 58), 15.7 (59 to 68), 16.3 (69 to 78), 16.9 (79 to 88). Women: 15.8, 15.3, 15.9, 16.1, 17.1. Under 39 the value of the youngest group, above 88 that of the oldest |
| Usual heart rate (beats a minute) | 64 for men, 66 for women |

Source: [Rückert-Eheberg and others 2025](https://doi.org/10.1371/journal.pone.0318502), PLOS ONE,
KORA-FF4 study: breathing rate worked out from a 5-minute resting ECG in 2,224 adults aged 39 to 88 in
southern Germany. The middle values and the usual heart rates are the paper's. The 0.1 is not printed
in the paper; it is worked out from its figures (heart rate and breathing rate rose and fell together
with a rank correlation of 0.368; the middle half of the breathing rates was 3.16 wide, the middle
half of the heart rates 11.4 for women and 13.4 for men), which for bell-shaped spreads comes to 0.094
to 0.098 breaths for each beat. The figures were copied from the paper's Table 1 and text; check them
against the paper before using them elsewhere.

What this estimate can and cannot tell (`node tests/test_calc.js` checks the arithmetic):

- It says what is usual. People of the same age, sex and heart rate still differ by about 2 breaths a
  minute either way (2.2; without the heart rate 2.3). 9 in 10 people of the study were between 12
  and 20.
- It always lies between 12 and 20, so it cannot show slow or fast breathing.
- One person checked: for the phone scan of 2026-12-02 at 22:46 (man of 39, heart rate 85) it gives
  17. Scans of the same person in which the breaths could be counted read 21 and 22, and an Aurae
  report 20.
- The people of the study were at rest for an ECG and had been asked to breathe shallowly.
- The sheet keeps it in a column of its own (Breathing rate, usual value estimate), apart from the
  rates counted by the scan.

**Checking the estimates against devices.** The sheet keeps each estimate in its own column, next to
the device reading when one was typed in. The Accuracy check tab compares them: average gap between
estimate and cuff, share within 10 mmHg, and how many cuff readings of 140 or above also had an
estimate of 140 or above. Since version 2.8 the form does not ask for device readings, so these
columns stay empty for new scans, and a check against a device has to be noted by hand next to the
scan's row.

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
   to 190 beats a minute) is not shown: the rhythm may lie outside the range;
5. if that gives no reading and the person was sitting or standing at rest, looks once more within the
   resting range, 45 to 115, and gives a weak reading if a rate stands at least 0.3 clear there (see
   Weak readings). Otherwise the person is asked to scan again.

Changes of room light and camera exposure move the colour of the background as well as the skin, so
the part of the skin colour that moves with the background is taken out first. That only works well
when background and skin are read from the same frame.

## Weak readings

Since version 2.6 (engine 2.3). Real phone and laptop scans in ordinary room light give a pulse of
about 0.05% of the skin level, and at that size the rule above gives a reading in fewer than 1 scan in
10. Of the 16 real scans of 2026-12-02 and 2026-12-03, 4 gave a reading.

When the rule gives no reading and the person was sitting or standing (not after exercise or a walk,
when the heart rate may be above the resting range), the scan is looked at once more with the search
kept to 45 to 115 beats a minute. The rate found there is given as a weak reading if it stands at
least 0.3 clear of the best other rate in that range and is not at its edge.

How it is shown: the number, and under it "Read from a weak pulse signal, so it may be off."
No typical range, no verdict, not counted in "readings in the typical range". The heart utilisation
worked out from it is shown the same way. The oxygen level is worked out as for any other reading
(in version 2.6 it was left out for a weak reading, and showed "Not available"). The
line under the summary says "Scan signal: weak. For a firmer heart rate, scan again in brighter light,
with the phone resting on a table" (on a computer: "sitting still"). The PDF says "Scan signal: Weak",
and so does the sheet's Signal quality column, so weak readings can be kept apart when the data is
used.

What it gives (made-up scans with the noise of real cameras, `tests/signal_bench.js`, 2026-12-03; 200
scans at each size, 1,000 with no pulse; heart rates spread evenly from 48 to 118):

| Pulse size, % of skin level | A reading, before | A reading, with weak readings | Weak readings within 5 bpm | Within 10 bpm |
|---|---|---|---|---|
| 0.03 | none | 45 in 100 | 43 of 89 | 53 of 89 |
| 0.04 | 2 in 100 | 55 in 100 | 77 of 107 | 84 of 107 |
| 0.05 | 10 in 100 | 75 in 100 | 112 of 131 | 117 of 131 |
| 0.06 | 21 in 100 | 88 in 100 | 122 of 134 | 127 of 134 |
| 0.08 | 69 in 100 | 98 in 100 | 57 of 58 | 57 of 58 |

With no pulse at all, 371 of 1,000 scans get a weak reading (between 47 and 113). That is the price:
with a pulse this faint a weak reading cannot always be told apart from noise, which is why it is
marked as weak and given no verdict. Readings at High and Medium are as before: none with no pulse,
and none more than 3 bpm off on these scans. A higher limit gives fewer weak readings and fewer that are off:
at 0.4, 65 in 100 scans with a 0.05% pulse get a reading, 89 in 100 of the weak ones within 5 bpm, and
24 in 100 with no pulse; at 0.6, 50 in 100, 91 in 100 within 5 bpm, and 8 in 100 with no pulse. The
limit is `WEAK.CLEAR` in `js/engine.js`; `WEAK_READINGS: false` in `js/config.js` switches weak readings
off.

On the test videos, run through the whole page (`tests/e2e.js`): the 0.06% laptop video that came
out just under the line before (closest rate 72) got a weak reading of 72.1, against a true 72.2. Of
the three videos with no pulse at all, the laptop one got none (clearness 0.18 within the resting
range), the steady phone one a weak reading of 69 (0.31) and the shaky phone one 85 (0.51, from the
movement of the phone). This is the same price as above, seen on a full scan.

On the 15 real scans saved in full (one of the 16 was not), weak readings would have been given on 5
of the 11 that gave none: 84.8, 95.4, 90.7, 84.1 and 72.2. The readings that were given on the same
devices those two days were 73.9, 84.5, 84.9 and 89.9, and a pulse oximeter showed 87 to 88 a few
minutes after the 89.9 scan. The other 6 stayed at no reading (clearness under 0.2 within the resting
range).

## Accuracy on test scans

**Real scans.** The first three real scans (2026-12-02, page version 1.1, an Android phone and a
laptop) gave no reading. Their saved signals showed why: on a real camera the colour signal of the
skin was about 10 times noisier than in the test scans used until then. Version 1.1 kept only 20 to
23 of the camera's 30 frames a second, and its three skin boxes shifted a little each time the face
was found again. Version 2.0 (steps 1 to 4 above) was built from those measurements. A check of
version 2.0 against a pulse device on real faces is still to be done; the Accuracy check tab of the
sheet does it for the scans of up to version 2.7 in which a device pulse was typed in before the scan
(the form no longer asks for one since 2.8).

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
  shared by all the skin. With `&diag` the page of version 2.2 asked the camera to hold both from the
  countdown on, where the browser allows it (`HOLD_CAMERA` in `js/config.js`). It has been off since
  version 2.3 (see Real scans with version 2.2).

**Real scans with version 2.2** (2026-12-02): three laptop scans at night gave no reading, and on a
phone the messages under the picture kept alternating and no scan reached the sheet. Version
2.3 deals with the movement, its cause and the phone; what is left is the size of the pulse itself.

- The face shifted. In two of the three laptop scans the face went 26% to 28% of its width from its
  place within two seconds, 9 and 13 seconds into the minute, and the light on the skin changed by a
  fifth as it did. The colour noise in the heart-rate band was 3 to 4 times that of the steady scans.
  The page now sees the shift when it happens and starts the minute again.
- The page asked for the movement. In both of those scans a bright light was in the top of the picture
  and the face was close to the limit for "light behind". During the minute the page showed "Your face
  is in shade. Turn to face a window or a lamp": from second 6 on one scan, and 10 times on and off on
  the other, 5 of them in the first 5 seconds. The shifts followed. In the third scan the message
  never came, and the face stayed in place. Since version 2.3 nothing that needs the person to move
  is asked for during the minute: the light is checked before the countdown only.
- On the phone, two things in version 2.2 could make the messages alternate, and both are changed.
  The test link asked the camera to hold its exposure and white balance from the countdown on (new in
  2.2). A phone camera that changes its picture when told to hold
  puts the face out of place for the page, which goes back to lining up and lets the camera go; the
  next countdown asks for the hold again, and so on without end. The hold is now off
  (`HOLD_CAMERA: 'off'`), and a hold that sends the page back to lining up is not asked for a second
  time. The other is the "Hold still" message, which went by single camera frames (see While the camera
  is on). An Android phone held in the hand had given a clear reading on the test link of version
  2.1 earlier that day, before the hold was added.
- A faint pulse. The third laptop scan was steady and still gave no reading: clearness 0.82 where 1.3
  is needed, closest rate 91. This person's pulse is about 0.05% of the skin level on that camera,
  which is at the edge of what one minute can show (see Made-up scans with a weak pulse, below).

**Real scans with version 2.3** (2026-12-02, late evening). A laptop scan and a phone scan gave no
reading (clearness 0.06 and 0.21). A phone scan between them gave heart rate 85, signal Good
(clearness 1.66, all three ways of reading and all three sets of skin agreeing). In that scan no sign
of breathing stood clear of its drift (1.5 to 1.9 times, where 5 or more is needed), so the breathing
rate was left blank. Since version 2.4 the usual value for the person is shown in that case (see
Estimates by formula).

**Real scans with versions 2.4 and 2.5** (2026-12-02 late evening and 2026-12-03 morning, the same
Android phone). At night one scan gave no reading (clearness 0.17) and the next, two minutes later,
gave 89.9 (clearness 1.54); a pulse oximeter showed 87 to 88 a few minutes after. In the morning three
scans gave no reading (clearness 0.13, 0.12 and 0.32). On all three the camera was at its longest
exposure (60 ms) and gave 16 to 22 frames a second, which is what a phone camera does in dim light. The
scans did not differ in movement, face size or face brightness from those that gave a reading: the
pulse is simply at the edge of what one minute can show. That led to the weak readings of version 2.6
(see Weak readings).

**Would a longer scan read a faint pulse?** Tried, and not taken up. With a longer scan the limit on
clearness can be lower, because scans with no pulse spread less. A lower limit also lets through more
heart rates that are off.

| Scan length | Limit on clearness | No pulse: readings in 1,500 | Pulse 0.05%: readings in 200 | Of those, more than 3 bpm off | Pulse 0.06%: readings in 200 | Of those, more than 3 bpm off |
|---|---|---|---|---|---|---|
| 60 s | 1.3 | 0 | 19 | 0 | 42 | 0 |
| 90 s | 1.3 | 0 | 7 | 0 | 48 | 0 |
| 90 s | 1.1 | 0 | 16 | 0 | 58 | 0 |
| 120 s | 1.3 | 0 | 4 | 0 | 45 | 0 |
| 120 s | 1.0 | 0 | 16 | 0 | 70 | 1 |
| 120 s | 0.8 | 0 | 31 | 1 | 81 | 2 |

A two-minute scan with the limit at 1.0 reads a pulse of 0.06% 35 times in 100. Two separate
one-minute scans read it about 38 times in 100 (worked out from the 21 in 100 of one scan) with none
off, and a pulse of 0.05% about 18 times in 100 against 8. So the scan stays one minute, and a second
scan is the better use of a second minute.

**Also tried on these scans, and not taken up:** taking out of the colour signal the part that moves
with the brightness of the same skin, with skin-free parts of the picture, with the place and size of
the face, or with left-to-right and top-to-bottom patterns across the face. On the scans where the
true heart rate was known none of these made the pulse clearer, and several made it less clear. The
best fixed mix of red, green and blue found with the true rate in hand was 1.3 to 1.4 times clearer
than the mixes in use, which is too little to change what is shown.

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
steady phone, shaky phone). This is the rule for High and Medium; weak readings, since version 2.6, do
get through on scans with no pulse (see Weak readings). With movement three times as strong as on the test videos, 5 of 1,000
scans with no pulse did get a reading. Steady, rhythmic movement is the weak spot that is left. Taking
the measured movement of the face out of the colour signal was tried on real scans and did not help
(see Real scans with version 2.2).

**Made-up scans with a weak pulse** (`tests/signal_bench.js`, camera noise and movement of the size
measured on real devices; 200 scans at each size up to 0.06%, 100 above):

| Pulse size in green, % of skin level | Reading shown | Largest error |
|---|---|---|
| 0.04 | 3 of 200 | 0.3 bpm |
| 0.05 | 19 of 200 | 1.3 bpm |
| 0.06 | 42 of 200 | 2.5 bpm |
| 0.08 | 66 of 100 | 1.0 bpm |
| 0.10 | 90 of 100 | 1.4 bpm |

The real scans point to a pulse of 0.05% to 0.06% for that person on a laptop camera. A person with a
pulse that faint may need several scans. What helps is what makes the pulse larger against the noise:
a phone camera in place of an older laptop camera, bright even light on the face, and a still face.

In 135 of the 158 scans with a 0.06% pulse that got no reading, the closest rate the engine found was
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
| Scans | One row per scan attempt, with or without a reading (92 columns since version 3.0: the last three hold the Twin Composite Health Score, its band and the stress value used) |
| Accuracy check | Counts, reasons for no reading, scan heart rate against device pulse, calculated blood pressure and oxygen against device readings |
| Column guide | What every column holds and how it is worked out |
| Raw data | Exactly what the page sent, including the colour signal, so any reading can be worked out again |

Estimates have their own block of columns at the end of the Scans tab, each headed "formula
estimate" or "usual value estimate", so they are never mixed with measured or device readings.

How a scan travels: the page sends it through a Google Form that members never see. The form writes
into the Raw data tab, and the script inside the sheet (`backend/Code.gs`) checks it and adds the row
to Scans. The form takes about 32,000 characters at a time, so one scan arrives as four or five
deliveries: the scan record, then the colour signal in pieces. Since version 2.7 every delivery is kept
in the browser until it has gone, so if the page is closed while it is still sending, or there is no
connection, the rest is sent the next time the page is opened. (Up to 2.6 only a failed delivery was
kept, and parts not yet sent when the page was closed were lost.) Nothing is shown when the readings
have gone; a line is shown only when they could not be sent yet.

What is saved as the colour signal: for every frame, its time, the colour of the three sets of skin,
the colour of the background and the place of the face. With `&diag` added to the link (for example
`?org=TEST&diag`) the colour of all 36 cells for every frame is sent as well, about 20 more
deliveries, so a scan can be studied in full. Use it for test scans only. Up to version 2.6 the
results screen of such a link also showed a "Test link" box (how far the sending was, frames read, how
clear the pulse was, the closest rate found). Since 2.7 it is not shown: the same facts are saved with
the scan in the sheet (the details of the scan record in Raw data), and the sending no longer needs the
page to stay open.

To join the signal of one scan again: in Raw data, take the rows whose record says `"kind":"signal"`
with that Scan ID (and without `"what":"cells"`), order them by `part`, and join column D.

## Files

| File | What it does |
|---|---|
| `index.html`, `css/style.css` | The page |
| `js/config.js` | Settings: scan length, where scans are sent |
| `js/camera.js` | Camera, face finding, reading the face window for every frame |
| `js/track.js` | Keeping 36 skin cells on the same skin, to a small part of a pixel; the two movement rules (hold still, starting the minute again) |
| `js/engine.js` | Which cells count, heart rate, beat timing, variation readings, quality grade, breathing rate, oxygen estimate |
| `js/calc.js` | Body and heart calculations, the formula estimates of blood pressure and cardiac output, the usual heartbeat variation for age, sex and heart rate, and the Twin Composite Health Score |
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
- Twin Composite Health Score: `compositeScore` (points and bands) and `stressForScore` (stress on the
  0-to-1 scale) in `js/calc.js`. Its three columns reach the Scans tab only after `backend/Code.gs` of
  version 3.0 is pasted into the sheet's script editor and `setup` is run; until then the score is in
  the scan record in Raw data.
- Calculated values on or off: `SHOW_ESTIMATES` in `js/config.js`.
- Weak readings on or off: `WEAK_READINGS` in `js/config.js`; the limit for one (0.3) is `WEAK.CLEAR` in
  `js/engine.js` (see Weak readings for what a higher limit does). The text of the Signal quality
  column in the sheet's Column guide tab names Weak only after `backend/Code.gs` is pasted into the
  script editor again and `setup` is run; the Scans tab takes Weak as it is without that.
- Holding the camera's exposure and white balance during the scan: `HOLD_CAMERA` in `js/config.js`
  (`'off'` = never, `'test'` = only with `&diag`, `'on'` = for everyone). It is off. Before it is
  switched on it has to be tried on real phones with the exposure time and colour temperature of the
  moment given along with the hold.

## Checks

```
node tests/test_backend.js      sheet script: tabs, typed rows, no formulas from typed text, no double rows
node tests/test_calc.js         body and heart calculations and the formula estimates against a sample report; usual heartbeat variation against the published table; the Twin Composite Health Score against sums worked out by hand
node tests/test_moving.js       the "Hold still" message and starting the minute again, on made-up traces of a shaking hand, drift, sway and a shift
node tests/signal_bench.js js/engine.js --n 300 --A 0,0.06,0.1      engine on made-up cell signals: none shown without a pulse, how many with a weak one
node tests/signal_bench.js js/engine.js --n 300 --A 0.5,0.8 --broad      the same with a strong pulse: when SDNN and RMSSD are measured, and how close
node tests/breath_bench.js js/engine.js      breathing rate on made-up signs: how often a rate is given without breathing, how often and how close with it
python3 tests/make_test_video.py <folder> <name> --picture face.png --kind mac --hr 72 --pulse 0.06      a realistic test video with a known pulse
node tests/run_video.js <folder> <name>                  capture and engine on such a video
node tests/e2e.js <camera file .y4m> <expected bpm> <pictures folder>     whole page in a browser with the video as the camera
python3 tests/move_video.py <steady .y4m> <out .y4m> shift|shake|shade      the same video with the face shifting 20 seconds in, shaking like a phone in the hand, or with a bright light coming into the picture, for e2e
node tests/run_engine.js <traces folder> <scans.csv>     engine against the earlier synthetic scans (three-box format)
node tests/shot_results.js <pictures folder>             pictures of the screens and three PDFs: a clear reading, a scan with some readings missing, and a weak reading
node tests/width_check.js <pictures folder>              every screen at nine widths, 320 to 1280: nothing may stick out sideways
node tests/wording_check.js <pictures folder>            phone or computer wording on phones, a tablet and laptops
```

No face picture and no test video is kept in this repository; `make_test_video.py` needs one still
picture of a face (a computer-generated one works well). `e2e`, `shot_results`, `width_check` and
`wording_check` open the page from a local server: run `python3 -m http.server 8765` in this folder first.

For wellness information only. Not a medical diagnosis.
