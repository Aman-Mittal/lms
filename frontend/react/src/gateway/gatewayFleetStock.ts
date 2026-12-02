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
  FleetAssetsApi, type Configuration, type FleetAssetModel, type FleetFuelRate, type FleetHolderKind, type FleetMaterialGroup,
  type FleetStockBalance, type FleetStockMovement, type FleetStockResult, type FleetVehicleIssue,
} from '../api';
import type { LmsGateway } from './lmsGateway';
import type {
  CostingMethod, FuelRateRow, MaterialGroupRow, ModelProfile, ModelRow, StockBalanceRow, StockHolderKind, StockKind,
  StockMovementRow, StockPage, StockResult, VehicleIssueRow,
} from '../../../shared/fleet-stock';
import { blankAsAbsent, guard, text } from './gatewayShared';

type FleetStockVerbs = Pick<LmsGateway, 'fleetStockBalances' | 'fleetStockMovements' | 'fleetVehicleIssues' | 'fleetStockAct'
  | 'fleetFuelRates' | 'createFleetFuelRate' | 'fleetApplicableRate' | 'fleetGroups' | 'createFleetGroup' | 'updateFleetGroup'
  | 'setFleetGroupActive' | 'fleetModels' | 'createFleetModel' | 'updateFleetModel' | 'setFleetModelActive'>;

const PAGE = 50;
const ifMatch = (version: number) => `"${version}"`;

/** A calendar day the generated client parsed, as the yyyy-mm-dd it came as; and back. */
function dayText(value: Date | string | undefined): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : text(value);
}

function dayOf(value: string): Date | undefined {
  const trimmed = value.trim();
  return trimmed ? new Date(trimmed) : undefined;
}

function pageOf<T, R>(items: T[], hasMore: boolean | undefined, next: string | undefined, map: (item: T) => R): StockPage<R> {
  return { rows: items.map(map), nextCursor: hasMore ? text(next) : '' };
}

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
    reasonCode: text(m.reasonCode), reason: text(m.reason), occurredOn: dayText(m.occurredOn), actor: text(m.actor),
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
    fuelGrade: text(r.fuelGrade), pricePerUnit: r.pricePerUnit, effectiveFrom: dayText(r.effectiveFrom),
    effectiveTo: dayText(r.effectiveTo), note: text(r.note),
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

/** The fleet stock tab, the fuel rates tab and the models admin: the ledger, the six stock actions, rates, groups and models. */
export function fleetStockVerbs(config: Configuration): FleetStockVerbs {
  const api = new FleetAssetsApi(config);

  return {
    fleetStockBalances: (branchId, typeId, cursor) =>
      guard(async () => {
        const p = await api.listFleetStockBalances({
          branchId: blankAsAbsent(branchId), typeId: blankAsAbsent(typeId), cursor: blankAsAbsent(cursor ?? ''), limit: PAGE });
        return pageOf(p.items, p.hasMore, p.nextCursor, balanceOf);
      }),

    fleetStockMovements: (f, cursor) =>
      guard(async () => {
        const p = await api.listFleetStockMovements({
          typeId: blankAsAbsent(f.typeId), branchId: blankAsAbsent(f.branchId), kind: blankAsAbsent(f.kind) as unknown as undefined,
          holderKind: blankAsAbsent(f.holderKind) as unknown as undefined, holderId: blankAsAbsent(f.holderId),
          from: dayOf(f.from), to: dayOf(f.to), cursor: blankAsAbsent(cursor ?? ''), limit: PAGE });
        return pageOf(p.items, p.hasMore, p.nextCursor, movementOf);
      }),

    fleetVehicleIssues: (from, to, cursor) =>
      guard(async () => {
        const p = await api.listFleetVehicleIssues({ from: dayOf(from), to: dayOf(to), cursor: blankAsAbsent(cursor ?? ''), limit: PAGE });
        return pageOf(p.items, p.hasMore, p.nextCursor, vehicleIssueOf);
      }),

    fleetStockAct: (d) =>
      guard(async () => {
        const date = dayOf(d.date);
        const reason = blankAsAbsent(d.reason);
        const holderKind = d.holderKind as unknown as FleetHolderKind;
        const base = { typeId: d.typeId, branchId: d.branchId };
        switch (d.action) {
          case 'RECEIVE':
            return resultOf(await api.receiveFleetStock({ fleetStockReceiptRequest: {
              ...base, quantity: d.quantity, unitCost: d.unitCost ?? 0, receiptDate: date, reason } }));
          case 'ISSUE':
            return resultOf(await api.issueFleetStock({ fleetStockIssueRequest: {
              ...base, holderKind, holderId: d.holderId, quantity: d.quantity, issueDate: date,
              storageLocation: blankAsAbsent(d.location), reason } }));
          case 'RETURN':
            return resultOf(await api.returnFleetStock({ fleetStockReturnRequest: {
              ...base, holderKind, holderId: d.holderId, quantity: d.quantity, unitCost: d.unitCost ?? undefined,
              returnDate: date, reason } }));
          case 'TRANSFER':
            return resultOf(await api.transferFleetStock({ fleetStockTransferRequest: {
              typeId: d.typeId, fromBranchId: d.branchId, toBranchId: d.toBranchId, quantity: d.quantity, transferDate: date,
              reason } }));
          case 'ADJUST':
            return resultOf(await api.adjustFleetStock({ fleetStockAdjustmentRequest: {
              ...base, quantity: d.quantity, reasonCode: d.reasonCode as unknown as undefined, unitCost: d.unitCost ?? undefined,
              adjustDate: date, reason } }));
          default:
            return resultOf(await api.writeOffFleetStock({ fleetStockWriteOffRequest: {
              ...base, quantity: d.quantity, reasonCode: d.reasonCode as unknown as undefined, writeOffDate: date, reason } }));
        }
      }),

    fleetFuelRates: (f, cursor) =>
      guard(async () => {
        const p = await api.listFleetFuelRates({
          orgUnitId: blankAsAbsent(f.orgUnitId), fuelGrade: blankAsAbsent(f.fuelGrade), on: dayOf(f.on),
          cursor: blankAsAbsent(cursor ?? ''), limit: PAGE });
        return pageOf(p.items, p.hasMore, p.nextCursor, rateOf);
      }),

    createFleetFuelRate: (d) =>
      guard(async () => text((await api.createFleetFuelRate({ createFleetFuelRateRequest: {
        orgUnitId: d.orgUnitId, storageLocation: blankAsAbsent(d.storageLocation), fuelGrade: d.fuelGrade.trim(),
        pricePerUnit: d.pricePerUnit, effectiveFrom: dayOf(d.effectiveFrom) as Date, effectiveTo: dayOf(d.effectiveTo),
        note: blankAsAbsent(d.note) } })).id)),

    // The server answers 404 when no rate holds on the day; that is an answer, not a failure.
    fleetApplicableRate: async (orgUnitId, fuelGrade, storageLocation, on) => {
      try {
        return await guard(async () => rateOf(await api.getApplicableFleetFuelRate({
          orgUnitId, fuelGrade: fuelGrade.trim(), storageLocation: blankAsAbsent(storageLocation), on: dayOf(on) })));
      } catch (e) {
        if ((e as { status?: number }).status === 404) {
          return null;
        }
        throw e;
      }
    },

    fleetGroups: (status, q) =>
      guard(async () => (await api.listFleetMaterialGroups({ status: blankAsAbsent(status), q: blankAsAbsent(q), limit: 200 }))
        .items.map(groupOf)),

    createFleetGroup: (code, name) =>
      guard(async () => text((await api.createFleetMaterialGroup({ createFleetMaterialGroupRequest: {
        code: code.trim(), name: name.trim() } })).id)),

    updateFleetGroup: (id, version, name) =>
      guard(async () => {
        await api.updateFleetMaterialGroup({ id, ifMatch: ifMatch(version), editFleetMaterialGroupRequest: { name: name.trim() } });
      }),

    setFleetGroupActive: (id, version, active, reason) =>
      guard(async () => {
        const request = { id, ifMatch: ifMatch(version), reasonRequest: { reason: reason.trim() } };
        await (active ? api.reactivateFleetMaterialGroup(request) : api.deactivateFleetMaterialGroup(request));
      }),

    fleetModels: (typeId, groupId, status, q) =>
      guard(async () => (await api.listFleetAssetModels({
        typeId: blankAsAbsent(typeId), groupId: blankAsAbsent(groupId), status: blankAsAbsent(status), q: blankAsAbsent(q), limit: 200,
      })).items.map(modelOf)),

    createFleetModel: (d) =>
      guard(async () => text((await api.createFleetAssetModel({ createFleetAssetModelRequest: {
        typeId: d.typeId, groupId: blankAsAbsent(d.groupId), code: d.code.trim(), name: d.name.trim(),
        attributeProfile: d.profile as unknown as undefined, ...attributes(d) } })).id)),

    updateFleetModel: (id, version, e) =>
      guard(async () => {
        await api.updateFleetAssetModel({ id, ifMatch: ifMatch(version), editFleetAssetModelRequest: {
          groupId: blankAsAbsent(e.groupId), name: e.name.trim(), ...attributes(e) } });
      }),

    setFleetModelActive: (id, version, active, reason) =>
      guard(async () => {
        const request = { id, ifMatch: ifMatch(version), reasonRequest: { reason: reason.trim() } };
        await (active ? api.reactivateFleetAssetModel(request) : api.deactivateFleetAssetModel(request));
      }),
  };
}
