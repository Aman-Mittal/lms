# Copyright 2026 Aman Mittal
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

Feature: Fleet assets are numbered, held by one holder at a time, and moved only through the ledger

Feature: Fleet consumables are counted per branch in an append-only ledger, valued by layers, and fuel is priced by dated rates
  Issue #283.

  Lubricant, spares and fuel are counted in quantity, not numbered. Every change is a row of
  a ledger that cannot be edited or emptied; the balance per branch is derived from it and
  can never go below zero. What a unit cost comes from the receipt layers, oldest first or
  newest first as the type says. Fuel is valued at the rate that holds on the day, and a
  rate is never edited: a change closes the old range and adds a new one, and two ranges
  for one branch, location and grade never overlap.

  Background:
    Given a tenant "acme" named "Acme Logistics"
    And tenant "acme" has an organisational unit "/acme/" named "Acme HQ" of type "HQ"
    And tenant "acme" has an organisational unit "/acme/north/" named "North depot" of type "BRANCH"
    And the tenant scope is "acme" at "/acme/"
    And a fleet vehicle "MH-12-ST-2001"
    And a fleet stock type "OIL" counted in litres and valued "FIFO"
    And a fleet stock type "COOLANT" counted in litres and valued "LIFO"
    And a fleet stock fuel type "HSD" of grade "DIESEL"

  Scenario: FIFO costs an issue from the oldest receipt, LIFO from the newest
    Given fleet stock of "OIL" receives "10" at "100" per unit on "2026-01-01"
    And fleet stock of "OIL" receives "10" at "120" per unit on "2026-02-01"
    And fleet stock of "COOLANT" receives "10" at "100" per unit on "2026-01-01"
    And fleet stock of "COOLANT" receives "10" at "120" per unit on "2026-02-01"
    When fleet stock of "OIL" issues "12" to vehicle "MH-12-ST-2001" on "2026-03-01"
    Then the fleet stock desk accepts it
    And the last fleet stock issue cost "1240"
    And fleet stock of "OIL" on hand at the head office is "8"
    When fleet stock of "COOLANT" issues "12" to vehicle "MH-12-ST-2001" on "2026-03-01"
    Then the last fleet stock issue cost "1400"
    And fleet stock of "COOLANT" on hand at the head office is "8"

  Scenario: An issue of more than is on hand is refused and the balance does not move
    Given fleet stock of "OIL" receives "5" at "100" per unit on "2026-01-01"
    When fleet stock of "OIL" issues "5.5" to vehicle "MH-12-ST-2001" on "2026-03-01"
    Then the fleet stock desk refuses it with code "insufficient-stock"
    And fleet stock of "OIL" on hand at the head office is "5"

  Scenario: A transfer moves stock between branches at the cost it carried
    Given fleet stock of "OIL" receives "10" at "100" per unit on "2026-01-01"
    When fleet stock of "OIL" moves "4" from the head office to the north depot
    Then the fleet stock desk accepts it
    And fleet stock of "OIL" on hand at the head office is "6"
    And fleet stock of "OIL" on hand at the north depot is "4"
    When fleet stock of "OIL" moves "5" from the north depot to the head office
    Then the fleet stock desk refuses it with code "insufficient-stock"

  Scenario: A write-off needs a reason and takes the stock out at cost
    Given fleet stock of "OIL" receives "10" at "100" per unit on "2026-01-01"
    When fleet stock of "OIL" has "3" written off as "DAMAGED" because " "
    Then the fleet stock desk refuses it with code "reason-required"
    When fleet stock of "OIL" has "3" written off as "DAMAGED" because "drum split"
    Then the fleet stock desk accepts it
    And fleet stock of "OIL" on hand at the head office is "7"

  Scenario: Fuel is valued at the rate that holds on the day, and refused when none does
    Given fleet stock of "HSD" receives "500" at "70" per unit on "2026-01-01"
    When fleet stock of "HSD" issues "10" to vehicle "MH-12-ST-2001" on "2026-02-01"
    Then the fleet stock desk refuses it with code "fuel-rate-missing"
    Given a fleet fuel rate of "90" for grade "DIESEL" is added from "2026-02-01" to "2026-02-28"
    And a fleet fuel rate of "95" for grade "DIESEL" is added from "2026-03-01"
    When fleet stock of "HSD" issues "10" to vehicle "MH-12-ST-2001" on "2026-02-28"
    Then the last fleet stock issue cost "900"
    When fleet stock of "HSD" issues "10" to vehicle "MH-12-ST-2001" on "2026-03-01"
    Then the last fleet stock issue cost "950"
    And fleet stock of "HSD" on hand at the head office is "480"

  Scenario: A fuel rate change closes the old range the day before and the ranges never overlap
    Given a fleet fuel rate of "90" for grade "DIESEL" is added from "2026-01-01"
    When a fleet fuel rate of "95" for grade "DIESEL" is added from "2026-03-01"
    Then the fleet stock desk accepts it
    And the fleet fuel rate applicable for grade "DIESEL" on "2026-02-28" costs "90"
    And the fleet fuel rate applicable for grade "DIESEL" on "2026-03-01" costs "95"
    When a fleet fuel rate of "99" for grade "DIESEL" is added from "2026-02-15" to "2026-03-05"
    Then the fleet stock desk refuses it with code "fuel-rate-overlap"
    And no fleet fuel rate applies for grade "DIESEL" on "2025-12-31"

  Scenario: The quantity ledger cannot be edited or emptied, and a balance cannot be written by hand
    Given fleet stock of "OIL" receives "10" at "100" per unit on "2026-01-01"
    When someone changes a fleet stock movement directly
    Then the fleet stock database refuses it mentioning "append-only"
    When someone deletes a fleet stock movement directly
    Then the fleet stock database refuses it mentioning "append-only"
    When someone sets the fleet stock balance of "OIL" directly
    Then the fleet stock database refuses it mentioning "derived from fleet_stock_movement"
    When someone takes "11" of "OIL" out of the fleet stock ledger directly
    Then the fleet stock database refuses it mentioning "fleet_stock_balance_never_negative"
    And fleet stock of "OIL" on hand at the head office is "10"

  Scenario: A fuel rate cannot be edited or deleted, and the database refuses an overlapping one
    Given a fleet fuel rate of "90" for grade "DIESEL" is added from "2026-01-01" to "2026-01-31"
    When someone edits the price of a fleet fuel rate directly
    Then the fleet stock database refuses it mentioning "never edited"
    When someone deletes a fleet fuel rate directly
    Then the fleet stock database refuses it mentioning "never deleted"
    When someone inserts a fleet fuel rate for grade "DIESEL" from "2026-01-31" directly
    Then the fleet stock database refuses it mentioning "fleet_fuel_rate_no_overlap"

  Scenario: An item carries only a model of its own type
    Given a fleet asset type "TYRE" for tyres, held by vehicles or branches, tracking the odometer
    And fleet asset "T-900" of type "TYRE" is in stock
    And a fleet stock model "SLEEVE" of type "OIL"
    When someone gives fleet asset "T-900" the model "SLEEVE" directly
    Then the fleet stock database refuses it mentioning "fleet_asset_item_model_of_type"
