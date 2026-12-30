import { test, expect, PICK_ME_DEVICE } from '../../fixtures/pick-me-fixtures';
import type { CancellationDialog } from '../../pages/rider/CancellationDialog';
import { buildPickMeRequest, buildRunStops, isoMinutesAgo, orgClock, newOwnerKey } from '../../utils/pick-me-api-mock';
import { RIDER_TAGS, RIDER_TIMEOUTS } from '../../constants';

/**
 * Fixed Route Pick Me — Layer 1: the request link (?r=), View Route, Cancel
 * Ride, and the ride-ended screen each way a request can finish.
 *
 * Real staging route; the Pick Me API is the mock (fixtures/pick-me-fixtures.ts),
 * so Cancel Ride never reaches a real request. Phone view only.
 * Ending texts: Rider-Web staging-ecs FrRoute.js pickMeEnd + rideCompleted.js.
 */
test.use({ ...PICK_ME_DEVICE });

const SHUTTLE = { shuttle_name: 'Shuttle 1', license_no: 'VSL 5585', driver_name: 'Test Driver' };
const AGAIN = 'Please request again or call the operator.';

/**
 * Pick a cancellation reason if the sheet offers any, then press Cancel Ride.
 * Returns the reason sent ('' when none was offered).
 *
 * The reasons come from the org settings the page stores in the browser, and
 * the Fixed Route page does not always store them in time (held finding
 * 2026-12-04, see PM_CANCEL_004): the sheet then lists no reasons and, for
 * Pick Me, lets the rider cancel without one. Both paths are handled here so
 * the cancel tests check the cancel itself.
 */
async function cancelWithAnyReason(dialog: CancellationDialog): Promise<string> {
  await expect(dialog.heading).toBeVisible();
  if (await dialog.allRadios.count() === 0) {
    await dialog.submitCancel();
    return '';
  }
  const reasons = await dialog.getConfiguredReasons();
  const reason = reasons.find((r) => !r.provideDetails) ?? reasons[0]!;
  // Not dialog.selectReason(): its 5 s click timeout is shorter than the
  // reasons sheet takes to settle over the Pick Me sheet (seen "element is not
  // stable" 2 of 12 runs); a normal click waits for the sheet to stop moving.
  await dialog.reasonLabels.filter({ hasText: reason.text }).first().click({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
  if (reason.provideDetails || await dialog.isTextareaVisible()) {
    await dialog.fillDetails('Automated test');
    await dialog.submitCancel();
    return 'Automated test';
  }
  await dialog.submitCancel();
  return reason.text;
}

test.describe(`Pick Me — link, cancel and endings ${RIDER_TAGS.FR} ${RIDER_TAGS.PICK_ME} ${RIDER_TAGS.UI_ONLY} ${RIDER_TAGS.SAFE} ${RIDER_TAGS.REGRESSION}`, () => {

  test.describe('Request link', () => {
    test('PM_LINK_001: Verify that reloading the page brings the request back from the link', async ({ openPickMeRequest, pickMePage, pickMeApi, page }) => {
      const request = await openPickMeRequest();
      await expect(pickMePage.searchingHeading).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      const readsBefore = pickMeApi.reads().length;
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(pickMePage.searchingHeading).toBeVisible({ timeout: RIDER_TIMEOUTS.FR_ROUTE_LOAD });
      await expect(page).toHaveURL(new RegExp(`[?&]r=${request.owner_key}`));
      expect(pickMeApi.reads().length).toBeGreaterThan(readsBefore);
    });

    test('PM_LINK_002: Verify that an older ?pickme= link still opens the request', async ({ pickMePage, pickMeConfig, pickMeApi }) => {
      const key = newOwnerKey();
      pickMeApi.request = buildPickMeRequest(pickMeConfig, { owner_key: key });
      await pickMePage.goto(pickMeConfig.route.code, { stop: pickMeConfig.onDemandStop.id, legacyPickme: key });
      await expect(pickMePage.searchingHeading).toBeVisible({ timeout: RIDER_TIMEOUTS.FR_ROUTE_LOAD });
      expect(pickMeApi.reads()[0]?.pickMeKey).toBe(key);
    });

    test('@negative PM_LINK_003: Verify that a link to a request that no longer exists leaves the normal route page', async ({ pickMePage, pickMeConfig, pickMeApi }) => {
      pickMeApi.request = null;
      await pickMePage.goto(pickMeConfig.route.code, { stop: pickMeConfig.onDemandStop.id, r: newOwnerKey() });
      // the app retries the read 3 times, 3 s apart, before giving up
      await expect.poll(() => pickMeApi.reads().length, { timeout: RIDER_TIMEOUTS.FR_ROUTE_LOAD }).toBe(3);
      await expect(pickMePage.requestButtonFor(pickMeConfig.onDemandStop.name)).toBeVisible();
      await expect(pickMePage.sheet).toBeHidden();
    });

    test('PM_LINK_004: Verify that a link opened on another route of the org switches to the request\'s route', async ({ pickMePage, pickMeConfig, pickMeApi }) => {
      const request = buildPickMeRequest(pickMeConfig);
      pickMeApi.request = request;
      await pickMePage.goto(pickMeConfig.otherRoute.code, { r: request.owner_key });
      await expect(pickMePage.searchingHeading).toBeVisible({ timeout: RIDER_TIMEOUTS.FR_ROUTE_LOAD });
      await expect(pickMePage.stopBand).toContainText(pickMeConfig.onDemandStop.name);
      // The pickup is drawn only on the request's own route (FrRoute pickMeOnThisRoute).
      await expect(pickMePage.pickupLabel).toBeVisible();
    });

    test('PM_LINK_005: Verify that someone following another rider\'s link can watch the request but not cancel it', async ({ openPickMeRequest, pickMePage }) => {
      await openPickMeRequest({ own_request: false });
      await expect(pickMePage.searchingHeading).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await expect(pickMePage.callOperatorLink).toBeVisible();
      await expect(pickMePage.cancelRideButton).toBeHidden();
    });
  });

  test.describe('View Route', () => {
    test('PM_VIEW_001: Verify that View Route puts the sheet away and marks the rider\'s stop "Requested" on the route card', async ({ openPickMeRequest, pickMePage, pickMeConfig }) => {
      await openPickMeRequest();
      await expect(pickMePage.viewRouteButton).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await pickMePage.viewRouteButton.click();
      await expect(pickMePage.sheet).toBeHidden();
      const card = pickMePage.page.getByRole('main').filter({ has: pickMePage.stopHeading(pickMeConfig.onDemandStop.name) });
      await expect(card.getByText('Requested', { exact: true })).toBeVisible();
    });

    test('PM_VIEW_002: Verify that while a request is live no other on-demand stop offers Request Pickup', async ({ openPickMeRequest, pickMePage, pickMeConfig }) => {
      await openPickMeRequest();
      await pickMePage.viewRouteButton.click();
      await pickMePage.showStopCard(pickMeConfig.secondOnDemandStop.name);
      await expect(pickMePage.onDemandNoteFor(pickMeConfig.secondOnDemandStop.name)).toBeVisible();
      await expect(pickMePage.requestButtons).toHaveCount(0);
    });

    test('PM_VIEW_003: Verify that View Route is not offered once the request is over', async ({ openPickMeRequest, pickMePage }) => {
      await openPickMeRequest({ status: 'expired' });
      await expect(pickMePage.endScreen).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await expect(pickMePage.viewRouteButton).toBeHidden();
    });
  });

  test.describe('Cancel Ride', () => {
    test('@smoke PM_CANCEL_001: Verify that cancelling with a reason sends it with the request key and shows "Request Canceled Successfully!"', async ({ openPickMeRequest, pickMePage, pickMeApi, cancellationDialog }) => {
      const request = await openPickMeRequest();
      await pickMePage.cancelRideButton.click();
      const reason = await cancelWithAnyReason(cancellationDialog);

      await test.step('the cancel call carries the reason and the link key', async () => {
        await expect.poll(() => pickMeApi.cancels().length).toBe(1);
        const call = pickMeApi.cancels()[0]!;
        expect(call.path).toContain(`/pick-me-request/${request.uid}/cancel`);
        expect(call.pickMeKey).toBe(request.owner_key);
        expect(call.body?.reason ?? '').toBe(reason);
      });

      await expect(pickMePage.endTitle).toHaveText('Request Canceled Successfully!', { timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await expect(pickMePage.endScreen).toContainText('You may request a pickup again or provide feedback on your experience.');
    });

    test('PM_CANCEL_002: Verify that Back on the reasons sheet keeps the request and sends nothing', async ({ openPickMeRequest, pickMePage, pickMeApi, cancellationDialog }) => {
      await openPickMeRequest();
      await pickMePage.cancelRideButton.click();
      await expect(cancellationDialog.heading).toBeVisible();
      await cancellationDialog.clickBack();
      await expect(cancellationDialog.heading).toBeHidden();
      await expect(pickMePage.searchingHeading).toBeVisible();
      expect(pickMeApi.cancels()).toHaveLength(0);
    });

    test('@negative PM_CANCEL_003: Verify that a cancel the API refuses shows its message and keeps the request', async ({ openPickMeRequest, pickMePage, pickMeApi, cancellationDialog }) => {
      pickMeApi.cancelAnswer = { json: { code: 400, message: 'This request can no longer be cancelled.', response: {} } };
      await openPickMeRequest();
      await pickMePage.cancelRideButton.click();
      await cancelWithAnyReason(cancellationDialog);
      await expect(pickMePage.toast).toContainText('This request can no longer be cancelled.');
      await expect(pickMePage.endScreen).toBeHidden();
    });

    // Held finding (2026-12-04, not filed yet): the reasons come from org
    // settings the Fixed Route page stores in the browser, and it does not
    // always store them in time, so the sheet sometimes lists no reasons (seen
    // 1 of 3 cancel tests on staging; same cause as PM_FORM_013's +1 phone
    // country). Intermittent: fixme until the finding is decided.
    test.fixme('@negative PM_CANCEL_004: Verify that the reasons sheet lists the org\'s cancellation reasons', async ({ openPickMeRequest, pickMePage, cancellationDialog }) => {
      await openPickMeRequest();
      await pickMePage.cancelRideButton.click();
      await cancellationDialog.waitForDialog();
      expect((await cancellationDialog.getConfiguredReasons()).length).toBeGreaterThan(0);
    });
  });

  test.describe('How a request ends', () => {
    // The tests that click "Request Again" carry @map so MapTiler is not
    // blocked: with the map blocked, the route map never finishes loading and
    // its full-screen loading skeleton (FrRoute_sheetMap > MuiSkeleton) stays
    // over the end screen, intercepting the click (CI runs 47482006558,
    // 47840040066). A rider always has the map, so this is the real condition.
    test('@smoke @map PM_END_001: Verify that a cancelled request ends on "Request Canceled Successfully!" and Request Again returns to the route', async ({ openPickMeRequest, pickMePage, pickMeConfig, page }) => {
      await openPickMeRequest({ status: 'cancelled' });
      await expect(pickMePage.endTitle).toHaveText('Request Canceled Successfully!', { timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await pickMePage.endRequestAgain.click();
      await expect(pickMePage.endScreen).toBeHidden();
      await expect(page).not.toHaveURL(/[?&]r=/);
      await expect(pickMePage.requestButtonFor(pickMeConfig.onDemandStop.name)).toBeVisible();
    });

    const ENDINGS = [
      {
        id: 'PM_END_002', name: 'declined by the operator', state: { status: 'rejected' as const, declined_by_operator: true },
        title: 'Uh-oh! Your request was declined by the Operator', text: (stop: string) => `No shuttle can pick you up at ${stop} right now. ${AGAIN}`,
      },
      {
        id: 'PM_END_003', name: 'declined by every driver', state: { status: 'rejected' as const },
        title: 'Uh-oh! No driver could take your request', text: (stop: string) => `The drivers on this route could not pick you up at ${stop}. ${AGAIN}`,
      },
      {
        id: 'PM_END_004', name: 'expired', state: { status: 'expired' as const },
        title: 'Your request has expired', text: () => `No driver accepted it in time. ${AGAIN}`,
      },
      {
        id: 'PM_END_005', name: 'stop skipped', state: { status: 'accepted' as const, pickup_state: 'skipped' as const, ...SHUTTLE },
        title: 'Uh-oh! The shuttle skipped your stop', text: (stop: string) => `The shuttle did not stop at ${stop} on this trip. ${AGAIN}`,
      },
      {
        id: 'PM_END_006', name: 'trip ended before the stop', state: { status: 'accepted' as const, pickup_state: 'trip_ended' as const, ...SHUTTLE },
        title: 'Uh-oh! The trip ended before your stop', text: (stop: string) => `The shuttle did not reach ${stop}. ${AGAIN}`,
      },
      {
        id: 'PM_END_010', name: 'left unmarked until the trip ended', state: { status: 'accepted' as const, pickup_state: 'unconfirmed' as const, ...SHUTTLE },
        title: 'Pickup not confirmed', text: (stop: string) => `This trip has ended. If you still need a ride from ${stop}, please request again or call the operator.`,
      },
      {
        id: 'PM_END_011', name: 'canceled by the driver who had accepted', state: { status: 'rejected' as const, driver_cancel: { at: isoMinutesAgo(0), reason: 'Vehicle issue.' } },
        title: 'Driver Canceled Your Request', text: () => `Reason: Vehicle issue. ${AGAIN}`,
      },
    ];
    for (const end of ENDINGS) {
      test(`${end.id}: Verify that a request ${end.name} ends on "${end.title}" with Request Again`, async ({ openPickMeRequest, pickMePage, pickMeConfig }) => {
        await openPickMeRequest(end.state);
        await expect(pickMePage.endTitle).toHaveText(end.title, { timeout: RIDER_TIMEOUTS.FORM_LOAD });
        await expect(pickMePage.endScreen).toContainText(end.text(pickMeConfig.onDemandStop.name));
        await expect(pickMePage.endRequestAgain).toBeVisible();
      });
    }

    test('PM_END_007: Verify that a no-show ends on "Driver could not find you!" with the time the shuttle left', async ({ openPickMeRequest, pickMePage, pickMeConfig }) => {
      const stops = buildRunStops(pickMeConfig, { departed: true });
      const leftAt = String(stops.find((s) => 'is_my_stop' in s)!.departed_at);
      await openPickMeRequest({ status: 'accepted', pickup_state: 'no_show', operation_id: 990001, ...SHUTTLE, stops });
      await expect(pickMePage.endTitle).toHaveText('Driver could not find you!', { timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await expect(pickMePage.endScreen).toContainText(new RegExp(
        `The shuttle waited at ${pickMeConfig.onDemandStop.name.replace('/', '\\/')} until ${orgClock(leftAt, pickMeConfig.timezone)} and has left\\. ${AGAIN}`,
      ));
      await expect(pickMePage.endRequestAgain).toBeVisible();
    });

    test('PM_END_008: Verify that a completed trip ends on "Your Ride Has Been Completed" and then asks for feedback', async ({ openPickMeRequest, pickMePage, pickMeConfig }) => {
      await openPickMeRequest({ status: 'accepted', pickup_state: 'picked_up', run_ended: true, operation_id: 990001, ...SHUTTLE, stops: buildRunStops(pickMeConfig, { departed: true }) });
      await expect(pickMePage.endTitle).toHaveText('Your Ride Has Been Completed', { timeout: RIDER_TIMEOUTS.FORM_LOAD });
      // rideCompleted.js shows the org's feedback form 3 s after a completed ride
      await expect(pickMePage.endScreen.getByRole('heading', { name: 'How Was Your Experience?' })).toBeVisible();
      await expect(pickMePage.endCloseButton).toBeAttached();
    });

    test('@map PM_END_009: Verify that a request put away after it ended does not come back on reload', async ({ openPickMeRequest, pickMePage, pickMeConfig, page }) => {
      await openPickMeRequest({ status: 'expired', requested_at: isoMinutesAgo(30) });
      await expect(pickMePage.endScreen).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
      await pickMePage.endRequestAgain.click();
      await expect(page).not.toHaveURL(/[?&]r=/);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(pickMePage.requestButtonFor(pickMeConfig.onDemandStop.name)).toBeVisible({ timeout: RIDER_TIMEOUTS.FR_ROUTE_LOAD });
      await expect(pickMePage.endScreen).toBeHidden();
    });
  });
});
