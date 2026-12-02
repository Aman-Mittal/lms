import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  askedAttributes, attributesProblem, attributesText, costOf, decimal, draftOf, money, priceOf, quantityOf, rangeText, rateWhere,
  reasonCodesFor, shown, stockDone, stockFields, stockNeedsConfirmation, stockProblem, writeOffConsequence, type ModelRow,
} from './fleet-stock';

test('a quantity is above zero with at most three decimals; only an adjustment may be signed', () => {
  assert.equal(quantityOf('12.5'), 12.5);
  assert.equal(quantityOf(' 0.001 '), 0.001);
  assert.equal(quantityOf('0'), null);
  assert.equal(quantityOf('-1'), null);
  assert.equal(quantityOf('1.0001'), null);
  assert.equal(quantityOf('1,5'), null);
  assert.equal(quantityOf('abc'), null);
  assert.equal(quantityOf('-2.5', true), -2.5);
  assert.equal(quantityOf('0', true), null);
});

test('a cost may be zero but not negative, to four decimals; a price must be above zero', () => {
  assert.equal(costOf('0'), 0);
  assert.equal(costOf('90.1234'), 90.1234);
  assert.equal(costOf('90.12345'), null);
  assert.equal(costOf('-1'), null);
  assert.equal(priceOf('0'), null);
  assert.equal(priceOf('95.5'), 95.5);
  assert.equal(decimal('1.50', 2), 1.5);
});

test('each action asks for what it needs', () => {
  assert.deepEqual(stockFields('RECEIVE').cost, true);
  assert.equal(stockFields('RECEIVE').costRequired, true);
  assert.equal(stockFields('ISSUE').holder, true);
  assert.equal(stockFields('ISSUE').location, true);
  assert.equal(stockFields('RETURN').cost, true);
  assert.equal(stockFields('RETURN').costRequired, false);
  assert.equal(stockFields('TRANSFER').toBranch, true);
  assert.equal(stockFields('WRITE_OFF').code, true);
  assert.equal(stockFields('WRITE_OFF').reasonRequired, true);
  assert.equal(stockFields('ADJUST', '-2').cost, false);
  assert.equal(stockFields('ADJUST', '2').costRequired, true);
});

test('the reason codes an action offers', () => {
  assert.ok(reasonCodesFor('ADJUST').includes('LOST'));
  assert.ok(reasonCodesFor('ADJUST').includes('SHORTAGE'));
  assert.ok(reasonCodesFor('WRITE_OFF').includes('DAMAGED'));
  assert.deepEqual(reasonCodesFor('ISSUE'), []);
});

test('an action that is not ready says why', () => {
  const ok = { typeId: 't', branchId: 'b', toBranchId: '', holderId: '', quantity: '3', cost: '10', reason: '' };
  assert.equal(stockProblem('RECEIVE', ok), '');
  assert.match(stockProblem('RECEIVE', { ...ok, typeId: '' }), /type/);
  assert.match(stockProblem('RECEIVE', { ...ok, cost: '' }), /cost/);
  assert.match(stockProblem('ISSUE', ok), /who/);
  assert.equal(stockProblem('ISSUE', { ...ok, holderId: 'v', cost: '' }), '');
  assert.match(stockProblem('TRANSFER', ok), /branch/);
  assert.match(stockProblem('ADJUST', { ...ok, quantity: '0' }), /minus/);
  assert.match(stockProblem('WRITE_OFF', ok), /why/i);
  assert.equal(stockProblem('WRITE_OFF', { ...ok, reason: 'split' }), '');
  assert.match(stockProblem('RECEIVE', { ...ok, quantity: '1.2345' }), /quantity/);
});

test('only a write-off asks first', () => {
  assert.equal(stockNeedsConfirmation('WRITE_OFF'), true);
  for (const a of ['RECEIVE', 'ISSUE', 'RETURN', 'TRANSFER', 'ADJUST'] as const) {
    assert.equal(stockNeedsConfirmation(a), false);
  }
  assert.match(writeOffConsequence(3, 'L'), /3 L/);
});

test('numbers are shown without trailing zeros and money to two places', () => {
  assert.equal(shown(12.5), '12.5');
  assert.equal(shown(10), '10');
  assert.equal(shown(null), '');
  assert.equal(money(1240), '1240.00');
  assert.equal(money(103.3333), '103.33');
  assert.equal(stockDone('ISSUE', 12, 'L', { id: 'x', unitCost: 103.3333, totalCost: 1240, costBasis: 'LAYERS' }), 'Issued 12 L (1240.00).');
  assert.equal(stockDone('ADJUST', -2, 'L', { id: 'x', unitCost: 100, totalCost: 200, costBasis: 'LAYERS' }), 'Adjusted by -2 L (200.00).');
  assert.equal(stockDone('WRITE_OFF', -3, 'L', { id: 'x', unitCost: 100, totalCost: 300, costBasis: 'LAYERS' }), 'Wrote off 3 L (300.00).');
});

test('a range and where a rate applies read as a phrase', () => {
  assert.equal(rangeText('2026-03-01', ''), 'from 2026-03-01');
  assert.equal(rangeText('2026-03-01', '2026-03-31'), '2026-03-01 to 2026-03-31');
  assert.equal(rateWhere({ orgUnitName: 'North', storageLocation: '' }), 'North');
  assert.equal(rateWhere({ orgUnitName: 'North', storageLocation: 'Tank 2' }), 'North, Tank 2');
});

const tyre: ModelRow = {
  id: 'm', typeId: 't', typeCode: 'TYRE', typeName: 'Tyre', groupId: '', groupName: '', code: '295', name: '295', profile: 'TYRE',
  tyreSize: '295/80R22.5', plyRating: 16, tubeless: true, capacityAh: null, voltage: null, active: true, itemCount: 0, version: 0,
};

test('a model line shows what its profile carries', () => {
  assert.equal(attributesText(tyre), '295/80R22.5, 16 ply, tubeless');
  assert.equal(attributesText({ ...tyre, profile: 'BATTERY', capacityAh: 150, voltage: 12 }), '150 Ah, 12 V');
  assert.equal(attributesText({ ...tyre, profile: 'NONE' }), '');
  assert.deepEqual(askedAttributes('TYRE'), { tyre: true, battery: false });
  assert.deepEqual(askedAttributes('NONE'), { tyre: false, battery: false });
  assert.deepEqual(draftOf(tyre), { tyreSize: '295/80R22.5', plyRating: '16', tubeless: true, capacityAh: '', voltage: '' });
});

test('a model whose attributes are missing says what is needed', () => {
  const blank = { tyreSize: '', plyRating: '', tubeless: false, capacityAh: '', voltage: '' };
  assert.match(attributesProblem('TYRE', blank), /size/);
  assert.match(attributesProblem('TYRE', { ...blank, tyreSize: 'x', plyRating: '41' }), /ply/);
  assert.equal(attributesProblem('TYRE', { ...blank, tyreSize: 'x', plyRating: '16' }), '');
  assert.match(attributesProblem('BATTERY', blank), /capacity/);
  assert.match(attributesProblem('BATTERY', { ...blank, capacityAh: '150' }), /voltage/);
  assert.equal(attributesProblem('BATTERY', { ...blank, capacityAh: '150', voltage: '12' }), '');
  assert.equal(attributesProblem('NONE', blank), '');
});
