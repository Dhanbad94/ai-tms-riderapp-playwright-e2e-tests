import { test, expect } from '../../../fixtures/test-fixtures';
import type { Page } from '@playwright/test';
import { getRiderConfig, isOrgEnabled } from '../../../utils/rider-config';
import { resetOrgDetailsCheck } from '../../../utils/org-preflight';
import { RIDER_TAGS } from '../../../constants';

/**
 * Environment preflight (utils/org-preflight.ts, called from
 * SelectLocationPage.goto): the ASAP-only org must have Future Booking OFF and
 * the future-booking org must have it ON. Staging settings have been changed
 * without notice (ODASAP showed the future-booking screen on 2026-12-23), and
 * the suite then failed on dozens of unrelated-looking timeouts. With the
 * preflight, every test that opens a drifted org fails at once with an
 * "ENVIRONMENT DRIFT" message naming the org and the setting.
 *
 * ENV_PRE_001 checks the real orgs. The NEG cases fake the drift by rewriting
 * the organization-details reply in the browser, so nothing is changed on the
 * server. Read-only and ride-free.
 */
const rc = getRiderConfig();
const ASAP_ORG = rc.orgs.asapOnly.trackingId;
const FB_ORG = rc.orgs.futureBookingOnly.trackingId;

/** Rewrite settings.future_booking.status in every organization-details reply. */
async function fakeFutureBooking(page: Page, status: boolean) {
  await page.route('**/organization-details', async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    json.response ??= {};
    json.response.settings ??= {};
    json.response.settings.future_booking ??= {};
    json.response.settings.future_booking.status = status;
    await route.fulfill({ response: res, json });
  });
}

test.describe(`Environment preflight — org booking modes ${RIDER_TAGS.UI_ONLY} ${RIDER_TAGS.SAFE} ${RIDER_TAGS.PROD} ${RIDER_TAGS.REGRESSION}`, () => {
  test.beforeEach(() => resetOrgDetailsCheck());

  test(`${RIDER_TAGS.SMOKE} ENV_PRE_001: Verify that the ASAP-only and future-booking test orgs are in the booking mode the suite expects`, async ({ selectLocationPage }) => {
    test.skip(!isOrgEnabled('asapOnly') || !isOrgEnabled('futureBookingOnly'), 'Both on-demand orgs must be configured for this environment');
    // goto() throws "ENVIRONMENT DRIFT …" when an org's mode is wrong.
    await selectLocationPage.goto(ASAP_ORG);
    await selectLocationPage.goto(FB_ORG);
  });

  test(`${RIDER_TAGS.NEGATIVE} NEG_ENV_PRE_001: Verify that an ASAP-only org reporting Future Booking ON stops the test with a clear environment-drift message`, async ({ page, selectLocationPage }) => {
    test.skip(!isOrgEnabled('asapOnly'), 'ASAP-only org not configured for this environment');
    await fakeFutureBooking(page, true);
    await expect(selectLocationPage.goto(ASAP_ORG)).rejects.toThrow(
      new RegExp(`ENVIRONMENT DRIFT .*org ${ASAP_ORG} must have Future Booking OFF.*future_booking\\.status=true`),
    );
  });

  test(`${RIDER_TAGS.NEGATIVE} NEG_ENV_PRE_002: Verify that a future-booking org reporting Future Booking OFF stops the test with a clear environment-drift message`, async ({ page, selectLocationPage }) => {
    test.skip(!isOrgEnabled('futureBookingOnly'), 'Future Booking org not configured for this environment');
    await fakeFutureBooking(page, false);
    await expect(selectLocationPage.goto(FB_ORG)).rejects.toThrow(
      new RegExp(`ENVIRONMENT DRIFT .*org ${FB_ORG} must have Future Booking ON.*future_booking\\.status=false`),
    );
  });
});
