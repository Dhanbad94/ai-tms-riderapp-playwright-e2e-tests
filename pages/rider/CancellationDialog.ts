import { Page, Locator, expect } from '@playwright/test';
import { RIDER_TIMEOUTS } from '../../constants';

/**
 * Page Object for the Cancel Ride bottom modal dialog.
 *
 * The reasons are ORG CONFIGURATION, not fixed app text: the dialog renders
 * `org_data.settings.cancellation_reasons` filtered to `enabled`, in config
 * order (Rider-Web Cancelation.js). Operators can switch some reasons off
 * (e.g. "Found alternative ride" was off on prod ODASAP until 2026-12-03) and
 * add others (prod ODASAP gained "Other" on 2026-12-03). Tests that care
 * about the list should compare against getConfiguredReasons(), and tests
 * for one specific reason should use cancelIfReasonDisabled() to skip
 * cleanly when the org has switched it off.
 */

/** The platform's five default reasons (what a fresh org shows). Not a contract for every org. */
export const CANCEL_REASONS = [
  'Ride request was not accepted',
  'Wait time was too long',
  'Change in travel plans',
  'Found alternative ride',
  'App or technical issue',   // This one requires a textarea ("Please share details")
] as const;

export type CancelReason = typeof CANCEL_REASONS[number];

/** One enabled reason from the org's cancellation settings. */
export interface ConfiguredReason {
  text: string;
  provideDetails: boolean;
}

/** Reasons that require a textarea entry before submit is enabled */
export const REASONS_WITH_TEXTAREA: CancelReason[] = ['App or technical issue'];

export class CancellationDialog {
  readonly page: Page;

  // Dialog elements
  readonly heading: Locator;
  readonly backButton: Locator;
  readonly cancelRideButton: Locator;

  // All radio labels
  readonly allRadios: Locator;
  // The <label> for each reason — sibling of its <input>, not a wrapper
  // around it (CustomRadioBtn: `<input .../><label htmlFor={id}>...`), so
  // reason text/selection is read/driven through these labels directly
  // rather than via `label:has(input)`, which cannot match sibling markup.
  readonly reasonLabels: Locator;

  // Textarea for "App or technical issue" (and any other reason that requires it)
  readonly detailsTextarea: Locator;

  constructor(page: Page) {
    this.page = page;
    this.heading = page.getByText('Reason for Cancelation?');
    // The native <input type="radio"> in CustomRadioBtn is visually hidden
    // behind a styled <span> replacement and is NOT exposed with role="radio"
    // in the accessibility tree (confirmed live on staging: getByRole('radio')
    // matches zero elements even though 6 real radio inputs exist in the DOM
    // and are perfectly checkable). Query the DOM element directly instead of
    // by role — matches the `force: true` already used in selectReasonByIndex,
    // which anticipated this same non-standard visibility.
    this.allRadios = page.locator('input[type="radio"]');
    this.reasonLabels = page.locator('label');
    this.detailsTextarea = page.getByPlaceholder(/share|details|reason/i);
    // A page-wide name:'Back' match is ambiguous: the tracking screen has its
    // own top-nav "Back" button whose accessible name is ALSO exactly "Back",
    // so once the cancellation dialog is open an exact 'Back' match resolves to
    // 2 elements (confirmed live Oct-2026 — a strict-mode violation in FB_032).
    // Scope to the dialog modal's content so only the dialog's own Back matches
    // (live-verified: the nav Back sits outside [class*="modalContent"]).
    this.backButton = page.locator('[class*="modalContent"]')
      .getByRole('button', { name: 'Back', exact: true })
      .first();
    this.cancelRideButton = page.getByRole('button', { name: /Cancel Ride/i }).last();
  }

  async waitForDialog() {
    await expect(this.heading).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
    // The heading renders slightly before the reason radios finish mounting
    // (confirmed live on staging/ODFB: getAllReasonTexts() immediately after
    // the heading alone intermittently returned 0 results). Wait for the
    // first radio to attach — not toBeVisible(), since these inputs are
    // deliberately visually hidden by design (see allRadios above) — so every
    // caller can safely read/select reasons right after waitForDialog() returns.
    await this.allRadios.first().waitFor({ state: 'attached', timeout: RIDER_TIMEOUTS.FORM_LOAD });
  }

  /** Select a cancellation reason by its label text */
  async selectReason(reason: string) {
    // Click the label that contains the reason text
    const label = this.page.locator('label').filter({ hasText: reason }).first();
    await label.click({ timeout: 5_000 });
  }

  /**
   * Select a reason by its index (0-based). Clicks the associated <label>
   * rather than checking the radio directly — Playwright's .check() still
   * enforces the visibility actionability check even with force:true
   * (unlike .click()), and these radios are deliberately visually hidden by
   * design (see allRadios above). Labels and radios share the same document
   * order (confirmed live: label[for] values line up 1:1 with each radio's
   * id), so reasonLabels.nth(index) targets the same reason.
   */
  async selectReasonByIndex(index: number) {
    await this.reasonLabels.nth(index).click({ force: true });
  }

  /**
   * The reasons this org has enabled, in the order the dialog renders them.
   * Reads the same source the app does: org_data from sessionStorage first,
   * then localStorage (Rider-Web utils/orgDataStorage getOrgData), then
   * settings.cancellation_reasons (a JSON string) filtered to `enabled`.
   */
  async getConfiguredReasons(): Promise<ConfiguredReason[]> {
    return await this.page.evaluate(() => {
      const raw = sessionStorage.getItem('org_data') || localStorage.getItem('org_data');
      if (!raw) return [];
      const setting = JSON.parse(raw)?.settings?.cancellation_reasons;
      if (!setting) return [];
      const list: Array<{ text: string; enabled: boolean; provideDetails?: boolean }> =
        typeof setting === 'string' ? JSON.parse(setting) : setting;
      return list
        .filter((r) => r.enabled)
        .map((r) => ({ text: r.text, provideDetails: !!r.provideDetails }));
    });
  }

  /** Whether this org has the given reason switched on. */
  async isReasonEnabled(reason: string): Promise<boolean> {
    return (await this.getConfiguredReasons()).some((r) => r.text === reason);
  }

  /**
   * For tests about one specific reason. If the org has switched `reason`
   * off, cancel the ride the test just booked with another enabled reason
   * (so a skip never leaves a live ride behind, which matters on production)
   * and return true so the caller can test.skip(). Returns false otherwise.
   * Call with the dialog open.
   */
  async cancelIfReasonDisabled(reason: string): Promise<boolean> {
    await this.waitForDialog();
    const enabled = await this.getConfiguredReasons();
    const fallback = enabled.find((r) => !r.provideDetails) ?? enabled[0];
    if (!fallback || enabled.some((r) => r.text === reason)) return false;
    await this.selectReason(fallback.text);
    if (fallback.provideDetails || await this.isTextareaVisible()) {
      await this.fillDetails('Automated test cleanup');
    }
    await this.submitCancel();
    await expect(this.page.getByText('Ride Canceled Successfully!')).toBeVisible({ timeout: 15_000 });
    return true;
  }

  /** Get all visible reason label texts */
  async getAllReasonTexts(): Promise<string[]> {
    return await this.reasonLabels.allTextContents();
  }

  /** Click the Cancel Ride submit button inside the dialog */
  async submitCancel() {
    await this.cancelRideButton.click();
  }

  /** Click Back to close the dialog */
  async clickBack() {
    await this.backButton.click();
  }

  /** Check if Cancel Ride submit button is disabled */
  async isCancelButtonDisabled(): Promise<boolean> {
    return await this.cancelRideButton.isDisabled();
  }

  /** Check if the details textarea is visible */
  async isTextareaVisible(): Promise<boolean> {
    return await this.detailsTextarea.isVisible().catch(() => false);
  }

  /** Fill the details textarea */
  async fillDetails(text: string) {
    await this.detailsTextarea.fill(text);
  }

  /** Full cancel flow: select reason, fill textarea if needed, and submit */
  async cancelWithReason(reason: string, customText?: string) {
    await this.waitForDialog();
    await this.selectReason(reason);

    // If this reason requires a textarea, fill it
    if ((REASONS_WITH_TEXTAREA as string[]).includes(reason) || await this.isTextareaVisible()) {
      await this.fillDetails(customText || 'Automated test cancellation');
    }

    await this.submitCancel();
  }
}
