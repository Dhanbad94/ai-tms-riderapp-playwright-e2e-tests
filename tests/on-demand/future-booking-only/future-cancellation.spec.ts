import { test, expect } from '../../../fixtures/test-fixtures';
import { getOrgConfig, getRiderConfig, canCreateRides, isOrgEnabled } from '../../../utils/rider-config';
import { RIDER_TAGS, RIDER_TIMEOUTS } from '../../../constants';
import { SelectLocationPage } from '../../../pages/rider/SelectLocationPage';
import { DateTimePicker } from '../../../pages/rider/DateTimePicker';
import { FutureGuestFormSection } from '../../../pages/rider/FutureGuestFormSection';

/**
 * Future Booking — Cancellation.
 *
 * NOTE on cancellation reasons: they are org configuration, not fixed app
 * text (see CancellationDialog.ts). FB_033 checks the dialog against the
 * org's enabled reasons. The reason-specific tests select by text, not by
 * position (positions shift when a reason is toggled or added), and skip
 * after cleaning up their ride if the org has that reason switched off.
 */
const rc = getRiderConfig();
const org = rc.orgs.futureBookingOnly;

async function submitFutureRideAndGetCode(page: import('@playwright/test').Page): Promise<string> {
  const cfg = getOrgConfig('futureBookingOnly');
  const lp = new SelectLocationPage(page);
  const dt = new DateTimePicker(page);
  const gf = new FutureGuestFormSection(page);

  await lp.goto(cfg.trackingId);
  await lp.selectBothStops(cfg.stops.pickup, cfg.stops.dropoff);
  await dt.acceptDefaultSlot();
  await lp.clickConfirm();
  await gf.waitForFormVisible();
  await gf.fillRequiredFields();
  await gf.submitAndAwaitTracking();

  const match = page.url().match(/\/j\/([^/]+)\/s/);
  if (!match || !match[1]) throw new Error(`Failed to extract ride code from URL: ${page.url()}`);
  return match[1];
}

test.describe(`Future Booking — Cancellation ${RIDER_TAGS.FUTURE} ${RIDER_TAGS.CREATES_RIDE} ${RIDER_TAGS.REGRESSION}`, () => {
  test.beforeEach(async () => {
    test.skip(!isOrgEnabled('futureBookingOnly'), 'Future Booking org not configured for this environment — set trackingId/stops in rider-config.ts');
    test.skip(!canCreateRides(), 'Ride creation disabled on this environment');
  });

  test.afterEach(async ({ page }) => {
    await page.waitForTimeout(RIDER_TIMEOUTS.RIDE_COOLDOWN);
  });

  /** Verify that the Cancel Ride feature opens the Cancellation dialogue. */
  test('@sanity FB_029: Verify that "Cancel Ride" opens the cancellation reason dialog', async ({ page, confirmationPage, cancellationDialog }) => {
    await submitFutureRideAndGetCode(page);
    await confirmationPage.clickCancelRide();
    await cancellationDialog.waitForDialog();
    const reasons = await cancellationDialog.getAllReasonTexts();
    expect(reasons.length).toBeGreaterThan(0);
  });

  /** Verify that the Cancel submit button remains disabled until a cancellation reason is selected. */
  test('FB_030: Verify that the cancel submit button stays disabled until a reason is selected', async ({ page, confirmationPage, cancellationDialog }) => {
    await submitFutureRideAndGetCode(page);
    await confirmationPage.clickCancelRide();
    await cancellationDialog.waitForDialog();
    await expect(cancellationDialog.cancelRideButton).toBeDisabled();
  });

  /** Verify that selecting a cancellation reason and confirming successfully cancels the ride. */
  test('@sanity FB_031: Verify that selecting a reason and confirming cancels the ride', async ({ page, confirmationPage, cancellationDialog }) => {
    await submitFutureRideAndGetCode(page);
    await confirmationPage.clickCancelRide();
    await cancellationDialog.waitForDialog();

    const reasons = await cancellationDialog.getAllReasonTexts();
    await cancellationDialog.selectReasonByIndex(0);

    // If the first reason requires a free-text explanation, fill it before submitting.
    if (await cancellationDialog.isTextareaVisible()) {
      await cancellationDialog.fillDetails('Automated Future Booking test cancellation');
    }
    await expect(cancellationDialog.cancelRideButton).toBeEnabled();
    await cancellationDialog.submitCancel();

    await confirmationPage.verifyRideCanceledScreen();
  });

  /** Verify that clicking Back on the cancellation dialogue closes it without cancelling the ride. */
  test('FB_032: Verify that "Back" closes the cancellation dialog without cancelling the ride', async ({ page, confirmationPage, cancellationDialog }) => {
    await submitFutureRideAndGetCode(page);
    await confirmationPage.clickCancelRide();
    await cancellationDialog.waitForDialog();
    await cancellationDialog.clickBack();
    await expect(cancellationDialog.heading).not.toBeVisible();
    // Ride should still be active — cancel link still present (not the post-cancel screen).
    await expect(confirmationPage.cancelRideLink).toBeVisible();
  });

  // ── Reasons follow the org's cancellation settings ───────────────────

  /**
   * Verify that the dialog lists exactly the reasons this org has enabled, in
   * config order. Reasons are org configuration (Rider-Web Cancelation.js
   * renders settings.cancellation_reasons filtered to `enabled`), so a fixed
   * list of five is not a valid contract: operators switch reasons off and
   * add new ones (prod ODASAP gained "Other" on 2026-12-03).
   */
  test('FB_033: Verify that the cancellation dialog lists exactly the reasons enabled in the org settings, in order', async ({ page, confirmationPage, cancellationDialog }) => {
    await submitFutureRideAndGetCode(page);
    await confirmationPage.clickCancelRide();
    await cancellationDialog.waitForDialog();
    const expected = (await cancellationDialog.getConfiguredReasons()).map((r) => r.text);
    expect(expected.length, 'org has no enabled cancellation reasons').toBeGreaterThan(0);
    expect(await cancellationDialog.getAllReasonTexts()).toEqual(expected);
  });

  /** Verify that cancelling with "Wait time was too long" succeeds. */
  test('FB_034: Verify that cancelling with "Wait time was too long" succeeds', async ({ page, confirmationPage, cancellationDialog }) => {
    await submitFutureRideAndGetCode(page);
    await confirmationPage.clickCancelRide();
    test.skip(await cancellationDialog.cancelIfReasonDisabled('Wait time was too long'), '"Wait time was too long" is switched off in this org\'s cancellation settings');
    await cancellationDialog.selectReason('Wait time was too long');
    await expect(cancellationDialog.cancelRideButton).toBeEnabled();
    await cancellationDialog.submitCancel();
    await confirmationPage.verifyRideCanceledScreen();
  });

  /** Verify that cancelling with "Change in travel plans" succeeds. */
  test('FB_035: Verify that cancelling with "Change in travel plans" succeeds', async ({ page, confirmationPage, cancellationDialog }) => {
    await submitFutureRideAndGetCode(page);
    await confirmationPage.clickCancelRide();
    test.skip(await cancellationDialog.cancelIfReasonDisabled('Change in travel plans'), '"Change in travel plans" is switched off in this org\'s cancellation settings');
    await cancellationDialog.selectReason('Change in travel plans');
    await expect(cancellationDialog.cancelRideButton).toBeEnabled();
    await cancellationDialog.submitCancel();
    await confirmationPage.verifyRideCanceledScreen();
  });

  /** Verify that cancelling with "Found alternative ride" succeeds. */
  test('FB_036: Verify that cancelling with "Found alternative ride" succeeds', async ({ page, confirmationPage, cancellationDialog }) => {
    await submitFutureRideAndGetCode(page);
    await confirmationPage.clickCancelRide();
    test.skip(await cancellationDialog.cancelIfReasonDisabled('Found alternative ride'), '"Found alternative ride" is switched off in this org\'s cancellation settings');
    await cancellationDialog.selectReason('Found alternative ride');
    await expect(cancellationDialog.cancelRideButton).toBeEnabled();
    await cancellationDialog.submitCancel();
    await confirmationPage.verifyRideCanceledScreen();
  });

  /** Verify that "App or technical issue" reveals a required details textarea and keeps submit disabled until it's filled. */
  test('FB_037: Verify that "App or technical issue" requires details before the submit button enables', async ({ page, confirmationPage, cancellationDialog }) => {
    await submitFutureRideAndGetCode(page);
    await confirmationPage.clickCancelRide();
    test.skip(await cancellationDialog.cancelIfReasonDisabled('App or technical issue'), '"App or technical issue" is switched off in this org\'s cancellation settings');
    await cancellationDialog.selectReason('App or technical issue');
    expect(await cancellationDialog.isTextareaVisible()).toBe(true);
    await expect(cancellationDialog.cancelRideButton).toBeDisabled();
    await cancellationDialog.fillDetails('Automated Future Booking test cancellation — app issue');
    await expect(cancellationDialog.cancelRideButton).toBeEnabled();
  });

  /** Verify that cancelling with "App or technical issue" plus required details succeeds. */
  test('FB_038: Verify that cancelling with "App or technical issue" plus details succeeds', async ({ page, confirmationPage, cancellationDialog }) => {
    await submitFutureRideAndGetCode(page);
    await confirmationPage.clickCancelRide();
    test.skip(await cancellationDialog.cancelIfReasonDisabled('App or technical issue'), '"App or technical issue" is switched off in this org\'s cancellation settings');
    await cancellationDialog.selectReason('App or technical issue');
    await cancellationDialog.fillDetails('Automated Future Booking test cancellation — app issue');
    await cancellationDialog.submitCancel();
    await confirmationPage.verifyRideCanceledScreen();
  });
});
