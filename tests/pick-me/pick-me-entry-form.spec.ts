import type { Page } from '@playwright/test';
import { test, expect, PICK_ME_DEVICE } from '../../fixtures/pick-me-fixtures';
import { buildPickMeRequest, newOwnerKey } from '../../utils/pick-me-api-mock';
import { RIDER_TAGS, RIDER_TIMEOUTS } from '../../constants';

/**
 * Fixed Route Pick Me — Layer 1: where Request Pickup is offered, the
 * availability check, and the request form.
 *
 * The page is the real staging FR org (AUTOFR) and route; only the Pick Me
 * API is answered by the mock in fixtures/pick-me-fixtures.ts, so REQUEST RIDE
 * never creates a real request. Phone view only (the rider app is mobile-only).
 */
test.use({ ...PICK_ME_DEVICE });

test.describe(`Pick Me — Request Pickup and form ${RIDER_TAGS.FR} ${RIDER_TAGS.PICK_ME} ${RIDER_TAGS.UI_ONLY} ${RIDER_TAGS.SAFE} ${RIDER_TAGS.REGRESSION}`, () => {

  test.describe('Where Request Pickup is offered', () => {
    test('@smoke PM_ENTRY_001: Verify that both on-demand stops offer Request Pickup', async ({ pickMePage, pickMeConfig }) => {
      for (const stop of [pickMeConfig.onDemandStop, pickMeConfig.secondOnDemandStop]) {
        await test.step(stop.name, async () => {
          await pickMePage.goto(pickMeConfig.route.code, { stop: stop.id });
          await expect(pickMePage.stopHeading(stop.name)).toBeVisible({ timeout: RIDER_TIMEOUTS.FR_ROUTE_LOAD });
          await expect(pickMePage.requestButtonFor(stop.name)).toBeVisible();
          await expect(pickMePage.requestButtonFor(stop.name)).toHaveText('Request Pickup');
        });
      }
    });

    test('@negative PM_ENTRY_002: Verify that a regular stop does not offer Request Pickup', async ({ pickMePage, pickMeConfig }) => {
      await pickMePage.goto(pickMeConfig.route.code, { stop: pickMeConfig.regularStop.id });
      await expect(pickMePage.stopHeading(pickMeConfig.regularStop.name)).toBeVisible({ timeout: RIDER_TIMEOUTS.FR_ROUTE_LOAD });
      await expect(pickMePage.requestButtons).toHaveCount(0);
    });

    test('@negative PM_ENTRY_003: Verify that the All Routes view of a multi-route org offers no Request Pickup', async ({ pickMePage, pickMeConfig }) => {
      await pickMePage.gotoAllRoutes(pickMeConfig.orgId);
      await pickMePage.showStopCard(pickMeConfig.onDemandStop.name);
      await expect(pickMePage.onDemandNoteFor(pickMeConfig.onDemandStop.name)).toBeVisible();
      await expect(pickMePage.requestButtons).toHaveCount(0);
    });

    test('@negative PM_ENTRY_004: Verify that no stop offers Request Pickup when the org has Pick Me switched off', async ({ pickMePage, pickMeConfig, pickMeApi }) => {
      pickMeApi.orgPickMeEnabled = false;
      await pickMePage.goto(pickMeConfig.route.code, { stop: pickMeConfig.onDemandStop.id });
      await expect(pickMePage.stopHeading(pickMeConfig.onDemandStop.name)).toBeVisible({ timeout: RIDER_TIMEOUTS.FR_ROUTE_LOAD });
      await expect(pickMePage.onDemandNoteFor(pickMeConfig.onDemandStop.name)).toBeVisible();
      await expect(pickMePage.requestButtons).toHaveCount(0);
    });

    test.describe('first visit', () => {
      test.use({ showCoachmark: true });

      test('PM_ENTRY_005: Verify that the first-visit tour is shown and Request Pickup works once it is skipped', async ({ pickMePage, pickMeConfig, page }) => {
        await pickMePage.goto(pickMeConfig.route.code, { stop: pickMeConfig.onDemandStop.id });
        await expect(pickMePage.coachmark).toBeVisible({ timeout: RIDER_TIMEOUTS.FR_ROUTE_LOAD });
        await page.getByRole('button', { name: 'Skip' }).click();
        await expect(pickMePage.coachmark).toBeHidden();
        await pickMePage.openForm(pickMeConfig.onDemandStop.name);
      });
    });
  });

  test.describe('Availability check', () => {
    test.beforeEach(async ({ pickMePage, pickMeConfig }) => {
      await pickMePage.goto(pickMeConfig.route.code, { stop: pickMeConfig.onDemandStop.id });
      await expect(pickMePage.requestButtonFor(pickMeConfig.onDemandStop.name)).toBeVisible({ timeout: RIDER_TIMEOUTS.FR_ROUTE_LOAD });
    });

    test('PM_AVAIL_001: Verify that Request Pickup checks availability for the route and opens the form on that stop', async ({ pickMePage, pickMeConfig, pickMeApi, page }) => {
      await pickMePage.openForm(pickMeConfig.onDemandStop.name);
      expect(pickMeApi.availabilityChecks()).toHaveLength(1);
      expect(pickMeApi.availabilityChecks()[0]?.path).toContain('/pick-me-availability');
      await expect(page.getByText(pickMeConfig.onDemandStop.name, { exact: true }).last()).toBeVisible();
    });

    test('@negative PM_AVAIL_002: Verify that a closed Pick Me shows the API\'s message and does not open the form', async ({ pickMePage, pickMeConfig, pickMeApi }) => {
      pickMeApi.availability = { enabled: true, availability: 'schedule', open: false, reason: 'outside_hours', opens_at: null, message: 'Pick Me opens at 6:00 AM' };
      await pickMePage.requestButtonFor(pickMeConfig.onDemandStop.name).click();
      await expect(pickMePage.toast).toContainText('Pick Me opens at 6:00 AM');
      await expect(pickMePage.requestRideButton).toBeHidden();
    });

    test('@negative PM_AVAIL_003: Verify that a closed Pick Me without a message shows "Pick Me is not available right now"', async ({ pickMePage, pickMeConfig, pickMeApi }) => {
      pickMeApi.availability = { enabled: true, open: false, reason: 'closed', message: null };
      await pickMePage.requestButtonFor(pickMeConfig.onDemandStop.name).click();
      await expect(pickMePage.toast).toContainText('Pick Me is not available right now');
      await expect(pickMePage.requestRideButton).toBeHidden();
    });

    test('PM_AVAIL_004: Verify that a rider who already has a live request is taken to it instead of a new form', async ({ pickMePage, pickMeConfig, pickMeApi, page }) => {
      const existing = buildPickMeRequest(pickMeConfig);
      pickMeApi.request = existing;
      pickMeApi.availability = { open: false, reason: 'live_request', own_request: true, owner_key: existing.owner_key, message: 'You already have an active Pick Me request.' };
      await pickMePage.requestButtonFor(pickMeConfig.onDemandStop.name).click();
      await expect(pickMePage.toast).toContainText('You already have an active Pick Me request.');
      await expect(pickMePage.searchingHeading).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await expect(pickMePage.stopBand).toContainText(pickMeConfig.onDemandStop.name);
      await expect(page).toHaveURL(new RegExp(`[?&]r=${existing.owner_key}`));
      expect(pickMeApi.reads()[0]?.pickMeKey).toBe(existing.owner_key);
    });
  });

  test.describe('Request form', () => {
    test.beforeEach(async ({ pickMePage, pickMeConfig }) => {
      await pickMePage.goto(pickMeConfig.route.code, { stop: pickMeConfig.onDemandStop.id });
      await pickMePage.openForm(pickMeConfig.onDemandStop.name);
    });

    test('@smoke PM_FORM_001: Verify that the form shows Riders, Name, Phone with the org\'s +91, NOT NOW and REQUEST RIDE', async ({ pickMePage }) => {
      await expect(pickMePage.ridersSelect).toBeVisible();
      await expect(pickMePage.nameInput).toBeEditable();
      await expect(pickMePage.phoneInput).toBeEditable();
      await expect(pickMePage.phoneDialCode).toHaveText(/^\+91\b/);
      await expect(pickMePage.notNowButton).toBeVisible();
      await expect(pickMePage.requestRideButton).toHaveText('REQUEST RIDE');
    });

    test('PM_FORM_002: Verify that Riders offers 1 to 4 riders only', async ({ pickMePage }) => {
      expect(await pickMePage.getRiderOptions()).toEqual(['1 Rider', '2 Riders', '3 Riders', '4 Riders']);
    });

    test('PM_FORM_003: Verify that NOT NOW closes the form without sending a request', async ({ pickMePage, pickMeConfig, pickMeApi }) => {
      await pickMePage.notNowButton.click();
      await expect(pickMePage.requestRideButton).toBeHidden();
      await expect(pickMePage.requestButtonFor(pickMeConfig.onDemandStop.name)).toBeVisible();
      expect(pickMeApi.creates()).toHaveLength(0);
    });

    test('PM_FORM_004: Verify that REQUEST RIDE is dimmed until every field is valid, then armed', async ({ pickMePage }) => {
      await expect(pickMePage.requestRideButton).not.toHaveClass(/PickMeModal_armed__/);
      await pickMePage.fillForm({ riders: 2, name: 'Mock Rider' });
      await expect(pickMePage.requestRideButton).not.toHaveClass(/PickMeModal_armed__/);
      await pickMePage.fillForm({ phone: '9876543210' });
      await expect(pickMePage.requestRideButton).toHaveClass(/PickMeModal_armed__/);
    });

    test('@negative PM_FORM_005: Verify that tapping REQUEST RIDE on an empty form says "Select how many riders" and sends nothing', async ({ pickMePage, pickMeApi }) => {
      await pickMePage.submit();
      await expect(pickMePage.formError).toHaveText('Select how many riders');
      expect(pickMeApi.creates()).toHaveLength(0);
    });

    test('@negative PM_FORM_006: Verify that a missing name says "Enter your name" and sends nothing', async ({ pickMePage, pickMeApi }) => {
      await pickMePage.fillForm({ riders: 1, phone: '9876543210' });
      await pickMePage.submit();
      await expect(pickMePage.formError).toHaveText('Enter your name');
      expect(pickMeApi.creates()).toHaveLength(0);
    });

    test('@negative PM_FORM_007: Verify that the name field keeps letters only and at most 50 characters', async ({ pickMePage }) => {
      await pickMePage.nameInput.fill('1234_!@#');
      await expect(pickMePage.nameInput).toHaveValue('');
      await pickMePage.nameInput.fill('Mock_Rider9');
      await expect(pickMePage.nameInput).toHaveValue(/^[A-Za-z ]+$/);
      await pickMePage.nameInput.fill('A'.repeat(60));
      await expect(pickMePage.nameInput).toHaveValue('A'.repeat(50));
    });

    test('@negative PM_FORM_008: Verify that a phone number that is too short is rejected as soon as it is typed', async ({ pickMePage, pickMeApi }) => {
      await pickMePage.fillForm({ riders: 1, name: 'Mock Rider', phone: '98765' });
      await expect(pickMePage.formError).toHaveText(/phone number is too short|valid (mobile|phone) number/i);
      await expect(pickMePage.requestRideButton).not.toHaveClass(/PickMeModal_armed__/);
      await pickMePage.submit();
      expect(pickMeApi.creates()).toHaveLength(0);
    });

    test('@smoke PM_FORM_009: Verify that a valid form sends the request for this route and stop and opens the status sheet', async ({ pickMePage, pickMeConfig, pickMeApi, page }) => {
      await pickMePage.fillForm({ riders: 2, name: 'Mock Rider', phone: '9876543210' });
      await pickMePage.submit();

      await test.step('the request carries the route, stop, riders and contact', async () => {
        await expect.poll(() => pickMeApi.creates().length).toBe(1);
        expect(pickMeApi.creates()[0]?.body).toEqual({
          route_id: pickMeConfig.route.id,
          stop_id: pickMeConfig.onDemandStop.id,
          requested_capacity: 2,
          rider_name: 'Mock Rider',
          country_code: '+91',
          rider_phone: '9876543210',
          note: '',
        });
      });

      await test.step('the status sheet opens and the link to the request is in the URL', async () => {
        await expect(pickMePage.searchingHeading).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
        await expect(pickMePage.statusMessage).toHaveText('Looking for available drivers...');
        await expect(pickMePage.stopBand).toContainText(pickMeConfig.onDemandStop.name);
        await expect(page).toHaveURL(new RegExp(`[?&]r=${pickMeApi.request!.owner_key}`));
      });
    });

    test('@negative PM_FORM_010: Verify that a double tap on REQUEST RIDE sends one request and shows REQUESTING... meanwhile', async ({ pickMePage, pickMeApi }) => {
      pickMeApi.createDelayMs = 2_000;
      await pickMePage.fillForm({ riders: 1, name: 'Mock Rider', phone: '9876543210' });
      await pickMePage.requestRideButton.click();
      await expect(pickMePage.requestRideButton).toHaveText('REQUESTING...');
      await expect(pickMePage.requestRideButton).toBeDisabled();
      await pickMePage.requestRideButton.click({ force: true });
      await expect(pickMePage.searchingHeading).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      expect(pickMeApi.creates()).toHaveLength(1);
    });

    test('@negative PM_FORM_011: Verify that an error from the API is shown on the form and the form stays open', async ({ pickMePage, pickMeApi }) => {
      pickMeApi.createAnswer = () => ({ json: { code: 400, message: 'This stop is not taking requests right now.', response: {} } });
      await pickMePage.fillForm({ riders: 1, name: 'Mock Rider', phone: '9876543210' });
      await pickMePage.submit();
      await expect(pickMePage.formError).toHaveText('This stop is not taking requests right now.');
      await expect(pickMePage.requestRideButton).toHaveText('REQUEST RIDE');
      await expect(pickMePage.sheet).toBeHidden();
    });

    test('PM_FORM_012: Verify that a submit refused as "live_request" takes the rider to their existing request', async ({ pickMePage, pickMeConfig, pickMeApi, page }) => {
      const existing = buildPickMeRequest(pickMeConfig, { owner_key: newOwnerKey() });
      pickMeApi.createAnswer = () => {
        pickMeApi.request = existing;
        return { json: { code: 409, message: 'You already have an active Pick Me request.', response: { reason: 'live_request', own_request: true, owner_key: existing.owner_key } } };
      };
      await pickMePage.fillForm({ riders: 1, name: 'Mock Rider', phone: '9876543210' });
      await pickMePage.submit();
      await expect(pickMePage.toast).toContainText('You already have an active Pick Me request.');
      await expect(pickMePage.searchingHeading).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await expect(page).toHaveURL(new RegExp(`[?&]r=${existing.owner_key}`));
    });
  });

  test.describe('first visit phone country', () => {
    test.use({ riderDialCode: null });

    /** The organization-details reply; start it before opening the route. */
    const orgDetailsReply = (page: Page) =>
      page.waitForResponse((res) => res.url().includes('/organization-details') && res.ok(), { timeout: 2 * RIDER_TIMEOUTS.FR_ROUTE_LOAD });

    // The form takes the phone country from organization-details. Opened before
    // that reply is in (a slow network), it falls back to +1, keeps it and saves
    // it in the guestDialCode cookie for 7 days (countryCode.js reads the org
    // once, on mount). Which of the two came first used to decide this test, so
    // each order now has its own test. Seen 2026-12-04 and, 3 of 3, 2026-12-30.
    test('@negative PM_FORM_013: Verify that on a first visit the phone field opens on the org\'s country (+91)', async ({ page, pickMePage, pickMeConfig }) => {
      const orgDetails = orgDetailsReply(page);
      await pickMePage.goto(pickMeConfig.route.code, { stop: pickMeConfig.onDemandStop.id });
      await (await orgDetails).finished();
      await pickMePage.openForm(pickMeConfig.onDemandStop.name);
      await expect(pickMePage.phoneDialCode).toHaveText(/^\+91\b/);
    });

    test('@negative PM_FORM_014: Verify that the phone field shows the org\'s country (+91) even when the form opens before the org details arrive', async ({ page, pickMePage, pickMeConfig }) => {
      let release = () => {};
      const formOpen = new Promise<void>((resolve) => { release = resolve; });
      await page.route(/\/organization-details(\?|$)/, async (route) => {
        if (route.request().method() !== 'OPTIONS') await formOpen;
        await route.fallback();
      });
      const orgDetails = orgDetailsReply(page);
      await pickMePage.goto(pickMeConfig.route.code, { stop: pickMeConfig.onDemandStop.id });
      await pickMePage.openForm(pickMeConfig.onDemandStop.name);
      release();
      await (await orgDetails).finished();
      // Marked only here, so a failure in the steps above is still reported as one.
      test.fail(true, 'Known app bug (roadmap card 25abe763): the form stays on +1 when it opens before organization-details arrives');
      await expect(pickMePage.phoneDialCode).toHaveText(/^\+91\b/);
    });
  });
});
