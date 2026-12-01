/*
 * Copyright 2026 Aman Mittal
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { expect, test, type Page } from '@playwright/test';
import { confirm, openScreen, signIn } from './support';
import { holderId, stubFleet, stubFleetSession, type FleetStub } from './support-fleet';

/*
 * The fleet assets desk, in both consoles: asset types (create, edit under If-Match, the unit freezing once there are items,
 * switching off and on with a reason), the register with filters, adding an asset and the container and wagon quick add, assigning,
 * transferring and returning with the tyre odometer, the status actions with a confirmation for losing, scrapping and selling, the
 * history, and the assignment of many picked assets with a result for each. The API is stubbed so the same assertions run whatever
 * the demo tenant holds; the stub keeps the server's rules and the spec checks what each console sends. Set E2E_STUB_SESSION=1 to
 * stub the sign-in too, for a run with no backend at all.
 */

test.beforeEach(async ({ page }) => {
  if (process.env.E2E_STUB_SESSION) {
    await stubFleetSession(page);
  }
});

/** The last change the stub saw whose path ends as given. */
function sent(stub: FleetStub, ending: string) {
  return stub.changes.filter((c) => c.path.endsWith(ending)).at(-1);
}

async function openDesk(page: Page): Promise<void> {
  await openScreen(page, 'nav-fleet-assets', 'Fleet assets');
  await expect(page.getByTestId('fa-type-list')).toBeVisible();
}

/** The register row of an asset number. */
const row = (page: Page, assetNo: string) => page.locator(`[data-testid="fa-item"][data-no="${assetNo}"]`);

async function selectAsset(page: Page, assetNo: string): Promise<void> {
  await row(page, assetNo).getByTestId('fa-select').click();
  await expect(page.getByTestId('fa-panel')).toContainText(assetNo);
}

test.describe('asset types', () => {
  test('a type is created, edited under the version read, and refused a repeated code', async ({ page }) => {
    const stub = await stubFleet(page);
    await signIn(page);
    await openDesk(page);
    await expect(page.getByTestId('fa-type-item')).toHaveCount(2);

    await test.step('a type is defined', async () => {
      await page.getByTestId('fa-type-code').fill('pallet');
      await page.getByTestId('fa-type-name').fill('Pallet');
      await page.getByTestId('fa-type-holder-VEHICLE').uncheck();
      await page.getByTestId('fa-type-create').click();
      await expect(page.getByTestId('fa-type-done')).toHaveText('The asset type is created.');
      expect(sent(stub, '/asset-types')?.body).toMatchObject({
        code: 'pallet', name: 'Pallet', category: 'NUMBERED', allowedHolderKinds: ['BRANCH'], odometerTracked: false });
      await expect(page.getByTestId('fa-type-panel')).toContainText('Pallet');
    });

    await test.step('the same code is refused by its code', async () => {
      await page.getByTestId('fa-type-code').fill('Pallet');
      await page.getByTestId('fa-type-name').fill('Another');
      await page.getByTestId('fa-type-create').click();
      await expect(page.getByTestId('fa-type-create-refusal')).toHaveText(/asset-type-code-taken/);
    });

    await test.step('the name is edited and the version read goes back as If-Match', async () => {
      await page.getByTestId('fa-type-edit-name').fill('Pallet (wooden)');
      await page.getByTestId('fa-type-save').click();
      await expect(page.getByTestId('fa-type-done')).toHaveText('The asset type is saved.');
      const change = sent(stub, `/asset-types/${stub.types.find((t) => t.code === 'PALLET')!.id}`);
      expect(change?.method).toBe('PUT');
      expect(change?.ifMatch).toBe('"0"');
      expect(change?.body).toMatchObject({ name: 'Pallet (wooden)', allowedHolderKinds: ['BRANCH'] });
      await expect(page.getByTestId('fa-type-item').filter({ hasText: 'Pallet (wooden)' })).toHaveCount(1);
    });
  });

  test('the unit freezes once the type has items', async ({ page }) => {
    const stub = await stubFleet(page);
    stub.seed('BATTERY', 'B-1');
    await signIn(page);
    await openDesk(page);
    await page.locator('[data-testid="fa-type-item"][data-code="BATTERY"]').getByTestId('fa-type-select').click();
    await page.getByTestId('fa-type-edit-uom').fill('SET');
    await page.getByTestId('fa-type-save').click();
    await expect(page.getByTestId('fa-type-refusal')).toHaveText(/uom-frozen/);
  });

  test('a type is switched off with a reason, leaves the active list, and is switched back on', async ({ page }) => {
    const stub = await stubFleet(page);
    await signIn(page);
    await openDesk(page);
    const tyre = page.locator('[data-testid="fa-type-item"][data-code="TYRE"]');
    await tyre.getByTestId('fa-type-select').click();

    await page.getByTestId('fa-type-deactivate').click();
    await confirm(page, 'No longer bought');
    await expect(page.getByTestId('fa-type-done')).toHaveText('The asset type is switched off.');
    expect(sent(stub, '/deactivate')?.body).toEqual({ reason: 'No longer bought' });
    await expect(tyre).toHaveCount(0);

    await page.getByTestId('fa-type-status-filter').selectOption('ALL');
    await page.getByTestId('fa-type-search-go').click();
    await expect(tyre).toHaveCount(1);
    await tyre.getByTestId('fa-type-select').click();
    await page.getByTestId('fa-type-reactivate').click();
    await confirm(page, 'Buying again');
    await expect(page.getByTestId('fa-type-done')).toHaveText('The asset type is switched on.');
    expect(sent(stub, '/reactivate')?.body).toEqual({ reason: 'Buying again' });
  });
});

test.describe('the register', () => {
  test('an asset is added, shown in the register and refused a repeated number', async ({ page }) => {
    const stub = await stubFleet(page);
    await signIn(page);
    await openDesk(page);

    await page.getByTestId('fa-create-type').selectOption({ label: 'TYRE' });
    await page.getByTestId('fa-create-no').fill('T-100');
    await page.getByTestId('fa-create-serial').fill('S-77');
    await page.getByTestId('fa-create-make').fill('Acme');
    await page.getByTestId('fa-create').click();
    await expect(page.getByTestId('fa-done')).toHaveText('The asset is added.');
    expect(sent(stub, '/fleet/assets')?.body).toMatchObject({
      typeId: stub.types.find((t) => t.code === 'TYRE')!.id, assetNo: 'T-100', serialNo: 'S-77', make: 'Acme' });
    await expect(row(page, 'T-100')).toBeVisible();
    await expect(page.getByTestId('fa-shown-status')).toHaveAttribute('data-value', 'IN_STOCK');
    await expect(page.getByTestId('fa-history-row')).toHaveCount(1);

    await page.getByTestId('fa-create-no').fill('T-100');
    await page.getByTestId('fa-create').click();
    await expect(page.getByTestId('fa-create-refusal')).toHaveText(/asset-number-taken/);
  });

  test('the register is narrowed by status, by holder kind and by text, and says what it sent', async ({ page }) => {
    const stub = await stubFleet(page);
    stub.seed('BATTERY', 'B-1');
    stub.seed('BATTERY', 'B-2', 'DAMAGED');
    stub.seed('TYRE', 'T-1');
    await signIn(page);
    await openDesk(page);
    await expect(page.getByTestId('fa-item')).toHaveCount(3);

    await page.getByTestId('fa-filter-status').selectOption('DAMAGED');
    await page.getByTestId('fa-search-go').click();
    await expect(page.getByTestId('fa-item')).toHaveCount(1);
    expect(stub.listQueries.at(-1)).toContain('status=DAMAGED');

    await page.getByTestId('fa-filter-status').selectOption('');
    await page.getByTestId('fa-filter-type').selectOption({ label: 'TYRE' });
    await page.getByTestId('fa-search').fill('t-');
    await page.getByTestId('fa-search-go').click();
    // The count was already 1 before this search, so wait for the row that only this search returns.
    await expect(row(page, 'T-1')).toBeVisible();
    await expect(page.getByTestId('fa-item')).toHaveCount(1);
    await expect.poll(() => stub.listQueries.at(-1)).toContain('q=t-');
  });

  test('a container is added by an ISO 6346 number whose check digit is right, and a wagon by its number', async ({ page }) => {
    const stub = await stubFleet(page);
    await signIn(page);
    await openDesk(page);

    await page.getByTestId('fa-container-no').fill('CSQU3054384');
    await page.getByTestId('fa-container-add').click();
    await expect(page.getByTestId('fa-quick-refusal')).toHaveText(/container-number-invalid/);

    await page.getByTestId('fa-container-no').fill('CSQU3054383');
    await page.getByTestId('fa-container-add').click();
    await expect(page.getByTestId('fa-done')).toHaveText('The container is added.');
    expect(sent(stub, '/containers')?.body).toMatchObject({ containerNo: 'CSQU3054383' });
    await expect(row(page, 'CSQU3054383')).toBeVisible();

    await page.getByTestId('fa-wagon-no').fill('wg-1234');
    await page.getByTestId('fa-wagon-add').click();
    await expect(page.getByTestId('fa-done')).toHaveText('The wagon is added.');
    await expect(row(page, 'WG-1234')).toBeVisible();
  });
});

test.describe('holders and the odometer', () => {
  test('a tyre is fitted with an odometer, comes off no lower than it went on, and its distance accumulates', async ({ page }) => {
    const stub = await stubFleet(page);
    stub.seed('TYRE', 'T-1');
    await signIn(page);
    await openDesk(page);
    await selectAsset(page, 'T-1');
    const vehicle = holderId();

    await test.step('assigned to a vehicle at a reading', async () => {
      await page.getByTestId('fa-assign-kind').selectOption('VEHICLE');
      await page.getByTestId('fa-assign-holder').fill(vehicle);
      await page.getByTestId('fa-assign-odometer').fill('120000');
      await page.getByTestId('fa-assign').click();
      await expect(page.getByTestId('fa-done')).toHaveText('The asset is assigned.');
      const change = sent(stub, '/assignments');
      expect(change?.ifMatch).toBe('"0"');
      expect(change?.body).toMatchObject({ holderKind: 'VEHICLE', holderId: vehicle, odometerKm: 120000 });
      await expect(page.getByTestId('fa-shown-status')).toHaveAttribute('data-value', 'ASSIGNED');
      await expect(page.getByTestId('fa-shown-holder')).toContainText('Vehicle');
      await expect(page.getByTestId('fa-shown-fit')).toHaveText('120000 km');
    });

    await test.step('a removal reading below the fitting one is refused and nothing changes', async () => {
      await page.getByTestId('fa-return-odometer').fill('119000');
      await page.getByTestId('fa-return').click();
      await expect(page.getByTestId('fa-refusal')).toHaveText(/odometer-below-fit/);
      await expect(page.getByTestId('fa-shown-status')).toHaveAttribute('data-value', 'ASSIGNED');
    });

    await test.step('returned at a higher reading, the distance run is added up', async () => {
      await page.getByTestId('fa-return-odometer').fill('150500');
      await page.getByTestId('fa-return').click();
      await expect(page.getByTestId('fa-done')).toHaveText('The asset is back in stock.');
      expect(sent(stub, '/returns')?.body).toMatchObject({ odometerKm: 150500 });
      await expect(page.getByTestId('fa-shown-status')).toHaveAttribute('data-value', 'IN_STOCK');
      await expect(page.getByTestId('fa-shown-km')).toHaveText('30500 km');
      const history = page.getByTestId('fa-history-row');
      await expect(history).toHaveCount(3);
      await expect(history.first()).toHaveAttribute('data-type', 'RETURN');
      await expect(history.last()).toHaveAttribute('data-type', 'CREATE');
    });
  });

  test('an assigned tyre is transferred to a trip in one step, taking the removal reading of the vehicle it leaves', async ({ page }) => {
    const stub = await stubFleet(page);
    stub.seed('TYRE', 'T-2');
    await signIn(page);
    await openDesk(page);
    await selectAsset(page, 'T-2');
    await page.getByTestId('fa-assign-kind').selectOption('VEHICLE');
    await page.getByTestId('fa-assign-holder').fill(holderId());
    await page.getByTestId('fa-assign-odometer').fill('1000');
    await page.getByTestId('fa-assign').click();
    await expect(page.getByTestId('fa-shown-status')).toHaveAttribute('data-value', 'ASSIGNED');

    const trip = holderId();
    await page.getByTestId('fa-transfer-kind').selectOption('TRIP');
    await page.getByTestId('fa-transfer-holder').fill(trip);
    await page.getByTestId('fa-transfer-removal').fill('9000');
    await page.getByTestId('fa-transfer').click();
    await expect(page.getByTestId('fa-done')).toHaveText('The asset is transferred.');
    expect(sent(stub, '/transfers')?.body).toMatchObject({ holderKind: 'TRIP', holderId: trip, removalOdometerKm: 9000 });
    await expect(page.getByTestId('fa-shown-holder')).toContainText('Trip');
    await expect(page.getByTestId('fa-shown-km')).toHaveText('8000 km');
  });

  test('a holder kind the type does not allow is not offered, and a stale version is refused, then retried on the fresh one', async ({ page }) => {
    const stub = await stubFleet(page);
    stub.seed('BATTERY', 'B-1');
    await signIn(page);
    await openDesk(page);
    await selectAsset(page, 'B-1');
    await expect(page.getByTestId('fa-assign-kind').locator('option')).toHaveText(['Branch', 'Vehicle']);

    stub.touch('B-1');
    await page.getByTestId('fa-assign-holder').fill(holderId());
    await page.getByTestId('fa-assign').click();
    await expect(page.getByTestId('fa-refusal')).toHaveText(/concurrent-modification/);
    // The register is read again after the refusal; a click that beats it is refused again and retried on the fresh version.
    await expect(async () => {
      await page.getByTestId('fa-assign').click();
      await expect(page.getByTestId('fa-done')).toHaveText('The asset is assigned.', { timeout: 2_000 });
    }).toPass();
    expect(sent(stub, '/assignments')?.ifMatch).toBe('"1"');
  });
});

test.describe('status', () => {
  test('damage and repair need only a reason; losing, scrapping and selling ask first; scrapped is final', async ({ page }) => {
    const stub = await stubFleet(page);
    stub.seed('BATTERY', 'B-1');
    await signIn(page);
    await openDesk(page);
    await selectAsset(page, 'B-1');
    const status = page.getByTestId('fa-shown-status');

    await test.step('damaged, with a reason and no dialog', async () => {
      await page.getByTestId('fa-status-target').selectOption('DAMAGED');
      await page.getByTestId('fa-status-reason').fill('Cracked case');
      await page.getByTestId('fa-status-apply').click();
      await expect(page.getByTestId('fa-done')).toHaveText('The asset is now Damaged.');
      expect(sent(stub, '/status')?.body).toMatchObject({ status: 'DAMAGED', reason: 'Cracked case' });
      await expect(status).toHaveAttribute('data-value', 'DAMAGED');
    });

    await test.step('lost asks first, and keeping it sends nothing', async () => {
      const before = stub.changes.length;
      await page.getByTestId('fa-status-target').selectOption('LOST');
      await page.getByTestId('fa-status-reason').fill('Not at the depot');
      await page.getByTestId('fa-status-apply').click();
      await expect(page.getByTestId('confirm-dialog')).toContainText('Mark lost B-1?');
      await page.getByTestId('confirm-dismiss').click();
      await expect(page.getByTestId('confirm-dialog')).toHaveCount(0);
      expect(stub.changes.length).toBe(before);

      await page.getByTestId('fa-status-apply').click();
      await confirm(page);
      await expect(status).toHaveAttribute('data-value', 'LOST');
    });

    await test.step('found puts it back in stock', async () => {
      await page.getByTestId('fa-status-target').selectOption('IN_STOCK');
      await page.getByTestId('fa-status-reason').fill('Found behind the shelf');
      await expect(page.getByTestId('fa-status-apply')).toHaveText('Mark found');
      await page.getByTestId('fa-status-apply').click();
      await expect(status).toHaveAttribute('data-value', 'IN_STOCK');
    });

    await test.step('scrapped is final: the status form goes', async () => {
      await page.getByTestId('fa-status-target').selectOption('SCRAPPED');
      await page.getByTestId('fa-status-reason').fill('End of life');
      await page.getByTestId('fa-status-apply').click();
      await expect(page.getByTestId('confirm-dialog')).toContainText('Scrap B-1?');
      await confirm(page);
      await expect(status).toHaveAttribute('data-value', 'SCRAPPED');
      await expect(page.getByTestId('fa-final')).toBeVisible();
      await expect(page.getByTestId('fa-status-form')).toHaveCount(0);
      await expect(page.getByTestId('fa-assign-form')).toHaveCount(0);
      await expect(page.getByTestId('fa-history-row')).toHaveCount(5);
    });
  });
});

test.describe('assigning many', () => {
  test('each picked asset is judged on its own: the one refused is shown with its code and stays picked', async ({ page }) => {
    const stub = await stubFleet(page);
    stub.seed('BATTERY', 'K-1');
    stub.seed('BATTERY', 'K-2');
    stub.seed('BATTERY', 'K-3', 'ASSIGNED');
    await signIn(page);
    await openDesk(page);
    await expect(page.getByTestId('fa-bulk-form')).toHaveCount(0);
    await expect(page.getByTestId('fa-picked-count')).toHaveText('0 picked');

    await page.getByTestId('fa-pick-all').check();
    await expect(page.getByTestId('fa-picked-count')).toHaveText('3 picked');
    const branch = holderId();
    await page.getByTestId('fa-bulk-holder').fill(branch);
    await page.getByTestId('fa-bulk-reason').fill('Depot move');
    await page.getByTestId('fa-bulk-assign').click();

    await expect(page.getByTestId('fa-bulk-done')).toHaveText('2 assigned, 1 refused');
    const body = sent(stub, '/fleet/assets/assignments')?.body;
    expect(body.reason).toBe('Depot move');
    expect(body.items).toHaveLength(3);
    expect(body.items[0]).toMatchObject({ holderKind: 'BRANCH', holderId: branch });

    const results = page.getByTestId('fa-bulk-results').getByTestId('fa-bulk-result');
    await expect(results).toHaveCount(3);
    await expect(results.filter({ hasText: 'K-3' })).toHaveAttribute('data-outcome', 'refused');
    await expect(results.filter({ hasText: 'K-3' }).getByTestId('fa-bulk-result-code')).toHaveText('asset-already-assigned');
    await expect(results.filter({ hasText: 'K-1' })).toHaveAttribute('data-outcome', 'ok');
    await expect(page.getByTestId('fa-picked-count')).toHaveText('1 picked');
    await expect(row(page, 'K-1').getByTestId('fa-pick')).not.toBeChecked();
    await expect(row(page, 'K-3').getByTestId('fa-pick')).toBeChecked();
  });
});

test.describe('what each person is offered', () => {
  test('reading alone offers no form and no action, only the register and the history', async ({ page }) => {
    test.skip(!process.env.E2E_STUB_SESSION, 'dropping rights is done on the stubbed sign-in');
    const stub = await stubFleet(page);
    stub.seed('BATTERY', 'B-1');
    await stubFleetSession(page, ['FLEET_ASSET_MANAGE']);
    await signIn(page);
    await openDesk(page);
    await selectAsset(page, 'B-1');
    await expect(page.getByTestId('fa-history')).toBeVisible();
    for (const id of ['fa-type-create-form', 'fa-create-form', 'fa-container-form', 'fa-pick-all', 'fa-assign-form', 'fa-edit-form',
      'fa-status-form', 'fa-bulk-form']) {
      await expect(page.getByTestId(id)).toHaveCount(0);
    }
  });

  test('without the right to read there is no Fleet entry in the menu', async ({ page }) => {
    test.skip(!process.env.E2E_STUB_SESSION, 'dropping rights is done on the stubbed sign-in');
    await stubFleet(page);
    await stubFleetSession(page, ['FLEET_ASSET_READ', 'FLEET_ASSET_MANAGE']);
    await signIn(page);
    await expect(page.getByTestId('nav-fleet-assets')).toHaveCount(0);
    await expect(page.getByTestId('nav-group-fleet')).toHaveCount(0);
  });
});
