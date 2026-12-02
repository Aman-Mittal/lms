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

import type { Page, Route } from '@playwright/test';
import { STUB_UNITS } from './support-users';
import { uuid, type FleetStub, type StubType } from './support-fleet';

/*
 * Stubs for the fleet stock spec: the API answers for the quantity ledger, fuel rates, material groups and models from a small
 * in-memory model that keeps the server's rules (the stock never goes below zero, an issue is costed from the receipt layers first
 * in first out or last in first out, a fuel issue is valued at the rate that holds on the day and refused when none does, a return
 * is no more than the holder holds, a rate that begins after the open-ended one closes it the day before and any other overlap is
 * refused, a model asks for the attributes of its kind, a stale If-Match is a 409). It is added to the fleet stub, which answers the
 * asset types and the organisational units. The requests each console sends are recorded for the spec.
 */

const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'ETag' };
const preflight = { status: 204, headers: { ...cors, 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => ({
  status, headers: { ...cors, ...headers }, contentType: 'application/json', body: JSON.stringify(body) });
const problem = (status: number, code: string, detail: string) => json({ title: 'Refused', status, code, detail }, status);
const none = () => ({ status: 204, headers: cors });

export interface StubGroup { id: string; code: string; name: string; active: boolean; version: number }

export interface StubModel {
  id: string; typeId: string; groupId?: string; code: string; name: string; attributeProfile: string; tyreSize?: string;
  plyRating?: number; tubeless?: boolean; capacityAh?: number; voltage?: number; active: boolean; version: number;
}

export interface StubRate {
  id: string; orgUnitId: string; storageLocation?: string; fuelGrade: string; pricePerUnit: number; effectiveFrom: string;
  effectiveTo?: string;
}

export interface StubMove {
  id: string; typeId: string; branchId: string; movementType: string; quantity: number; unitCost: number; totalCost: number;
  costBasis: string; holderKind?: string; holderId?: string; counterpartBranchId?: string; storageLocation?: string;
  reasonCode?: string; reason?: string; occurredOn: string; seq: number;
}

interface Layer { branchId: string; typeId: string; remaining: number; unitCost: number; on: string; seq: number }

export interface FleetStockStub {
  moves: StubMove[];
  groups: StubGroup[];
  models: StubModel[];
  rates: StubRate[];
  /** What each change sent: its method, path, If-Match and body. */
  changes: Array<{ method: string; path: string; ifMatch: string | null; body: any }>;
  /** The query string of every ledger request. */
  ledgerQueries: string[];
  /** Adds a consumable type to the fleet stub's types. */
  seedType(code: string, opts?: { costing?: string; fuelGrade?: string; uom?: string; category?: string }): StubType;
  /** Adds a fuel rate directly, as if it had been added earlier. */
  seedRate(grade: string, price: number, from: string, to?: string, orgUnitId?: string): StubRate;
}

const today = () => new Date().toISOString().slice(0, 10);
const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const unitName = (id: string) => STUB_UNITS.find((u) => u.id === id)?.name ?? 'Unit';
const money = (value: number) => Math.round(value * 10_000) / 10_000;

export async function stubFleetStock(page: Page, fleet: FleetStub): Promise<FleetStockStub> {
  let sequence = 0;
  const layers: Layer[] = [];
  const stub: FleetStockStub = {
    moves: [], groups: [], models: [], rates: [], changes: [], ledgerQueries: [],
    seedType(code, opts = {}) {
      const t: StubType = { id: uuid(), code, name: `${code} stock`, category: opts.category ?? 'STOCKED_CONSUMABLE', uom: opts.uom ?? 'L',
        allowedHolderKinds: ['VEHICLE', 'DRIVER'], odometerTracked: false, systemType: false, active: true, version: 0,
        costingMethod: opts.costing ?? 'FIFO', fuelGrade: opts.fuelGrade };
      fleet.types.push(t);
      return t;
    },
    seedRate(grade, price, from, to, orgUnitId = STUB_UNITS[0].id) {
      const r: StubRate = { id: uuid(), orgUnitId, fuelGrade: grade, pricePerUnit: price, effectiveFrom: from, effectiveTo: to };
      stub.rates.push(r);
      return r;
    },
  };
  const note = (route: Route, body: unknown) => {
    const request = route.request();
    stub.changes.push({ method: request.method(), path: new URL(request.url()).pathname, ifMatch: request.headers()['if-match'] ?? null, body });
  };
  const typeOf = (id: string) => fleet.types.find((t) => t.id === id);
  const paged = <T>(all: T[], url: URL) => {
    const from = Number(url.searchParams.get('cursor') ?? 0);
    const limit = Math.min(Number(url.searchParams.get('limit') ?? 50), 200);
    const more = from + limit < all.length;
    return { items: all.slice(from, from + limit), hasMore: more, nextCursor: more ? String(from + limit) : undefined };
  };
  const stale = (version: number, ifMatch: string | undefined) => {
    if (!ifMatch) {
      return problem(400, 'bad-request', 'An If-Match header is required');
    }
    return Number(ifMatch.replaceAll('"', '')) === version ? null : problem(409, 'concurrent-modification', 'Changed');
  };
  const staleOptional = (version: number, ifMatch: string | undefined) =>
    ifMatch && Number(ifMatch.replaceAll('"', '')) !== version ? problem(409, 'concurrent-modification', 'Changed') : null;
  const onHand = (typeId: string, branchId: string) =>
    layers.filter((l) => l.typeId === typeId && l.branchId === branchId).reduce((sum, l) => sum + l.remaining, 0);

  /** Draws the quantity from the layers by the type's method, or refuses. */
  const draw = (t: StubType, branchId: string, quantity: number) => {
    if (onHand(t.id, branchId) < quantity) {
      return { refused: problem(409, 'insufficient-stock', 'Not enough on hand') };
    }
    const open = layers.filter((l) => l.typeId === t.id && l.branchId === branchId && l.remaining > 0)
      .sort((a, b) => (a.on === b.on ? a.seq - b.seq : a.on.localeCompare(b.on)));
    if (t.costingMethod === 'LIFO') {
      open.reverse();
    }
    let left = quantity;
    let cost = 0;
    const taken: Layer[] = [];
    for (const layer of open) {
      const use = Math.min(layer.remaining, left);
      layer.remaining = money(layer.remaining - use);
      cost += use * layer.unitCost;
      taken.push({ ...layer, remaining: use });
      left = money(left - use);
      if (left === 0) {
        break;
      }
    }
    return { cost: money(cost), taken };
  };
  const open = (typeId: string, branchId: string, quantity: number, unitCost: number, on: string) =>
    layers.push({ typeId, branchId, remaining: quantity, unitCost, on, seq: ++sequence });
  const record = (m: Omit<StubMove, 'id' | 'seq'>) => {
    const move: StubMove = { ...m, id: uuid(), seq: ++sequence };
    stub.moves.push(move);
    return move;
  };
  const result = (m: StubMove) => json({ id: m.id, unitCost: m.unitCost, totalCost: m.totalCost, costBasis: m.costBasis }, 201);

  /** The rate that holds on the day: the storage location's own when it has one, else the branch's. */
  const rateOn = (branchId: string, grade: string, location: string, day: string) => {
    const holds = stub.rates.filter((r) => r.orgUnitId === branchId && r.fuelGrade === grade
      && ((r.storageLocation ?? '') === (location ?? '') || !r.storageLocation)
      && r.effectiveFrom <= day && (!r.effectiveTo || day <= r.effectiveTo));
    return holds.find((r) => r.storageLocation) ?? holds[0];
  };

  const answer = async (route: Route, reply: () => ReturnType<typeof json>) =>
    route.request().method() === 'OPTIONS' ? route.fulfill(preflight) : route.fulfill(reply());

  // ---------------------------------------------------------------- the ledger

  await page.route(/\/api\/v1\/fleet\/stock\/(balances|movements|vehicle-issues)(\?.*)?$/, (route) => answer(route, () => {
    const url = new URL(route.request().url());
    const part = url.pathname.split('/').pop();
    const want = (key: string) => url.searchParams.get(key);
    if (part === 'balances') {
      const keys = new Set(layers.map((l) => `${l.typeId}|${l.branchId}`).concat(stub.moves.map((m) => `${m.typeId}|${m.branchId}`)));
      const rows = [...keys].map((k) => {
        const [typeId, branchId] = k.split('|');
        const t = typeOf(typeId)!;
        const value = layers.filter((l) => l.typeId === typeId && l.branchId === branchId)
          .reduce((sum, l) => sum + l.remaining * l.unitCost, 0);
        return { id: k, branchId, branchName: unitName(branchId), typeId, typeCode: t.code, typeName: t.name, uom: t.uom,
          category: t.category, costingMethod: t.costingMethod ?? 'FIFO', fuelGrade: t.fuelGrade, onHand: onHand(typeId, branchId),
          value: money(value) };
      }).filter((r) => (!want('branchId') || r.branchId === want('branchId')) && (!want('typeId') || r.typeId === want('typeId')))
        .sort((a, b) => a.typeCode.localeCompare(b.typeCode) || a.branchName.localeCompare(b.branchName));
      return json(paged(rows, url));
    }
    if (part === 'movements') {
      stub.ledgerQueries.push(url.search);
      const rows = stub.moves
        .filter((m) => !want('typeId') || m.typeId === want('typeId'))
        .filter((m) => !want('branchId') || m.branchId === want('branchId'))
        .filter((m) => !want('kind') || m.movementType === want('kind'))
        .filter((m) => !want('holderKind') || m.holderKind === want('holderKind'))
        .filter((m) => !want('holderId') || m.holderId === want('holderId'))
        .filter((m) => !want('from') || m.occurredOn >= want('from')!)
        .filter((m) => !want('to') || m.occurredOn <= want('to')!)
        .sort((a, b) => b.seq - a.seq)
        .map((m) => {
          const t = typeOf(m.typeId)!;
          return { ...m, typeCode: t.code, typeName: t.name, uom: t.uom, branchName: unitName(m.branchId),
            holderLabel: m.holderId ? `${m.holderKind?.toLowerCase()}-${m.holderId.slice(-4)}` : undefined,
            counterpartBranchName: m.counterpartBranchId ? unitName(m.counterpartBranchId) : undefined,
            actor: 'stub', occurredAt: new Date().toISOString() };
        });
      return json(paged(rows, url));
    }
    const byVehicle = new Map<string, { issueCount: number; fuelQuantity: number; fuelCost: number; otherCost: number }>();
    for (const m of stub.moves.filter((x) => x.holderKind === 'VEHICLE' && ['ISSUE', 'RETURN'].includes(x.movementType))) {
      if ((want('from') && m.occurredOn < want('from')!) || (want('to') && m.occurredOn > want('to')!)) {
        continue;
      }
      const t = typeOf(m.typeId)!;
      const sign = m.movementType === 'ISSUE' ? 1 : -1;
      const row = byVehicle.get(m.holderId!) ?? { issueCount: 0, fuelQuantity: 0, fuelCost: 0, otherCost: 0 };
      row.issueCount += m.movementType === 'ISSUE' ? 1 : 0;
      if (t.fuelGrade) {
        row.fuelQuantity += sign * Math.abs(m.quantity);
        row.fuelCost += sign * m.totalCost;
      } else {
        row.otherCost += sign * m.totalCost;
      }
      byVehicle.set(m.holderId!, row);
    }
    return json(paged([...byVehicle].map(([vehicleId, r]) => ({ vehicleId, registrationNo: `vehicle-${vehicleId.slice(-4)}`,
      issueCount: r.issueCount, fuelQuantity: money(r.fuelQuantity), fuelCost: money(r.fuelCost), otherCost: money(r.otherCost),
      totalCost: money(r.fuelCost + r.otherCost) })), url));
  }));

  await page.route(/\/api\/v1\/fleet\/stock\/(receipts|issues|returns|transfers|adjustments|write-offs)(\?.*)?$/, (route) => answer(route, () => {
    const body = route.request().postDataJSON();
    note(route, body);
    const action = new URL(route.request().url()).pathname.split('/').pop();
    const t = typeOf(body.typeId);
    if (!t || t.category === 'NUMBERED') {
      return problem(409, 'asset-type-not-stocked', 'Not counted in quantity');
    }
    const on = body.receiptDate ?? body.issueDate ?? body.returnDate ?? body.transferDate ?? body.adjustDate ?? body.writeOffDate ?? today();
    const base = { typeId: t.id, branchId: body.branchId, occurredOn: on };
    if (action === 'receipts') {
      open(t.id, body.branchId, body.quantity, body.unitCost, on);
      return result(record({ ...base, movementType: 'RECEIPT', quantity: body.quantity, unitCost: body.unitCost,
        totalCost: money(body.quantity * body.unitCost), costBasis: 'INPUT', reason: body.reason }));
    }
    if (action === 'issues') {
      if (t.fuelGrade && body.holderKind !== 'VEHICLE') {
        return problem(409, 'fuel-needs-vehicle', 'Fuel is issued to a vehicle');
      }
      const rate = t.fuelGrade ? rateOn(body.branchId, t.fuelGrade, body.storageLocation, on) : undefined;
      if (t.fuelGrade && !rate) {
        return problem(409, 'fuel-rate-missing', 'No rate holds');
      }
      const drawn = draw(t, body.branchId, body.quantity);
      if (drawn.refused) {
        return drawn.refused;
      }
      const total = rate ? money(body.quantity * rate.pricePerUnit) : drawn.cost!;
      return result(record({ ...base, movementType: 'ISSUE', quantity: -body.quantity, unitCost: money(total / body.quantity),
        totalCost: total, costBasis: rate ? 'RATE' : 'LAYERS', holderKind: body.holderKind, holderId: body.holderId,
        storageLocation: body.storageLocation, reason: body.reason }));
    }
    if (action === 'returns') {
      const held = stub.moves.filter((m) => m.typeId === t.id && m.holderId === body.holderId)
        .reduce((sum, m) => sum - m.quantity, 0);
      if (held < body.quantity) {
        return problem(409, 'return-exceeds-issued', 'Holds less than that');
      }
      const issued = stub.moves.filter((m) => m.typeId === t.id && m.holderId === body.holderId && m.movementType === 'ISSUE');
      const average = issued.reduce((sum, m) => sum + m.totalCost, 0) / issued.reduce((sum, m) => sum - m.quantity, 0);
      const cost = body.unitCost ?? money(average);
      open(t.id, body.branchId, body.quantity, cost, on);
      return result(record({ ...base, movementType: 'RETURN', quantity: body.quantity, unitCost: cost,
        totalCost: money(body.quantity * cost), costBasis: 'INPUT', holderKind: body.holderKind, holderId: body.holderId,
        reason: body.reason }));
    }
    if (action === 'transfers') {
      if (body.fromBranchId === body.toBranchId) {
        return problem(409, 'transfer-same-branch', 'Two different branches');
      }
      const drawn = draw(t, body.fromBranchId, body.quantity);
      if (drawn.refused) {
        return drawn.refused;
      }
      for (const taken of drawn.taken!) {
        open(t.id, body.toBranchId, taken.remaining, taken.unitCost, taken.on);
      }
      const unit = money(drawn.cost! / body.quantity);
      record({ typeId: t.id, branchId: body.fromBranchId, occurredOn: on, movementType: 'TRANSFER', quantity: -body.quantity,
        unitCost: unit, totalCost: drawn.cost!, costBasis: 'LAYERS', counterpartBranchId: body.toBranchId, reason: body.reason });
      return result(record({ typeId: t.id, branchId: body.toBranchId, occurredOn: on, movementType: 'TRANSFER', quantity: body.quantity,
        unitCost: unit, totalCost: drawn.cost!, costBasis: 'LAYERS', counterpartBranchId: body.fromBranchId, reason: body.reason }));
    }
    if (!body.reason || !String(body.reason).trim()) {
      return problem(409, 'reason-required', 'A reason is required');
    }
    if (action === 'adjustments') {
      const code = body.reasonCode ?? 'OTHER';
      if ((body.quantity > 0 && ['LOST', 'SHORTAGE'].includes(code)) || (body.quantity < 0 && code === 'FOUND')) {
        return problem(409, 'adjustment-direction', 'The sign does not fit the reason');
      }
      if (body.quantity > 0) {
        if (body.unitCost === undefined) {
          return problem(409, 'unit-cost-required', 'A cost is needed');
        }
        open(t.id, body.branchId, body.quantity, body.unitCost, on);
        return result(record({ ...base, movementType: 'ADJUST', quantity: body.quantity, unitCost: body.unitCost,
          totalCost: money(body.quantity * body.unitCost), costBasis: 'INPUT', reasonCode: code, reason: body.reason }));
      }
      const drawn = draw(t, body.branchId, -body.quantity);
      if (drawn.refused) {
        return drawn.refused;
      }
      return result(record({ ...base, movementType: 'ADJUST', quantity: body.quantity, unitCost: money(drawn.cost! / -body.quantity),
        totalCost: drawn.cost!, costBasis: 'LAYERS', reasonCode: code, reason: body.reason }));
    }
    const drawn = draw(t, body.branchId, body.quantity);
    if (drawn.refused) {
      return drawn.refused;
    }
    return result(record({ ...base, movementType: 'WRITE_OFF', quantity: -body.quantity, unitCost: money(drawn.cost! / body.quantity),
      totalCost: drawn.cost!, costBasis: 'LAYERS', reasonCode: body.reasonCode ?? 'OTHER', reason: body.reason }));
  }));

  // ---------------------------------------------------------------- fuel rates

  await page.route(/\/api\/v1\/fleet\/fuel-rates(\/applicable)?(\?.*)?$/, async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      return route.fulfill(preflight);
    }
    const url = new URL(request.url());
    const view = (r: StubRate) => ({ ...r, orgUnitName: unitName(r.orgUnitId), actor: 'stub', createdAt: new Date().toISOString() });
    if (url.pathname.endsWith('/applicable')) {
      const found = rateOn(url.searchParams.get('orgUnitId')!, (url.searchParams.get('fuelGrade') ?? '').toUpperCase(),
        url.searchParams.get('storageLocation') ?? '', url.searchParams.get('on') ?? today());
      return route.fulfill(found ? json(view(found)) : problem(404, 'not-found', 'No rate holds'));
    }
    if (request.method() === 'GET') {
      const want = (key: string) => url.searchParams.get(key);
      return route.fulfill(json(paged(stub.rates
        .filter((r) => !want('orgUnitId') || r.orgUnitId === want('orgUnitId'))
        .filter((r) => !want('fuelGrade') || r.fuelGrade === want('fuelGrade')!.toUpperCase())
        .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom)).map(view), url)));
    }
    const body = request.postDataJSON();
    note(route, body);
    const grade = String(body.fuelGrade).toUpperCase();
    const location = body.storageLocation ?? '';
    const from: string = body.effectiveFrom;
    const to: string | undefined = body.effectiveTo;
    if (to && to < from) {
      return route.fulfill(problem(409, 'fuel-rate-range-invalid', 'The end is before the start'));
    }
    const clashes = stub.rates.filter((r) => r.orgUnitId === body.orgUnitId && (r.storageLocation ?? '') === location
      && r.fuelGrade === grade && (!r.effectiveTo || r.effectiveTo >= from) && (!to || r.effectiveFrom <= to));
    if (clashes.length === 1 && !clashes[0].effectiveTo && clashes[0].effectiveFrom < from) {
      clashes[0].effectiveTo = addDays(from, -1);
    } else if (clashes.length > 0) {
      return route.fulfill(problem(409, 'fuel-rate-overlap', 'It overlaps another rate'));
    }
    const created: StubRate = { id: uuid(), orgUnitId: body.orgUnitId, storageLocation: location || undefined, fuelGrade: grade,
      pricePerUnit: body.pricePerUnit, effectiveFrom: from, effectiveTo: to };
    stub.rates.push(created);
    return route.fulfill(json({ id: created.id }, 201));
  });

  // ------------------------------------------------------- groups and models

  await page.route(/\/api\/v1\/fleet\/material-groups(\/.*)?(\?.*)?$/, async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      return route.fulfill(preflight);
    }
    const url = new URL(request.url());
    const parts = url.pathname.split('/').filter(Boolean).slice(4);
    const method = request.method();
    const view = (g: StubGroup) => ({ ...g, modelCount: stub.models.filter((m) => m.groupId === g.id).length });
    if (parts.length === 0 && method === 'GET') {
      const status = (url.searchParams.get('status') ?? 'ACTIVE').toUpperCase();
      return route.fulfill(json(paged(stub.groups.filter((g) => status === 'ALL' || g.active === (status === 'ACTIVE'))
        .sort((a, b) => a.code.localeCompare(b.code)).map(view), url)));
    }
    if (parts.length === 0 && method === 'POST') {
      const body = request.postDataJSON();
      note(route, body);
      const code = String(body.code).toUpperCase();
      if (stub.groups.some((g) => g.code === code)) {
        return route.fulfill(problem(409, 'material-group-code-taken', 'That code is used'));
      }
      const created: StubGroup = { id: uuid(), code, name: body.name, active: true, version: 0 };
      stub.groups.push(created);
      return route.fulfill(json({ id: created.id }, 201));
    }
    const found = stub.groups.find((g) => g.id === parts[0]);
    if (!found) {
      return route.fulfill(problem(404, 'not-found', 'No such group'));
    }
    const ifMatch = request.headers()['if-match'];
    if (parts.length === 1 && method === 'GET') {
      return route.fulfill(json(view(found), 200, { etag: `"${found.version}"` }));
    }
    const body = request.postDataJSON();
    note(route, body);
    if (parts.length === 1 && method === 'PUT') {
      const refused = stale(found.version, ifMatch);
      if (refused) {
        return route.fulfill(refused);
      }
      Object.assign(found, { name: body.name, version: found.version + 1 });
      return route.fulfill(none());
    }
    const refused = staleOptional(found.version, ifMatch);
    if (refused) {
      return route.fulfill(refused);
    }
    found.active = parts[1] === 'reactivate';
    found.version += 1;
    return route.fulfill(none());
  });

  await page.route(/\/api\/v1\/fleet\/asset-models(\/.*)?(\?.*)?$/, async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      return route.fulfill(preflight);
    }
    const url = new URL(request.url());
    const parts = url.pathname.split('/').filter(Boolean).slice(4);
    const method = request.method();
    const view = (m: StubModel) => {
      const t = typeOf(m.typeId);
      const g = stub.groups.find((x) => x.id === m.groupId);
      return { ...m, typeCode: t?.code, typeName: t?.name, groupCode: g?.code, groupName: g?.name,
        itemCount: fleet.assets.filter((a) => a.modelId === m.id).length };
    };
    const invalid = (profile: string, b: any) => {
      if (profile === 'TYRE' && (!b.tyreSize || !(b.plyRating >= 1 && b.plyRating <= 40))) {
        return problem(409, 'model-attributes-invalid', 'A tyre needs a size and a ply rating');
      }
      if (profile === 'BATTERY' && !(b.capacityAh > 0 && b.voltage > 0)) {
        return problem(409, 'model-attributes-invalid', 'A battery needs a capacity and a voltage');
      }
      return null;
    };
    if (parts.length === 0 && method === 'GET') {
      const status = (url.searchParams.get('status') ?? 'ACTIVE').toUpperCase();
      return route.fulfill(json(paged(stub.models.filter((m) => status === 'ALL' || m.active === (status === 'ACTIVE'))
        .filter((m) => !url.searchParams.get('typeId') || m.typeId === url.searchParams.get('typeId'))
        .sort((a, b) => a.code.localeCompare(b.code)).map(view), url)));
    }
    if (parts.length === 0 && method === 'POST') {
      const body = request.postDataJSON();
      note(route, body);
      const code = String(body.code).toUpperCase();
      if (stub.models.some((m) => m.typeId === body.typeId && m.code === code)) {
        return route.fulfill(problem(409, 'model-code-taken', 'That code is used'));
      }
      const refused = invalid(body.attributeProfile ?? 'NONE', body);
      if (refused) {
        return route.fulfill(refused);
      }
      const created: StubModel = { id: uuid(), typeId: body.typeId, groupId: body.groupId, code, name: body.name,
        attributeProfile: body.attributeProfile ?? 'NONE', tyreSize: body.tyreSize, plyRating: body.plyRating,
        tubeless: body.tubeless, capacityAh: body.capacityAh, voltage: body.voltage, active: true, version: 0 };
      stub.models.push(created);
      return route.fulfill(json({ id: created.id }, 201));
    }
    const found = stub.models.find((m) => m.id === parts[0]);
    if (!found) {
      return route.fulfill(problem(404, 'not-found', 'No such model'));
    }
    const ifMatch = request.headers()['if-match'];
    if (parts.length === 1 && method === 'GET') {
      return route.fulfill(json(view(found), 200, { etag: `"${found.version}"` }));
    }
    const body = request.postDataJSON();
    note(route, body);
    if (parts.length === 1 && method === 'PUT') {
      const refused = stale(found.version, ifMatch) ?? invalid(found.attributeProfile, body);
      if (refused) {
        return route.fulfill(refused);
      }
      Object.assign(found, { name: body.name, groupId: body.groupId, tyreSize: body.tyreSize, plyRating: body.plyRating,
        tubeless: body.tubeless, capacityAh: body.capacityAh, voltage: body.voltage, version: found.version + 1 });
      return route.fulfill(none());
    }
    const refused = staleOptional(found.version, ifMatch);
    if (refused) {
      return route.fulfill(refused);
    }
    found.active = parts[1] === 'reactivate';
    found.version += 1;
    return route.fulfill(none());
  });

  return stub;
}
