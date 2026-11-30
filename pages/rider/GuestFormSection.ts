import { Page, Locator, expect } from '@playwright/test';
import { RIDER_TIMEOUTS } from '../../constants';
import { getRiderConfig } from '../../utils/rider-config';
import type { OrgModeConfig } from '../../types';

/**
 * Page Object for the "Enter Ride Details" form (GuestFormFullPage).
 * Handles name, phone, riders, special assistance, notes, and submission.
 */
/** Letters-only random suffix, e.g. "qkzmfab" (26^7 ≈ 8 billion values, so
 *  parallel workers don't collide — a time-based stamp repeated within the
 *  same millisecond). */
function letterStamp(len = 7): string {
  let out = '';
  for (let i = 0; i < len; i++) out += String.fromCharCode(97 + Math.floor(Math.random() * 26));
  return out;
}

export class GuestFormSection {
  readonly page: Page;
  readonly formTitle: Locator;
  readonly backButton: Locator;
  readonly nameInput: Locator;
  readonly phoneInput: Locator;
  readonly ridersDropdown: Locator;
  readonly specialAssistanceCheckbox: Locator;
  readonly notesTextarea: Locator;
  readonly flightInput: Locator;
  readonly roomInput: Locator;
  readonly riderTypeSection: Locator;
  readonly requestRideButton: Locator;
  readonly termsLink: Locator;
  readonly privacyLink: Locator;
  readonly timeValidationError: Locator;
  readonly countryCodeDisplay: Locator;
  readonly countryCodeDropdown: Locator;
  readonly countrySearchInput: Locator;

  constructor(page: Page) {
    this.page = page;
    // Phase 1: Use semantic selectors (role, text, placeholder, label)
    this.formTitle = page.getByText('Enter Ride Details');
    // Two back buttons are present on the form: the location-page header button
    // (first in the DOM) and the form's own. Only the location-page one triggers
    // the "Go Back?" confirmation, so target .first(). See clickBack() for the
    // actionability handling — it can be briefly covered by the form overlay.
    this.backButton = page.locator('button').filter({ has: page.locator('img[alt="back"]') }).first();
    this.nameInput = page.getByPlaceholder('Name *');
    this.phoneInput = page.getByPlaceholder('Phone number *');
    this.ridersDropdown = page.locator('#demo-simple-select');
    // Target the assistance icon (alt is hardcoded in the app source) instead of
    // the label text, which is org-configurable via futureOthers.ada.name.
    this.specialAssistanceCheckbox = page.locator('img[alt="Assistance"]');
    // Target the notes textarea by its placeholder rather than positionally:
    // the Flight/Room inputs now render after it, so getByRole('textbox').last()
    // would resolve to the Room field instead.
    this.notesTextarea = page.getByPlaceholder('Note to Driver');
    // ASAP "Other Details" fields — placeholders match the app exactly.
    this.flightInput = page.getByPlaceholder('Flight Number');
    this.roomInput = page.getByPlaceholder('Room Number');
    this.riderTypeSection = page.getByRole('radiogroup');
    this.requestRideButton = page.getByRole('button', { name: /Request Ride/i });
    this.termsLink = page.getByRole('link', { name: /Terms of Service/i });
    this.privacyLink = page.getByRole('link', { name: /Privacy Policy/i });
    this.timeValidationError = page.getByText(/Pick-up time expired/i);
    this.countryCodeDisplay = page.locator('[class*="countryDialCode"]');
    this.countryCodeDropdown = page.getByText('Select Country Code');
    this.countrySearchInput = page.getByPlaceholder('Search by Country Code or Name');
  }

  async waitForFormVisible() {
    await expect(this.formTitle).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
  }

  async fillName(name: string) {
    await this.nameInput.click();
    await this.nameInput.fill(name);
  }

  async fillPhone(phone: string) {
    await this.phoneInput.click();
    await this.phoneInput.fill(phone);
  }

  async selectCountryCode(countryName: string) {
    await this.countryCodeDisplay.click();
    await expect(this.countryCodeDropdown).toBeVisible();
    await this.countrySearchInput.fill(countryName);
    await this.page.getByText(countryName, { exact: true }).first().click();
  }

  /** Select riders from MUI dropdown (skips if not visible — already on location page) */
  async selectRiders(count: number) {
    const isVisible = await this.ridersDropdown.isVisible({ timeout: 2_000 }).catch(() => false);
    if (!isVisible) return;
    await this.ridersDropdown.scrollIntoViewIfNeeded();
    await this.ridersDropdown.evaluate((el) => el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    const option = this.page.getByRole('option', { name: new RegExp(`^${count} Rider`) }).first();
    await option.waitFor({ timeout: RIDER_TIMEOUTS.STOP_LIST });
    await option.click();
  }

  async toggleSpecialAssistance() {
    await this.page.locator('label[for="checkBoxOne"]').click();
  }

  async fillNotes(text: string) {
    await this.notesTextarea.scrollIntoViewIfNeeded();
    await this.notesTextarea.fill(text);
  }

  /** Fill the ASAP "Flight Number" field (maxlength 10). */
  async fillFlight(value: string) {
    await this.flightInput.scrollIntoViewIfNeeded();
    await this.flightInput.fill(value);
  }

  /** Fill the ASAP "Room Number" field (maxlength 10). */
  async fillRoom(value: string) {
    await this.roomInput.scrollIntoViewIfNeeded();
    await this.roomInput.fill(value);
  }

  /**
   * Fill required fields using org config from environment.
   * Uses the phone number and country code from rider-config.ts.
   */
  async fillRequiredFields(overrides: Partial<{ name: string; phone: string; countryCode: string; riders: number }> = {}) {
    const config = getRiderConfig();
    const org = Object.values(config.orgs).find(o => o.enabled) as OrgModeConfig;
    // The name field keeps letters only — it strips "_" and digits (so
    // "PW_Rider_ut6e" was saved as "PWRiderute"). Build a letters-only, unique
    // name so nothing is stripped and concurrent rides stay distinguishable
    // (the dispatch suite finds its ride in the driver queue by this name).
    const name = overrides.name ? `PW${overrides.name}${letterStamp()}` : `PWRider${letterStamp()}`;
    const phone = overrides.phone || org.phone.number;
    const countryCode = overrides.countryCode || org.phone.countryCode;
    // Random rider count between 1-3 if not specified
    const riders = overrides.riders ?? Math.floor(Math.random() * 3) + 1;

    await this.selectCountryCode(countryCode);
    await this.fillName(name);
    await this.fillPhone(phone);
    await this.selectRiders(riders);

    // Return what the name field actually HOLDS (the value the app saves and
    // shows downstream — tracking card, driver queue), not what was typed, so
    // callers stay correct even if the field's sanitising rules change.
    const savedName = await this.nameInput.inputValue();
    return { name: savedName, phone, countryCode, riders };
  }

  async submitForm() {
    await this.requestRideButton.click();
  }

  /**
   * Submit the ride form and wait for the tracking page (/j/{code}/s).
   *
   * Hardens the silent-hang failure mode: instead of clicking once and blindly
   * waiting up to RIDE_SUBMIT for a navigation that may never come (dropped click
   * during a re-render, or a rate-limited/failed POST), we:
   *   1. assert the button is enabled + stable before the single click (no double-submit),
   *   2. race the navigation against a visible error toast so a failed submit
   *      surfaces a clear error fast instead of timing out blindly.
   */
  async submitAndAwaitTracking(timeout: number = RIDER_TIMEOUTS.RIDE_SUBMIT) {
    await expect(this.requestRideButton).toBeEnabled({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
    await this.requestRideButton.scrollIntoViewIfNeeded();
    // Single click only — never re-click once a POST may be in flight.
    await this.requestRideButton.click();

    const navigated = this.page
      .waitForURL(/\/j\/.*\/s/, { timeout })
      .then(() => 'navigated' as const);
    const errorToast = this.page.locator('.Toastify__toast--error').first();
    const errored = errorToast
      .waitFor({ state: 'visible', timeout })
      .then(() => 'error' as const)
      .catch(() => 'no-error' as const);

    const outcome = await Promise.race([navigated, errored]);
    if (outcome === 'error') {
      const msg = (await errorToast.textContent().catch(() => ''))?.trim();
      throw new Error(`Ride submission failed — error toast shown: "${msg}"`);
    }
    // Ensure the navigation actually completed (outcome may be 'navigated' already).
    await navigated;
  }

  async clickBack() {
    // The location-page back button owns the "Go Back?" confirmation, but under
    // load the form overlay can intercept pointer events at its coordinates
    // (the element is visible/stable, yet the hit-test — and a coordinate-based
    // force click — lands on the overlay instead). Try a real click first; if it
    // times out, dispatch the click directly on the DOM node so React's onClick
    // still fires regardless of what visually covers the button.
    await this.backButton.scrollIntoViewIfNeeded().catch(() => {});
    try {
      await this.backButton.click({ timeout: RIDER_TIMEOUTS.MUI_DROPDOWN * 8 });
    } catch {
      await this.backButton.evaluate((el) => (el as HTMLElement).click());
    }
  }

  /** Check if name input has validation error (borderError class) */
  async hasNameError(): Promise<boolean> {
    const classes = await this.nameInput.getAttribute('class') ?? '';
    return classes.includes('borderError');
  }

  /** Check if phone input has validation error */
  async hasPhoneError(): Promise<boolean> {
    const classes = await this.page.locator('input[placeholder="Phone number *"]').getAttribute('class') ?? '';
    return classes.includes('borderError');
  }

  /** Check if riders dropdown has validation error */
  async hasRidersError(): Promise<boolean> {
    const riderDrop = this.page.locator('.rider-drop');
    if (!(await riderDrop.isVisible({ timeout: 1_000 }).catch(() => false))) return false;
    const classes = await riderDrop.getAttribute('class') ?? '';
    return classes.includes('borderError');
  }

  /** Verify ASAP form state — correct fields visible/hidden */
  async verifyAsapFormState() {
    await expect(this.nameInput).toBeVisible();
    await expect(this.phoneInput).toBeVisible();
    await expect(this.specialAssistanceCheckbox).toBeVisible();
    await expect(this.notesTextarea).toBeVisible();
    // Flight & Room are org-configurable "Other Details" fields: present on some
    // orgs (e.g. preprod/prod ODASAP) and absent on others (staging ODASAP), so
    // assert them only when the org actually renders them.
    if (await this.flightInput.count() > 0) {
      await expect(this.flightInput).toBeVisible();
      await expect(this.roomInput).toBeVisible();
    }
    // Rider-type radios remain hidden in ASAP mode.
    await expect(this.riderTypeSection).not.toBeVisible();
  }

  /** Get rider option count from MUI dropdown */
  async getRiderOptionCount(): Promise<number> {
    await this.ridersDropdown.scrollIntoViewIfNeeded();
    await this.ridersDropdown.evaluate((el) => el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    await this.page.getByRole('option').first().waitFor({ timeout: RIDER_TIMEOUTS.STOP_LIST });
    const count = await this.page.getByRole('option').count();
    await this.page.keyboard.press('Escape');
    return count;
  }
}
