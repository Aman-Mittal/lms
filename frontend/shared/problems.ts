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
 * Plain messages for the API's problem codes, shared by both consoles' error banners. The API answers every refusal with
 * a stable machine-readable `code` and a `detail` written for a developer; a person at a desk needs the sentence that
 * says what happened and what to do next. The banner shows this sentence first, the server's detail under it when it
 * adds anything, and the code in small print so support can look it up. Framework-free; nothing here touches the DOM.
 */

/** What a person is told for the codes met most often. Codes not listed here fall back on their ending (see SUFFIXES). */
export const PROBLEM_MESSAGES: Readonly<Record<string, string>> = {
  'concurrent-modification': 'Someone else changed this record while you were working on it. Reload it and try again.',
  'validation-failed': 'Some of the details are missing or not valid. Check the highlighted fields and try again.',
  'authentication-required': 'Your session has ended. Sign in again to continue.',
  'access-denied': 'You do not have the right to do this. Ask an administrator if you need it.',
  'not-found': 'That record no longer exists, or the id is wrong.',
  'duplicate-resource': 'A record with these details already exists.',
  'credit-limit-exceeded': 'This would take the customer over their credit limit. Ask for an override, or reduce the amount.',
  'idempotency-key-reused': 'This request was already sent with different details. Start it again.',
  'internal-error': 'Something went wrong on our side. Try again in a moment; if it keeps happening, tell support.',
  'invalid-cursor': 'The list changed while you were paging through it. Reload it.',
  'cursor-invalid': 'The list changed while you were paging through it. Reload it.',
  'order-not-editable': 'This order can no longer be edited because it has moved on.',
  'order-has-no-lines': 'The order has no lines. Add at least one line first.',
  'order-not-validated': 'Validate the order first.',
  'order-illegal-transition': 'The order cannot move to that state from where it is now.',
  'consignment-illegal-transition': 'The consignment cannot move to that state from where it is now.',
  'load-not-open': 'The load is no longer open, so it cannot be changed.',
  'load-not-awarded': 'A trip can only be raised against a load that has been awarded to a vendor.',
  'load-already-has-trip': 'This load already has a live trip. Cancel it first to raise another.',
  'load-is-empty': 'The load has no consignments aboard, so it cannot be planned.',
  'load-no-taken': 'That load number is already in use. Choose a different one.',
  'trip-no-taken': 'That trip number is already in use. Choose a different one.',
  'trip-not-cancellable': 'The trip has already left the yard, so it cannot be cancelled.',
  'trip-already-dispatched': 'The trip has already been dispatched.',
  'dispatch-blocked': 'The trip cannot be dispatched yet. The details below say what is still missing.',
  'assignment-not-compliant': 'That vehicle or driver does not meet the compliance checks for this trip.',
  'vehicle-unavailable': 'That vehicle is not available. Choose another.',
  'eway-bill-required': 'This unit needs an e-way bill on every consignment before the trip leaves.',
  'tare-not-recorded': 'The empty weight has not been recorded yet. Weigh the vehicle at the gate first.',
  'weighing-incomplete': 'The weighing is not finished yet. Record both weights at the gate first.',
  'trip-stops-in-progress': 'A stop has already been reached, so the plan of stops can no longer be replaced.',
  'circuit-pickup-invalid': 'The quantity picked up must be zero or more.',
  'circuit-run-already-started': 'This run has already started, so its trip can no longer be changed.',
  'circuit-run-not-in-progress': 'Stops can only be recorded while the run is under way.',
  'circuit-skip-not-explained': 'Say why the stop is skipped.',
  'asset-number-taken': 'An asset of this type already has that number. Use a different number.',
  'asset-type-code-taken': 'There is already an asset type with that code.',
  'asset-type-inactive': 'That asset type is switched off, so it takes no new items. Switch it on first.',
  'asset-type-not-numbered': 'Items are kept only for numbered types.',
  'holder-kind-not-allowed': 'This type of asset cannot be held by that kind of holder. Check the holders the type allows.',
  'holder-unchanged': 'The asset is already held by that holder.',
  'asset-already-assigned': 'The asset is already assigned. Transfer it to a new holder, or return it first.',
  'asset-not-in-stock': 'The asset is not in stock, so it cannot be assigned.',
  'asset-not-assigned': 'The asset is not assigned to anyone.',
  'asset-final': 'The asset is scrapped or sold, so its status can no longer change.',
  'asset-transition-refused': 'The asset cannot move to that status from where it is now.',
  'odometer-required': 'Enter the vehicle odometer reading.',
  'odometer-below-fit': 'The removal reading is below the reading the item was fitted at.',
  'container-number-invalid': 'That is not a valid container number. Check the letters, digits and check digit.',
  'wagon-number-invalid': 'A wagon number is four to twenty letters and digits.',
  'uom-frozen': 'This type already has items, so its unit and odometer tracking can no longer change.',
  'insufficient-stock': 'There is not enough stock at that branch for this. Check the quantity on hand.',
  'quantity-invalid': 'Enter a quantity above zero.',
  'quantity-scale': 'A quantity can have at most three decimal places.',
  'unit-cost-invalid': 'A cost per unit cannot be negative and has at most four decimal places.',
  'unit-cost-required': 'Stock put on needs a cost per unit.',
  'asset-type-not-stocked': 'That type is counted item by item, so it has no stock quantity.',
  'return-exceeds-issued': 'That vehicle or driver does not hold that much of this stock to hand back.',
  'transfer-same-branch': 'Choose two different branches to move stock between.',
  'stock-holder-invalid': 'Stock is issued to a vehicle or a driver.',
  'fuel-rate-missing': 'No fuel rate holds for that branch and grade on that date. Add a rate first.',
  'fuel-needs-vehicle': 'Fuel is issued to a vehicle.',
  'fuel-rate-overlap': 'A rate for that branch, storage location and grade already covers some of those dates.',
  'fuel-rate-range-invalid': 'The end date is before the start date.',
  'fuel-price-invalid': 'A fuel price must be above zero, to at most four decimal places.',
  'fuel-grade-required': 'Enter the fuel grade.',
  'fuel-grade-needs-consumable': 'Only a stocked consumable can be a fuel.',
  'reason-required': 'Say why.',
  'reason-code-invalid': 'That reason is not one this action takes.',
  'adjustment-direction': 'That reason does not fit the sign of the quantity: lost and shortage take stock away, found puts it back.',
  'costing-frozen': 'This type already has stock movements, so its costing method and fuel grade can no longer change.',
  'material-group-code-taken': 'There is already a material group with that code.',
  'material-group-incomplete': 'A material group needs a code and a name.',
  'model-code-taken': 'This asset type already has a model with that code.',
  'model-incomplete': 'A model needs a code and a name.',
  'model-attributes-invalid': 'The model attributes are not complete for its kind. A tyre needs a size and ply; a battery a capacity and voltage.',
  'model-wrong-type': 'That model belongs to a different asset type.',
  'model-inactive': 'That model is switched off. Switch it on first.',
  'circuit-stop-departs-before-arrival': 'The vehicle has to arrive at a stop before it can leave it.',
  'circuit-stop-illegal-transition': 'That stop is not in a state to take this step.',
  'trip-already-carries-a-circuit': 'That trip already carries another milk run.',
  'trip-cancelled': 'That trip is cancelled, so it cannot carry a milk run.',
  'milk-run-generation': 'The runs could not be planned for those days.',
  'milk-run-no-days': 'Choose at least one day of the week for the route.',
  'milk-run-no-stops': 'A milk run needs at least one supplier to collect from.',
  'milk-run-plant-as-stop': 'The plant is where the circuit ends, not one of its pickups.',
  'milk-run-rate-negative': 'The run rate and the per-stop fee cannot be negative.',
  'milk-run-route-backdated': 'A new version of a route cannot start before the one in force.',
  'milk-run-supplier-repeated': 'A circuit calls at each supplier once.',
  'milk-run-too-many-stops': 'The route has more supplier stops than a circuit may have.',
  'milk-run-unknown-terminal': 'One of the terminals is not known. Choose it from the suggestions.',
  'milk-run-window-invalid': 'A pickup window must close after it opens.',
  'milk-run-windows-out-of-order': 'Pickup windows must open in circuit order.',
  'itinerary-needs-legs': 'An itinerary needs at least one leg.',
  'itinerary-not-contiguous': 'Each leg must start where the one before it ends.',
  'itinerary-plan-misses-connection': 'The plan arrives too late for the next leg to depart.',
  'itinerary-shipment-required': 'Name the shipment this itinerary moves.',
  'itinerary-too-many-legs': 'An itinerary may have at most ten legs.',
  'leg-carrier-cannot-transact': 'That carrier cannot be used for new business in its present state.',
  'leg-carrier-required': 'Every leg needs a carrier.',
  'leg-cost-invalid': 'The leg cost cannot be negative.',
  'leg-dwell-invalid': 'The transfer dwell cannot be negative.',
  'leg-goes-nowhere': 'A leg has to start and end at different terminals.',
  'leg-illegal-transition': 'That milestone does not come next for this leg.',
  'leg-not-found': 'That leg is not on this itinerary.',
  'leg-not-rail': 'Only rail legs are moved here. Road legs move with their trips.',
  'leg-window-invalid': 'A leg has to arrive after it departs.',
  'rail-leg-has-no-trip': 'This rail leg has no trip to follow.',
  'rail-leg-needs-booking': 'A rail leg needs a booking reference.',
  'rail-leg-needs-capacity': 'A rail leg needs a unit type and a unit count.',
  'rail-leg-no-tariff': 'No rail rate is in force for this leg. Give its cost or publish a rate.',
  'rail-leg-not-at-railhead': 'A rail leg has to run between railheads.',
  'vehicle-inactive': 'That vehicle is switched off. Choose an active one.',
  'vendor-not-active': 'That vendor is switched off. Choose an active one.',
  'partner-not-transactable': 'That partner cannot be used for new business in its present state.',
  'no-eligible-vendors': 'No vendor is eligible for this load. Check the allocation rules and the routing guide.',
  'no-routing-guide': 'There is no routing guide for this lane yet.',
  'gate-pass-required': 'The vehicle needs a gate pass before it can enter.',
  'gate-pass-expired': 'That gate pass has expired.',
  'gate-pass-used': 'That gate pass has already been used.',
  'gate-entry-already-open': 'That vehicle is already inside. Record its exit first.',
  'bin-over-capacity': 'The bin does not have room for that quantity.',
  'manual-charge-already-billed': 'This charge has already been billed, so it can no longer be changed.',
  'proof-already-recorded': 'Proof of delivery has already been recorded for this consignment.',
  'number-series-in-use': 'That number series is in use and cannot be changed or removed.',
  'vendor-payment-exceeds-balance': 'The payment is more than the invoice balance.',
  'webhook-url-not-https': 'A webhook address must start with https.',
  'approval-mandatory': 'This kind of request happens only through an approval, so approval cannot be switched off for it.',
  'approval-due-out-of-range': 'How long a request may stay open is from 1 minute to 90 days.',
  'approval-steps-invalid': 'Each deciding step must be a known permission code, with at most five steps.',
  'number-series-prefix-taken': 'Another series of this document type already uses that prefix.',
  'close-tolerance-out-of-range': 'A close tolerance is a percentage from 0 to 100, with at most two decimal places.',
  'order-not-amendable': 'The order has ended or been closed, so its lines can no longer be changed.',
  'order-line-already-cancelled': 'That line has already been cancelled.',
  'order-line-already-closed': 'That line has already been closed on its own.',
  'order-line-last': 'That is the only live line of the order. Cancel or close the order instead.',
  'consignment-dispatched': 'The consignment on that line has already left, so the line cannot be cancelled.',
  'load-has-active-trip': 'The load carrying that line has a live trip, so the line cannot be cancelled.',
  'order-line-on-split-consignment': 'That line is split across consignments and cannot be cancelled on its own.',
  'eway-bill-number-taken': 'That e-way bill number is already recorded.',
  'eway-bill-number-invalid': 'That is not a valid e-way bill number.',
  'eway-validity-invalid': 'The validity must end after the bill was generated.',
  'eway-consignment-closed': 'That consignment has ended, so no e-way bill can be recorded against it.',
  'route-corridor-points-invalid': 'The corridor points are not usable: each is a longitude and latitude, in the order travelled.',
  'route-corridor-width-invalid': 'The corridor width must be a positive number of metres.',
  'route-corridor-lane-invalid': 'A corridor runs between two different, known terminals.',
  'password-policy': 'That password is not allowed. Use 12 or more characters, with letters and digits.',
  'login-id-taken': 'Another user already has that login id. Choose a different one.',
  'unknown-role': 'One of the chosen roles no longer exists. Reload the roles and choose again.',
  'self-deactivation': 'You cannot deactivate your own account. Ask another administrator to do it.',
  'last-administrator': 'There must always be one active administrator. Make someone else an administrator first.',
  'user-already-inactive': 'That user is already switched off.',
  'user-not-inactive': 'That user is already switched on.',
  'role-code-taken': 'Another role already has that code. Choose a different one.',
  'role-in-use': 'Somebody still holds this role. Take it from them first, then delete it.',
  'administrator-role-fixed': 'The Administrator role always grants everything and cannot be changed or deleted.',
  'unknown-permission': 'One of the chosen permissions does not exist. Reload the list and choose again.',
};

/** The general meaning of a code by its ending, for the many codes of one kind (client-code-taken, order-line-invalid). */
const SUFFIXES: ReadonlyArray<readonly [string, string]> = [
  ['-taken', 'That name or code is already in use. Choose a different one.'],
  ['-illegal-transition', 'That change is not allowed from the present state.'],
  ['-not-found', 'That record no longer exists, or the id is wrong.'],
  ['-required', 'A required detail is missing.'],
  ['-missing', 'A required detail is missing.'],
  ['-inactive', 'That record is switched off. Choose an active one.'],
  ['-in-use', 'That record is still in use, so it cannot be changed or removed.'],
  ['-invalid', 'One of the details is not valid. Check it and try again.'],
  ['-expired', 'That has expired. Start again.'],
];

/** The plain message for a problem code; an empty string when the code is blank or not known. */
export function problemMessage(code: string | null | undefined): string {
  const key = (code ?? '').trim().toLowerCase();
  if (!key) {
    return '';
  }
  const exact = PROBLEM_MESSAGES[key];
  if (exact) {
    return exact;
  }
  return SUFFIXES.find(([suffix]) => key.endsWith(suffix))?.[1] ?? '';
}

/** A refusal as the banner shows it. */
export interface ProblemView {
  /** The sentence a person reads first. */
  headline: string;
  /** The server's own words, when they add to the headline; empty when they repeat it or there are none. */
  detail: string;
  /** The stable code, for the small print; empty when the problem has none. */
  code: string;
}

/** What to show for a refusal with this `code` and server `detail`. */
export function describeProblem(code: string | null | undefined, detail: string | null | undefined): ProblemView {
  const shown = (code ?? '').trim();
  const text = (detail ?? '').trim();
  const plain = problemMessage(shown);
  if (!plain) {
    return { headline: text, detail: '', code: shown };
  }
  return { headline: plain, detail: text && text !== plain ? text : '', code: shown };
}

const CODE_FIRST = /^([a-z][a-z0-9]*(?:-[a-z0-9]+)+): ([\s\S]+)$/;
const CODE_LAST = /^([\s\S]+?) \(([a-z][a-z0-9]*(?:-[a-z0-9]+)+)\)$/;

/**
 * The code and message inside a refusal that was flattened to one string (older screens kept "code: message", or
 * "message (code)"); a text with neither form is returned whole with no code.
 */
export function splitProblemText(text: string): { code: string; message: string } {
  const first = CODE_FIRST.exec(text);
  if (first) {
    return { code: first[1], message: first[2] };
  }
  const last = CODE_LAST.exec(text);
  return last ? { code: last[2], message: last[1] } : { code: '', message: text };
}
