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
  FleetAssetModel, FleetFuelRate, FleetHolderKind, FleetMaterialGroup, FleetStockBalance, FleetStockMovement, FleetStockResult,
  FleetVehicleIssue,
} from '../api';
import type {
  CostingMethod, FuelRateDraft, FuelRateFilter, FuelRateRow, MaterialGroupRow, ModelDraft, ModelEdit, ModelProfile, ModelRow,
  StockBalanceRow, StockDraft, StockHolderKind, StockKind, StockMovementFilter, StockMovementRow, StockPage, StockResult,
  VehicleIssueRow,
} from '../../../../shared/fleet-stock';
import { blankAsAbsent, text } from './generated-gateway-helpers';
import type { Call } from './user-admin-adapter';

const PAGE = 50;

const ifMatch = (version: number) => `"${version}"`;
const page = <T, R>(items: T[], hasMore: boolean | undefined, next: string | undefined, map: (item: T) => R): StockPage<R> =>
  ({ rows: items.map(map), nextCursor: hasMore ? text(next) : '' });

function balanceOf(b: FleetStockBalance): StockBalanceRow {
  return {
    id: text(b.id), branchId: text(b.branchId), branchName: text(b.branchName), typeId: text(b.typeId), typeCode: text(b.typeCode),
    typeName: text(b.typeName), uom: text(b.uom), costingMethod: text(b.costingMethod) as CostingMethod, fuelGrade: text(b.fuelGrade),
    onHand: b.onHand, value: b.value,
  };
}

function movementOf(m: FleetStockMovement): StockMovementRow {
  return {
    id: text(m.id), typeId: text(m.typeId), typeCode: text(m.typeCode), uom: text(m.uom), branchId: text(m.branchId),
    branchName: text(m.branchName), movementType: text(m.movementType) as StockKind, quantity: m.quantity,
    unitCost: m.unitCost ?? null, totalCost: m.totalCost ?? null, costBasis: text(m.costBasis),
    holderKind: text(m.holderKind) as StockHolderKind | '', holderId: text(m.holderId), holderLabel: text(m.holderLabel),
    counterpartBranchName: text(m.counterpartBranchName), storageLocation: text(m.storageLocation),
    reasonCode: text(m.reasonCode), reason: text(m.reason), occurredOn: text(m.occurredOn), actor: text(m.actor),
  };
}

function vehicleIssueOf(v: FleetVehicleIssue): VehicleIssueRow {
  return {
    vehicleId: text(v.vehicleId), registrationNo: text(v.registrationNo), issueCount: v.issueCount, fuelQuantity: v.fuelQuantity,
    fuelCost: v.fuelCost, otherCost: v.otherCost, totalCost: v.totalCost,
  };
}

function resultOf(r: FleetStockResult): StockResult {
  return { id: text(r.id), unitCost: r.unitCost, totalCost: r.totalCost, costBasis: text(r.costBasis) };
}

function rateOf(r: FleetFuelRate): FuelRateRow {
  return {
    id: text(r.id), orgUnitId: text(r.orgUnitId), orgUnitName: text(r.orgUnitName), storageLocation: text(r.storageLocation),
    fuelGrade: text(r.fuelGrade), pricePerUnit: r.pricePerUnit, effectiveFrom: text(r.effectiveFrom),
    effectiveTo: text(r.effectiveTo), note: text(r.note),
  };
}

function groupOf(g: FleetMaterialGroup): MaterialGroupRow {
  return { id: text(g.id), code: text(g.code), name: text(g.name), active: g.active ?? true, modelCount: g.modelCount ?? 0, version: g.version ?? 0 };
}

function modelOf(m: FleetAssetModel): ModelRow {
  return {
    id: text(m.id), typeId: text(m.typeId), typeCode: text(m.typeCode), typeName: text(m.typeName), groupId: text(m.groupId),
    groupName: text(m.groupName), code: text(m.code), name: text(m.name), profile: text(m.attributeProfile) as ModelProfile,
    tyreSize: text(m.tyreSize), plyRating: m.plyRating ?? null, tubeless: m.tubeless ?? null, capacityAh: m.capacityAh ?? null,
    voltage: m.voltage ?? null, active: m.active ?? true, itemCount: m.itemCount ?? 0, version: m.version ?? 0,
  };
}

const number = (typed: string): number | undefined => (typed.trim() ? Number(typed) : undefined);

/** The attributes of a model as the request carries them: only the boxes that hold something. */
function attributes(a: { tyreSize: string; plyRating: string; tubeless: boolean; capacityAh: string; voltage: string }) {
  return {
    tyreSize: blankAsAbsent(a.tyreSize), plyRating: number(a.plyRating), tubeless: a.tyreSize.trim() ? a.tubeless : undefined,
    capacityAh: number(a.capacityAh), voltage: number(a.voltage),
  };
}

/**
 * Everything the stock tab, the fuel rates tab and the models admin ask of the generated client. Loaded on first use, like the
 * rest of the fleet desk, so the generated service and the mapping stay out of the initial bundle.
 */
export class FleetStockAdapter {
  private readonly api: FleetAssetsService;

  constructor(injector: Injector, private readonly call: Call) {
    this.api = injector.get(FleetAssetsService);
  }

  balances(branchId: string, typeId: string, cursor?: string): Promise<StockPage<StockBalanceRow>> {
    return this.call(this.api.listFleetStockBalances({
      branchId: blankAsAbsent(branchId), typeId: blankAsAbsent(typeId), cursor: blankAsAbsent(cursor ?? ''), limit: PAGE,
    }), (p) => page(p.items, p.hasMore, p.nextCursor, balanceOf));
  }

  movements(f: StockMovementFilter, cursor?: string): Promise<StockPage<StockMovementRow>> {
    return this.call(this.api.listFleetStockMovements({
      typeId: blankAsAbsent(f.typeId), branchId: blankAsAbsent(f.branchId), kind: blankAsAbsent(f.kind) as unknown as undefined,
      holderKind: blankAsAbsent(f.holderKind) as unknown as undefined, holderId: blankAsAbsent(f.holderId),
      from: blankAsAbsent(f.from), to: blankAsAbsent(f.to), cursor: blankAsAbsent(cursor ?? ''), limit: PAGE,
    }), (p) => page(p.items, p.hasMore, p.nextCursor, movementOf));
  }

  vehicleIssues(from: string, to: string, cursor?: string): Promise<StockPage<VehicleIssueRow>> {
    return this.call(this.api.listFleetVehicleIssues({
      from: blankAsAbsent(from), to: blankAsAbsent(to), cursor: blankAsAbsent(cursor ?? ''), limit: PAGE,
    }), (p) => page(p.items, p.hasMore, p.nextCursor, vehicleIssueOf));
  }

  /** Does one stock action; the answer says what the movement was worth. */
  act(d: StockDraft): Promise<StockResult> {
    const date = blankAsAbsent(d.date);
    const reason = blankAsAbsent(d.reason);
    const holderKind = d.holderKind as unknown as FleetHolderKind;
    const base = { typeId: d.typeId, branchId: d.branchId };
    switch (d.action) {
      case 'RECEIVE':
        return this.call(this.api.receiveFleetStock({ fleetStockReceiptRequest: {
          ...base, quantity: d.quantity, unitCost: d.unitCost ?? 0, receiptDate: date, reason } }), resultOf);
      case 'ISSUE':
        return this.call(this.api.issueFleetStock({ fleetStockIssueRequest: {
          ...base, holderKind, holderId: d.holderId, quantity: d.quantity, issueDate: date,
          storageLocation: blankAsAbsent(d.location), reason } }), resultOf);
      case 'RETURN':
        return this.call(this.api.returnFleetStock({ fleetStockReturnRequest: {
          ...base, holderKind, holderId: d.holderId, quantity: d.quantity, unitCost: d.unitCost ?? undefined, returnDate: date,
          reason } }), resultOf);
      case 'TRANSFER':
        return this.call(this.api.transferFleetStock({ fleetStockTransferRequest: {
          typeId: d.typeId, fromBranchId: d.branchId, toBranchId: d.toBranchId, quantity: d.quantity, transferDate: date,
          reason } }), resultOf);
      case 'ADJUST':
        return this.call(this.api.adjustFleetStock({ fleetStockAdjustmentRequest: {
          ...base, quantity: d.quantity, reasonCode: d.reasonCode as unknown as undefined, unitCost: d.unitCost ?? undefined,
          adjustDate: date, reason } }), resultOf);
      default:
        return this.call(this.api.writeOffFleetStock({ fleetStockWriteOffRequest: {
          ...base, quantity: d.quantity, reasonCode: d.reasonCode as unknown as undefined, writeOffDate: date, reason } }), resultOf);
    }
  }

  // ---------------------------------------------------------------- fuel rates

  fuelRates(f: FuelRateFilter, cursor?: string): Promise<StockPage<FuelRateRow>> {
    return this.call(this.api.listFleetFuelRates({
      orgUnitId: blankAsAbsent(f.orgUnitId), fuelGrade: blankAsAbsent(f.fuelGrade), on: blankAsAbsent(f.on),
      cursor: blankAsAbsent(cursor ?? ''), limit: PAGE,
    }), (p) => page(p.items, p.hasMore, p.nextCursor, rateOf));
  }

  createFuelRate(d: FuelRateDraft): Promise<string> {
    return this.call(this.api.createFleetFuelRate({ createFleetFuelRateRequest: {
      orgUnitId: d.orgUnitId, storageLocation: blankAsAbsent(d.storageLocation), fuelGrade: d.fuelGrade.trim(),
      pricePerUnit: d.pricePerUnit, effectiveFrom: d.effectiveFrom, effectiveTo: blankAsAbsent(d.effectiveTo),
      note: blankAsAbsent(d.note) } }), (r) => text(r.id));
  }

  /** The rate that holds on a day, or null when none does (the server answers 404). */
  async applicableRate(orgUnitId: string, fuelGrade: string, storageLocation: string, on: string): Promise<FuelRateRow | null> {
    try {
      return await this.call(this.api.getApplicableFleetFuelRate({
        orgUnitId, fuelGrade: fuelGrade.trim(), storageLocation: blankAsAbsent(storageLocation), on: blankAsAbsent(on),
      }), rateOf);
    } catch (e) {
      if ((e as { status?: number }).status === 404) {
        return null;
      }
      throw e;
    }
  }

  // ---------------------------------------------------------------- groups and models

  groups(status: string, q: string): Promise<MaterialGroupRow[]> {
    return this.call(this.api.listFleetMaterialGroups({ status: blankAsAbsent(status), q: blankAsAbsent(q), limit: 200 }),
      (p) => p.items.map(groupOf));
  }

  createGroup(code: string, name: string): Promise<string> {
    return this.call(this.api.createFleetMaterialGroup({ createFleetMaterialGroupRequest: { code: code.trim(), name: name.trim() } }),
      (r) => text(r.id));
  }

  updateGroup(id: string, version: number, name: string): Promise<void> {
    return this.call(this.api.updateFleetMaterialGroup({ id, ifMatch: ifMatch(version), editFleetMaterialGroupRequest: { name: name.trim() } }),
      () => undefined);
  }

  setGroupActive(id: string, version: number, active: boolean, reason: string): Promise<void> {
    const request = { id, ifMatch: ifMatch(version), reasonRequest: { reason: reason.trim() } };
    return this.call(active ? this.api.reactivateFleetMaterialGroup(request) : this.api.deactivateFleetMaterialGroup(request),
      () => undefined);
  }

  models(typeId: string, groupId: string, status: string, q: string): Promise<ModelRow[]> {
    return this.call(this.api.listFleetAssetModels({
      typeId: blankAsAbsent(typeId), groupId: blankAsAbsent(groupId), status: blankAsAbsent(status), q: blankAsAbsent(q), limit: 200,
    }), (p) => p.items.map(modelOf));
  }

  createModel(d: ModelDraft): Promise<string> {
    return this.call(this.api.createFleetAssetModel({ createFleetAssetModelRequest: {
      typeId: d.typeId, groupId: blankAsAbsent(d.groupId), code: d.code.trim(), name: d.name.trim(),
      attributeProfile: d.profile as unknown as undefined, ...attributes(d) } }), (r) => text(r.id));
  }

  updateModel(id: string, version: number, e: ModelEdit): Promise<void> {
    return this.call(this.api.updateFleetAssetModel({ id, ifMatch: ifMatch(version), editFleetAssetModelRequest: {
      groupId: blankAsAbsent(e.groupId), name: e.name.trim(), ...attributes(e) } }), () => undefined);
  }

  setModelActive(id: string, version: number, active: boolean, reason: string): Promise<void> {
    const request = { id, ifMatch: ifMatch(version), reasonRequest: { reason: reason.trim() } };
    return this.call(active ? this.api.reactivateFleetAssetModel(request) : this.api.deactivateFleetAssetModel(request),
      () => undefined);
  }
}
