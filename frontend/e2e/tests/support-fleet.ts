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
import { STUB_UNITS, unitId } from './support-users';

/*
 * Stubs for the fleet assets spec: the API answers for asset types, numbered items, their movements and the bulk assignment
 * from a small in-memory model that keeps the server's rules (a number is used once per type, a holder kind the type does not
 * allow is refused, a tracked tyre needs its odometer and cannot come off below the reading it was fitted at, the status table
 * with scrapped and sold final, a type's unit freezes once it has items, a stale If-Match is a 409, each bulk item is judged on
 * its own), so the same assertions run against both consoles whatever the demo tenant holds. The requests each console sends are
 * recorded for the spec. Only the fleet and organisational unit routes are answered; anything else reaches the real API.
 */

export { unitId };

/** What the holder of the desk may do; a spec drops some to see what the screens no longer offer. */
export const FLEET_PERMISSIONS = ['FLEET_ASSET_READ', 'FLEET_ASSET_MANAGE', 'FLEET_FUEL_RATE_MANAGE'];

const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'ETag' };
const preflight = { status: 204, headers: { ...cors, 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => ({
  status, headers: { ...cors, ...headers }, contentType: 'application/json', body: JSON.stringify(body) });
const problem = (status: number, code: string, detail: string) => json({ title: 'Refused', status, code, detail }, status);
const none = () => ({ status: 204, headers: cors });

/** Signs in without a backend; used only when E2E_STUB_SESSION is set. */
export async function stubFleetSession(page: Page, dropped: string[] = []): Promise<void> {
  const permissions = FLEET_PERMISSIONS.filter((p) => !dropped.includes(p));
  await page.route('**/api/v1/exceptions/summary', (route) => answer(route, () => json({
    openP1: 0, openP2: 0, openP3: 0, unassigned: 0, settlementHolds: 0, openWithoutTrip: 0 })));
  await page.route('**/api/v1/auth/login', (route) => answer(route, () => json({
    accessToken: 'stub-token', accessTokenExpiresAt: '2099-01-01T00:00:00Z', refreshToken: 'stub-refresh',
    refreshTokenExpiresAt: '2099-01-01T00:00:00Z', tokenType: 'Bearer', orgUnitId: unitId, permissions })));
}

async function answer(route: Route, reply: () => ReturnType<typeof json>): Promise<void> {
  if (route.request().method() === 'OPTIONS') {
    return route.fulfill(preflight);
  }
  return route.fulfill(reply());
}

export type Kind = 'BRANCH' | 'VEHICLE' | 'DRIVER' | 'TRIP';

export interface StubType {
  id: string; code: string; name: string; category: string; uom: string; allowedHolderKinds: Kind[];
  odometerTracked: boolean; systemType: boolean; active: boolean; version: number;
  /** Only a consumable has them. */
  costingMethod?: string; fuelGrade?: string;
}

export interface StubAsset {
  id: string; typeId: string; assetNo: string; serialNo?: string; make?: string; model?: string; purchaseDate?: string;
  status: string; holderKind?: Kind; holderId?: string; fitOdometerKm?: number; totalKm: number; version: number; modelId?: string;
}

export interface StubMovement {
  id: string; assetId: string; movementType: string; fromStatus?: string; toStatus: string; fromHolderKind?: Kind;
  fromHolderId?: string; toHolderKind?: Kind; toHolderId?: string; odometerKm?: number; fitOdometerKm?: number; kmRun?: number;
  reason?: string; actor: string; occurredAt: string;
}

export interface FleetStub {
  types: StubType[];
  assets: StubAsset[];
  movements: StubMovement[];
  /** What each change sent: its method, path, If-Match and body. */
  changes: Array<{ method: string; path: string; ifMatch: string | null; body: any }>;
  /** The query string of every register request. */
  listQueries: string[];
  /** Adds an asset of a type straight to the model, as if it had been added earlier. */
  seed(typeCode: string, assetNo: string, status?: string): StubAsset;
  /** Moves an asset's version on, as another person's change would. */
  touch(assetNo: string): void;
}

/** Ids are built from a counter so a spec can name them. */
let sequence = 0;
export const uuid = () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}`;

/** A fresh holder id for a spec to paste into a picker. */
export const holderId = () => uuid();

const NEXT: Record<string, string[]> = {
  IN_STOCK: ['ASSIGNED', 'DAMAGED', 'LOST', 'UNDER_REPAIR', 'SCRAPPED', 'SOLD'],
  ASSIGNED: ['IN_STOCK', 'DAMAGED', 'LOST', 'UNDER_REPAIR', 'SCRAPPED', 'SOLD'],
  DAMAGED: ['IN_STOCK', 'UNDER_REPAIR', 'LOST', 'SCRAPPED', 'SOLD'],
  LOST: ['IN_STOCK', 'SCRAPPED'],
  UNDER_REPAIR: ['IN_STOCK', 'DAMAGED', 'SCRAPPED', 'SOLD'],
  SCRAPPED: [],
  SOLD: [],
};

/** ISO 6346: the check digit over the first ten characters. */
function containerOk(raw: string): boolean {
  const n = raw.toUpperCase().replace(/[\s-]/g, '');
  if (!/^[A-Z]{3}[UJZ][0-9]{7}$/.test(n)) {
    return false;
  }
  const values = '0123456789A_BCDEFGHIJK_LMNOPQRSTU_VWXYZ';
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += values.indexOf(n[i]) * 2 ** i;
  }
  return (sum % 11) % 10 === Number(n[10]);
}

export async function stubFleet(page: Page): Promise<FleetStub> {
  const now = () => new Date().toISOString();
  const type = (code: string, name: string, kinds: Kind[], tracked: boolean, system = false): StubType =>
    ({ id: uuid(), code, name, category: 'NUMBERED', uom: 'EA', allowedHolderKinds: kinds, odometerTracked: tracked,
      systemType: system, active: true, version: 0 });
  const stub: FleetStub = {
    types: [type('TYRE', 'Tyre', ['BRANCH', 'VEHICLE', 'TRIP'], true), type('BATTERY', 'Battery', ['BRANCH', 'VEHICLE'], false)],
    assets: [], movements: [], changes: [], listQueries: [],
    seed(typeCode, assetNo, status = 'IN_STOCK') {
      const t = stub.types.find((x) => x.code === typeCode)!;
      const a: StubAsset = { id: uuid(), typeId: t.id, assetNo, status, totalKm: 0, version: 0 };
      stub.assets.push(a);
      stub.movements.push({ id: uuid(), assetId: a.id, movementType: 'CREATE', toStatus: 'IN_STOCK', actor: 'stub', occurredAt: now() });
      return a;
    },
    touch(assetNo) {
      const a = stub.assets.find((x) => x.assetNo === assetNo);
      if (a) {
        a.version += 1;
      }
    },
  };
  const note = (route: Route, body: unknown) => {
    const request = route.request();
    stub.changes.push({ method: request.method(), path: new URL(request.url()).pathname,
      ifMatch: request.headers()['if-match'] ?? null, body });
  };
  const typeView = (t: StubType) => ({ ...t, itemCount: stub.assets.filter((a) => a.typeId === t.id).length });
  const assetView = (a: StubAsset) => {
    const t = stub.types.find((x) => x.id === a.typeId)!;
    return { ...a, typeCode: t.code, typeName: t.name, category: t.category, odometerTracked: t.odometerTracked, orgUnitId: unitId,
      holderLabel: a.holderId ? `${a.holderKind?.toLowerCase()}-${a.holderId.slice(-4)}` : undefined };
  };
  const page50 = <T>(all: T[], url: URL) => {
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

  /** Applies one movement the way the ledger does; returns a problem when the rules refuse it. */
  const move = (a: StubAsset, m: Omit<StubMovement, 'id' | 'assetId' | 'actor' | 'occurredAt' | 'fromStatus' | 'fromHolderKind' | 'fromHolderId'>) => {
    stub.movements.push({ ...m, id: uuid(), assetId: a.id, actor: 'stub', occurredAt: now(), fromStatus: a.status,
      fromHolderKind: a.holderKind, fromHolderId: a.holderId });
    a.status = m.toStatus;
    a.holderKind = m.toHolderKind;
    a.holderId = m.toHolderId;
    a.fitOdometerKm = m.fitOdometerKm;
    a.totalKm += m.kmRun ?? 0;
    a.version += 1;
  };
  /** The distance run when the asset leaves a tracked vehicle, or a problem. */
  const leaving = (a: StubAsset, t: StubType, odometer: number | undefined) => {
    if (!t.odometerTracked || a.holderKind !== 'VEHICLE') {
      return { run: undefined as number | undefined };
    }
    if (odometer === undefined) {
      return { refused: problem(409, 'odometer-required', 'Taking it off a vehicle needs the odometer reading') };
    }
    if (odometer < (a.fitOdometerKm ?? 0)) {
      return { refused: problem(409, 'odometer-below-fit', 'Below the fitting reading') };
    }
    return { run: odometer - (a.fitOdometerKm ?? 0) };
  };
  const assignOne = (a: StubAsset, t: StubType, body: { holderKind: Kind; holderId: string; odometerKm?: number; reason?: string }) => {
    if (a.status !== 'IN_STOCK') {
      return problem(409, a.status === 'ASSIGNED' ? 'asset-already-assigned' : 'asset-not-in-stock', 'Not in stock');
    }
    if (!t.allowedHolderKinds.includes(body.holderKind)) {
      return problem(409, 'holder-kind-not-allowed', 'That holder kind is not allowed');
    }
    if (t.odometerTracked && body.holderKind === 'VEHICLE' && body.odometerKm === undefined) {
      return problem(409, 'odometer-required', 'Fitting needs the odometer reading');
    }
    move(a, { movementType: 'ASSIGN', toStatus: 'ASSIGNED', toHolderKind: body.holderKind, toHolderId: body.holderId,
      fitOdometerKm: t.odometerTracked && body.holderKind === 'VEHICLE' ? body.odometerKm : undefined, reason: body.reason });
    return null;
  };

  await page.route(/\/api\/v1\/org-units(\?.*)?$/, (route) => answer(route, () => json({ items: STUB_UNITS, nextCursor: null })));

  await page.route(/\/api\/v1\/fleet\/asset-types(\/.*)?(\?.*)?$/, async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      return route.fulfill(preflight);
    }
    const url = new URL(request.url());
    const parts = url.pathname.split('/').filter(Boolean).slice(4); // after api/v1/fleet/asset-types
    const method = request.method();
    if (parts.length === 0 && method === 'GET') {
      const status = (url.searchParams.get('status') ?? 'ACTIVE').toUpperCase();
      const category = url.searchParams.get('category');
      const q = (url.searchParams.get('q') ?? '').toLowerCase();
      return route.fulfill(json(page50(stub.types
        .filter((t) => status === 'ALL' || t.active === (status === 'ACTIVE'))
        .filter((t) => !category || t.category === category)
        .filter((t) => !q || `${t.code} ${t.name}`.toLowerCase().includes(q))
        .sort((a, b) => a.code.localeCompare(b.code)).map(typeView), url)));
    }
    if (parts.length === 0 && method === 'POST') {
      const body = request.postDataJSON();
      note(route, body);
      if (stub.types.some((t) => t.code === String(body.code).toUpperCase())) {
        return route.fulfill(problem(409, 'asset-type-code-taken', 'That code is used'));
      }
      const created: StubType = { id: uuid(), code: String(body.code).toUpperCase(), name: body.name, category: body.category,
        uom: body.uom || 'EA', allowedHolderKinds: body.allowedHolderKinds, odometerTracked: Boolean(body.odometerTracked),
        systemType: false, active: true, version: 0, costingMethod: body.costingMethod ?? 'FIFO', fuelGrade: body.fuelGrade };
      stub.types.push(created);
      return route.fulfill(json({ id: created.id }, 201));
    }
    const found = stub.types.find((t) => t.id === parts[0]);
    if (!found) {
      return route.fulfill(problem(404, 'not-found', 'No such asset type'));
    }
    const ifMatch = request.headers()['if-match'];
    if (parts.length === 1 && method === 'GET') {
      return route.fulfill(json(typeView(found), 200, { etag: `"${found.version}"` }));
    }
    if (parts.length === 1 && method === 'PUT') {
      const body = request.postDataJSON();
      note(route, body);
      const refused = stale(found.version, ifMatch);
      if (refused) {
        return route.fulfill(refused);
      }
      if (stub.assets.some((a) => a.typeId === found.id) && (body.uom !== found.uom || Boolean(body.odometerTracked) !== found.odometerTracked)) {
        return route.fulfill(problem(409, 'uom-frozen', 'It has items'));
      }
      Object.assign(found, { name: body.name, uom: body.uom, allowedHolderKinds: body.allowedHolderKinds,
        odometerTracked: Boolean(body.odometerTracked), version: found.version + 1 });
      return route.fulfill(none());
    }
    if ((parts[1] === 'deactivate' || parts[1] === 'reactivate') && method === 'POST') {
      note(route, request.postDataJSON());
      const refused = staleOptional(found.version, ifMatch);
      if (refused) {
        return route.fulfill(refused);
      }
      found.active = parts[1] === 'reactivate';
      found.version += 1;
      return route.fulfill(none());
    }
    return route.fulfill(none());
  });

  await page.route(/\/api\/v1\/fleet\/(assets|containers|wagons)(\/.*)?(\?.*)?$/, async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      return route.fulfill(preflight);
    }
    const url = new URL(request.url());
    const segments = url.pathname.split('/').filter(Boolean).slice(3); // after api/v1/fleet
    const method = request.method();
    const ifMatch = request.headers()['if-match'];

    const add = (t: StubType, assetNo: string, body: Record<string, string>) => {
      if (stub.assets.some((a) => a.typeId === t.id && a.assetNo === assetNo)) {
        return problem(409, 'asset-number-taken', 'That number is used');
      }
      const a = stub.seed(t.code, assetNo);
      Object.assign(a, { serialNo: body.serialNo, make: body.make, model: body.model, purchaseDate: body.purchaseDate, modelId: body.modelId });
      return json({ id: a.id }, 201);
    };
    const systemType = (code: string, name: string, kinds: Kind[]) => {
      let t = stub.types.find((x) => x.code === code);
      if (!t) {
        t = type(code, name, kinds, false, true);
        stub.types.push(t);
      }
      return t;
    };

    if (segments[0] === 'containers' && method === 'POST') {
      const body = request.postDataJSON();
      note(route, body);
      if (!containerOk(body.containerNo)) {
        return route.fulfill(problem(409, 'container-number-invalid', 'The check digit is wrong'));
      }
      return route.fulfill(add(systemType('CONTAINER', 'Container', ['BRANCH', 'VEHICLE', 'TRIP']),
        body.containerNo.toUpperCase().replace(/[\s-]/g, ''), body));
    }
    if (segments[0] === 'wagons' && method === 'POST') {
      const body = request.postDataJSON();
      note(route, body);
      return route.fulfill(add(systemType('WAGON', 'Wagon', ['BRANCH', 'TRIP']), String(body.wagonNo).toUpperCase(), body));
    }

    const rest = segments.slice(1); // after "assets"
    if (rest.length === 0 && method === 'GET') {
      stub.listQueries.push(url.search);
      const q = (url.searchParams.get('q') ?? '').toLowerCase();
      const wanted = (key: string) => url.searchParams.get(key);
      return route.fulfill(json(page50(stub.assets
        .filter((a) => !wanted('typeId') || a.typeId === wanted('typeId'))
        .filter((a) => !wanted('status') || a.status === wanted('status'))
        .filter((a) => !wanted('holderKind') || a.holderKind === wanted('holderKind'))
        .filter((a) => !q || `${a.assetNo} ${a.serialNo ?? ''} ${a.make ?? ''} ${a.model ?? ''}`.toLowerCase().includes(q))
        .sort((a, b) => a.assetNo.localeCompare(b.assetNo)).map(assetView), url)));
    }
    if (rest.length === 0 && method === 'POST') {
      const body = request.postDataJSON();
      note(route, body);
      const t = stub.types.find((x) => x.id === body.typeId);
      if (!t) {
        return route.fulfill(problem(404, 'not-found', 'No such asset type'));
      }
      return route.fulfill(add(t, String(body.assetNo), body));
    }
    if (rest[0] === 'assignments' && method === 'POST') {
      const body = request.postDataJSON();
      note(route, body);
      return route.fulfill(json({ items: body.items.map((item: { assetId: string; holderKind: Kind; holderId: string; odometerKm?: number }) => {
        const a = stub.assets.find((x) => x.id === item.assetId);
        if (!a) {
          return { assetId: item.assetId, outcome: 'REFUSED', code: 'not-found', message: 'No such asset' };
        }
        const refused = assignOne(a, stub.types.find((t) => t.id === a.typeId)!, { ...item, reason: body.reason });
        if (refused) {
          const detail = JSON.parse(refused.body) as { code: string; detail: string };
          return { assetId: a.id, outcome: 'REFUSED', code: detail.code, message: detail.detail };
        }
        return { assetId: a.id, outcome: 'ASSIGNED' };
      }) }));
    }

    const a = stub.assets.find((x) => x.id === rest[0]);
    if (!a) {
      return route.fulfill(problem(404, 'not-found', 'No such asset'));
    }
    const t = stub.types.find((x) => x.id === a.typeId)!;
    if (rest.length === 1 && method === 'GET') {
      return route.fulfill(json(assetView(a), 200, { etag: `"${a.version}"` }));
    }
    if (rest[1] === 'movements' && method === 'GET') {
      return route.fulfill(json(page50(stub.movements.filter((m) => m.assetId === a.id).reverse(), url)));
    }
    const body = request.postDataJSON();
    note(route, body);
    const refused = rest.length === 1 ? stale(a.version, ifMatch) : staleOptional(a.version, ifMatch);
    if (refused) {
      return route.fulfill(refused);
    }
    if (rest.length === 1 && method === 'PUT') {
      Object.assign(a, { serialNo: body.serialNo, make: body.make, model: body.model, purchaseDate: body.purchaseDate, modelId: body.modelId });
      a.version += 1;
      return route.fulfill(none());
    }
    if (rest[1] === 'assignments') {
      const problemOrNull = assignOne(a, t, body);
      return route.fulfill(problemOrNull ?? none());
    }
    if (rest[1] === 'transfers') {
      if (a.status !== 'ASSIGNED') {
        return route.fulfill(problem(409, 'asset-not-assigned', 'Not assigned'));
      }
      if (!t.allowedHolderKinds.includes(body.holderKind)) {
        return route.fulfill(problem(409, 'holder-kind-not-allowed', 'Not allowed'));
      }
      const out = leaving(a, t, body.removalOdometerKm);
      if (out.refused) {
        return route.fulfill(out.refused);
      }
      if (t.odometerTracked && body.holderKind === 'VEHICLE' && body.fitOdometerKm === undefined) {
        return route.fulfill(problem(409, 'odometer-required', 'The new fitting needs a reading'));
      }
      move(a, { movementType: 'TRANSFER', toStatus: 'ASSIGNED', toHolderKind: body.holderKind, toHolderId: body.holderId,
        odometerKm: body.removalOdometerKm, fitOdometerKm: body.holderKind === 'VEHICLE' ? body.fitOdometerKm : undefined,
        kmRun: out.run, reason: body.reason });
      return route.fulfill(none());
    }
    if (rest[1] === 'returns') {
      if (a.status !== 'ASSIGNED') {
        return route.fulfill(problem(409, 'asset-not-assigned', 'Not assigned'));
      }
      const out = leaving(a, t, body?.odometerKm);
      if (out.refused) {
        return route.fulfill(out.refused);
      }
      move(a, { movementType: 'RETURN', toStatus: 'IN_STOCK', odometerKm: body?.odometerKm, kmRun: out.run, reason: body?.reason });
      return route.fulfill(none());
    }
    if (rest[1] === 'status') {
      if (!NEXT[a.status].includes(body.status)) {
        return route.fulfill(problem(409, NEXT[a.status].length === 0 ? 'asset-final' : 'asset-transition-refused', 'Not allowed'));
      }
      const out = a.status === 'ASSIGNED' ? leaving(a, t, body.odometerKm) : { run: undefined as number | undefined };
      if ('refused' in out && out.refused) {
        return route.fulfill(out.refused);
      }
      move(a, { movementType: 'STATUS_CHANGE', toStatus: body.status, odometerKm: body.odometerKm, kmRun: out.run, reason: body.reason });
      return route.fulfill(none());
    }
    return route.fulfill(none());
  });

  return stub;
}
