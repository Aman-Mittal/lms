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
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  asksFitReading, asksRemovalReading, bulkAssignSummary, holderKindsFor, holderText, isFinalStatus, kilometres, needsConfirmation,
  statusActionLabel, statusTargets, stillPicked, type FleetAssetRow,
} from './fleet-assets';

test('scrapped and sold are final and offer nothing', () => {
  assert.deepEqual(statusTargets('SCRAPPED'), []);
  assert.deepEqual(statusTargets('SOLD'), []);
  assert.equal(isFinalStatus('SOLD'), true);
  assert.equal(isFinalStatus('LOST'), false);
});

test('a lost item can be found or scrapped; an assigned one is returned, not set back in stock', () => {
  assert.deepEqual(statusTargets('LOST'), ['IN_STOCK', 'SCRAPPED']);
  assert.ok(!statusTargets('ASSIGNED').includes('IN_STOCK'));
  assert.ok(!statusTargets('IN_STOCK').includes('ASSIGNED'));
});

test('no state offers itself', () => {
  for (const s of ['IN_STOCK', 'ASSIGNED', 'DAMAGED', 'LOST', 'UNDER_REPAIR', 'SCRAPPED', 'SOLD'] as const) {
    assert.ok(!statusTargets(s).includes(s));
  }
});

test('losing, scrapping and selling ask first; damage and repair do not', () => {
  assert.deepEqual((['LOST', 'SCRAPPED', 'SOLD', 'DAMAGED', 'UNDER_REPAIR', 'IN_STOCK'] as const).map(needsConfirmation),
    [true, true, true, false, false, false]);
});

test('the move out of lost is called found', () => {
  assert.equal(statusActionLabel('LOST', 'IN_STOCK'), 'Mark found');
  assert.equal(statusActionLabel('DAMAGED', 'IN_STOCK'), 'Mark back in stock');
  assert.equal(statusActionLabel('IN_STOCK', 'SCRAPPED'), 'Scrap');
});

test('holder kinds are offered in the desk order, only those the type allows', () => {
  assert.deepEqual(holderKindsFor(['TRIP', 'BRANCH']), ['BRANCH', 'TRIP']);
  assert.deepEqual(holderKindsFor(undefined), ['BRANCH', 'VEHICLE', 'DRIVER', 'TRIP']);
});

test('an odometer is asked for only for a tracked type and a vehicle', () => {
  assert.equal(asksFitReading(true, 'VEHICLE'), true);
  assert.equal(asksFitReading(true, 'BRANCH'), false);
  assert.equal(asksFitReading(false, 'VEHICLE'), false);
  const held = { odometerTracked: true, holderKind: 'VEHICLE', status: 'ASSIGNED' } as FleetAssetRow;
  assert.equal(asksRemovalReading(held), true);
  assert.equal(asksRemovalReading({ ...held, status: 'IN_STOCK' }), false);
  assert.equal(asksRemovalReading({ ...held, holderKind: 'TRIP' }), false);
});

test('kilometres are whole and not negative', () => {
  assert.equal(kilometres(' 120000 '), 120000);
  assert.equal(kilometres('0'), 0);
  assert.equal(kilometres(''), null);
  assert.equal(kilometres('-5'), null);
  assert.equal(kilometres('12.5'), null);
});

test('a holder is named by kind and a short id', () => {
  assert.equal(holderText('VEHICLE', '12345678-aaaa'), 'Vehicle 12345678');
  assert.equal(holderText('', 'x'), '');
});

test('the bulk summary names what happened and leaves out zeros; refused rows stay picked', () => {
  assert.equal(bulkAssignSummary([{ ok: true }, { ok: true }, { ok: false }]), '2 assigned, 1 refused');
  assert.equal(bulkAssignSummary([{ ok: false }]), '1 refused');
  assert.deepEqual(stillPicked(['a', 'b', 'c'], [
    { assetId: 'a', ok: true, code: '', message: '' }, { assetId: 'b', ok: false, code: 'x', message: '' },
  ]), ['b']);
});
