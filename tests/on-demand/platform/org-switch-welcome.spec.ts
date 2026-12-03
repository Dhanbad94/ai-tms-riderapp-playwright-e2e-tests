import { test, expect } from '../../../fixtures/test-fixtures';
import { getRiderConfig } from '../../../utils/rider-config';
import { RIDER_TAGS } from '../../../constants';

/**
 * Org welcome page: "Request shuttle" must open THIS org's booking page.
 *
 * KNOWN BUG (Bug Room card 7b4ab721, assigned to Parmar Singh, 2026-12-03):
 * Rider-Web welcome.js routes Request shuttle to localStorage "token-id"
 * instead of the org in the URL, and the welcome page never writes token-id:
 *   - a rider who last used another org is sent to THAT org's booking page;
 *   - a first-time rider (nothing stored) gets an endless spinner.
 *
 * The three scenarios that show the bug are marked test.fail(): they pass
 * while the bug exists and turn red ("expected to fail, but passed") once the
 * fix ships. That is the signal to delete the test.fail() lines. The control
 * scenario (stored org == URL org) works today and runs normally.
 *
 * Read-only and ride-free: every test stops on the location page, so it is
 * safe on production. Uses the two shared test orgs (ODASAP, ODFB).
 */
const rc = getRiderConfig();
const ASAP = rc.orgs.asapOnly.trackingId;          // ODASAP
const FB = rc.orgs.futureBookingOnly.trackingId;   // ODFB
const KNOWN_BUG = { type: 'issue', description: 'Bug Room 7b4ab721: Request shuttle uses stored token-id, not the URL org' };

/** Pretend this browser has used `org` before, the way the app records it. */
async function rememberOrg(page: import('@playwright/test').Page, org: string): Promise<void> {
  await page.goto(rc.urls.ride, { waitUntil: 'domcontentloaded' });
  await page.evaluate((v) => localStorage.setItem('token-id', v), org);
}

/** Open the org's welcome page and press Request shuttle. */
async function requestShuttleFrom(page: import('@playwright/test').Page, org: string): Promise<void> {
  await page.goto(`${rc.urls.ride}/a/${org.toLowerCase()}`, { waitUntil: 'domcontentloaded' });
  const button = page.getByRole('button', { name: /request shuttle/i });
  await expect(button).toBeEnabled({ timeout: 20_000 });
  await button.click();
}

/** The location page of `org` (the app upper- or lower-cases the code). */
function locationOf(org: string): RegExp {
  return new RegExp(`/a/${org}/location`, 'i');
}

test.describe(`Org welcome page — Request shuttle opens the right org ${RIDER_TAGS.UI_ONLY} ${RIDER_TAGS.SAFE} ${RIDER_TAGS.REGRESSION}`, () => {
  test('ORGSW_001: Verify that a first-time rider opening an org link reaches that org\'s location page', async ({ page }) => {
    test.info().annotations.push(KNOWN_BUG);
    test.fail(true, 'Known bug 7b4ab721: with no stored org the button only shows a spinner');
    await requestShuttleFrom(page, FB);
    await expect(page).toHaveURL(locationOf(FB), { timeout: 10_000 });
  });

  test('ORGSW_002: Verify that a rider who last used ODASAP and opens the ODFB link reaches ODFB, not ODASAP', async ({ page }) => {
    test.info().annotations.push(KNOWN_BUG);
    test.fail(true, 'Known bug 7b4ab721: routes to the previously used org');
    await rememberOrg(page, ASAP);
    await requestShuttleFrom(page, FB);
    await expect(page).toHaveURL(locationOf(FB), { timeout: 10_000 });
  });

  test('ORGSW_003: Verify that a rider who last used ODFB and opens the ODASAP link reaches ODASAP, not ODFB', async ({ page }) => {
    test.info().annotations.push(KNOWN_BUG);
    test.fail(true, 'Known bug 7b4ab721: routes to the previously used org');
    await rememberOrg(page, FB);
    await requestShuttleFrom(page, ASAP);
    await expect(page).toHaveURL(locationOf(ASAP), { timeout: 10_000 });
  });

  test('ORGSW_004: Verify that a returning rider opening the same org\'s link reaches that org\'s location page', async ({ page }) => {
    await rememberOrg(page, FB);
    await requestShuttleFrom(page, FB);
    await expect(page).toHaveURL(locationOf(FB), { timeout: 10_000 });
    await expect(page.getByRole('heading', { name: /Select Location/ })).toBeVisible();
  });
});
