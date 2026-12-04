import { test as base, expect } from '../../../fixtures/test-fixtures';
import { getOrgConfig, canCreateRides, isOrgEnabled, getRiderConfig } from '../../../utils/rider-config';
import { RIDER_PATHS, RIDER_TAGS, RIDER_TIMEOUTS } from '../../../constants';

/**
 * Future Booking — My Bookings (/bookings) reached through the "Have a
 * booking?" Flight lookup.
 *
 * The Flight lookup is the only way into this page that needs no SMS code
 * (the Phone lookup sends a real OTP). HB_015 already checks that the lookup
 * lands here with the right flight number and stops; this spec covers
 * what the page then offers: the card details, View Details, search, reload
 * and the Back button. Behaviour live-verified on staging 2026-12-04.
 *
 * Each test gets its own booking from the `flightBooking` fixture below,
 * which books a Future ride with a random flight number, looks it up, and
 * cancels the ride again in teardown (also when the test fails), so no
 * test leaves an open ride behind and no test depends on another.
 *
 * (Past Trips and Profile are not covered: they are unfinished mock-ups with
 * hard-coded data and no link into them — confirmed in Rider-Web 2026-12-04.)
 */
const rc = getRiderConfig();

interface FlightBooking {
  rideCode: string;
  flightNo: string;
  riderName: string;
}

const test = base.extend<{ flightBooking: FlightBooking }>({
  flightBooking: async (
    { page, selectLocationPage, dateTimePicker, futureGuestFormSection, signInPage, myBookingsPage, confirmationPage, cancellationDialog },
    use,
    testInfo,
  ) => {
    testInfo.skip(!isOrgEnabled('futureBookingOnly'), 'Future Booking org not configured for this environment — set trackingId/stops in rider-config.ts');
    testInfo.skip(!canCreateRides(), 'Ride creation disabled on this environment');

    const cfg = getOrgConfig('futureBookingOnly');
    const flightNo = `FL${Math.floor(1000 + Math.random() * 9000)}`;

    const booked = await base.step('book a Future ride with a flight number', async () => {
      await selectLocationPage.goto(cfg.trackingId);
      await selectLocationPage.selectBothStops(cfg.stops.pickup, cfg.stops.dropoff);
      await dateTimePicker.acceptDefaultSlot();
      // acceptDefaultSlot() can move to a later day when today is sold out;
      // the Flight lookup must search the day the ride was actually booked for.
      const dateText = await dateTimePicker.getSelectedDateText();
      await selectLocationPage.clickConfirm();
      await futureGuestFormSection.waitForFormVisible();
      const { name } = await futureGuestFormSection.fillRequiredFields();
      await futureGuestFormSection.fillFlight(flightNo);
      await futureGuestFormSection.submitAndAwaitTracking();
      const rideCode = page.url().match(/\/j\/([^/]+)\/s/)?.[1];
      if (!rideCode) throw new Error(`No ride code in the tracking URL: ${page.url()}`);
      return { rideCode, name, dateText };
    });

    try {
      await base.step('look the booking up by flight number', async () => {
        await signInPage.goto({ showFlight: true, orgCode: cfg.trackingId.toLowerCase() });
        await signInPage.switchToFlightTab();
        if (booked.dateText !== 'Today') {
          const day = booked.dateText.match(/^(\d{1,2})/)?.[1];
          if (day) await signInPage.selectFlightDateByDay(day);
        }
        await signInPage.fillFlightNumber(flightNo);
        // Retries: the flight search can lag a just-created booking (see HB_015).
        await signInPage.submitFlightLookupWithRetry();
        await myBookingsPage.waitForList();
      });

      await use({ rideCode: booked.rideCode, flightNo, riderName: booked.name });
    } finally {
      await base.step('cleanup: cancel the test ride', async () => {
        await page.goto(rc.urls.ride + RIDER_PATHS.TRACKING(booked.rideCode), { waitUntil: 'domcontentloaded' });
        await confirmationPage.clickCancelRide();
        await cancellationDialog.waitForDialog();
        // Reasons are org configuration: pick one that needs no details.
        const reasons = await cancellationDialog.getConfiguredReasons();
        const reason = reasons.find((r) => !r.provideDetails) ?? reasons[0];
        if (!reason) throw new Error('Org has no enabled cancellation reasons; cannot clean up the test ride');
        await cancellationDialog.selectReason(reason.text);
        if (reason.provideDetails || await cancellationDialog.isTextareaVisible()) {
          await cancellationDialog.fillDetails('Automated test cleanup');
        }
        await cancellationDialog.submitCancel();
        await expect(page.getByText('Ride Canceled Successfully!')).toBeVisible({ timeout: RIDER_TIMEOUTS.CONFIRMATION });
      }, { box: true });
    }
  },
});

test.describe(`Future Booking — My Bookings ${RIDER_TAGS.FUTURE} ${RIDER_TAGS.CREATES_RIDE} ${RIDER_TAGS.REGRESSION}`, () => {

  test('@sanity BK_001: Verify that the booking card shows the rider name, org code and a View Details link for the ride', async ({ flightBooking, myBookingsPage, page }) => {
    const org = getOrgConfig('futureBookingOnly').trackingId;
    await expect(myBookingsPage.flightHeading).toContainText(flightBooking.flightNo, { ignoreCase: true });
    await expect(page.getByText(flightBooking.riderName, { exact: true })).toBeVisible();
    await expect(page.getByText(new RegExp(`code:\\s*${org}`, 'i'))).toBeVisible();
    await expect(myBookingsPage.linkForRide(flightBooking.rideCode)).toHaveText(/^view details$/i);
  });

  test('BK_002: Verify that View Details opens the tracking page of that ride', async ({ flightBooking, myBookingsPage, confirmationPage, page }) => {
    await myBookingsPage.linkForRide(flightBooking.rideCode).click();
    await expect(page).toHaveURL(new RegExp(`${RIDER_PATHS.TRACKING(flightBooking.rideCode)}$`), { timeout: RIDER_TIMEOUTS.CONFIRMATION });
    await expect(confirmationPage.cancelRideLink).toBeVisible({ timeout: RIDER_TIMEOUTS.CONFIRMATION });
  });

  test('BK_003: Verify that searching by part of the rider name keeps the booking in the list', async ({ flightBooking, myBookingsPage }) => {
    // The search matches guest names case-insensitively (myTrip.js filteredTrips).
    await myBookingsPage.search(flightBooking.riderName.slice(0, 5).toLowerCase());
    await expect(myBookingsPage.linkForRide(flightBooking.rideCode)).toBeVisible();
    await expect(myBookingsPage.notFoundHeading).toBeHidden();
  });

  test('@negative NEG_BK_002: Verify that a search with no matching name shows "Can\'t find your booking" until the search is cancelled', async ({ flightBooking, myBookingsPage }) => {
    await myBookingsPage.search('nomatchzzz');
    await expect(myBookingsPage.notFoundHeading).toBeVisible();
    await expect(myBookingsPage.viewBookingLinks).toHaveCount(0);

    await myBookingsPage.cancelSearch();
    await expect(myBookingsPage.searchInput).toHaveValue('');
    await expect(myBookingsPage.linkForRide(flightBooking.rideCode)).toBeVisible();
    await expect(myBookingsPage.notFoundHeading).toBeHidden();
  });

  test('BK_004: Verify that reloading My Bookings keeps the looked-up booking', async ({ flightBooking, myBookingsPage, page }) => {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await myBookingsPage.waitForList();
    await expect(myBookingsPage.linkForRide(flightBooking.rideCode)).toBeVisible();
  });

  test('BK_005: Verify that Back returns the rider to the flight lookup page', async ({ flightBooking, myBookingsPage, signInPage, page }) => {
    expect(flightBooking.rideCode).toBeTruthy();
    await myBookingsPage.backButton.click();
    await expect(page).toHaveURL(/\/sign-in\?showFlight/, { timeout: RIDER_TIMEOUTS.CONFIRMATION });
    await expect(signInPage.heading).toBeVisible();
  });
});
