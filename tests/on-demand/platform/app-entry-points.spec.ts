import { test, expect } from '../../../fixtures/test-fixtures';
import { getRiderConfig } from '../../../utils/rider-config';
import { RIDER_PATHS, RIDER_TAGS, RIDER_TIMEOUTS } from '../../../constants';

/**
 * App entry points and app-wide states that no feature spec owned:
 *  - the root page "/" (tracking-code entry);
 *  - links that point nowhere (unknown route, org or ride code);
 *  - the offline / back-online network banner;
 *  - the Terms / Privacy links;
 *  - opening My Bookings without having looked a booking up.
 *
 * Read-only and ride-free (no booking is submitted), so it runs on
 * production too. Behaviour live-verified on staging, preprod and production
 * on 2026-12-04; all three environments behaved identically.
 *
 * KNOWN BUGS (marked test.fail(): they turn red once the fix ships, which is
 * the signal to delete the test.fail() line):
 *  - NEG_LINK_003: an unknown org code on /a/<code>/location shows an empty
 *    booking page. The API answers {code:204, "Code is incorrect. Please
 *    enter another code."} but the page never says so.
 *  - NEG_LINK_004: an unknown ride code on /j/<code>/s shows an endless
 *    spinner. The API answers {code:204, "No Data Found"}.
 */
const rc = getRiderConfig();
const ASAP_ORG = rc.orgs.asapOnly.trackingId;
const UNKNOWN_ORG = 'NOPEORG99';
const UNKNOWN_RIDE = 'ZZZZZZZZ';

test.describe(`App entry points ${RIDER_TAGS.UI_ONLY} ${RIDER_TAGS.SAFE} ${RIDER_TAGS.PROD} ${RIDER_TAGS.REGRESSION}`, () => {

  test.describe('Home page — tracking code', () => {
    test.beforeEach(async ({ homePage }) => {
      await homePage.goto();
    });

    test('@smoke HOME_001: Verify that the home page shows its heading, instructions and tracking code field', async ({ homePage }) => {
      await expect(homePage.heading).toBeVisible();
      await expect(homePage.subheading).toBeVisible();
      await expect(homePage.trackingCodeInput).toBeEditable();
    });

    test('HOME_002: Verify that GO stays disabled until the tracking code has at least 2 characters', async ({ homePage }) => {
      await expect(homePage.goButton, 'GO with an empty code').toBeDisabled();
      await homePage.enterTrackingCode('O');
      await expect(homePage.goButton, 'GO with a 1-character code').toBeDisabled();
      await homePage.enterTrackingCode('OD');
      await expect(homePage.goButton, 'GO with a 2-character code').toBeEnabled();
    });

    test('@negative HOME_003: Verify that an unknown tracking code shows "Invalid tracking code" and keeps the rider on the home page', async ({ homePage, page }) => {
      await homePage.submitTrackingCode(UNKNOWN_ORG);
      await expect(homePage.errorMessage).toHaveText('Invalid tracking code');
      await expect(page).toHaveURL(rc.urls.ride + RIDER_PATHS.HOME);
      expect(await homePage.getStoredOrg(), 'an unknown code must not be remembered as the last-used org').toBeNull();
    });

    test('@smoke HOME_004: Verify that a valid tracking code opens that org and remembers it as the last-used org', async ({ homePage, page }) => {
      await homePage.submitTrackingCode(ASAP_ORG);
      await expect(page).toHaveURL(new RegExp(`/a/${ASAP_ORG}/?$`, 'i'), { timeout: RIDER_TIMEOUTS.CONFIRMATION });
      expect(await homePage.getStoredOrg()).toBe(ASAP_ORG);
    });
  });

  test.describe('Links that point nowhere', () => {
    test('@negative NEG_LINK_001: Verify that an unknown page address shows the 404 page', async ({ page, appShell }) => {
      const response = await page.goto(`${rc.urls.ride}/no-such-page-${Date.now()}`, { waitUntil: 'domcontentloaded' });
      expect(response?.status()).toBe(404);
      await expect(appShell.notFoundHeading).toBeVisible();
      await expect(appShell.notFoundMessage).toBeVisible();
    });

    test('@negative NEG_LINK_002: Verify that the welcome page of an unknown org shows the 404 page', async ({ page, appShell }) => {
      const response = await page.goto(rc.urls.ride + RIDER_PATHS.WELCOME(UNKNOWN_ORG), { waitUntil: 'domcontentloaded' });
      expect(response?.status()).toBe(404);
      await expect(appShell.notFoundHeading).toBeVisible();
    });

    test('@negative NEG_LINK_003: Verify that the booking page of an unknown org tells the rider the code is incorrect', {
      annotation: { type: 'issue', description: 'Known bug: unknown org on /a/<code>/location shows an empty booking page instead of the API\'s "Code is incorrect" message' },
    }, async ({ page }) => {
      test.fail(true, 'Known bug: the page ignores the API\'s "Code is incorrect" answer and shows an empty booking page');
      const orgDetails = page.waitForResponse((r) => r.url().includes('/organization-details'));
      await page.goto(rc.urls.ride + RIDER_PATHS.LOCATION(UNKNOWN_ORG), { waitUntil: 'domcontentloaded' });
      await test.step('the API rejects the code', async () => {
        const body = await (await orgDetails).json();
        expect(body.code, 'organization-details should reject an unknown org').toBe(204);
      });
      await test.step('the page tells the rider', async () => {
        await expect(page.getByText(/code is incorrect|invalid tracking code/i)).toBeVisible();
      });
    });

    test('@negative NEG_LINK_004: Verify that the tracking page of an unknown ride code tells the rider the ride was not found', {
      annotation: { type: 'issue', description: 'Known bug: unknown ride code on /j/<code>/s shows an endless spinner instead of the API\'s "No Data Found" result' },
    }, async ({ page }) => {
      test.fail(true, 'Known bug: the page ignores the API\'s "No Data Found" answer and spins forever');
      const rideDetails = page.waitForResponse((r) => r.url().includes(`/ride-details/${UNKNOWN_RIDE}`));
      await page.goto(rc.urls.ride + RIDER_PATHS.TRACKING(UNKNOWN_RIDE), { waitUntil: 'domcontentloaded' });
      await test.step('the API finds no ride', async () => {
        const body = await (await rideDetails).json();
        expect(body.code, 'ride-details should find nothing for an unknown code').toBe(204);
      });
      await test.step('the page tells the rider', async () => {
        await expect(page.getByText(/no data found|not found|can.t find|invalid/i)).toBeVisible();
      });
    });
  });

  test.describe('Network banner', () => {
    test.beforeEach(async ({ homePage }) => {
      await homePage.goto();
    });

    test('NET_001: Verify that losing the connection shows the offline banner', async ({ context, appShell }) => {
      await expect(appShell.offlineBanner).toBeHidden();
      await context.setOffline(true);
      await expect(appShell.offlineBanner).toBeVisible();
      await expect(appShell.offlineBanner).toContainText('reconnect automatically');
    });

    test('NET_002: Verify that reconnecting replaces the offline banner with "back online", which then hides itself', async ({ context, appShell }) => {
      await context.setOffline(true);
      await expect(appShell.offlineBanner).toBeVisible();
      await context.setOffline(false);
      await expect(appShell.backOnlineBanner).toBeVisible();
      await expect(appShell.offlineBanner).toBeHidden();
      await expect(appShell.backOnlineBanner).toBeHidden({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
    });
  });

  test.describe('Terms and Privacy links', () => {
    const terms = `${rc.urls.base}/tos`;
    const privacy = `${rc.urls.base}/privacy`;

    test('LEGAL_001: Verify that the sign-in page links to this environment\'s Terms and Privacy pages', async ({ signInPage, appShell }) => {
      await signInPage.goto();
      await expect(appShell.termsLink).toHaveAttribute('href', terms);
      await expect(appShell.privacyLink).toHaveAttribute('href', privacy);
    });

    test('LEGAL_002: Verify that the org welcome page links to this environment\'s Terms and Privacy pages', async ({ page, appShell }) => {
      await page.goto(rc.urls.ride + RIDER_PATHS.WELCOME(ASAP_ORG.toLowerCase()), { waitUntil: 'domcontentloaded' });
      await expect(appShell.termsLink).toHaveAttribute('href', terms);
      await expect(appShell.privacyLink).toHaveAttribute('href', privacy);
    });

    test('LEGAL_003: Verify that the Terms and Privacy pages open successfully', async ({ request }) => {
      for (const url of [terms, privacy]) {
        await test.step(url, async () => {
          const response = await request.get(url);
          expect(response.status(), `${url} should load`).toBe(200);
        });
      }
    });
  });

  test.describe('My Bookings without a lookup', () => {
    test('@negative NEG_BK_001: Verify that opening My Bookings without looking up a booking sends the rider to sign-in', async ({ page, signInPage }) => {
      await page.goto(`${rc.urls.ride}/bookings`, { waitUntil: 'domcontentloaded' });
      await expect(page).toHaveURL(/\/sign-in$/, { timeout: RIDER_TIMEOUTS.CONFIRMATION });
      await expect(signInPage.heading).toBeVisible();
    });
  });
});
