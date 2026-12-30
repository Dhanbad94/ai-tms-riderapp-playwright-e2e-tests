import { test, expect } from '../../../fixtures/test-fixtures';
import { getOrgConfig, canCreateRides } from '../../../utils/rider-config';
import { RIDER_TAGS, RIDER_TIMEOUTS } from '../../../constants';

const org = getOrgConfig('asapOnly');
const { stops } = org;

// ============================================================================
// SEARCH FUNCTIONALITY TESTS
// ============================================================================

/** Inside the test org's service area (Chicago O'Hare). */
const OHARE = { latitude: 41.9742, longitude: -87.9073 };

test.describe(`ASAP Only — Stop Search ${RIDER_TAGS.ASAP} ${RIDER_TAGS.UI_ONLY} ${RIDER_TAGS.REGRESSION} ${RIDER_TAGS.SAFE}`, () => {
  test.beforeEach(async ({ selectLocationPage }) => {
    await selectLocationPage.goto(org.trackingId);
  });

  test('@smoke SEARCH_001: Verify that pickup stops can be found by typing part of a stop name', async ({ selectLocationPage, page }) => {
    await selectLocationPage.searchPickupStops(stops.searchKeyword);
    const results = await selectLocationPage.getVisibleStopNames();
    expect(results.length).toBeGreaterThan(0);
    expect(results.some(name => name.toLowerCase().includes(stops.searchKeyword.toLowerCase()))).toBe(true);
  });

  test('SEARCH_002: Verify that dropoff stops can be found by typing part of a stop name', async ({ selectLocationPage }) => {
    // First select a pickup to get to dropoff
    await selectLocationPage.selectPickupStop(stops.pickup);
    await selectLocationPage.searchDropoffStops(stops.searchKeyword);
    const results = await selectLocationPage.getVisibleStopNames();
    expect(results.length).toBeGreaterThan(0);
    expect(results.some(name => name.toLowerCase().includes(stops.searchKeyword.toLowerCase()))).toBe(true);
  });

  test('SEARCH_003: Verify that a stop search with no matches shows an empty-state message', async ({ selectLocationPage }) => {
    await selectLocationPage.searchPickupStops('zzz_nonexistent_xyz');
    await expect(selectLocationPage.notFoundMessage).toBeVisible({ timeout: 5_000 });
  });

  test('SEARCH_004: Verify that clearing the search restores the full list of stops', async ({ selectLocationPage }) => {
    // Get initial count
    await selectLocationPage.pickupInput.click();
    const allStops = await selectLocationPage.getVisibleStopNames();
    const initialCount = allStops.length;

    // Search to filter
    await selectLocationPage.searchPickupStops(stops.searchKeyword);
    const filteredStops = await selectLocationPage.getVisibleStopNames();
    expect(filteredStops.length).toBeLessThan(initialCount);

    // Clear search
    await selectLocationPage.clearSearch();
    // After clearing, all stops should be back
    await selectLocationPage.pickupInput.click();
    const restoredStops = await selectLocationPage.getVisibleStopNames();
    expect(restoredStops.length).toBe(initialCount);
  });

  test('SEARCH_005: Verify that stop search returns the same results regardless of upper or lower case', async ({ selectLocationPage }) => {
    await selectLocationPage.searchPickupStops(stops.searchKeyword.toUpperCase());
    const upper = await selectLocationPage.getVisibleStopNames();

    await selectLocationPage.clearSearch();
    await selectLocationPage.searchPickupStops(stops.searchKeyword.toLowerCase());
    const lower = await selectLocationPage.getVisibleStopNames();

    expect(upper.length).toBe(lower.length);
  });

  test('SEARCH_006: Verify that a stop can be selected directly from the search results', async ({ selectLocationPage }) => {
    await selectLocationPage.searchPickupStops(stops.searchKeyword);
    const results = await selectLocationPage.getVisibleStopNames();
    expect(results.length).toBeGreaterThan(0);
    // Click the first result
    const firstResult = results[0]!;
    await selectLocationPage.selectPickupStop(firstResult);
    await expect(selectLocationPage.pickupInput).not.toHaveValue('');
  });

  test('SEARCH_007: Verify that searching stops by a single character returns matching results', async ({ selectLocationPage }) => {
    await selectLocationPage.searchPickupStops('T');
    const results = await selectLocationPage.getVisibleStopNames();
    expect(results.length).toBeGreaterThan(0);
  });
});

// ============================================================================
// RANDOM STOP SELECTION + DYNAMIC RIDERS TESTS
// ============================================================================

test.describe(`ASAP Only — Random Stops & Dynamic Riders ${RIDER_TAGS.ASAP} ${RIDER_TAGS.REGRESSION} ${RIDER_TAGS.SAFE}`, () => {
  test.beforeEach(async ({ selectLocationPage }) => {
    await selectLocationPage.goto(org.trackingId);
  });

  test('@smoke RANDOM_001: Verify that randomly selected pickup and dropoff stops are different and populate both fields', async ({ selectLocationPage }) => {
    const { pickup, dropoff } = await selectLocationPage.selectRandomStops();
    expect(pickup).toBeTruthy();
    expect(dropoff).toBeTruthy();
    expect(pickup).not.toBe(dropoff);
    await expect(selectLocationPage.pickupInput).not.toHaveValue('');
    await expect(selectLocationPage.dropoffInput).not.toHaveValue('');
  });

  test('RANDOM_002: Verify that all available stops are listed for pickup selection', async ({ selectLocationPage }) => {
    await selectLocationPage.pickupInput.click();
    const stopNames = await selectLocationPage.getVisibleStopNames();
    // ODASAP staging has ~10 stops
    expect(stopNames.length).toBeGreaterThanOrEqual(5);
  });

  test('RANDOM_003: Verify that the selected pickup stop is removed from the dropoff stop list', async ({ selectLocationPage }) => {
    await selectLocationPage.pickupInput.click();
    const allPickupStops = await selectLocationPage.getVisibleStopNames();
    await selectLocationPage.selectPickupStop(stops.pickup);

    await selectLocationPage.dropoffInput.click();
    const dropoffStops = await selectLocationPage.getVisibleStopNames();
    // Pickup stop should be filtered from dropoff
    expect(dropoffStops).not.toContain(stops.pickup);
    expect(dropoffStops.length).toBeLessThan(allPickupStops.length);
  });

  test('RANDOM_004: Verify that more than one rider can be selected from the riders dropdown', async ({ selectLocationPage, page }) => {
    await selectLocationPage.selectBothStops(stops.pickup, stops.dropoff);
    await selectLocationPage.openRidersDropdown();
    await page.getByRole('option').nth(1).click();
    await expect(selectLocationPage.ridersDropdown).toHaveText(/2 Rider/);
  });

  test('RANDOM_005: Verify that a rider can complete a ride request end to end using randomly chosen stops', async ({ selectLocationPage, guestFormSection, page }) => {
    test.skip(!canCreateRides(), 'Ride creation disabled');
    const { pickup, dropoff } = await selectLocationPage.selectRandomStops();
    await selectLocationPage.clickConfirm();
    await guestFormSection.waitForFormVisible();
    await guestFormSection.fillRequiredFields({ name: `Random_${pickup.substring(0, 8)}` });
    await guestFormSection.requestRideButton.scrollIntoViewIfNeeded();
    await guestFormSection.submitForm();
    await page.waitForURL(/\/j\/.*\/s/, { timeout: 30_000 });
    expect(page.url()).toMatch(/\/j\/[A-Za-z0-9_]+\/s/);
  });
});

// ============================================================================
// MAP VIEW TESTS
// ============================================================================

test.describe(`ASAP Only — Map View ${RIDER_TAGS.MAP} ${RIDER_TAGS.ASAP} ${RIDER_TAGS.UI_ONLY} ${RIDER_TAGS.REGRESSION} ${RIDER_TAGS.SAFE}`, () => {
  test.beforeEach(async ({ selectLocationPage }) => {
    await selectLocationPage.goto(org.trackingId);
  });

  test('@smoke MAP_001: Verify that the map and list view toggle is visible and clickable', async ({ selectLocationPage }) => {
    // Screen defaults to the map view, so the toggle reads "View Stop List";
    // mapListToggle matches whichever label is currently rendered.
    await expect(selectLocationPage.mapListToggle).toBeVisible();
  });

  test('MAP_002: Verify that switching from map view to list view shows the stop list and flips the toggle label', async ({ selectLocationPage }) => {
    // Default is the map view — clicking "View Stop List" must surface the list.
    await selectLocationPage.showStopList();
    const names = await selectLocationPage.getVisibleStopNames();
    expect(names.length).toBeGreaterThan(0);
    // …and the toggle flips to "View on map".
    await expect(selectLocationPage.viewOnMapBtn).toBeVisible();
  });

  test('MAP_003: Verify that both stop selections are preserved when the map view loads after choosing both stops', async ({ selectLocationPage, page }) => {
    await selectLocationPage.selectBothStops(stops.pickup, stops.dropoff);
    // After both stops selected, the page switches to map view + form
    // Verify the stop inputs still show selected values (map view preserves selection)
    await expect(selectLocationPage.pickupInput).not.toHaveValue('');
    await expect(selectLocationPage.dropoffInput).not.toHaveValue('');
  });

  test('MAP_004: Verify that the interactive map loads and is displayed on the location screen', async ({ selectLocationPage, page }) => {
    // Staging defaults to the map view; the preprod/prod build defaults to the
    // stop list, so switch to the map first (no-op on staging). The map
    // provider differs by environment — MapTiler/MapLibre GL on staging
    // (`.maplibregl-map`) but Google Maps on preprod/prod (`.gm-style`) — so
    // assert the provider-agnostic accessible Map region rather than a
    // provider-specific container class.
    await selectLocationPage.showMapView();
    await expect(page.getByRole('region', { name: 'Map' }).first()).toBeVisible({ timeout: 10_000 });
  });
});

// ============================================================================
// USE CURRENT LOCATION TESTS
// ============================================================================

test.describe(`ASAP Only — Use Current Location ${RIDER_TAGS.ASAP} ${RIDER_TAGS.UI_ONLY} ${RIDER_TAGS.REGRESSION} ${RIDER_TAGS.SAFE}`, () => {
  test.beforeEach(async ({ selectLocationPage }) => {
    await selectLocationPage.goto(org.trackingId);
  });

  test('@smoke LOC_001: Verify that the Use Current Location button is visible on the location screen', async ({ selectLocationPage }) => {
    await expect(selectLocationPage.useCurrentLocationBtn).toBeVisible();
  });

  test('LOC_002: Verify that tapping Use Current Location fills the pickup when the browser allows location', async ({ selectLocationPage, context }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation(OHARE);
    await selectLocationPage.clickUseCurrentLocation();
    await expect(selectLocationPage.pickupInput).not.toHaveValue('', { timeout: RIDER_TIMEOUTS.FORM_LOAD });
    await expect(selectLocationPage.locationDeniedHeading).toBeHidden();
  });

  test('LOC_003: Verify that when the browser refuses location the rider is asked to enable it', async ({ selectLocationPage, context }) => {
    await context.clearPermissions();
    await selectLocationPage.clickUseCurrentLocation();
    await expect(selectLocationPage.locationDeniedHeading).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
    await expect(selectLocationPage.locationDeniedClose).toBeVisible();
  });

  test('LOC_004: Verify that Got It closes the enable-location message', async ({ selectLocationPage, context }) => {
    await context.clearPermissions();
    await selectLocationPage.clickUseCurrentLocation();
    await selectLocationPage.locationDeniedClose.click({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
    await expect(selectLocationPage.locationDeniedHeading).toBeHidden();
  });

  test('LOC_005: Verify that after using the current location the rider can choose a dropoff and confirm', async ({ selectLocationPage, context }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation(OHARE);
    await selectLocationPage.clickUseCurrentLocation();
    await expect(selectLocationPage.pickupInput).not.toHaveValue('', { timeout: RIDER_TIMEOUTS.FORM_LOAD });
    await selectLocationPage.selectDropoffStop(stops.dropoff);
    await expect(selectLocationPage.confirmButton).toBeVisible();
  });

  test('LOC_006: Verify that after refusing location the pickup stays empty and a stop can still be chosen', async ({ selectLocationPage, context }) => {
    await context.clearPermissions();
    await selectLocationPage.clickUseCurrentLocation();
    await selectLocationPage.locationDeniedClose.click({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
    await expect(selectLocationPage.pickupInput).toHaveValue('');
    await selectLocationPage.selectPickupStop(stops.pickup);
    await selectLocationPage.expectStopInputValue(selectLocationPage.pickupInput, stops.pickup);
  });

  test('LOC_007: Verify that the Use Current Location button is not offered while the dropoff field is focused', async ({ selectLocationPage }) => {
    await expect(selectLocationPage.useCurrentLocationBtn).toBeVisible();
    await selectLocationPage.selectPickupStop(stops.pickup);
    await selectLocationPage.dropoffInput.click();
    await expect(selectLocationPage.useCurrentLocationBtn).toBeHidden();
  });
});
