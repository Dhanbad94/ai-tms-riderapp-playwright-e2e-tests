import { devices } from '@playwright/test';
import { test as base } from './test-fixtures';
import { getPickMeConfig, getRiderConfig } from '../utils/rider-config';
import { PickMeApiMock, buildPickMeRequest, PickMeRequestRecord } from '../utils/pick-me-api-mock';
import { RIDER_TIMEOUTS } from '../constants';
import { expect } from '@playwright/test';
import type { PickMeConfig } from '../types';

/**
 * Fixtures for the Fixed Route Pick Me specs.
 *
 *  - pickMeConfig: the FR org/route/stops for this environment. The test is
 *    skipped where Pick Me is not deployed (getPickMeConfig() is null).
 *  - pickMeApi (auto): answers every Pick Me API call from a mock BEFORE the
 *    page loads, so no test can create, read or cancel a real request.
 *  - showCoachmark (option, default false): the route page's first-visit tour
 *    covers the Request Pickup button. Tests mark it as seen
 *    (localStorage hasSeenCoachmark, FrRoute.js) unless they set this to true.
 *  - riderDialCode (option, default '+91'): the phone country the rider
 *    used before (the app's guestDialCode cookie), so the form opens on the
 *    org's +91 every time. Without it the first visit sometimes opens on +1
 *    (finding held 2026-12-04, see PM_FORM_013). null = a true first visit.
 *  - openPickMeRequest(overrides): serve a request in the given state and open
 *    its link (/i/<route>?stop=<stop>&r=<owner key>), the way a rider comes
 *    back to a request; resolves once the app has read it. Returns the record.
 */
export interface PickMeFixtures {
  pickMeConfig: PickMeConfig;
  pickMeApi: PickMeApiMock;
  showCoachmark: boolean;
  riderDialCode: string | null;
  openPickMeRequest: (overrides?: Partial<PickMeRequestRecord>) => Promise<PickMeRequestRecord>;
}

/**
 * The rider app is a phone web app (mobile view only), so Pick Me runs in a
 * phone profile: Pixel 7 viewport, touch and mobile user agent. Chromium in
 * every project, so it runs unchanged under rider-chromium too.
 */
export const { defaultBrowserType: _browser, ...PICK_ME_DEVICE } = devices['Pixel 7'];

export const test = base.extend<PickMeFixtures>({
  showCoachmark: [false, { option: true }],
  riderDialCode: ['+91', { option: true }],

  pickMeConfig: async ({}, use, testInfo) => {
    const cfg = getPickMeConfig();
    testInfo.skip(!cfg, 'Pick Me is not deployed on this environment (no pickMe config in rider-config.ts)');
    await use(cfg as PickMeConfig);
  },

  pickMeApi: [
    async ({ page, context, pickMeConfig, showCoachmark, riderDialCode }, use) => {
      if (riderDialCode) {
        await context.addCookies([{ name: 'guestDialCode', value: encodeURIComponent(riderDialCode), url: getRiderConfig().urls.ride }]);
      }
      if (!showCoachmark) {
        await page.addInitScript(() => window.localStorage.setItem('hasSeenCoachmark', 'true'));
      }
      const mock = new PickMeApiMock(pickMeConfig);
      await mock.install(page);
      await use(mock);
    },
    { auto: true },
  ],

  openPickMeRequest: async ({ pickMePage, pickMeConfig, pickMeApi }, use) => {
    await use(async (overrides = {}) => {
      const request = buildPickMeRequest(pickMeConfig, overrides);
      pickMeApi.request = request;
      await pickMePage.goto(pickMeConfig.route.code, { stop: pickMeConfig.onDemandStop.id, r: request.owner_key });
      await expect.poll(() => pickMeApi.reads().length, { timeout: RIDER_TIMEOUTS.FR_ROUTE_LOAD }).toBeGreaterThan(0);
      expect(pickMeApi.reads()[0]?.pickMeKey, 'the link\'s key is what the app reads the request by').toBe(request.owner_key);
      return request;
    });
  },
});

export { expect } from '@playwright/test';
