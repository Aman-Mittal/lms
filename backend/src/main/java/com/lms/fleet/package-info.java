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

/**
 * The tenant's own fleet equipment: asset types, numbered items, who holds them and
 * what state they are in.
 *
 * <p>This is not the warehouse. {@code warehouse} stores a client's goods and counts
 * them; this module keeps the carrier's tyres, batteries, tracking devices, containers
 * and wagons, each one a numbered item with a history. It follows the same invariants
 * as the stock ledger: every change is a row of {@code fleet_asset_movement}, which the
 * database refuses to update or delete, and an item's current status, holder and
 * kilometres are derived from those rows by a trigger rather than written by hand.
 *
 * <p>An item is held by exactly one of a branch (an organisational unit), a vehicle, a
 * driver or a trip, or by none while it is in stock or out of service. Assigning,
 * transferring and returning are single transactions, so there is nothing to compensate.
 * The status moves along an explicit transition table; scrapped and sold are final;
 * nothing is ever deleted.
 *
 * <p>Consumables are counted, not numbered. {@code fleet_stock_movement} is a second append-only ledger, of
 * quantities held at a branch: receipts, issues to a vehicle or driver, returns, transfers, adjustments and
 * write-offs. The balance per branch and type is derived by a trigger and can never go negative; what a unit
 * cost comes from receipt layers, first in first out or last in first out as the type says, and fuel issued to a
 * vehicle is valued at the fuel rate that holds on the day. Fuel rates are dated rows, never edited: a change
 * closes the old range and adds a new one, and ranges for one key cannot overlap. Material groups and models
 * (a tyre size and ply, a battery capacity) describe the items and types.
 *
 * <p>Vehicles, drivers, trips and organisational units are other contexts' records,
 * named by id. They are confirmed to exist for the caller's tenant by a read under
 * row-level security, so another tenant's id is refused as not found. Access policies
 * see an item, and the holder it is going to, through the attribute providers declared
 * here.
 */
@org.springframework.modulith.ApplicationModule(
        displayName = "Fleet assets",
        allowedDependencies = {"identity::access"})
package com.lms.fleet;
