import { test, expect, PICK_ME_DEVICE } from '../../fixtures/pick-me-fixtures';
import { buildRunStops, isoMinutesAgo, orgClock } from '../../utils/pick-me-api-mock';
import { RIDER_TAGS, RIDER_TIMEOUTS } from '../../constants';

/**
 * Fixed Route Pick Me — Layer 1: the live status sheet, state by state.
 *
 * Each test serves a request in one state from the mock and opens its link
 * (?r=<owner key>) on the real staging route. Timed lines are reached either
 * by back-dating requested_at / responded_at (the app times them from those)
 * or, for a change on screen, with page.clock. Phone view only.
 *
 * Texts are the app's own (Rider-Web staging-ecs PickMeModal.js,
 * SEARCHING_PHASES / ASSIGNED_PHASES / ON_TRIP_MESSAGE ...).
 */
test.use({ ...PICK_ME_DEVICE });

const SHUTTLE = { shuttle_name: 'Shuttle 1', license_no: 'VSL 5585', driver_name: 'Test Driver' };

test.describe(`Pick Me — status sheet ${RIDER_TAGS.FR} ${RIDER_TAGS.PICK_ME} ${RIDER_TAGS.UI_ONLY} ${RIDER_TAGS.SAFE} ${RIDER_TAGS.REGRESSION}`, () => {

  test.describe('Looking for a driver', () => {
    test('@smoke PM_ST_001: Verify that a new request shows "Request Submitted", the stop, Call Operator, Cancel Ride and View Route', async ({ openPickMeRequest, pickMePage, pickMeConfig }) => {
      // requested a minute "from now", so a slow load cannot pass the first 30 s frame
      await openPickMeRequest({ requested_at: isoMinutesAgo(-1) });
      await expect(pickMePage.sheetHeading('Request Submitted')).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await expect(pickMePage.statusMessage).toHaveText('Looking for available drivers...');
      await expect(pickMePage.stopBand).toContainText(pickMeConfig.onDemandStop.name);
      await expect(pickMePage.callOperatorLink).toHaveAttribute('href', /^tel:\+?\d[\d-]+$/);
      await expect(pickMePage.cancelRideButton).toBeVisible();
      await expect(pickMePage.viewRouteButton).toBeVisible();
      await expect(pickMePage.shuttleRow).toBeHidden();
    });

    test('PM_ST_002: Verify that after 30 seconds the title moves on to "Finding Driver"', async ({ openPickMeRequest, pickMePage, page }) => {
      await page.clock.install();
      // Requested 20 s "from now" so a slow page load cannot use up the 30 s first.
      await openPickMeRequest({ requested_at: isoMinutesAgo(-1 / 3) });
      await expect(pickMePage.sheetHeading('Request Submitted')).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await page.clock.fastForward(51_000);
      await expect(pickMePage.sheetHeading('Finding Driver')).toBeVisible();
      await expect(pickMePage.statusMessage).toHaveText('Drivers are being notified of your request now.');
    });

    const SEARCHING = [
      { id: 'PM_ST_003', minutes: 2, message: 'An operator is working to assign your driver.' },
      { id: 'PM_ST_004', minutes: 5, message: 'Driver will accept request at a safe stop.' },
      { id: 'PM_ST_005', minutes: 10, message: 'It\'s taking a bit longer to find your driver. We appreciate your understanding!' },
      { id: 'PM_ST_006', minutes: 15, message: 'The driver has not been assigned yet. Please call the operator directly for immediate assistance.' },
    ];
    for (const phase of SEARCHING) {
      test(`${phase.id}: Verify that ${phase.minutes} minutes into the search the sheet says "${phase.message.split('.')[0]}"`, async ({ openPickMeRequest, pickMePage }) => {
        await openPickMeRequest({ requested_at: isoMinutesAgo(phase.minutes + 0.2) });
        await expect(pickMePage.sheetHeading('Finding Driver')).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
        await expect(pickMePage.statusMessage).toHaveText(phase.message);
      });
    }

    test('PM_ST_007: Verify that the expanded details show the request time, rider name with rider count, and phone', async ({ openPickMeRequest, pickMePage, pickMeConfig }) => {
      const request = await openPickMeRequest({ requested_capacity: 1, rider_name: 'Mock Rider', rider_phone: '+91-9876543210' });
      await expect(pickMePage.searchingHeading).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await expect(pickMePage.detailRows).toHaveText([
        new RegExp(`^Requested at ${orgClock(String(request.requested_at), pickMeConfig.timezone)}$`),
        'Mock Rider (1 Rider)',
        '+91-9876543210',
      ]);
    });
  });

  test.describe('Driver hand-back', () => {
    // Since the 2026-12-28 build a request back in the queue never says it was canceled: it is still open.
    test('PM_ST_008: Verify that a driver handing the request back shows "Finding You Another Driver" at once, not that it was canceled', async ({ openPickMeRequest, pickMePage }) => {
      await openPickMeRequest({ driver_cancel: { at: isoMinutesAgo(0), reason: 'Vehicle issue', ...SHUTTLE } });
      await expect(pickMePage.sheetHeading('Finding You Another Driver')).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await expect(pickMePage.statusMessage).toHaveText("We're looking for a new driver for you.");
      await expect(pickMePage.sheetHeading('Driver Canceled Your Request')).toBeHidden();
      await expect(pickMePage.shuttleRow, 'the driver who gave it back is not shown').toBeHidden();
      await expect(pickMePage.cancelRideButton, 'the rider can still cancel').toBeVisible();
    });

    test('PM_ST_009: Verify that a hand-back because the trip ended before the stop says the shuttle did not come', async ({ openPickMeRequest, pickMePage }) => {
      await openPickMeRequest({ driver_cancel: { at: isoMinutesAgo(0), reason: 'Trip ended before reaching the stop', ...SHUTTLE } });
      await expect(pickMePage.sheetHeading('Finding You Another Driver')).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await expect(pickMePage.statusMessage).toHaveText("The shuttle did not come to your stop. We're looking for another shuttle for you.");
    });

    test('PM_ST_010: Verify that a hand-back older than a minute goes straight to "Finding You Another Driver"', async ({ openPickMeRequest, pickMePage }) => {
      await openPickMeRequest({ driver_cancel: { at: isoMinutesAgo(2), reason: 'Vehicle issue', ...SHUTTLE } });
      await expect(pickMePage.sheetHeading('Finding You Another Driver')).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await expect(pickMePage.sheetHeading('Driver Canceled Your Request')).toBeHidden();
    });
  });

  test.describe('Accepted, trip not started', () => {
    test('@smoke PM_ST_011: Verify that an accepted request shows "Request Accepted", then "Driver Assigned" with the shuttle and driver after 6 seconds', async ({ openPickMeRequest, pickMePage, page }) => {
      await page.clock.install();
      // Accepted a minute "from now": the page load cannot use up the 6-second
      // "Request Accepted" frame before the check; the fake clock then moves past it.
      await openPickMeRequest({ status: 'accepted', pickup_state: 'waiting', responded_at: isoMinutesAgo(-1), ...SHUTTLE });
      await expect(pickMePage.sheetHeading('Request Accepted')).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await page.clock.fastForward(67_000);
      await expect(pickMePage.sheetHeading('Driver Assigned')).toBeVisible();
      await expect(pickMePage.statusMessage).toHaveText('Waiting for the driver to start the trip.');
      await expect(pickMePage.shuttleRow).toContainText('Shuttle 1');
      await expect(pickMePage.shuttleRow).toContainText('VSL 5585');
      await expect(pickMePage.shuttleRow).toContainText('Test Driver');
      await expect(pickMePage.cancelRideButton).toBeVisible();
    });

    test('PM_ST_012: Verify that an accepted request with no driver yet shows "Not Assigned" on the shuttle line', async ({ openPickMeRequest, pickMePage }) => {
      await openPickMeRequest({ status: 'accepted', pickup_state: 'waiting', responded_at: isoMinutesAgo(1) });
      await expect(pickMePage.sheetHeading('Driver Assigned')).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await expect(pickMePage.shuttleRow).toContainText('Not Assigned');
    });

    const ASSIGNED = [
      { id: 'PM_ST_013', minutes: 10, message: 'We\'re aware of the delay. The driver has not begun the trip. We\'ll update you soon!' },
      { id: 'PM_ST_014', minutes: 20, message: 'The driver has not started the trip yet. Please call the operator directly for immediate assistance.' },
    ];
    for (const phase of ASSIGNED) {
      test(`${phase.id}: Verify that ${phase.minutes} minutes after acceptance with no trip started the sheet shows the delay line`, async ({ openPickMeRequest, pickMePage }) => {
        await openPickMeRequest({ status: 'accepted', pickup_state: 'waiting', responded_at: isoMinutesAgo(phase.minutes + 0.2), ...SHUTTLE });
        await expect(pickMePage.sheetHeading('Driver Assigned')).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
        await expect(pickMePage.statusMessage).toHaveText(phase.message);
      });
    }

    test('PM_ST_015: Verify that a request booked on a later trip names that trip and gives no planned pickup time', async ({ openPickMeRequest, pickMePage, pickMeConfig }) => {
      const departs = isoMinutesAgo(-45);
      const planned = isoMinutesAgo(-52);
      await openPickMeRequest({ status: 'accepted', pickup_state: 'waiting', responded_at: isoMinutesAgo(1), trip_departs_at: departs, planned_pickup_at: planned, ...SHUTTLE });
      await expect(pickMePage.sheetHeading('Driver Assigned')).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await expect(pickMePage.statusMessage).toHaveText(new RegExp(`^Booked on the ${orgClock(departs, pickMeConfig.timezone)} trip\\. The driver starts it then\\.$`));
      // A Pick Me pickup is not on a timetable: "Planned pickup at" was removed in the 2026-12-25 build.
      await expect(pickMePage.detailRows.first()).toHaveText(/^Requested at /);
      await expect(pickMePage.detailRows.filter({ hasText: 'Planned pickup' })).toHaveCount(0);
    });

    test('PM_ST_016: Verify that once the booked trip is past its departure the delay lines count from the departure', async ({ openPickMeRequest, pickMePage }) => {
      await openPickMeRequest({ status: 'accepted', pickup_state: 'waiting', responded_at: isoMinutesAgo(60), trip_departs_at: isoMinutesAgo(12), ...SHUTTLE });
      await expect(pickMePage.sheetHeading('Driver Assigned')).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await expect(pickMePage.statusMessage).toHaveText('We\'re aware of the delay. The driver has not begun the trip. We\'ll update you soon!');
    });
  });

  test.describe('Trip started', () => {
    // operation_id = a trip carries the request (the app then refuses a rider cancel)
    const onTrip = () => ({
      status: 'accepted' as const,
      pickup_state: 'on_trip' as const,
      responded_at: isoMinutesAgo(8),
      operation_id: 990001,
      shuttle_serial: 'PMTEST-SERIAL',
      ...SHUTTLE,
    });

    test('@smoke PM_TRIP_001: Verify that a started trip shows "Driver on the way" with the stops before the rider\'s', async ({ openPickMeRequest, pickMePage, pickMeConfig }) => {
      await openPickMeRequest({ ...onTrip(), stops: buildRunStops(pickMeConfig, { stopsBefore: 2 }) });
      await expect(pickMePage.sheetHeading('Driver on the way')).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await expect(pickMePage.tripDescription).toHaveText('2 stops before you');
      await expect(pickMePage.shuttleRow).toContainText('Test Driver');

      await test.step('the (i) names those stops', async () => {
        await pickMePage.stopsInfoIcon.click();
        await expect(pickMePage.stopsTooltip).toHaveText(`The shuttle stops at ${pickMeConfig.regularStop.name}, Sector 58 Water Tank before yours. Times can change.`);
      });
    });

    test('PM_TRIP_002: Verify that one stop before the rider\'s reads "1 stop before you"', async ({ openPickMeRequest, pickMePage, pickMeConfig }) => {
      await openPickMeRequest({ ...onTrip(), stops: buildRunStops(pickMeConfig, { stopsBefore: 1 }) });
      await expect(pickMePage.tripDescription).toHaveText('1 stop before you', { timeout: RIDER_TIMEOUTS.FORM_LOAD });
    });

    test('PM_TRIP_003: Verify that when the rider\'s stop is next the sheet says "Be ready at next stop."', async ({ openPickMeRequest, pickMePage, pickMeConfig }) => {
      await openPickMeRequest({ ...onTrip(), stops: buildRunStops(pickMeConfig, { stopsBefore: 0 }) });
      await expect(pickMePage.tripDescription).toHaveText('Be ready at next stop.', { timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await pickMePage.stopsInfoIcon.click();
      await expect(pickMePage.stopsTooltip).toHaveText('Your stop is the shuttle\'s next stop. Times can change.');
    });

    test('PM_TRIP_004: Verify that the driver reporting arrival shows "Driver has arrived" and "Arrived"', async ({ openPickMeRequest, pickMePage, pickMeConfig }) => {
      await openPickMeRequest({ ...onTrip(), stops: buildRunStops(pickMeConfig, { stopsBefore: 0, arrived: true }) });
      await expect(pickMePage.sheetHeading('Driver has arrived')).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await expect(pickMePage.tripDescription).toHaveText('Your shuttle is at your stop.');
      await expect(pickMePage.timeBox).toHaveText('Arrived');
    });

    test('@negative PM_TRIP_005: Verify that Cancel Ride on a started trip explains the operator must cancel, and sends nothing', async ({ openPickMeRequest, pickMePage, pickMeConfig, pickMeApi, page }) => {
      await openPickMeRequest({ ...onTrip(), stops: buildRunStops(pickMeConfig) });
      await expect(pickMePage.sheetHeading('Driver on the way')).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await pickMePage.cancelRideButton.click();
      await expect(pickMePage.toast).toContainText('Your shuttle is already on its way. Please call the operator to cancel.');
      await expect(page.getByText('Reason for Cancelation?')).toBeHidden();
      expect(pickMeApi.cancels()).toHaveLength(0);
    });
  });

  test.describe('Did you get on the shuttle? (the shuttle left, the driver marked nothing)', () => {
    const left = { status: 'accepted' as const, pickup_state: 'left' as const, responded_at: isoMinutesAgo(15), operation_id: 990001, ...SHUTTLE };

    test('PM_ASK_001: Verify that a rider left unmarked is asked, and YES sends "boarded" and shows "You\'re Onboard"', async ({ openPickMeRequest, pickMePage, pickMeConfig, pickMeApi }) => {
      const request = await openPickMeRequest({ ...left, stops: buildRunStops(pickMeConfig, { departed: true }) });
      await expect(pickMePage.askTitle).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await expect(pickMePage.askRequestAgain).toBeVisible();
      await expect(pickMePage.cancelRideButton).toBeHidden();
      await pickMePage.askYes.click();
      await expect(pickMePage.sheetHeading('You\'re Onboard')).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await expect(pickMePage.onboardedMark).toBeVisible();
      expect(pickMeApi.confirms()).toHaveLength(1);
      expect(pickMeApi.confirms()[0]).toMatchObject({ body: { boarded: true }, pickMeKey: request.owner_key });
    });

    test('PM_ASK_002: Verify that REQUEST AGAIN keeps the request open and shows "Finding You Another Driver"', async ({ openPickMeRequest, pickMePage, pickMeConfig, pickMeApi }) => {
      await openPickMeRequest({ ...left, stops: buildRunStops(pickMeConfig, { departed: true }) });
      await expect(pickMePage.askTitle).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await pickMePage.askRequestAgain.click();
      await expect(pickMePage.sheetHeading('Finding You Another Driver')).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      expect(pickMeApi.confirms()).toHaveLength(1);
      expect(pickMeApi.confirms()[0]).toMatchObject({ body: { boarded: false } });
      expect(pickMeApi.creates(), 'the same request goes on, no second one is made').toHaveLength(0);
      expect(pickMeApi.cancels()).toHaveLength(0);
    });

    test('@negative PM_ASK_003: Verify that an answer the server refuses shows its message and keeps the question open', async ({ openPickMeRequest, pickMePage, pickMeConfig, pickMeApi }) => {
      pickMeApi.confirmAnswer = { json: { code: 400, message: 'This trip has already ended.', response: {} } };
      await openPickMeRequest({ ...left, stops: buildRunStops(pickMeConfig, { departed: true }) });
      await pickMePage.askYes.click({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await expect(pickMePage.toast).toContainText('This trip has already ended.');
      await expect(pickMePage.askTitle).toBeVisible();
      await expect(pickMePage.askYes).toBeEnabled();
    });
  });

  test.describe('On board', () => {
    const onboard = { status: 'accepted' as const, pickup_state: 'picked_up' as const, responded_at: isoMinutesAgo(15), operation_id: 990001, shuttle_serial: 'PMTEST-SERIAL', ...SHUTTLE };

    test('@smoke PM_TRIP_006: Verify that a picked-up rider sees "You\'re Onboard", "In Trip" and the picked stop, with no Cancel Ride', async ({ openPickMeRequest, pickMePage, pickMeConfig }) => {
      await openPickMeRequest({ ...onboard, stops: buildRunStops(pickMeConfig, { stopsBefore: 1, departed: true }) });
      await expect(pickMePage.sheetHeading('You\'re Onboard')).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await expect(pickMePage.sheet.getByText('In Trip', { exact: true })).toBeVisible();
      await expect(pickMePage.stopBand).toContainText(pickMeConfig.onDemandStop.name);
      await expect(pickMePage.stopBand).toContainText('Picked');
      // The next stop and its ETA were taken off this sheet in the 2026-12-24 build.
      await expect(pickMePage.onboardedMark).toBeVisible();
      await expect(pickMePage.cancelRideButton).toBeHidden();
    });

    test('PM_TRIP_007: Verify that on board with no stop left the sheet still shows "In Trip" and the picked stop', async ({ openPickMeRequest, pickMePage, pickMeConfig }) => {
      const stops = buildRunStops(pickMeConfig, { departed: true }).slice(0, -1);
      await openPickMeRequest({ ...onboard, stops });
      await expect(pickMePage.sheetHeading('You\'re Onboard')).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await expect(pickMePage.sheet.getByText('In Trip', { exact: true })).toBeVisible();
      await expect(pickMePage.stopBand).toContainText(pickMeConfig.onDemandStop.name);
      await expect(pickMePage.stopBand).toContainText('Picked');
      await expect(pickMePage.onboardedMark).toBeVisible();
    });
  });

  test.describe('Live updates without the socket (safety poll)', () => {
    test('PM_POLL_001: Verify that while waiting, the app re-reads the request within a minute and shows the operator\'s acceptance', async ({ openPickMeRequest, pickMePage, pickMeApi, page }) => {
      await page.clock.install();
      await openPickMeRequest();
      await expect(pickMePage.searchingHeading).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });

      pickMeApi.request = { ...pickMeApi.request!, status: 'accepted', pickup_state: 'waiting', responded_at: isoMinutesAgo(1), ...SHUTTLE };
      await page.clock.fastForward(65_000);
      await expect(pickMePage.sheetHeading('Driver Assigned')).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
    });

    test('PM_POLL_002: Verify that on a trip, the app re-reads the request within 30 seconds and shows the arrival', async ({ openPickMeRequest, pickMePage, pickMeConfig, pickMeApi, page }) => {
      await page.clock.install();
      await openPickMeRequest({
        status: 'accepted', pickup_state: 'on_trip', responded_at: isoMinutesAgo(8), operation_id: 990001, shuttle_serial: 'PMTEST-SERIAL', ...SHUTTLE,
        stops: buildRunStops(pickMeConfig, { stopsBefore: 0 }),
      });
      await expect(pickMePage.sheetHeading('Driver on the way')).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });

      pickMeApi.request = { ...pickMeApi.request!, stops: buildRunStops(pickMeConfig, { stopsBefore: 0, arrived: true }) };
      await page.clock.fastForward(35_000);
      await expect(pickMePage.sheetHeading('Driver has arrived')).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
    });
  });
});
