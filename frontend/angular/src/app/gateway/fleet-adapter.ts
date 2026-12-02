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

import { Injector } from '@angular/core';
import { FleetAssetsService } from '../api';
import type {
  CreateFleetAssetTypeRequestCategoryEnum, FleetAsset, FleetAssetItemResult, FleetAssetMovement, FleetAssetStatus as ApiStatus, FleetAssetType, FleetHolderKind,
} from '../api';
import type {
  AssetStatus, FleetAssetDraft, FleetAssetFilter, FleetAssetPage, FleetAssetParticulars, FleetAssetRow, FleetBulkItem,
  FleetBulkOutcome, FleetCategory, FleetMovementPage, FleetMovementRow, FleetTypeDraft, FleetTypeEdit, FleetTypeRow,
  HolderChoice, HolderKind,
} from '../../../../shared/fleet-assets';
import { blankAsAbsent, text } from './generated-gateway-helpers';
import type { Call } from './user-admin-adapter';

const PAGE = 50;

function typeOf(t: FleetAssetType): FleetTypeRow {
  return {
    id: text(t.id), code: text(t.code), name: text(t.name), category: text(t.category) as FleetCategory, uom: text(t.uom),
    allowedHolderKinds: (t.allowedHolderKinds ?? []) as HolderKind[], odometerTracked: t.odometerTracked ?? false,
    systemType: t.systemType ?? false, active: t.active ?? true, itemCount: t.itemCount ?? 0, version: t.version ?? 0,
    costingMethod: text(t.costingMethod) === 'LIFO' ? 'LIFO' : 'FIFO', fuelGrade: text(t.fuelGrade),
  };
}

function assetOf(a: FleetAsset): FleetAssetRow {
  return {
    id: text(a.id), typeId: text(a.typeId), typeCode: text(a.typeCode), typeName: text(a.typeName),
    odometerTracked: a.odometerTracked ?? false, orgUnitId: text(a.orgUnitId), assetNo: text(a.assetNo),
    serialNo: text(a.serialNo), make: text(a.make), model: text(a.model), purchaseDate: text(a.purchaseDate),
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
    kmRun: m.kmRun ?? null, reason: text(m.reason), actor: text(m.actor), occurredAt: text(m.occurredAt),
  };
}

function outcomeOf(r: FleetAssetItemResult): FleetBulkOutcome {
  return { assetId: text(r.assetId), ok: String(r.outcome) !== 'REFUSED', code: text(r.code), message: text(r.message) };
}

const kind = (h: HolderChoice) => h.kind as unknown as FleetHolderKind;
const ifMatch = (version: number) => `"${version}"`;

/**
 * Everything the fleet assets desk asks of the generated client. Loaded on first use, so the generated service and the mapping
 * stay out of the initial bundle; the root gateway keeps only thin methods that import this.
 */
export class FleetAdapter {
  private readonly api: FleetAssetsService;

  constructor(injector: Injector, private readonly call: Call) {
    this.api = injector.get(FleetAssetsService);
  }

  types(category: string, status: string, q: string): Promise<FleetTypeRow[]> {
    return this.call(this.api.listFleetAssetTypes({
      category: (category || undefined) as FleetCategory | undefined, status: blankAsAbsent(status), q: blankAsAbsent(q), limit: 200,
    }), (page) => page.items.map(typeOf));
  }

  createType(d: FleetTypeDraft): Promise<string> {
    return this.call(this.api.createFleetAssetType({
      createFleetAssetTypeRequest: {
        code: d.code.trim(), name: d.name.trim(), category: d.category as unknown as CreateFleetAssetTypeRequestCategoryEnum, uom: blankAsAbsent(d.uom),
        allowedHolderKinds: d.allowedHolderKinds as unknown as FleetHolderKind[], odometerTracked: d.odometerTracked,
        costingMethod: d.costingMethod as unknown as undefined,
        fuelGrade: d.category === 'STOCKED_CONSUMABLE' ? blankAsAbsent(d.fuelGrade) : undefined,
      },
    }), (r) => text(r.id));
  }

  updateType(id: string, version: number, e: FleetTypeEdit): Promise<void> {
    return this.call(this.api.updateFleetAssetType({
      id, ifMatch: ifMatch(version), editFleetAssetTypeRequest: {
        name: e.name.trim(), uom: e.uom.trim(), allowedHolderKinds: e.allowedHolderKinds as unknown as FleetHolderKind[],
        odometerTracked: e.odometerTracked,
      },
    }), () => undefined);
  }

  setTypeActive(id: string, version: number, active: boolean, reason: string): Promise<void> {
    const request = { id, ifMatch: ifMatch(version), reasonRequest: { reason: reason.trim() } };
    return this.call(active ? this.api.reactivateFleetAssetType(request) : this.api.deactivateFleetAssetType(request),
      () => undefined);
  }

  assets(f: FleetAssetFilter, cursor?: string): Promise<FleetAssetPage> {
    return this.call(this.api.listFleetAssets({
      typeId: blankAsAbsent(f.typeId), status: (blankAsAbsent(f.status)) as unknown as ApiStatus | undefined,
      holderKind: (blankAsAbsent(f.holderKind)) as unknown as FleetHolderKind | undefined, q: blankAsAbsent(f.q),
      cursor: blankAsAbsent(cursor ?? ''), limit: PAGE,
    }), (page) => ({ rows: page.items.map(assetOf), nextCursor: page.hasMore ? text(page.nextCursor) : '' }));
  }

  createAsset(d: FleetAssetDraft): Promise<string> {
    return this.call(this.api.createFleetAsset({
      createFleetAssetRequest: {
        typeId: d.typeId, orgUnitId: d.orgUnitId, assetNo: d.assetNo.trim(), serialNo: blankAsAbsent(d.serialNo),
        make: blankAsAbsent(d.make), model: blankAsAbsent(d.model), purchaseDate: blankAsAbsent(d.purchaseDate),
        modelId: blankAsAbsent(d.modelId),
      },
    }), (r) => text(r.id));
  }

  addContainer(orgUnitId: string, containerNo: string): Promise<string> {
    return this.call(this.api.addFleetContainer({ quickAddContainerRequest: { orgUnitId, containerNo: containerNo.trim() } }),
      (r) => text(r.id));
  }

  addWagon(orgUnitId: string, wagonNo: string): Promise<string> {
    return this.call(this.api.addFleetWagon({ quickAddWagonRequest: { orgUnitId, wagonNo: wagonNo.trim() } }), (r) => text(r.id));
  }

  updateAsset(id: string, version: number, p: FleetAssetParticulars): Promise<void> {
    return this.call(this.api.updateFleetAsset({
      id, ifMatch: ifMatch(version), editFleetAssetRequest: {
        serialNo: blankAsAbsent(p.serialNo), make: blankAsAbsent(p.make), model: blankAsAbsent(p.model),
        purchaseDate: blankAsAbsent(p.purchaseDate), modelId: blankAsAbsent(p.modelId),
      },
    }), () => undefined);
  }

  assign(id: string, version: number, holder: HolderChoice, odometerKm: number | null, reason: string): Promise<void> {
    return this.call(this.api.assignFleetAsset({
      id, ifMatch: ifMatch(version), assignFleetAssetRequest: {
        holderKind: kind(holder), holderId: holder.id, odometerKm: odometerKm ?? undefined, reason: blankAsAbsent(reason),
      },
    }), () => undefined);
  }

  transfer(id: string, version: number, holder: HolderChoice, removalKm: number | null, fitKm: number | null, reason: string):
    Promise<void> {
    return this.call(this.api.transferFleetAsset({
      id, ifMatch: ifMatch(version), transferFleetAssetRequest: {
        holderKind: kind(holder), holderId: holder.id, removalOdometerKm: removalKm ?? undefined,
        fitOdometerKm: fitKm ?? undefined, reason: blankAsAbsent(reason),
      },
    }), () => undefined);
  }

  giveBack(id: string, version: number, odometerKm: number | null, reason: string): Promise<void> {
    return this.call(this.api.returnFleetAsset({
      id, ifMatch: ifMatch(version), returnFleetAssetRequest: { odometerKm: odometerKm ?? undefined, reason: blankAsAbsent(reason) },
    }), () => undefined);
  }

  changeStatus(id: string, version: number, status: AssetStatus, reason: string, odometerKm: number | null): Promise<void> {
    return this.call(this.api.changeFleetAssetStatus({
      id, ifMatch: ifMatch(version), changeFleetAssetStatusRequest: {
        status: status as unknown as ApiStatus, reason: reason.trim(), odometerKm: odometerKm ?? undefined,
      },
    }), () => undefined);
  }

  history(id: string, cursor?: string): Promise<FleetMovementPage> {
    return this.call(this.api.listFleetAssetMovements({ id, cursor: blankAsAbsent(cursor ?? ''), limit: PAGE }),
      (page) => ({ rows: page.items.map(movementOf), nextCursor: page.hasMore ? text(page.nextCursor) : '' }));
  }

  bulkAssign(items: FleetBulkItem[], reason: string): Promise<FleetBulkOutcome[]> {
    return this.call(this.api.assignFleetAssets({
      bulkAssignFleetAssetsRequest: {
        items: items.map((i) => ({
          assetId: i.assetId, holderKind: kind(i.holder), holderId: i.holder.id, odometerKm: i.odometerKm ?? undefined,
        })),
        reason: blankAsAbsent(reason),
      },
    }), (r) => r.items.map(outcomeOf));
  }
}
