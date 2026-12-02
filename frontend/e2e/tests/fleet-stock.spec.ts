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
import { stubFleetStock, type FleetStockStub } from './support-fleet-stock';

/*
 * The fleet consumables, in both consoles: the Stock tab (what each branch holds and what it is worth, receiving, issuing to a vehicle,
 * returning, transferring, adjusting, and writing off after a confirmation, the ledger and its filters, what each vehicle drew), the
 * Fuel rates tab (adding a rate closes the one in force the day before, overlaps refused by their code, the rate that applies on a day,
 * fuel issued at the rate that holds on the day), and the Models and groups admin. The API is stubbed so the same assertions run
 * whatever the demo tenant holds; the stub keeps the server's rules and the spec checks what each console sends. Set E2E_STUB_SESSION=1
 * to stub the sign-in too, for a run with no backend at all.
 */

const HEAD = 'Head Office';
const NORTH = 'North Depot';

test.beforeEach(async ({ page }) => {
  if (process.env.E2E_STUB_SESSION) {
    await stubFleetSession(page);
  }
});

async function setup(page: Page): Promise<{ fleet: FleetStub; stock: FleetStockStub }> {
  const fleet = await stubFleet(page);
  const stock = await stubFleetStock(page, fleet);
  return { fleet, stock };
}

/** The last change the stub saw whose path ends as given. */
function sent(stub: { changes: Array<{ path: string; ifMatch: string | null; body: any; method: string }> }, ending: string) {
  return stub.changes.filter((c) => c.path.endsWith(ending)).at(-1);
}

async function openTab(page: Page, tab: 'stock' | 'fuel' | 'models'): Promise<void> {
  await openScreen(page, 'nav-fleet-assets', 'Fleet assets');
  await expect(page.getByTestId('fa-type-list')).toBeVisible();
  await page.getByTestId(`fa-tab-${tab}`).click();
  await expect(page.getByTestId(`fa-tab-${tab}`)).toHaveAttribute('aria-selected', 'true');
}

interface Move {
  type: string; qty: string; branch?: string; to?: string; holder?: string; cost?: string; date?: string; code?: string;
  reason?: string; location?: string;
}

/** Fills the one stock form for an action and submits it. */
async function move(page: Page, action: string, f: Move): Promise<void> {
  await page.getByTestId('fa-stock-action').selectOption(action);
  await page.getByTestId('fa-stock-act-type').selectOption({ label: f.type });
  await page.getByTestId('fa-stock-act-branch').selectOption({ label: f.branch ?? HEAD });
  if (f.to) {
    await page.getByTestId('fa-stock-act-to-branch').selectOption({ label: f.to });
  }
  if (f.holder) {
    await page.getByTestId('fa-stock-act-holder').fill(f.holder);
  }
  await page.getByTestId('fa-stock-act-qty').fill(f.qty);
  if (f.cost !== undefined) {
    await page.getByTestId('fa-stock-act-cost').fill(f.cost);
  }
  if (f.date) {
    await page.getByTestId('fa-stock-act-date').fill(f.date);
  }
  if (f.code) {
    await page.getByTestId('fa-stock-act-code').selectOption(f.code);
  }
  if (f.location) {
    await page.getByTestId('fa-stock-act-location').fill(f.location);
  }
  await page.getByTestId('fa-stock-act-reason').fill(f.reason ?? '');
  await page.getByTestId('fa-stock-act-submit').click();
}

/** The balance row of a type at a branch. */
const balance = (page: Page, type: string, branch: string) =>
  page.locator(`[data-testid="fa-stock-row"][data-type="${type}"][data-branch="${branch}"]`);

test.describe('asset types', () => {
  test('a consumable type is defined with a costing method and a fuel grade, which a numbered type is not asked for', async ({ page }) => {
    const { fleet } = await setup(page);
    await signIn(page);
    await openScreen(page, 'nav-fleet-assets', 'Fleet assets');
    await expect(page.getByTestId('fa-type-list')).toBeVisible();
    await expect(page.getByTestId('fa-type-costing')).toHaveCount(0);
    await expect(page.getByTestId('fa-type-fuel-grade')).toHaveCount(0);

    await page.getByTestId('fa-type-category').selectOption('STOCKED_CONSUMABLE');
    await page.getByTestId('fa-type-code').fill('dsl');
    await page.getByTestId('fa-type-name').fill('Diesel');
    await page.getByTestId('fa-type-uom').fill('L');
    await page.getByTestId('fa-type-costing').selectOption('LIFO');
    await page.getByTestId('fa-type-fuel-grade').fill('DIESEL');
    await page.getByTestId('fa-type-create').click();
    await expect(page.getByTestId('fa-type-done')).toHaveText('The asset type is created.');
    expect(sent(fleet, '/asset-types')?.body).toMatchObject({
      code: 'dsl', category: 'STOCKED_CONSUMABLE', uom: 'L', costingMethod: 'LIFO', fuelGrade: 'DIESEL' });
    await expect(page.getByTestId('fa-type-shown-costing')).toHaveText('LIFO');
    await expect(page.getByTestId('fa-type-shown-fuel')).toHaveText('DIESEL');
  });
});

test.describe('the stock tab', () => {
  test('stock is received, issued across layers to a vehicle and returned, and the balance and its value follow', async ({ page }) => {
    const { stock } = await setup(page);
    stock.seedType('OIL');
    await signIn(page);
    await openTab(page, 'stock');
    await expect(page.getByTestId('fa-stock-empty')).toBeVisible();
    const vehicle = holderId();

    await test.step('two receipts at two costs', async () => {
      await move(page, 'RECEIVE', { type: 'OIL', qty: '10', cost: '100', date: '2026-01-01', reason: 'First lot' });
      await expect(page.getByTestId('fa-done')).toHaveText('Received 10 L (1000.00).');
      expect(sent(stock, '/stock/receipts')?.body).toMatchObject({ quantity: 10, unitCost: 100, receiptDate: '2026-01-01', reason: 'First lot' });
      await move(page, 'RECEIVE', { type: 'OIL', qty: '10', cost: '120', date: '2026-02-01' });
      await expect(page.getByTestId('fa-done')).toHaveText('Received 10 L (1200.00).');
      await expect(balance(page, 'OIL', HEAD).getByTestId('fa-stock-on-hand')).toHaveText('20 L');
      await expect(balance(page, 'OIL', HEAD).getByTestId('fa-stock-value')).toHaveText('2200.00');
    });

    await test.step('an issue is costed from the oldest layer first, then the next', async () => {
      await move(page, 'ISSUE', { type: 'OIL', qty: '12', holder: vehicle, date: '2026-03-10' });
      await expect(page.getByTestId('fa-done')).toHaveText('Issued 12 L (1240.00).');
      expect(sent(stock, '/stock/issues')?.body).toMatchObject({
        holderKind: 'VEHICLE', holderId: vehicle, quantity: 12, issueDate: '2026-03-10' });
      await expect(balance(page, 'OIL', HEAD).getByTestId('fa-stock-on-hand')).toHaveText('8 L');
      await expect(balance(page, 'OIL', HEAD).getByTestId('fa-stock-value')).toHaveText('960.00');
    });

    await test.step('more than is on hand is refused by its code and changes nothing', async () => {
      await move(page, 'ISSUE', { type: 'OIL', qty: '9', holder: vehicle });
      await expect(page.getByTestId('fa-refusal')).toHaveText(/insufficient-stock/);
      await expect(balance(page, 'OIL', HEAD).getByTestId('fa-stock-on-hand')).toHaveText('8 L');
    });

    await test.step('a quantity that cannot be read is stopped before it is sent', async () => {
      const before = stock.changes.length;
      await move(page, 'ISSUE', { type: 'OIL', qty: '1.2345', holder: vehicle });
      await expect(page.getByTestId('fa-refusal')).toHaveCount(0);
      await expect(page.getByTestId('fa-error')).toContainText('three decimal places');
      expect(stock.changes.length).toBe(before);
    });

    await test.step('a return is no more than the vehicle holds, at the cost it went out at', async () => {
      await move(page, 'RETURN', { type: 'OIL', qty: '13', holder: vehicle, date: '2026-03-11' });
      await expect(page.getByTestId('fa-refusal')).toHaveText(/return-exceeds-issued/);
      await move(page, 'RETURN', { type: 'OIL', qty: '2', holder: vehicle, date: '2026-03-11', reason: 'Not needed' });
      await expect(page.getByTestId('fa-done')).toHaveText('Returned 2 L (206.67).');
      await expect(balance(page, 'OIL', HEAD).getByTestId('fa-stock-on-hand')).toHaveText('10 L');
    });
  });

  test('stock is transferred between branches, adjusted with a reason, and written off only after a confirmation', async ({ page }) => {
    const { stock } = await setup(page);
    stock.seedType('OIL');
    await signIn(page);
    await openTab(page, 'stock');
    await move(page, 'RECEIVE', { type: 'OIL', qty: '10', cost: '100', date: '2026-01-01' });
    await expect(balance(page, 'OIL', HEAD).getByTestId('fa-stock-on-hand')).toHaveText('10 L');

    await test.step('a transfer takes it from one branch to the other', async () => {
      await move(page, 'TRANSFER', { type: 'OIL', qty: '4', to: NORTH, date: '2026-03-02' });
      await expect(page.getByTestId('fa-done')).toHaveText('Transferred 4 L (400.00).');
      expect(sent(stock, '/stock/transfers')?.body).toMatchObject({ quantity: 4, transferDate: '2026-03-02' });
      await expect(balance(page, 'OIL', HEAD).getByTestId('fa-stock-on-hand')).toHaveText('6 L');
      await expect(balance(page, 'OIL', NORTH).getByTestId('fa-stock-on-hand')).toHaveText('4 L');
      await move(page, 'TRANSFER', { type: 'OIL', qty: '5', to: NORTH, branch: NORTH });
      await expect(page.getByTestId('fa-refusal')).toHaveText(/transfer-same-branch/);
    });

    await test.step('the code of an adjustment decides which way it may go', async () => {
      await move(page, 'ADJUST', { type: 'OIL', qty: '2', branch: NORTH, code: 'LOST', cost: '100', reason: 'Counted again' });
      await expect(page.getByTestId('fa-refusal')).toHaveText(/adjustment-direction/);
      await move(page, 'ADJUST', { type: 'OIL', qty: '-1', branch: NORTH, code: 'LOST', reason: 'Spilled' });
      await expect(page.getByTestId('fa-done')).toHaveText('Adjusted by -1 L (100.00).');
      expect(sent(stock, '/stock/adjustments')?.body).toMatchObject({ quantity: -1, reasonCode: 'LOST', reason: 'Spilled' });
      await expect(balance(page, 'OIL', NORTH).getByTestId('fa-stock-on-hand')).toHaveText('3 L');
    });

    await test.step('a write-off asks first, and keeping it sends nothing', async () => {
      const before = stock.changes.length;
      await move(page, 'WRITE_OFF', { type: 'OIL', qty: '1', branch: NORTH, code: 'DAMAGED', reason: 'Drum split' });
      await expect(page.getByTestId('confirm-dialog')).toContainText('Write off stock 1 L of OIL?');
      await page.getByTestId('confirm-dismiss').click();
      await expect(page.getByTestId('confirm-dialog')).toHaveCount(0);
      expect(stock.changes.length).toBe(before);
      await expect(balance(page, 'OIL', NORTH).getByTestId('fa-stock-on-hand')).toHaveText('3 L');

      await page.getByTestId('fa-stock-act-submit').click();
      await confirm(page);
      await expect(page.getByTestId('fa-done')).toHaveText('Wrote off 1 L (100.00).');
      expect(sent(stock, '/stock/write-offs')?.body).toMatchObject({ quantity: 1, reasonCode: 'DAMAGED', reason: 'Drum split' });
      await expect(balance(page, 'OIL', NORTH).getByTestId('fa-stock-on-hand')).toHaveText('2 L');
    });

    await test.step('the ledger shows every movement and is narrowed by kind', async () => {
      await page.getByTestId('fa-ledger-go').click();
      await expect(page.getByTestId('fa-ledger-row')).toHaveCount(5);
      await page.getByTestId('fa-ledger-kind').selectOption('WRITE_OFF');
      await page.getByTestId('fa-ledger-go').click();
      await expect(page.getByTestId('fa-ledger-row')).toHaveCount(1);
      await expect(page.getByTestId('fa-ledger-row')).toHaveAttribute('data-kind', 'WRITE_OFF');
      await expect.poll(() => stock.ledgerQueries.at(-1)).toContain('kind=WRITE_OFF');
    });
  });

  test('last in first out draws the newest receipt first', async ({ page }) => {
    const { stock } = await setup(page);
    stock.seedType('COOL', { costing: 'LIFO' });
    await signIn(page);
    await openTab(page, 'stock');
    await move(page, 'RECEIVE', { type: 'COOL', qty: '5', cost: '50', date: '2026-01-01' });
    await expect(page.getByTestId('fa-done')).toHaveText('Received 5 L (250.00).');
    await move(page, 'RECEIVE', { type: 'COOL', qty: '5', cost: '70', date: '2026-02-01' });
    await expect(page.getByTestId('fa-done')).toHaveText('Received 5 L (350.00).');
    await move(page, 'ISSUE', { type: 'COOL', qty: '6', holder: holderId(), date: '2026-02-10' });
    await expect(page.getByTestId('fa-done')).toHaveText('Issued 6 L (400.00).');
    await expect(balance(page, 'COOL', HEAD).getByTestId('fa-stock-value')).toHaveText('200.00');
  });
});

test.describe('fuel', () => {
  test('fuel is valued at the rate that holds on the day, refused when none does, and each vehicle\'s fuel adds up', async ({ page }) => {
    const { stock } = await setup(page);
    stock.seedType('DSL', { fuelGrade: 'DIESEL' });
    await signIn(page);
    await openTab(page, 'stock');
    const vehicle = holderId();
    await move(page, 'RECEIVE', { type: 'DSL', qty: '500', cost: '70', date: '2026-01-01' });
    await expect(balance(page, 'DSL', HEAD).getByTestId('fa-stock-on-hand')).toHaveText('500 L');

    await test.step('with no rate the issue is refused by its code', async () => {
      await move(page, 'ISSUE', { type: 'DSL', qty: '10', holder: vehicle, date: '2026-02-01' });
      await expect(page.getByTestId('fa-refusal')).toHaveText(/fuel-rate-missing/);
      await expect(balance(page, 'DSL', HEAD).getByTestId('fa-stock-on-hand')).toHaveText('500 L');
    });

    await test.step('two rates are added on the Fuel rates tab', async () => {
      await page.getByTestId('fa-tab-fuel').click();
      await page.getByTestId('fa-rate-new-branch').selectOption({ label: HEAD });
      await page.getByTestId('fa-rate-new-grade').fill('diesel');
      await page.getByTestId('fa-rate-new-price').fill('90');
      await page.getByTestId('fa-rate-new-from').fill('2026-02-01');
      await page.getByTestId('fa-rate-new-to').fill('2026-02-28');
      await page.getByTestId('fa-rate-add').click();
      await expect(page.getByTestId('fa-done')).toHaveText('The fuel rate is added.');
      await page.getByTestId('fa-rate-new-price').fill('95');
      await page.getByTestId('fa-rate-new-from').fill('2026-03-01');
      await page.getByTestId('fa-rate-new-to').fill('');
      await page.getByTestId('fa-rate-add').click();
      await expect(page.getByTestId('fa-rate-row')).toHaveCount(2);
    });

    await test.step('the issue on the last day of the first rate and on the first day of the next are valued at each', async () => {
      await page.getByTestId('fa-tab-stock').click();
      await move(page, 'ISSUE', { type: 'DSL', qty: '10', holder: vehicle, date: '2026-02-28' });
      await expect(page.getByTestId('fa-done')).toHaveText('Issued 10 L (900.00).');
      await move(page, 'ISSUE', { type: 'DSL', qty: '10', holder: vehicle, date: '2026-03-01' });
      await expect(page.getByTestId('fa-done')).toHaveText('Issued 10 L (950.00).');
      await expect(balance(page, 'DSL', HEAD).getByTestId('fa-stock-on-hand')).toHaveText('480 L');
    });

    await test.step('what the vehicle drew is totalled over a range', async () => {
      const row = page.locator('[data-testid="fa-vi-row"]');
      await expect(row).toHaveCount(1);
      await expect(row.getByTestId('fa-vi-fuel')).toHaveText('20');
      await expect(row.getByTestId('fa-vi-fuel-cost')).toHaveText('1850.00');
      await page.getByTestId('fa-vi-from').fill('2026-03-01');
      await page.getByTestId('fa-vi-to').fill('2026-03-31');
      await page.getByTestId('fa-vi-go').click();
      await expect(row.getByTestId('fa-vi-fuel')).toHaveText('10');
      await expect(row.getByTestId('fa-vi-total')).toHaveText('950.00');
      await page.getByTestId('fa-vi-from').fill('2027-01-01');
      await page.getByTestId('fa-vi-to').fill('');
      await page.getByTestId('fa-vi-go').click();
      await expect(page.getByTestId('fa-vi-empty')).toBeVisible();
    });
  });
});

test.describe('the fuel rates tab', () => {
  test('a new rate closes the one in force the day before, an overlap is refused by its code, and the rate that applies is found', async ({ page }) => {
    const { stock } = await setup(page);
    await signIn(page);
    await openTab(page, 'fuel');
    await expect(page.getByTestId('fa-rate-empty')).toBeVisible();

    const add = async (price: string, from: string, to = '', location = '') => {
      await page.getByTestId('fa-rate-new-branch').selectOption({ label: HEAD });
      await page.getByTestId('fa-rate-new-location').fill(location);
      await page.getByTestId('fa-rate-new-grade').fill('PETROL');
      await page.getByTestId('fa-rate-new-price').fill(price);
      await page.getByTestId('fa-rate-new-from').fill(from);
      await page.getByTestId('fa-rate-new-to').fill(to);
      await page.getByTestId('fa-rate-add').click();
    };
    const rate = (from: string) => page.locator(`[data-testid="fa-rate-row"][data-from="${from}"]`);

    await add('100', '2026-01-01');
    await expect(rate('2026-01-01')).toHaveAttribute('data-open', 'open');
    expect(sent(stock, '/fuel-rates')?.body).toMatchObject({ fuelGrade: 'PETROL', pricePerUnit: 100, effectiveFrom: '2026-01-01' });

    await test.step('a rate that begins later closes the open one the day before', async () => {
      await add('104.5', '2026-03-01');
      await expect(rate('2026-03-01')).toBeVisible();
      await expect(rate('2026-01-01')).toHaveAttribute('data-open', 'closed');
      await expect(rate('2026-01-01').getByTestId('fa-rate-range')).toHaveText('2026-01-01 to 2026-02-28');
      await expect(rate('2026-03-01').getByTestId('fa-rate-range')).toHaveText('from 2026-03-01');
    });

    await test.step('a rate that would overlap is refused by its code and nothing is added', async () => {
      await add('99', '2026-02-15', '2026-03-05');
      await expect(page.getByTestId('fa-refusal')).toHaveText(/fuel-rate-overlap/);
      await expect(page.getByTestId('fa-rate-row')).toHaveCount(2);
      await add('98', '2026-01-01');
      await expect(page.getByTestId('fa-refusal')).toHaveText(/fuel-rate-overlap/);
    });

    await test.step('a storage location has its own rate, found ahead of the branch rate', async () => {
      await add('110', '2026-01-01', '', 'Tank 2');
      await expect(page.getByTestId('fa-rate-row')).toHaveCount(3);
    });

    await test.step('the rate that applies on a day is looked up', async () => {
      await page.getByTestId('fa-rate-look-branch').selectOption({ label: HEAD });
      await page.getByTestId('fa-rate-look-grade').fill('petrol');
      await page.getByTestId('fa-rate-look-on').fill('2026-02-28');
      await page.getByTestId('fa-rate-look-go').click();
      await expect(page.getByTestId('fa-rate-look-price')).toHaveText('100.00');
      await page.getByTestId('fa-rate-look-on').fill('2026-03-01');
      await page.getByTestId('fa-rate-look-go').click();
      await expect(page.getByTestId('fa-rate-look-price')).toHaveText('104.50');
      await page.getByTestId('fa-rate-look-location').fill('Tank 2');
      await page.getByTestId('fa-rate-look-go').click();
      await expect(page.getByTestId('fa-rate-look-price')).toHaveText('110.00');
      await page.getByTestId('fa-rate-look-location').fill('');
      await page.getByTestId('fa-rate-look-on').fill('2025-12-31');
      await page.getByTestId('fa-rate-look-go').click();
      await expect(page.getByTestId('fa-rate-look-none')).toBeVisible();
      await expect(page.getByTestId('fa-rate-look-result')).toHaveCount(0);
    });
  });

  test('the list is narrowed by grade', async ({ page }) => {
    const { stock } = await setup(page);
    stock.seedRate('PETROL', 100, '2026-01-01');
    stock.seedRate('CNG', 80, '2026-01-01');
    await signIn(page);
    await openTab(page, 'fuel');
    await expect(page.getByTestId('fa-rate-row')).toHaveCount(2);
    await page.getByTestId('fa-rate-grade').fill('cng');
    await page.getByTestId('fa-rate-go').click();
    await expect(page.getByTestId('fa-rate-row')).toHaveCount(1);
    await expect(page.getByTestId('fa-rate-row')).toHaveAttribute('data-grade', 'CNG');
  });
});

test.describe('models and groups', () => {
  test('a group is added, renamed under the version read, and switched off and on with a reason', async ({ page }) => {
    const { stock } = await setup(page);
    await signIn(page);
    await openTab(page, 'models');
    await expect(page.getByTestId('fa-group-empty')).toBeVisible();

    await page.getByTestId('fa-group-code').fill('rolling');
    await page.getByTestId('fa-group-name').fill('Rolling stock');
    await page.getByTestId('fa-group-add').click();
    await expect(page.getByTestId('fa-models-done')).toHaveText('The material group is added.');
    expect(sent(stock, '/material-groups')?.body).toMatchObject({ code: 'rolling', name: 'Rolling stock' });
    await page.getByTestId('fa-group-code').fill('ROLLING');
    await page.getByTestId('fa-group-name').fill('Again');
    await page.getByTestId('fa-group-add').click();
    await expect(page.getByTestId('fa-group-create-refusal')).toHaveText(/material-group-code-taken/);

    await page.getByTestId('fa-group-edit-name').fill('Rolling equipment');
    await page.getByTestId('fa-group-save').click();
    await expect(page.getByTestId('fa-models-done')).toHaveText('The material group is saved.');
    const saved = stock.changes.filter((c) => c.method === 'PUT').at(-1);
    expect(saved?.ifMatch).toBe('"0"');
    expect(saved?.body).toEqual({ name: 'Rolling equipment' });
    await expect(page.getByTestId('fa-group-row')).toContainText('Rolling equipment');

    await page.getByTestId('fa-group-deactivate').click();
    await confirm(page, 'No longer used');
    await expect(page.getByTestId('fa-models-done')).toHaveText('The material group is switched off.');
    expect(sent(stock, '/deactivate')?.body).toEqual({ reason: 'No longer used' });
    await page.getByTestId('fa-group-reactivate').click();
    await confirm(page, 'Used again');
    await expect(page.getByTestId('fa-models-done')).toHaveText('The material group is switched on.');
  });

  test('a model asks for the attributes of its kind, is edited under the version read, and is offered when an item is added', async ({ page }) => {
    const { fleet, stock } = await setup(page);
    await signIn(page);
    await openTab(page, 'models');

    await page.getByTestId('fa-model-type').selectOption({ label: 'TYRE' });
    await page.getByTestId('fa-model-code').fill('295');
    await page.getByTestId('fa-model-name').fill('295/80R22.5');
    await expect(page.getByTestId('fa-model-size')).toHaveCount(0);
    await page.getByTestId('fa-model-profile').selectOption('TYRE');
    await expect(page.getByTestId('fa-model-size')).toBeVisible();
    await expect(page.getByTestId('fa-model-capacity')).toHaveCount(0);

    await test.step('a tyre without its size and ply is stopped with the reason', async () => {
      const before = stock.changes.length;
      await page.getByTestId('fa-model-add').click();
      await expect(page.getByTestId('fa-model-create-refusal')).toHaveText(/model-attributes-invalid/);
      expect(stock.changes.length).toBe(before);
    });

    await test.step('with them the model is added and its attributes are listed', async () => {
      await page.getByTestId('fa-model-size').fill('295/80R22.5');
      await page.getByTestId('fa-model-ply').fill('16');
      await page.getByTestId('fa-model-tubeless').check();
      await page.getByTestId('fa-model-add').click();
      await expect(page.getByTestId('fa-models-done')).toHaveText('The model is added.');
      expect(sent(stock, '/asset-models')?.body).toMatchObject({
        attributeProfile: 'TYRE', tyreSize: '295/80R22.5', plyRating: 16, tubeless: true, code: '295' });
      await expect(page.getByTestId('fa-model-attributes')).toHaveText('295/80R22.5, 16 ply, tubeless');
    });

    await test.step('a battery model asks for a capacity and a voltage', async () => {
      await page.getByTestId('fa-model-type').selectOption({ label: 'BATTERY' });
      await page.getByTestId('fa-model-code').fill('150ah');
      await page.getByTestId('fa-model-name').fill('150 Ah');
      await page.getByTestId('fa-model-profile').selectOption('BATTERY');
      await expect(page.getByTestId('fa-model-size')).toHaveCount(0);
      await page.getByTestId('fa-model-capacity').fill('150');
      await page.getByTestId('fa-model-voltage').fill('12');
      await page.getByTestId('fa-model-add').click();
      await expect(page.getByTestId('fa-model-row')).toHaveCount(2);
      await expect(page.locator('[data-testid="fa-model-row"][data-code="150AH"]').getByTestId('fa-model-attributes')).toHaveText('150 Ah, 12 V');
    });

    await test.step('an edit goes back under the version read, and switching off needs a reason', async () => {
      await page.locator('[data-testid="fa-model-row"][data-code="295"]').getByTestId('fa-model-select').click();
      await page.getByTestId('fa-model-edit-ply').fill('18');
      await page.getByTestId('fa-model-save').click();
      await expect(page.getByTestId('fa-models-done')).toHaveText('The model is saved.');
      const saved = stock.changes.filter((c) => c.method === 'PUT').at(-1);
      expect(saved?.ifMatch).toBe('"0"');
      expect(saved?.body).toMatchObject({ name: '295/80R22.5', plyRating: 18 });
      await expect(page.locator('[data-testid="fa-model-row"][data-code="295"]').getByTestId('fa-model-attributes')).toHaveText('295/80R22.5, 18 ply, tubeless');
    });

    await test.step('an asset of the type carries the model, which is offered only for its own type', async () => {
      await page.getByTestId('fa-tab-assets').click();
      await page.getByTestId('fa-create-type').selectOption({ label: 'TYRE' });
      await expect(page.getByTestId('fa-create-model-id').locator('option')).toHaveText(['No catalogue model', '295']);
      await page.getByTestId('fa-create-model-id').selectOption({ label: '295' });
      await page.getByTestId('fa-create-no').fill('T-500');
      await page.getByTestId('fa-create').click();
      await expect(page.getByTestId('fa-done')).toHaveText('The asset is added.');
      expect(sent(fleet, '/fleet/assets')?.body).toMatchObject({ assetNo: 'T-500', modelId: stock.models.find((m) => m.code === '295')!.id });
    });

    await test.step('a switched-off model is no longer offered', async () => {
      await page.getByTestId('fa-tab-models').click();
      await page.locator('[data-testid="fa-model-row"][data-code="295"]').getByTestId('fa-model-select').click();
      await page.getByTestId('fa-model-deactivate').click();
      await confirm(page, 'Obsolete');
      await expect(page.getByTestId('fa-models-done')).toHaveText('The model is switched off.');
      expect(sent(stock, '/deactivate')?.body).toEqual({ reason: 'Obsolete' });
      await page.getByTestId('fa-tab-assets').click();
      await page.getByTestId('fa-create-type').selectOption({ label: 'TYRE' });
      await expect(page.getByTestId('fa-create-model-id').locator('option')).toHaveText(['No catalogue model']);
    });
  });
});

test.describe('what each person is offered', () => {
  test('without the right to move stock there is no stock form, and without the fuel rate right no rate form', async ({ page }) => {
    test.skip(!process.env.E2E_STUB_SESSION, 'dropping rights is done on the stubbed sign-in');
    const { stock } = await setup(page);
    stock.seedType('OIL');
    await stubFleetSession(page, ['FLEET_ASSET_MANAGE', 'FLEET_FUEL_RATE_MANAGE']);
    await signIn(page);
    await openTab(page, 'stock');
    await expect(page.getByTestId('fa-stock-empty')).toBeVisible();
    await expect(page.getByTestId('fa-stock-act-form')).toHaveCount(0);
    await expect(page.getByTestId('fa-ledger-form')).toBeVisible();
    await page.getByTestId('fa-tab-fuel').click();
    await expect(page.getByTestId('fa-rate-look-form')).toBeVisible();
    await expect(page.getByTestId('fa-rate-form')).toHaveCount(0);
    await page.getByTestId('fa-tab-models').click();
    await expect(page.getByTestId('fa-group-form')).toHaveCount(0);
    await expect(page.getByTestId('fa-model-form')).toHaveCount(0);
  });

  test('finance may add a fuel rate without being able to move stock', async ({ page }) => {
    test.skip(!process.env.E2E_STUB_SESSION, 'dropping rights is done on the stubbed sign-in');
    await setup(page);
    await stubFleetSession(page, ['FLEET_ASSET_MANAGE']);
    await signIn(page);
    await openTab(page, 'stock');
    await expect(page.getByTestId('fa-stock-act-form')).toHaveCount(0);
    await page.getByTestId('fa-tab-fuel').click();
    await expect(page.getByTestId('fa-rate-form')).toBeVisible();
  });
});
