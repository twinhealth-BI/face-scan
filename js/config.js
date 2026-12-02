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
  PAGE_VERSION: 'twin-face-scan-2.1',
  SCAN_SECONDS: 60,
  // Estimates by formula (blood pressure, mean arterial pressure, oxygen level, cardiac output, stroke volume)
  // and the breathing rate estimate. true = shown on the results screen and the PDF, marked "Estimate".
  // false = left out, and those readings say that a device is needed. They are not measurements either way.
  SHOW_ESTIMATES: true,

  FORM_ACTION: 'https://docs.google.com/forms/d/e/1FAIpQLSfCImh_FMLhWmSl3ZcliU76JvAjFCnthQINvVoziipgSVl98A/formResponse',
  ENTRY: { record: 'entry.1263414640', details: 'entry.1546343863', signal: 'entry.713392988' },
  DELIVERY_LIMIT: 28000
};
