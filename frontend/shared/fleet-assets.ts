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

/*
 * The fleet assets desk: the vocabulary and the small rules both consoles share, with no framework in them. The server judges every
 * rule (the number's uniqueness, the holder kinds a type allows, the status table, the odometer); what is here only decides what to
 * offer and how to word what came back, so the two consoles cannot drift apart.
 */

/** The permission that opens the desk, and the one every change needs, as the server checks them. */
export const FLEET_READ_PERMISSION = 'FLEET_ASSET_READ';
export const FLEET_MANAGE_PERMISSION = 'FLEET_ASSET_MANAGE';

export type FleetCategory = 'NUMBERED' | 'STOCKED_CONSUMABLE' | 'NON_CONSUMABLE';
export type HolderKind = 'BRANCH' | 'VEHICLE' | 'DRIVER' | 'TRIP';
export type AssetStatus = 'IN_STOCK' | 'ASSIGNED' | 'DAMAGED' | 'LOST' | 'UNDER_REPAIR' | 'SCRAPPED' | 'SOLD';

export const FLEET_CATEGORIES: readonly FleetCategory[] = ['NUMBERED', 'STOCKED_CONSUMABLE', 'NON_CONSUMABLE'];
export const HOLDER_KINDS: readonly HolderKind[] = ['BRANCH', 'VEHICLE', 'DRIVER', 'TRIP'];
export const ASSET_STATUSES: readonly AssetStatus[] = ['IN_STOCK', 'ASSIGNED', 'DAMAGED', 'LOST', 'UNDER_REPAIR', 'SCRAPPED', 'SOLD'];

/** The most items one bulk assignment takes (the server's AssetBulkService.MAX_ITEMS). */
export const MAX_BULK_ASSETS = 200;

/** What a holder kind is called on screen: a branch is an organisational unit. */
export const HOLDER_LABELS: Readonly<Record<HolderKind, string>> = {
  BRANCH: 'Branch', VEHICLE: 'Vehicle', DRIVER: 'Driver', TRIP: 'Trip',
};

/** The kind of record a picker searches for each holder kind. */
export const HOLDER_PICK_KIND: Readonly<Record<HolderKind, 'org-unit' | 'vehicle' | 'driver' | 'trip'>> = {
  BRANCH: 'org-unit', VEHICLE: 'vehicle', DRIVER: 'driver', TRIP: 'trip',
};

/** An asset type as the type admin lists and edits it. `version` is what an edit sends back as If-Match. */
export interface FleetTypeRow {
  id: string;
  code: string;
  name: string;
  category: FleetCategory;
  uom: string;
  allowedHolderKinds: HolderKind[];
  odometerTracked: boolean;
  systemType: boolean;
  active: boolean;
  itemCount: number;
  version: number;
  /** How a consumable is valued from its receipt layers. */
  costingMethod: 'FIFO' | 'LIFO';
  /** Empty unless the type is a fuel, whose issue to a vehicle is valued at the fuel rate. */
  fuelGrade: string;
}

export interface FleetTypeDraft {
  code: string;
  name: string;
  category: FleetCategory;
  uom: string;
  allowedHolderKinds: HolderKind[];
  odometerTracked: boolean;
  costingMethod: 'FIFO' | 'LIFO';
  /** Only for a stocked consumable; empty for none. */
  fuelGrade: string;
}

/** What an edit of a type may change: not the code, not the category. */
export interface FleetTypeEdit {
  name: string;
  uom: string;
  allowedHolderKinds: HolderKind[];
  odometerTracked: boolean;
}

/** A numbered item as the register lists it. */
export interface FleetAssetRow {
  id: string;
  typeId: string;
  typeCode: string;
  typeName: string;
  odometerTracked: boolean;
  orgUnitId: string;
  assetNo: string;
  serialNo: string;
  make: string;
  model: string;
  /** A date as the server sends it, empty when none. */
  purchaseDate: string;
  status: AssetStatus;
  /** Empty unless the item is assigned. */
  holderKind: HolderKind | '';
  holderId: string;
  holderLabel: string;
  fitOdometerKm: number | null;
  totalKm: number;
  version: number;
  /** The model of its own type the item carries; empty for none. */
  modelId: string;
  modelName: string;
}

export interface FleetAssetDraft {
  typeId: string;
  orgUnitId: string;
  assetNo: string;
  serialNo: string;
  make: string;
  model: string;
  purchaseDate: string;
  modelId: string;
}

/** The descriptive fields an edit replaces together. */
export interface FleetAssetParticulars {
  serialNo: string;
  make: string;
  model: string;
  purchaseDate: string;
  modelId: string;
}

export interface FleetAssetFilter {
  typeId: string;
  status: string;
  holderKind: string;
  q: string;
}

export interface FleetAssetPage {
  rows: FleetAssetRow[];
  /** Empty on the last page. */
  nextCursor: string;
}

export interface FleetMovementRow {
  id: string;
  movementType: string;
  fromStatus: string;
  toStatus: string;
  fromHolderKind: string;
  fromHolderId: string;
  toHolderKind: string;
  toHolderId: string;
  odometerKm: number | null;
  fitOdometerKm: number | null;
  kmRun: number | null;
  reason: string;
  actor: string;
  occurredAt: string;
}

export interface FleetMovementPage {
  rows: FleetMovementRow[];
  nextCursor: string;
}

export interface HolderChoice {
  kind: HolderKind;
  id: string;
}

/** One item of a bulk assignment. */
export interface FleetBulkItem {
  assetId: string;
  holder: HolderChoice;
  odometerKm: number | null;
}

/** What became of one item of a bulk assignment. */
export interface FleetBulkOutcome {
  assetId: string;
  ok: boolean;
  code: string;
  message: string;
}

// ---------------------------------------------------------------------------------------------------- the status table

/**
 * The moves the status action offers from each state, the server's transition table without ASSIGNED (reached by assigning) and,
 * for an assigned item, without IN_STOCK (reached by returning). SCRAPPED and SOLD are final.
 */
const NEXT: Readonly<Record<AssetStatus, readonly AssetStatus[]>> = {
  IN_STOCK: ['DAMAGED', 'LOST', 'UNDER_REPAIR', 'SCRAPPED', 'SOLD'],
  ASSIGNED: ['DAMAGED', 'LOST', 'UNDER_REPAIR', 'SCRAPPED', 'SOLD'],
  DAMAGED: ['IN_STOCK', 'UNDER_REPAIR', 'LOST', 'SCRAPPED', 'SOLD'],
  LOST: ['IN_STOCK', 'SCRAPPED'],
  UNDER_REPAIR: ['IN_STOCK', 'DAMAGED', 'SCRAPPED', 'SOLD'],
  SCRAPPED: [],
  SOLD: [],
};

export function statusTargets(from: AssetStatus): readonly AssetStatus[] {
  return NEXT[from] ?? [];
}

export function isFinalStatus(status: AssetStatus): boolean {
  return statusTargets(status).length === 0;
}

/** Losing, scrapping or selling an item cannot be taken back (a lost item can be found, but the loss is on the record), so it asks first. */
export function needsConfirmation(target: AssetStatus): boolean {
  return target === 'LOST' || target === 'SCRAPPED' || target === 'SOLD';
}

/** What the status action is called for a target: "Found" for the move out of LOST, "Repaired" out of repair. */
export function statusActionLabel(from: AssetStatus, target: AssetStatus): string {
  if (target === 'IN_STOCK') {
    return from === 'LOST' ? 'Mark found' : 'Mark back in stock';
  }
  return {
    DAMAGED: 'Mark damaged', LOST: 'Mark lost', UNDER_REPAIR: 'Send for repair or retread', SCRAPPED: 'Scrap', SOLD: 'Mark sold',
    ASSIGNED: 'Assign',
  }[target];
}

/** The sentence a confirmation of a status move says it will do. */
export function statusConsequence(target: AssetStatus): string {
  switch (target) {
    case 'SCRAPPED': return 'A scrapped asset is final: its status can never change again.';
    case 'SOLD': return 'A sold asset is final: its status can never change again.';
    case 'LOST': return 'It leaves its holder. If it turns up it can be marked found.';
    default: return '';
  }
}

// ---------------------------------------------------------------------------------------------------- what to offer

/** The holder kinds to offer for a type, in the desk's order, from those the type allows. */
export function holderKindsFor(allowed: readonly HolderKind[] | undefined): HolderKind[] {
  return HOLDER_KINDS.filter((k) => !allowed || allowed.includes(k));
}

/** Whether a reading is asked for when an item of this type is fitted to this kind of holder. */
export function asksFitReading(odometerTracked: boolean, kind: HolderKind | ''): boolean {
  return odometerTracked && kind === 'VEHICLE';
}

/** Whether an assigned item must be given a removal reading when it leaves its holder. */
export function asksRemovalReading(item: Pick<FleetAssetRow, 'odometerTracked' | 'holderKind' | 'status'>): boolean {
  return item.status === 'ASSIGNED' && item.odometerTracked && item.holderKind === 'VEHICLE';
}

/** A whole number of kilometres typed in a box, or null when the box is empty or not a non-negative whole number. */
export function kilometres(typed: string): number | null {
  const text = typed.trim();
  if (!/^\d+$/.test(text)) {
    return null;
  }
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : null;
}

/** A holder as the history names it: the kind and a short form of its id. */
export function holderText(kind: string, id: string): string {
  if (!kind) {
    return '';
  }
  return `${HOLDER_LABELS[kind as HolderKind] ?? kind} ${id.slice(0, 8)}`;
}

/** The one line the bulk assignment ends with: how many went through and how many were refused. */
export function bulkAssignSummary(results: readonly { ok: boolean }[]): string {
  const ok = results.filter((r) => r.ok).length;
  const refused = results.length - ok;
  return [ok > 0 ? `${ok} assigned` : '', refused > 0 ? `${refused} refused` : ''].filter(Boolean).join(', ');
}

/** Moves the picked ids on: the ones refused stay picked so the reason can be fixed and the rest retried. */
export function stillPicked(picked: readonly string[], results: readonly FleetBulkOutcome[]): string[] {
  const refused = new Set(results.filter((r) => !r.ok).map((r) => r.assetId));
  return picked.filter((id) => refused.has(id));
}
