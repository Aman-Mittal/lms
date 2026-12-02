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

import {
  FleetAssetsApi, type Configuration, type CreateFleetAssetTypeRequestCategoryEnum, type ListFleetAssetTypesCategoryEnum, type FleetAsset, type FleetAssetItemResult, type FleetAssetMovement,
  type FleetAssetStatus as ApiStatus, type FleetAssetType, type FleetHolderKind,
} from '../api';
import type { LmsGateway } from './lmsGateway';
import type {
  AssetStatus, FleetAssetRow, FleetBulkOutcome, FleetCategory, FleetMovementRow, FleetTypeRow, HolderChoice, HolderKind,
} from '../../../shared/fleet-assets';
import { blankAsAbsent, guard, text } from './gatewayShared';

type FleetVerbs = Pick<LmsGateway, 'fleetTypes' | 'createFleetType' | 'updateFleetType' | 'setFleetTypeActive' | 'fleetAssets'
  | 'createFleetAsset' | 'addFleetContainer' | 'addFleetWagon' | 'updateFleetAsset' | 'assignFleetAsset' | 'transferFleetAsset'
  | 'returnFleetAsset' | 'changeFleetAssetStatus' | 'fleetAssetHistory' | 'bulkAssignFleetAssets'>;

const PAGE = 50;

/** A date the generated client parsed, as the yyyy-mm-dd it came as; and back. */
function dayText(value: Date | string | undefined): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : text(value);
}

/** An instant as ISO text, so the page formats it the same way in both consoles. */
function instantText(value: Date | string | undefined): string {
  return value instanceof Date ? value.toISOString() : text(value);
}

function dayOf(value: string): Date | undefined {
  const trimmed = value.trim();
  return trimmed ? new Date(trimmed) : undefined;
}

function typeOf(t: FleetAssetType): FleetTypeRow {
  return {
    id: text(t.id), code: text(t.code), name: text(t.name), category: text(t.category) as FleetCategory, uom: text(t.uom),
    allowedHolderKinds: (t.allowedHolderKinds ?? []).map((k) => text(k) as HolderKind), odometerTracked: t.odometerTracked ?? false,
    systemType: t.systemType ?? false, active: t.active ?? true, itemCount: t.itemCount ?? 0, version: t.version ?? 0,
    costingMethod: text(t.costingMethod) === 'LIFO' ? 'LIFO' : 'FIFO', fuelGrade: text(t.fuelGrade),
  };
}

function assetOf(a: FleetAsset): FleetAssetRow {
  return {
    id: text(a.id), typeId: text(a.typeId), typeCode: text(a.typeCode), typeName: text(a.typeName),
    odometerTracked: a.odometerTracked ?? false, orgUnitId: text(a.orgUnitId), assetNo: text(a.assetNo),
    serialNo: text(a.serialNo), make: text(a.make), model: text(a.model), purchaseDate: dayText(a.purchaseDate),
    status: text(a.status) as AssetStatus, holderKind: text(a.holderKind) as HolderKind | '', holderId: text(a.holderId),
    holderLabel: text(a.holderLabel), fitOdometerKm: a.fitOdometerKm ?? null, totalKm: a.totalKm ?? 0, version: a.version ?? 0,
    modelId: text(a.modelId), modelName: text(a.modelName),
  };
}

function movementOf(m: FleetAssetMovement): FleetMovementRow {
  return {
    id: text(m.id), movementType: text(m.movementType), fromStatus: text(m.fromStatus), toStatus: text(m.toStatus),
    fromHolderKind: text(m.fromHolderKind), fromHolderId: text(m.fromHolderId), toHolderKind: text(m.toHolderKind),
    toHolderId: text(m.toHolderId), odometerKm: m.odometerKm ?? null, fitOdometerKm: m.fitOdometerKm ?? null,
    kmRun: m.kmRun ?? null, reason: text(m.reason), actor: text(m.actor), occurredAt: instantText(m.occurredAt),
  };
}

function outcomeOf(r: FleetAssetItemResult): FleetBulkOutcome {
  return { assetId: text(r.assetId), ok: String(r.outcome) !== 'REFUSED', code: text(r.code), message: text(r.message) };
}

const kind = (h: HolderChoice) => h.kind as unknown as FleetHolderKind;
const ifMatch = (version: number) => `"${version}"`;

/** The fleet assets desk: types, the register, assigning and the status table, the history and the bulk assignment. */
export function fleetVerbs(config: Configuration): FleetVerbs {
  const api = new FleetAssetsApi(config);

  return {
    fleetTypes: (category, status, q) =>
      guard(async () => (await api.listFleetAssetTypes({
        category: (category || undefined) as ListFleetAssetTypesCategoryEnum | undefined, status: blankAsAbsent(status), q: blankAsAbsent(q), limit: 200,
      })).items.map(typeOf)),

    createFleetType: (d) =>
      guard(async () => text((await api.createFleetAssetType({
        createFleetAssetTypeRequest: {
          code: d.code.trim(), name: d.name.trim(), category: d.category as unknown as CreateFleetAssetTypeRequestCategoryEnum, uom: blankAsAbsent(d.uom),
          allowedHolderKinds: d.allowedHolderKinds as unknown as FleetHolderKind[], odometerTracked: d.odometerTracked,
          costingMethod: d.costingMethod as unknown as undefined,
          fuelGrade: d.category === 'STOCKED_CONSUMABLE' ? blankAsAbsent(d.fuelGrade) : undefined,
        },
      })).id)),

    updateFleetType: (id, version, e) =>
      guard(async () => {
        await api.updateFleetAssetType({
          id, ifMatch: ifMatch(version), editFleetAssetTypeRequest: {
            name: e.name.trim(), uom: e.uom.trim(), allowedHolderKinds: e.allowedHolderKinds as unknown as FleetHolderKind[],
            odometerTracked: e.odometerTracked,
          },
        });
      }),

    setFleetTypeActive: (id, version, active, reason) =>
      guard(async () => {
        const request = { id, ifMatch: ifMatch(version), reasonRequest: { reason: reason.trim() } };
        await (active ? api.reactivateFleetAssetType(request) : api.deactivateFleetAssetType(request));
      }),

    fleetAssets: (f, cursor) =>
      guard(async () => {
        const page = await api.listFleetAssets({
          typeId: blankAsAbsent(f.typeId), status: blankAsAbsent(f.status) as unknown as ApiStatus | undefined,
          holderKind: blankAsAbsent(f.holderKind) as unknown as FleetHolderKind | undefined, q: blankAsAbsent(f.q),
          cursor: blankAsAbsent(cursor ?? ''), limit: PAGE,
        });
        return { rows: page.items.map(assetOf), nextCursor: page.hasMore ? text(page.nextCursor) : '' };
      }),

    createFleetAsset: (d) =>
      guard(async () => text((await api.createFleetAsset({
        createFleetAssetRequest: {
          typeId: d.typeId, orgUnitId: d.orgUnitId, assetNo: d.assetNo.trim(), serialNo: blankAsAbsent(d.serialNo),
          make: blankAsAbsent(d.make), model: blankAsAbsent(d.model), purchaseDate: dayOf(d.purchaseDate),
          modelId: blankAsAbsent(d.modelId),
        },
      })).id)),

    addFleetContainer: (orgUnitId, containerNo) =>
      guard(async () => text((await api.addFleetContainer({
        quickAddContainerRequest: { orgUnitId, containerNo: containerNo.trim() },
      })).id)),

    addFleetWagon: (orgUnitId, wagonNo) =>
      guard(async () => text((await api.addFleetWagon({ quickAddWagonRequest: { orgUnitId, wagonNo: wagonNo.trim() } })).id)),

    updateFleetAsset: (id, version, p) =>
      guard(async () => {
        await api.updateFleetAsset({
          id, ifMatch: ifMatch(version), editFleetAssetRequest: {
            serialNo: blankAsAbsent(p.serialNo), make: blankAsAbsent(p.make), model: blankAsAbsent(p.model),
            purchaseDate: dayOf(p.purchaseDate), modelId: blankAsAbsent(p.modelId),
          },
        });
      }),

    assignFleetAsset: (id, version, holder, odometerKm, reason) =>
      guard(async () => {
        await api.assignFleetAsset({
          id, ifMatch: ifMatch(version), assignFleetAssetRequest: {
            holderKind: kind(holder), holderId: holder.id, odometerKm: odometerKm ?? undefined, reason: blankAsAbsent(reason),
          },
        });
      }),

    transferFleetAsset: (id, version, holder, removalKm, fitKm, reason) =>
      guard(async () => {
        await api.transferFleetAsset({
          id, ifMatch: ifMatch(version), transferFleetAssetRequest: {
            holderKind: kind(holder), holderId: holder.id, removalOdometerKm: removalKm ?? undefined,
            fitOdometerKm: fitKm ?? undefined, reason: blankAsAbsent(reason),
          },
        });
      }),

    returnFleetAsset: (id, version, odometerKm, reason) =>
      guard(async () => {
        await api.returnFleetAsset({
          id, ifMatch: ifMatch(version),
          returnFleetAssetRequest: { odometerKm: odometerKm ?? undefined, reason: blankAsAbsent(reason) },
        });
      }),

    changeFleetAssetStatus: (id, version, status, reason, odometerKm) =>
      guard(async () => {
        await api.changeFleetAssetStatus({
          id, ifMatch: ifMatch(version), changeFleetAssetStatusRequest: {
            status: status as unknown as ApiStatus, reason: reason.trim(), odometerKm: odometerKm ?? undefined,
          },
        });
      }),

    fleetAssetHistory: (id, cursor) =>
      guard(async () => {
        const page = await api.listFleetAssetMovements({ id, cursor: blankAsAbsent(cursor ?? ''), limit: PAGE });
        return { rows: page.items.map(movementOf), nextCursor: page.hasMore ? text(page.nextCursor) : '' };
      }),

    bulkAssignFleetAssets: (items, reason) =>
      guard(async () => (await api.assignFleetAssets({
        bulkAssignFleetAssetsRequest: {
          items: items.map((i) => ({
            assetId: i.assetId, holderKind: kind(i.holder), holderId: i.holder.id, odometerKm: i.odometerKm ?? undefined,
          })),
          reason: blankAsAbsent(reason),
        },
      })).items.map(outcomeOf)),
  };
}
