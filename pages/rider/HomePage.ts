import { Page, Locator, expect } from '@playwright/test';
import { RIDER_PATHS, RIDER_TIMEOUTS } from '../../constants';
import { getRiderConfig } from '../../utils/rider-config';

/**
 * Page Object for the rider app's root page ("/"): "Book or Track your
 * Shuttle" with a tracking-code input and a GO button
 * (Rider-Web src/components/web/home/home.js).
 *
 * Behaviour (staging-ecs, live-verified on staging, preprod and production
 * 2026-12-04):
 *  - a full-page loader shows for ~3s before the form renders;
 *  - GO stays disabled until the code is at least 2 characters;
 *  - GO calls organization-details; a known code stores it in localStorage
 *    'token-id' and opens /a/<code> (or /c/<code>/<cover> when the org has a
 *    landing cover page); an unknown code shows "Invalid tracking code",
 *    stays on "/" and removes 'token-id' again.
 *
 * The "Have a Booking?" link on this page is covered by HB_001.
 */
export class HomePage {
  readonly page: Page;

  readonly heading: Locator;
  readonly subheading: Locator;
  readonly trackingCodeInput: Locator;
  readonly goButton: Locator;
  /** Plain global class used verbatim in home.js: className="errorMsg mt20 mb0". */
  readonly errorMessage: Locator;

  constructor(page: Page) {
    this.page = page;
    this.heading = page.getByRole('heading', { name: /book or track your shuttle/i });
    this.subheading = page.getByText(/enter tracking code shared by your shuttle provider/i);
    this.trackingCodeInput = page.getByPlaceholder(/enter tracking code/i);
    this.goButton = page.getByRole('button', { name: 'GO', exact: true });
    this.errorMessage = page.locator('.errorMsg');
  }

  /** Open "/" on the rider app and wait past the initial full-page loader. */
  async goto() {
    await this.page.goto(getRiderConfig().urls.ride + RIDER_PATHS.HOME, { waitUntil: 'domcontentloaded' });
    await expect(this.trackingCodeInput).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
  }

  async enterTrackingCode(code: string) {
    await this.trackingCodeInput.fill(code);
  }

  /** Type a tracking code and press GO. */
  async submitTrackingCode(code: string) {
    await this.enterTrackingCode(code);
    await expect(this.goButton).toBeEnabled();
    await this.goButton.click();
  }

  /** The org this browser has stored as "last used" (localStorage 'token-id'). */
  async getStoredOrg(): Promise<string | null> {
    return await this.page.evaluate(() => localStorage.getItem('token-id'));
  }
}
