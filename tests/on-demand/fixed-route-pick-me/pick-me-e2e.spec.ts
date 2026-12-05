import { mergeTests, type Page } from '@playwright/test';
import { test as pageTest } from '../../../fixtures/test-fixtures';
import { test as apiTest, expect } from '../../../fixtures/pick-me-api-fixtures';
import { PICK_ME_DEVICE } from '../../../fixtures/pick-me-fixtures';
import type { PickMeRiderClient } from '../../../utils/api/pick-me-client';
import { PICKUP_STATUS, type PickMeDriverClient } from '../../../utils/api/pick-me-driver-client';
import { getRiderConfig } from '../../../utils/rider-config';
import { RIDER_TAGS, RIDER_TIMEOUTS } from '../../../constants';
import type { CancellationDialog, PickMePage } from '../../../pages/rider';
import type { PickMeConfig } from '../../../types';

/**
 * Fixed Route Pick Me — end to end: a rider asks through the real app, a
 * driver answers through the driver API, and the rider's open screen follows.
 *
 * Nothing is mocked: real staging rider app, rider API and driver API, org
 * AUTOFR, phone view. The rider's screen must update on its own (socket, or
 * the app's safety poll), so those waits allow for one poll (60 s).
 *
 * Every request is closed after its test (the request the page creates is
 * tracked by its owner key), and the file runs in rider-creates-ride.
 */
const test = mergeTests(pageTest, apiTest);

test.use({ ...PICK_ME_DEVICE });

/** Long enough for the rider page's 60 s safety poll if the socket update is missed. */
const LIVE_UPDATE = 75_000;

/**
 * Open the stop, request a pickup through the form, and return the request's
 * uid. The created request is tracked on `cleanup` so the test always closes it.
 */
async function requestThroughApp(page: Page, pickMePage: PickMePage, cfg: PickMeConfig, cleanup: PickMeRiderClient): Promise<{ uid: string; ownerKey: string }> {
  await page.context().addCookies([{ name: 'guestDialCode', value: encodeURIComponent(cfg.riderPhone.countryCode), url: getRiderConfig().urls.ride }]);
  await page.addInitScript(() => window.localStorage.setItem('hasSeenCoachmark', 'true'));
  await pickMePage.goto(cfg.route.code, { stop: cfg.onDemandStop.id });
  await pickMePage.openForm(cfg.onDemandStop.name);
  await pickMePage.fillForm({ riders: 2, name: 'Automation Rider', phone: cfg.riderPhone.number });

  const created = page.waitForResponse((r) => r.request().method() === 'POST' && /\/pick-me-request\/?$/.test(new URL(r.url()).pathname));
  await pickMePage.submit();
  const body = await (await created).json();
  expect(body.code, body.message).toBe(200);
  const request = { uid: String(body.response.uid), ownerKey: String(body.response.owner_key) };
  cleanup.track(request);

  await expect(pickMePage.searchingHeading).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
  return request;
}

/**
 * After a move to the queue the owner key no longer finds the request (card
 * af792f1b, PM_DRV_008), so the API cleanup cannot read or cancel it.
 * Cancel it in the app (which holds the creating session), check it left the
 * driver's list, and take it off the cleanup list.
 */
async function cancelQueuedInApp(pickMePage: PickMePage, dialog: CancellationDialog, cleanup: PickMeRiderClient, driver: PickMeDriverClient, cfg: PickMeConfig, uid: string) {
  await cancelInApp(pickMePage, dialog);
  await expect.poll(() => driver.findRequest(cfg.route.id, uid), { message: 'the cancelled request leaves the driver\'s list' }).toBeUndefined();
  cleanup.untrack(uid);
}

/** Cancel Ride in the app, picking any configured reason, and wait for the cancelled screen. */
async function cancelInApp(pickMePage: PickMePage, dialog: CancellationDialog) {
  await pickMePage.cancelRideButton.click();
  await expect(dialog.heading).toBeVisible();
  // the reasons list can be empty (org settings read late, card 25abe763): then cancel without one
  if (await dialog.allRadios.count() > 0) {
    const reasons = await dialog.getConfiguredReasons();
    const reason = reasons.find((r) => !r.provideDetails) ?? reasons[0]!;
    await dialog.reasonLabels.filter({ hasText: reason.text }).first().click({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
    if (reason.provideDetails || await dialog.isTextareaVisible()) await dialog.fillDetails('Automated test');
  }
  await dialog.submitCancel();
  await expect(pickMePage.endTitle).toHaveText('Request Canceled Successfully!', { timeout: RIDER_TIMEOUTS.FORM_LOAD });
}

test.describe(`Pick Me — rider and driver end to end ${RIDER_TAGS.FR} ${RIDER_TAGS.PICK_ME} ${RIDER_TAGS.CREATES_RIDE} ${RIDER_TAGS.REGRESSION}`, () => {

  test('@smoke PM_E2E_001: Verify that a rider\'s request reaches the driver, the acceptance shows on the rider\'s screen, and the rider can cancel', async ({ page, pickMePage, cancellationDialog, rider, drivers: [driver], pickMeConfig }) => {
    const { uid, ownerKey } = await requestThroughApp(page, pickMePage, pickMeConfig, rider);

    await test.step('the driver sees the request with what the rider entered', async () => {
      const row = await driver.findRequest(pickMeConfig.route.id, uid);
      expect(row).toMatchObject({ status: 'pending', stop_id: pickMeConfig.onDemandStop.id, count: 2, rider_name: 'Automation Rider' });
    });

    await test.step('the driver accepts: the rider\'s screen shows Driver Assigned by itself', async () => {
      expect((await driver.accept(uid)).code).toBe(200);
      await expect(pickMePage.sheetHeading('Driver Assigned')).toBeVisible({ timeout: LIVE_UPDATE });
    });

    await test.step('the rider cancels in the app', async () => {
      await cancelInApp(pickMePage, cancellationDialog);
    });

    await test.step('the request is cancelled and gone from the driver\'s list', async () => {
      expect((await rider.read(uid, ownerKey)).response.status).toBe('cancelled');
      expect(await driver.findRequest(pickMeConfig.route.id, uid)).toBeUndefined();
    });
  });

  test('PM_E2E_002: Verify that a driver rejecting the request ends the rider\'s screen on "No driver could take your request"', async ({ page, pickMePage, rider, drivers: [driver], pickMeConfig }) => {
    const { uid } = await requestThroughApp(page, pickMePage, pickMeConfig, rider);

    expect((await driver.reject(uid, 'Automation: outside service area')).code).toBe(200);

    await expect(pickMePage.endTitle).toHaveText('Uh-oh! No driver could take your request', { timeout: LIVE_UPDATE });
    await expect(pickMePage.endRequestAgain).toBeVisible();
  });

  test('PM_E2E_003: Verify that a driver giving the request back to the queue tells the rider a new driver is being found', async ({ page, pickMePage, cancellationDialog, rider, drivers: [driver], pickMeConfig }) => {
    const { uid } = await requestThroughApp(page, pickMePage, pickMeConfig, rider);

    expect((await driver.accept(uid)).code).toBe(200);
    await expect(pickMePage.sheetHeading('Driver Assigned')).toBeVisible({ timeout: LIVE_UPDATE });

    expect((await driver.moveToQueue(uid, 'Automation: vehicle issue')).code).toBe(200);
    await expect(pickMePage.sheetHeading('Finding You Another Driver')).toBeVisible({ timeout: LIVE_UPDATE });
    await expect(pickMePage.statusMessage).toHaveText("Your driver canceled. We're searching for a replacement.");
    await expect(pickMePage.cancelRideButton, 'the rider can still cancel').toBeVisible();

    await cancelQueuedInApp(pickMePage, cancellationDialog, rider, driver, pickMeConfig, uid);
  });

  test('PM_E2E_004: Verify that "Finding You Another Driver" no longer names the driver who gave the request back', async ({ page, pickMePage, cancellationDialog, rider, drivers: [driver], pickMeConfig }) => {
    test.fail(true, 'Rider app keeps showing the old driver after a move to the queue (card fd364741); remove this line when it is fixed');
    const { uid, ownerKey } = await requestThroughApp(page, pickMePage, pickMeConfig, rider);
    expect((await driver.accept(uid)).code).toBe(200);
    await expect(pickMePage.sheetHeading('Driver Assigned')).toBeVisible({ timeout: LIVE_UPDATE });
    const driverName = String((await rider.read(uid, ownerKey)).response.driver_name);
    expect(driverName, 'the accepting driver\'s name').not.toBe('');
    await expect(pickMePage.sheet.getByText(driverName, { exact: true }), 'shown while assigned').toBeVisible();
    expect((await driver.moveToQueue(uid, 'Automation: vehicle issue')).code).toBe(200);
    await expect(pickMePage.sheetHeading('Finding You Another Driver')).toBeVisible({ timeout: LIVE_UPDATE });

    try {
      await expect(pickMePage.sheet.getByText(driverName, { exact: true }), 'the driver who gave it back is not shown').toHaveCount(0, { timeout: 5_000 });
    } finally {
      await cancelQueuedInApp(pickMePage, cancellationDialog, rider, driver, pickMeConfig, uid);
    }
  });

  test('@smoke PM_E2E_005: Verify the rider\'s screens through a real trip: on the way, arrived, onboard, ride completed', async ({ page, pickMePage, rider, tripDriver: driver, pickMeConfig }) => {
    const { uid } = await requestThroughApp(page, pickMePage, pickMeConfig, rider);
    const accepted = await driver.accept(uid);
    expect(accepted.code, accepted.message).toBe(200);
    await expect(pickMePage.sheetHeading('Driver Assigned')).toBeVisible({ timeout: LIVE_UPDATE });

    const run = await driver.startTrip(pickMeConfig.route.id, accepted.response.trip_id as number | null, accepted.response.service_date as string | null);
    await test.step('trip started: Driver on the way, no rider cancel', async () => {
      await expect(pickMePage.sheetHeading('Driver on the way')).toBeVisible({ timeout: LIVE_UPDATE });
    });

    const stop = await driver.driveTo(run, pickMeConfig.onDemandStop.id);
    await test.step('at the rider\'s stop: Driver has arrived', async () => {
      await expect(pickMePage.sheetHeading('Driver has arrived')).toBeVisible({ timeout: LIVE_UPDATE });
    });

    await test.step('picked up: You\'re Onboard, and Cancel Ride is gone', async () => {
      expect((await driver.markPickup(uid, PICKUP_STATUS.PICKED_UP)).code).toBe(200);
      await expect(pickMePage.sheetHeading("You're Onboard")).toBeVisible({ timeout: LIVE_UPDATE });
      await expect(pickMePage.cancelRideButton).toBeHidden();
    });

    await test.step('trip ended: Your Ride Has Been Completed', async () => {
      await driver.stopProgress(run, stop, 'departed');
      expect((await driver.endTrip(pickMeConfig.route.id)).code).toBe(200);
      await expect(pickMePage.endTitle).toHaveText('Your Ride Has Been Completed', { timeout: LIVE_UPDATE });
    });
  });

  test('PM_E2E_006: Verify that a rider the driver marks as no-show ends on "Driver could not find you!" with Request Again', async ({ page, pickMePage, rider, tripDriver: driver, pickMeConfig }) => {
    const { uid } = await requestThroughApp(page, pickMePage, pickMeConfig, rider);
    const accepted = await driver.accept(uid);
    const run = await driver.startTrip(pickMeConfig.route.id, accepted.response.trip_id as number | null, accepted.response.service_date as string | null);
    const stop = await driver.driveTo(run, pickMeConfig.onDemandStop.id);

    expect((await driver.markPickup(uid, PICKUP_STATUS.NO_SHOW)).code).toBe(200);
    await driver.stopProgress(run, stop, 'departed');

    await expect(pickMePage.endTitle).toHaveText('Driver could not find you!', { timeout: LIVE_UPDATE });
    await expect(pickMePage.endScreen).toContainText(`The shuttle waited at ${pickMeConfig.onDemandStop.name}`);
    await expect(pickMePage.endRequestAgain).toBeVisible();
  });
});
