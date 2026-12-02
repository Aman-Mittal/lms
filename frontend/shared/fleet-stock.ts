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
 * The fleet consumables, fuel rates, material groups and models: the vocabulary and the small rules both consoles share, with no
 * framework in them. The server judges every rule (the stock never goes below zero, the cost of a unit, the fuel rate that holds on a
 * day, the ranges that may not overlap); what is here only decides what to offer, how to read what was typed and how to word what
 * came back, so the two consoles cannot drift apart.
 */

/** The permission that adds a fuel rate. Reading rates, and moving stock, need the asset permissions. */
export const FLEET_FUEL_RATE_PERMISSION = 'FLEET_FUEL_RATE_MANAGE';

export type CostingMethod = 'FIFO' | 'LIFO';
export const COSTING_METHODS: readonly CostingMethod[] = ['FIFO', 'LIFO'];

export type StockKind = 'RECEIPT' | 'ISSUE' | 'RETURN' | 'TRANSFER' | 'ADJUST' | 'WRITE_OFF';
export const STOCK_KINDS: readonly StockKind[] = ['RECEIPT', 'ISSUE', 'RETURN', 'TRANSFER', 'ADJUST', 'WRITE_OFF'];

/** What a person does to the stock; one form serves all six. */
export type StockAction = 'RECEIVE' | 'ISSUE' | 'RETURN' | 'TRANSFER' | 'ADJUST' | 'WRITE_OFF';
export const STOCK_ACTIONS: readonly StockAction[] = ['RECEIVE', 'ISSUE', 'RETURN', 'TRANSFER', 'ADJUST', 'WRITE_OFF'];

export const STOCK_ACTION_LABELS: Readonly<Record<StockAction, string>> = {
  RECEIVE: 'Receive', ISSUE: 'Issue to a vehicle or driver', RETURN: 'Return from a vehicle or driver',
  TRANSFER: 'Transfer between branches', ADJUST: 'Adjust', WRITE_OFF: 'Write off',
};

/** What the button that does each action says. */
export const STOCK_SUBMIT_LABELS: Readonly<Record<StockAction, string>> = {
  RECEIVE: 'Receive stock', ISSUE: 'Issue stock', RETURN: 'Return stock', TRANSFER: 'Transfer stock', ADJUST: 'Adjust stock',
  WRITE_OFF: 'Write off stock',
};

export const ADJUST_CODES: readonly string[] = ['LOST', 'SHORTAGE', 'FOUND', 'COUNT_CORRECTION', 'OTHER'];
export const WRITE_OFF_CODES: readonly string[] = ['DAMAGED', 'EXPIRED', 'OBSOLETE', 'OTHER'];

/** The kinds of holder stock is issued to. */
export type StockHolderKind = 'VEHICLE' | 'DRIVER';
export const STOCK_HOLDER_KINDS: readonly StockHolderKind[] = ['VEHICLE', 'DRIVER'];

/** What each action asks for. */
export interface StockFields {
  holder: boolean;
  toBranch: boolean;
  cost: boolean;
  costRequired: boolean;
  code: boolean;
  location: boolean;
  signed: boolean;
  reasonRequired: boolean;
}

export function stockFields(action: StockAction, quantity = ''): StockFields {
  const adds = action === 'ADJUST' && !quantity.trim().startsWith('-');
  return {
    holder: action === 'ISSUE' || action === 'RETURN',
    toBranch: action === 'TRANSFER',
    cost: action === 'RECEIVE' || action === 'RETURN' || adds,
    costRequired: action === 'RECEIVE' || adds,
    code: action === 'ADJUST' || action === 'WRITE_OFF',
    location: action === 'ISSUE',
    signed: action === 'ADJUST',
    reasonRequired: action === 'ADJUST' || action === 'WRITE_OFF',
  };
}

/** The reason codes an action offers. */
export function reasonCodesFor(action: StockAction): readonly string[] {
  return action === 'ADJUST' ? ADJUST_CODES : action === 'WRITE_OFF' ? WRITE_OFF_CODES : [];
}

/** A type the stock tab can count: anything but a numbered type. */
export function isStocked(type: { category: string }): boolean {
  return type.category !== 'NUMBERED';
}

// ---------------------------------------------------------------------------------------------------- the rows

export interface StockBalanceRow {
  id: string;
  branchId: string;
  branchName: string;
  typeId: string;
  typeCode: string;
  typeName: string;
  uom: string;
  costingMethod: CostingMethod;
  fuelGrade: string;
  onHand: number;
  value: number;
}

export interface StockMovementRow {
  id: string;
  typeId: string;
  typeCode: string;
  uom: string;
  branchId: string;
  branchName: string;
  movementType: StockKind;
  quantity: number;
  unitCost: number | null;
  totalCost: number | null;
  costBasis: string;
  holderKind: StockHolderKind | '';
  holderId: string;
  holderLabel: string;
  counterpartBranchName: string;
  storageLocation: string;
  reasonCode: string;
  reason: string;
  occurredOn: string;
  actor: string;
}

export interface StockMovementFilter {
  typeId: string;
  branchId: string;
  kind: string;
  holderKind: string;
  holderId: string;
  from: string;
  to: string;
}

export interface StockPage<T> {
  rows: T[];
  /** Empty on the last page. */
  nextCursor: string;
}

export interface VehicleIssueRow {
  vehicleId: string;
  registrationNo: string;
  issueCount: number;
  fuelQuantity: number;
  fuelCost: number;
  otherCost: number;
  totalCost: number;
}

/** What a movement was worth, as the server answers it. */
export interface StockResult {
  id: string;
  unitCost: number;
  totalCost: number;
  costBasis: string;
}

/** One stock action as typed, with the numbers read. */
export interface StockDraft {
  action: StockAction;
  typeId: string;
  branchId: string;
  toBranchId: string;
  holderKind: StockHolderKind;
  holderId: string;
  quantity: number;
  unitCost: number | null;
  date: string;
  location: string;
  reasonCode: string;
  reason: string;
}

export interface FuelRateRow {
  id: string;
  orgUnitId: string;
  orgUnitName: string;
  storageLocation: string;
  fuelGrade: string;
  pricePerUnit: number;
  effectiveFrom: string;
  effectiveTo: string;
  note: string;
}

export interface FuelRateDraft {
  orgUnitId: string;
  storageLocation: string;
  fuelGrade: string;
  pricePerUnit: number;
  effectiveFrom: string;
  effectiveTo: string;
  note: string;
}

export interface FuelRateFilter {
  orgUnitId: string;
  fuelGrade: string;
  on: string;
}

export interface MaterialGroupRow {
  id: string;
  code: string;
  name: string;
  active: boolean;
  modelCount: number;
  version: number;
}

export type ModelProfile = 'NONE' | 'TYRE' | 'BATTERY';
export const MODEL_PROFILES: readonly ModelProfile[] = ['NONE', 'TYRE', 'BATTERY'];

export interface ModelRow {
  id: string;
  typeId: string;
  typeCode: string;
  typeName: string;
  groupId: string;
  groupName: string;
  code: string;
  name: string;
  profile: ModelProfile;
  tyreSize: string;
  plyRating: number | null;
  tubeless: boolean | null;
  capacityAh: number | null;
  voltage: number | null;
  active: boolean;
  itemCount: number;
  version: number;
}

/** The attributes of a model as typed: text in the boxes, read when it is sent. */
export interface ModelAttributesDraft {
  tyreSize: string;
  plyRating: string;
  tubeless: boolean;
  capacityAh: string;
  voltage: string;
}

export interface ModelDraft extends ModelAttributesDraft {
  typeId: string;
  groupId: string;
  code: string;
  name: string;
  profile: ModelProfile;
}

export interface ModelEdit extends ModelAttributesDraft {
  groupId: string;
  name: string;
}

export const NO_ATTRIBUTES: ModelAttributesDraft = { tyreSize: '', plyRating: '', tubeless: false, capacityAh: '', voltage: '' };

// ---------------------------------------------------------------------------------------------------- reading what was typed

/** A decimal with at most `places` places, or null when the text is not one. A leading minus is read only when `signed`. */
export function decimal(typed: string, places: number, signed = false): number | null {
  const text = typed.trim();
  const pattern = new RegExp(`^${signed ? '-?' : ''}\\d+(\\.\\d{1,${places}})?$`);
  if (!pattern.test(text)) {
    return null;
  }
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/** A quantity: more than zero, up to three decimal places (the server's scale). Null when it is not one. */
export function quantityOf(typed: string, signed = false): number | null {
  const value = decimal(typed, 3, signed);
  return value === null || value === 0 || (!signed && value < 0) ? null : value;
}

/** A cost per unit or a price: not negative, up to four decimal places. */
export function costOf(typed: string): number | null {
  return decimal(typed, 4);
}

/** A price must be above zero. */
export function priceOf(typed: string): number | null {
  const value = costOf(typed);
  return value === null || value <= 0 ? null : value;
}

/** A whole number from a box, or null. */
export function wholeNumber(typed: string): number | null {
  const text = typed.trim();
  return /^\d+$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : null;
}

/** Why a typed action cannot be sent yet, or an empty string when it can. The server still judges it. */
export function stockProblem(action: StockAction, f: {
  typeId: string; branchId: string; toBranchId: string; holderId: string; quantity: string; cost: string; reason: string;
}): string {
  const fields = stockFields(action, f.quantity);
  if (!f.typeId) {
    return 'Choose a type.';
  }
  if (!f.branchId) {
    return 'Choose a branch.';
  }
  if (fields.toBranch && !f.toBranchId) {
    return 'Choose the branch it goes to.';
  }
  if (fields.holder && !f.holderId.trim()) {
    return 'Choose who it goes to or comes from.';
  }
  if (quantityOf(f.quantity, fields.signed) === null) {
    return fields.signed ? 'Enter a quantity other than zero, with a minus sign to take stock away.'
      : 'Enter a quantity above zero, to three decimal places.';
  }
  if (fields.cost && f.cost.trim() && costOf(f.cost) === null) {
    return 'Enter the cost per unit, to four decimal places.';
  }
  if (fields.costRequired && !f.cost.trim()) {
    return 'Enter the cost per unit.';
  }
  if (fields.reasonRequired && !f.reason.trim()) {
    return 'Say why.';
  }
  return '';
}

/** Whether the action is taken back never: a write-off asks first. */
export function stockNeedsConfirmation(action: StockAction): boolean {
  return action === 'WRITE_OFF';
}

export function writeOffConsequence(quantity: number, uom: string): string {
  return `${shown(quantity)} ${uom} leaves the books at what it cost. A write-off cannot be undone; a mistake is corrected by another entry.`;
}

// ---------------------------------------------------------------------------------------------------- how to show it

/** A number without trailing zeros: 12.500 is 12.5. */
export function shown(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : String(Number(value));
}

/** Money to two decimals, as the consoles show costs. */
export function money(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : Number(value).toFixed(2);
}

/** The sentence an action ends with: what was done and what it was worth. */
export function stockDone(action: StockAction, quantity: number, uom: string, result: StockResult): string {
  const what = `${shown(Math.abs(quantity))} ${uom}`;
  const worth = ` (${money(result.totalCost)})`;
  switch (action) {
    case 'RECEIVE': return `Received ${what}${worth}.`;
    case 'ISSUE': return `Issued ${what}${worth}.`;
    case 'RETURN': return `Returned ${what}${worth}.`;
    case 'TRANSFER': return `Transferred ${what}${worth}.`;
    case 'ADJUST': return `Adjusted by ${shown(quantity)} ${uom}${worth}.`;
    default: return `Wrote off ${what}${worth}.`;
  }
}

/** The dates a rate holds, for a list: "2026-03-01 to 2026-03-31" or "from 2026-03-01". */
export function rangeText(from: string, to: string): string {
  return to ? `${from} to ${to}` : `from ${from}`;
}

/** Where a rate applies: the storage location, or the whole branch. */
export function rateWhere(row: Pick<FuelRateRow, 'orgUnitName' | 'storageLocation'>): string {
  return row.storageLocation ? `${row.orgUnitName}, ${row.storageLocation}` : row.orgUnitName;
}

/** A model's attributes in a line: "295/80R22.5, 16 ply, tubeless" or "150 Ah, 12 V". */
export function attributesText(m: Pick<ModelRow, 'profile' | 'tyreSize' | 'plyRating' | 'tubeless' | 'capacityAh' | 'voltage'>): string {
  if (m.profile === 'TYRE') {
    return [m.tyreSize, m.plyRating === null ? '' : `${m.plyRating} ply`, m.tubeless ? 'tubeless' : ''].filter(Boolean).join(', ');
  }
  if (m.profile === 'BATTERY') {
    return [m.capacityAh === null ? '' : `${shown(m.capacityAh)} Ah`, m.voltage === null ? '' : `${shown(m.voltage)} V`].filter(Boolean).join(', ');
  }
  return '';
}

/** The attributes a profile asks for, so a form shows only those. */
export function askedAttributes(profile: ModelProfile): { tyre: boolean; battery: boolean } {
  return { tyre: profile === 'TYRE', battery: profile === 'BATTERY' };
}

/** Why a model's attributes cannot be sent, or an empty string when they can. */
export function attributesProblem(profile: ModelProfile, a: ModelAttributesDraft): string {
  if (profile === 'TYRE') {
    const ply = wholeNumber(a.plyRating);
    if (!a.tyreSize.trim()) {
      return 'A tyre model needs a size.';
    }
    if (ply === null || ply < 1 || ply > 40) {
      return 'A tyre model needs a ply rating from 1 to 40.';
    }
  }
  if (profile === 'BATTERY') {
    if (decimal(a.capacityAh, 2) === null || Number(a.capacityAh) <= 0) {
      return 'A battery model needs a capacity in Ah above zero.';
    }
    if (decimal(a.voltage, 2) === null || Number(a.voltage) <= 0) {
      return 'A battery model needs a voltage above zero.';
    }
  }
  return '';
}

/** The attributes of a model row, as the edit form starts from. */
export function draftOf(m: ModelRow): ModelAttributesDraft {
  return {
    tyreSize: m.tyreSize, plyRating: m.plyRating === null ? '' : String(m.plyRating), tubeless: m.tubeless ?? false,
    capacityAh: m.capacityAh === null ? '' : String(m.capacityAh), voltage: m.voltage === null ? '' : String(m.voltage),
  };
}
