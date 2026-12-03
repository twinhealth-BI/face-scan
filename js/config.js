/*
 * Twin face scan - settings
 *
 * Where a scan is saved: the page sends every scan through a Google Form that members never see.
 * The form writes into the "Raw data" tab of the Google Sheet "Twin Face Scan", and the script in
 * that sheet (backend/Code.gs) adds a clean row to its "Scans" tab.
 *
 *   FORM_ACTION      the form's address for receiving answers
 *   ENTRY            the form's three questions: the record, the reading details, a piece of signal
 *   DELIVERY_LIMIT   most characters sent in one go. The form refuses anything above about 32,000,
 *                    so a scan travels as several deliveries: the record first, then the signal in pieces.
 */
window.TWIN_CONFIG = {
  PAGE_VERSION: 'twin-face-scan-3.1',
  SCAN_SECONDS: 60,
  // Estimates: blood pressure, mean arterial pressure, oxygen level, cardiac output and stroke volume by formula,
  // the breathing rate, and the usual values of SDNN, RMSSD, pNN50 and the stress index when the scan could not
  // measure them. true = shown on the results screen and the PDF, each with one line saying where it comes from.
  // false = left out, and those readings say what is needed to get them. They are not measurements either way.
  SHOW_ESTIMATES: true,
  // Weak readings (since version 2.6): when the pulse is too faint for a reading, the heart rate that stands
  // somewhat clear within the resting range, 45 to 115, is shown as a weak reading: with no typical range and no
  // verdict, and a line saying it may be off. Only for a person sitting or standing at rest. See WEAK in
  // engine.js for how often such a reading is right. true = on; false = no reading is given in that case.
  WEAK_READINGS: true,
  // Hold the camera's exposure and white balance still during the scan, where the phone allows it (camera.js, hold).
  // 'on' = every scan; 'test' = only on the test link (...&diag); 'off' = never.
  // Off since version 2.3. On the test link of version 2.2 an Android phone went back and forth between the
  // countdown and lining up on the first evening it was tried, which is what a camera does that changes its
  // picture when told to hold. Before this is switched on again it has to be tried on real phones with the
  // exposure time and the colour temperature of the moment given along with the hold.
  HOLD_CAMERA: 'off',

  FORM_ACTION: 'https://docs.google.com/forms/d/e/1FAIpQLSfCImh_FMLhWmSl3ZcliU76JvAjFCnthQINvVoziipgSVl98A/formResponse',
  ENTRY: { record: 'entry.1263414640', details: 'entry.1546343863', signal: 'entry.713392988' },
  DELIVERY_LIMIT: 28000
};
