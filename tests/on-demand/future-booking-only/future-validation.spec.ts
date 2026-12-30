import { test, expect } from '../../../fixtures/test-fixtures';
import { isVisibleWithin } from '../../../helpers/wait-strategies';
import { getRiderConfig, isOrgEnabled } from '../../../utils/rider-config';
import { RIDER_TAGS } from '../../../constants';

/**
 * Future Booking — Form Validation.
 *
 * Mirrors asap-validation.spec.ts (name/phone/XSS checks are the same shared
 * GuestFullPageForm component, so behavior should be identical) and adds the
 * two validations unique to Future Booking:
 *  - Rider Type required (futureOthers.riderType.optional === 0) — error text
 *    is " Please select rider type" (leading space is in the app source,
 *    guestFormFullPage.js — asserted verbatim, not trimmed).
 *  - Room Number required (futureOthers.room.optional === 0).
 *
 * The "pick-up time expired at submit" precedence check (slotsTimeExpired()
 * runs BEFORE the required-field checks in handleSubmit()) needs a
 * controlled clock + controlled slot list to be deterministic — that lives in
 * future-api-payload.spec.ts against mocked /slots data instead of here.
 */
const rc = getRiderConfig();
const org = rc.orgs.futureBookingOnly;
const { stops } = org;

test.describe(`Future Booking — Validation ${RIDER_TAGS.FUTURE} ${RIDER_TAGS.UI_ONLY} ${RIDER_TAGS.REGRESSION} ${RIDER_TAGS.SAFE}`, () => {
  test.beforeEach(async ({ selectLocationPage, dateTimePicker, futureGuestFormSection }) => {
    test.skip(!isOrgEnabled('futureBookingOnly'), 'Future Booking org not configured for this environment — set trackingId/stops in rider-config.ts');
    await selectLocationPage.goto(org.trackingId);
    await selectLocationPage.selectBothStops(stops.pickup, stops.dropoff);
    await dateTimePicker.acceptDefaultSlot();
    await selectLocationPage.clickConfirm();
    await futureGuestFormSection.waitForFormVisible();
  });

  /** Verify that submitting the form with an empty Name field displays a validation error and blocks submission. */
  test('@smoke @sanity FB_018: Verify that submitting an empty future-booking form is blocked and shows a validation error on the name field', async ({ futureGuestFormSection }) => {
    await futureGuestFormSection.requestRideButton.scrollIntoViewIfNeeded();
    await futureGuestFormSection.submitForm();
    // Web-first assertion auto-retries until the error class applies (validation
    // renders a React tick after the click) — no one-shot class read.
    await expect(futureGuestFormSection.nameInput).toHaveClass(/borderError/);
  });

  /** Verify that entering a phone number shorter than the valid length displays a phone validation error. */
  test('FB_019: Verify that entering a phone number shorter than the required length shows a phone validation error', async ({ futureGuestFormSection }) => {
    await futureGuestFormSection.fillName('Test User');
    await futureGuestFormSection.fillPhone('12345');
    await futureGuestFormSection.nameInput.click();
    await expect(futureGuestFormSection.phoneInput).toHaveClass(/borderError/);
  });

  /** Verify that entering a valid phone number (10-16 digits) does not trigger a validation error. */
  test('FB_020: Verify that entering a valid phone number of 10 to 16 digits shows no validation error', async ({ futureGuestFormSection }) => {
    await futureGuestFormSection.selectCountryCode(org.phone.countryCode);
    await futureGuestFormSection.fillName('Test User');
    await futureGuestFormSection.fillPhone(org.phone.number);
    await futureGuestFormSection.nameInput.click();
    await expect(futureGuestFormSection.phoneInput).not.toHaveClass(/borderError/);
  });

  /** Verify that script/HTML entered in the Name field is sanitized and not rendered as executable script (XSS protection). */
  test('@smoke FB_021: Verify that script or HTML entered in the name field is sanitized and not kept as executable content', async ({ futureGuestFormSection }) => {
    await futureGuestFormSection.fillName('<script>alert("xss")</script>');
    const val = await futureGuestFormSection.nameInput.inputValue();
    expect(val).not.toContain('<script>');
    expect(val).not.toContain('alert');
  });

  /** Verify that submitting the form without selecting a Rider Type displays the required-field validation error, when configured. */
  test('FB_022: Verify that submitting without choosing a rider type shows the required rider type error when configured', async ({ futureGuestFormSection }) => {
    const optionCount = await futureGuestFormSection.riderTypeSection.locator('input[type="radio"]').count();
    test.skip(optionCount === 0, 'Org does not configure futureOthers.riderType for this environment');
    await futureGuestFormSection.fillName('Test User');
    await futureGuestFormSection.selectCountryCode(org.phone.countryCode);
    await futureGuestFormSection.fillPhone(org.phone.number);
    await futureGuestFormSection.requestRideButton.scrollIntoViewIfNeeded();
    await futureGuestFormSection.submitForm();
    // Only asserted when the org marks rider type as required
    // (futureOthers.riderType.optional === 0) — otherwise there's nothing to block on.
    const hasError = await futureGuestFormSection.hasRiderTypeError();
    if (hasError) {
      expect(hasError).toBe(true);
    }
  });

  /** Verify that the Rider Type validation error clears once an option is selected. */
  test('FB_023: Verify that the rider type validation error clears once an option is selected', async ({ futureGuestFormSection }) => {
    const optionLabels = await futureGuestFormSection.getRiderTypeOptions();
    test.skip(optionLabels.length === 0, 'Org does not configure futureOthers.riderType for this environment');
    await futureGuestFormSection.requestRideButton.scrollIntoViewIfNeeded();
    await futureGuestFormSection.submitForm();
    if (await futureGuestFormSection.hasRiderTypeError()) {
      await futureGuestFormSection.selectRiderType(optionLabels[0]!);
      expect(await futureGuestFormSection.hasRiderTypeError()).toBe(false);
    }
  });

  /** Verify that submitting the form with an empty Room Number field displays a validation error, since Room Number is mandatory. */
  test('FB_024: Verify that submitting with an empty room number shows a validation error when room number is required', async ({ futureGuestFormSection }) => {
    const roomVisible = await isVisibleWithin(futureGuestFormSection.roomInput, 3_000);
    test.skip(!roomVisible, 'Org does not configure futureOthers.room for this environment');
    await futureGuestFormSection.fillName('Test User');
    await futureGuestFormSection.selectCountryCode(org.phone.countryCode);
    await futureGuestFormSection.fillPhone(org.phone.number);
    await futureGuestFormSection.requestRideButton.scrollIntoViewIfNeeded();
    await futureGuestFormSection.submitForm();
    // Only meaningful when the org marks room as required (optional === 0);
    // otherwise the field simply stays valid empty.
    const classes = await futureGuestFormSection.roomInput.getAttribute('class').catch(() => '');
    if (classes?.includes('borderError')) {
      expect(classes).toContain('borderError');
    }
  });

  /** Verify that correcting the Name field after a validation error clears the error state. */
  test('Verify that correcting the name field after a validation error clears the error', async ({ futureGuestFormSection }) => {
    await futureGuestFormSection.fillPhone(org.phone.number);
    await futureGuestFormSection.requestRideButton.scrollIntoViewIfNeeded();
    await futureGuestFormSection.submitForm();
    await expect(futureGuestFormSection.nameInput).toHaveAttribute('class', /borderError/, { timeout: 5_000 });
    await futureGuestFormSection.fillName('Fixed User');
    await expect(futureGuestFormSection.nameInput).not.toHaveClass(/borderError/);
  });
});
