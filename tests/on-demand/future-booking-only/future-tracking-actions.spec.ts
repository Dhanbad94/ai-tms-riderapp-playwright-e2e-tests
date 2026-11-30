import { test, expect } from '../../../fixtures/test-fixtures';
import { getOrgConfig, getRiderConfig, canCreateRides, isOrgEnabled } from '../../../utils/rider-config';
import { RIDER_TAGS, RIDER_TIMEOUTS } from '../../../constants';

/**
 * Future Booking — Tracking Screen Draggable Bottom Sheet & Post-Booking CTAs.
 *
 * The tracking card (trackingCard.js) is a REAL draggable bottom sheet
 * (onMouseDown/onTouchStart={handleDragStart}, height animates via CSS
 * transition) — not a decorative element. It carries two CTAs near the top
 * of its content, right after the status heading:
 *  - "Create New Request" — a plain <a href="{WEB_URL}/a/{orgCode}">,
 *    restarts a request for the SAME org.
 *  - "Back to Home" — a <button> (no href, JS navigation) that goes to the
 *    bare landing page instead.
 *
 * Live-verified against staging/ODFB on 2026-08-21: both CTAs are already
 * present as soon as the card renders — the drag is NOT a precondition for
 * them to exist in this app's current build (tested at both 412×915 and
 * 390×667). The drag gesture itself is still real, functional UI (the card's
 * height genuinely responds to it) and is exercised directly here rather
 * than assumed; TRACK_006/007 verify each CTA navigates correctly regardless
 * of drag state, which is what actually matters end-to-end.
 */
const rc = getRiderConfig();

/** The "Back to Home" button isn't deployed to preproduction yet (2026-11-30),
 *  so the two tests that need it are declared skipped there — declared, not
 *  skipped in the body, so the setup doesn't book a ride first. Remove once
 *  preprod ships the button. */
const BACK_TO_HOME_SKIP = 'Back to Home button not deployed to preproduction yet';
const testUnlessPreprod = rc.name === 'preproduction' ? test.skip : test;

/** Declared-skipped on staging — see future-feedback.spec.ts. */
const STAGING_FB_SKIP = 'Staging Future Booking API rejects valid slots (Invalid time slot / Booking capacity has changed) since 2026-11-30 — re-enable once fixed';
const testUnlessStaging = rc.name === 'staging' ? test.skip : test;
const org = rc.orgs.futureBookingOnly;

async function submitFutureRideAndGetCode(page: import('@playwright/test').Page): Promise<string> {
  const cfg = getOrgConfig('futureBookingOnly');
  const { SelectLocationPage } = await import('../../../pages/rider/SelectLocationPage');
  const { DateTimePicker } = await import('../../../pages/rider/DateTimePicker');
  const { FutureGuestFormSection } = await import('../../../pages/rider/FutureGuestFormSection');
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

// One real ride is created for the whole suite (RIDE-VOLUME REDUCTION): every
// test here only VIEWS the tracking screen of an active ride or follows a CTA
// away from it — none cancels or mutates the ride — so all 7 tests can reuse a
// single ride's shareable tracking URL instead of each creating its own. This
// cuts this suite from 7 real rides per run down to 1. The ride is real, so
// navigating straight to /j/{code}/s server-renders genuine tracking data (no
// fabricated payloads to drift out of sync).
let trackingUrl = '';

test.describe(`Future Booking — Tracking Actions ${RIDER_TAGS.FUTURE} ${RIDER_TAGS.CREATES_RIDE} ${RIDER_TAGS.REGRESSION}`, () => {
  test.beforeAll(async ({ browser }) => {
    if (!isOrgEnabled('futureBookingOnly') || !canCreateRides()) return;
    const page = await browser.newPage();
    try {
      const code = await submitFutureRideAndGetCode(page);
      trackingUrl = `${rc.urls.ride}/j/${code}/s`;
    } finally {
      await page.close();
    }
  });

  test.beforeEach(async ({ page, confirmationPage }) => {
    test.skip(!isOrgEnabled('futureBookingOnly'), 'Future Booking org not configured for this environment — set trackingId/stops in rider-config.ts');
    test.skip(!canCreateRides(), 'Ride creation disabled on this environment');
    // Reuse the suite's single ride: open its tracking screen fresh each test.
    await page.goto(trackingUrl, { waitUntil: 'domcontentloaded' });
    await expect(confirmationPage.dragHandle).toBeVisible({ timeout: RIDER_TIMEOUTS.CONFIRMATION });
  });

  /** Verify that the tracking screen's bottom-sheet drag handle is visible after a ride is created. */
  testUnlessStaging('@smoke TRACK_001: Verify that the tracking screen bottom-sheet drag handle is visible after a ride is created', { annotation: { type: 'skip-reason', description: STAGING_FB_SKIP } }, async ({ confirmationPage }) => {
    await expect(confirmationPage.dragHandle).toBeVisible({ timeout: RIDER_TIMEOUTS.CONFIRMATION });
  });

  /**
   * Verify that dragging the bottom sheet's handle changes the card's height
   * (a real, functional drag gesture). Live-verified: the card starts near
   * its floor height on this project's viewport (~115px, not expanded), so
   * the drag that actually moves it is UP (negative deltaY) — a drag-down
   * attempt from there has nowhere to go and correctly no-ops.
   */
  test('@sanity TRACK_002: Verify that dragging the bottom-sheet handle upward expands the tracking card height', async ({ confirmationPage }) => {
    const heightBefore = await confirmationPage.getTrackingCardHeight();
    await confirmationPage.dragBottomSheet(-300); // drag up — expand
    const heightAfter = await confirmationPage.getTrackingCardHeight();

    expect(Number.isNaN(heightBefore)).toBe(false);
    expect(Number.isNaN(heightAfter)).toBe(false);
    expect(heightAfter).toBeGreaterThan(heightBefore);
  });

  /** Verify that dragging the bottom sheet back down collapses it again from its expanded height. */
  test('TRACK_003: Verify that dragging the expanded bottom sheet back down collapses the tracking card', async ({ confirmationPage }) => {
    await confirmationPage.dragBottomSheet(-300); // expand up first
    const expandedHeight = await confirmationPage.getTrackingCardHeight();
    await confirmationPage.dragBottomSheet(300); // drag back down — collapse
    const collapsedHeight = await confirmationPage.getTrackingCardHeight();

    expect(collapsedHeight).toBeLessThan(expandedHeight);
  });

  /** Verify that "Create New Request" and "Back to Home" are both visible after dragging the personal-details sheet. */
  testUnlessPreprod('@sanity TRACK_004: Verify that "Create New Request" and "Back to Home" are both visible after dragging the bottom sheet', { annotation: { type: 'skip-reason', description: BACK_TO_HOME_SKIP } }, async ({ confirmationPage }) => {
    await confirmationPage.dragBottomSheet(-300);
    await expect(confirmationPage.createNewRequestLink).toBeVisible();
    await expect(confirmationPage.backToHomeButton).toBeVisible();
  });

  /** Verify that "Create New Request" links to the same org's request-a-ride page. */
  test('TRACK_005: Verify that "Create New Request" links to the same organisation request-a-ride page', async ({ confirmationPage }) => {
    await expect(confirmationPage.createNewRequestLink).toBeVisible({ timeout: RIDER_TIMEOUTS.CONFIRMATION });
    // Oct-2026: the request-a-ride route changed from /a/<org> to /c/<org>/1.
    await expect(confirmationPage.createNewRequestLink).toHaveAttribute(
      'href', new RegExp(`/c/${org.trackingId}/1$`, 'i')
    );
  });

  /** Verify that clicking "Create New Request" navigates to the org's Welcome/request screen. */
  test('@sanity TRACK_006: Verify that clicking "Create New Request" opens the organisation Welcome screen', async ({ page, confirmationPage }) => {
    await expect(confirmationPage.createNewRequestLink).toBeVisible({ timeout: RIDER_TIMEOUTS.CONFIRMATION });
    await confirmationPage.clickCreateNewRequest();
    // The link href is /c/<org>/1 (Oct-2026), which REDIRECTS to the org
    // Welcome screen at /a/<org> — assert the final landed URL, not the href.
    await expect(page).toHaveURL(new RegExp(`/a/${org.trackingId}$`, 'i'), { timeout: 15_000 });
  });

  /** Verify that clicking "Back to Home" navigates to the bare landing page. */
  testUnlessPreprod('@sanity TRACK_007: Verify that clicking "Back to Home" opens the bare landing page', { annotation: { type: 'skip-reason', description: BACK_TO_HOME_SKIP } }, async ({ page, confirmationPage }) => {
    await expect(confirmationPage.backToHomeButton).toBeVisible({ timeout: RIDER_TIMEOUTS.CONFIRMATION });
    await confirmationPage.clickBackToHome();
    // Live-verified: lands on the marketing site's bare root, "Here to Book
    // or Track your Shuttle?" — not the org-scoped Welcome screen.
    await expect(page).toHaveURL(/^https:\/\/[^/]+\/?$/, { timeout: 15_000 });
    await expect(page.getByRole('textbox', { name: 'Enter Tracking Code' })).toBeVisible();
  });
});
