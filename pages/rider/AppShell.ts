import { Page, Locator } from '@playwright/test';

/**
 * Page Object for app-wide UI that isn't owned by a single screen:
 *  - the network banner rendered by pages/_app.js on every route
 *    (src/components/common/networkBanner/NetworkBanner.js), exposed as
 *    role="status" aria-live="polite" (live-verified 2026-12-04);
 *  - the Next.js default 404 page ("404 / This page could not be found.");
 *  - the Terms / Privacy links (config.WEB_URL + /tos | /privacy), present on
 *    the sign-in, welcome, cover and booking-form screens.
 */
export class AppShell {
  readonly page: Page;

  readonly offlineBanner: Locator;
  readonly backOnlineBanner: Locator;

  readonly notFoundHeading: Locator;
  readonly notFoundMessage: Locator;

  readonly termsLink: Locator;
  readonly privacyLink: Locator;

  constructor(page: Page) {
    this.page = page;
    this.offlineBanner = page.getByRole('status').filter({ hasText: /you're offline/i });
    this.backOnlineBanner = page.getByRole('status').filter({ hasText: /you're back online/i });

    this.notFoundHeading = page.getByRole('heading', { name: '404', exact: true });
    this.notFoundMessage = page.getByText('This page could not be found.');

    // Link text differs by screen ("Terms" vs "Terms of Services"), so anchor
    // only the start. first(): one pair per screen; a stray duplicate in a
    // hidden layout must not make the locator ambiguous.
    this.termsLink = page.getByRole('link', { name: /^terms/i }).first();
    this.privacyLink = page.getByRole('link', { name: /^privacy/i }).first();
  }
}
