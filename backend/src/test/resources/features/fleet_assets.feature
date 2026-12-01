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
  Issue #281.

  The carrier's own equipment is not the warehouse's client goods. A tyre or a battery
  is a numbered item of an asset type; its number is unique within the type, and it is
  held by one branch, vehicle, driver or trip, or by none while it is in stock. Assigning,
  transferring and returning each write one row to an append-only ledger and the item
  follows it. A tyre records the odometer when it is fitted and when it comes off, and the
  distance between them accumulates. The status moves along an explicit table, with a
  reason; scrapped and sold are final and nothing is deleted.

  Background:
    Given a tenant "acme" named "Acme Logistics"
    And tenant "acme" has an organisational unit "/acme/" named "Acme HQ" of type "HQ"
    And the tenant scope is "acme" at "/acme/"
    And a fleet asset type "TYRE" for tyres, held by vehicles or branches, tracking the odometer
    And a fleet asset type "BATTERY" held by vehicles or branches
    And a fleet vehicle "MH-12-AB-1001"
    And a fleet vehicle "MH-12-AB-1002"

  Scenario: An asset number is unique within its type, and only within its type
    Given fleet asset "T-100" of type "TYRE" is in stock
    When fleet asset "T-100" is added to type "TYRE"
    Then the fleet desk refuses it with code "asset-number-taken"
    When fleet asset "T-100" is added to type "BATTERY"
    Then the fleet desk accepts it

  Scenario: A tyre's distance accumulates between fitting and removal
    Given fleet asset "T-200" of type "TYRE" is in stock
    When fleet asset "T-200" is assigned to vehicle "MH-12-AB-1001" at odometer 120000
    Then the fleet desk accepts it
    And fleet asset "T-200" is "ASSIGNED" and held by vehicle "MH-12-AB-1001"
    When fleet asset "T-200" is returned at odometer 150500
    Then fleet asset "T-200" is "IN_STOCK" and held by nobody
    And fleet asset "T-200" has run 30500 km
    And fleet asset "T-200" has 3 ledger rows

  Scenario: A removal odometer below the fitting reading is refused and changes nothing
    Given fleet asset "T-300" of type "TYRE" is in stock
    And fleet asset "T-300" is assigned to vehicle "MH-12-AB-1001" at odometer 50000
    When fleet asset "T-300" is returned at odometer 49000
    Then the fleet desk refuses it with code "odometer-below-fit"
    And fleet asset "T-300" is "ASSIGNED" and held by vehicle "MH-12-AB-1001"
    And fleet asset "T-300" has 2 ledger rows

  Scenario: A transfer takes the item from one vehicle to another in one step
    Given fleet asset "T-400" of type "TYRE" is in stock
    And fleet asset "T-400" is assigned to vehicle "MH-12-AB-1001" at odometer 1000
    When fleet asset "T-400" is transferred to vehicle "MH-12-AB-1002" leaving at 9000 and fitted at 40000
    Then the fleet desk accepts it
    And fleet asset "T-400" is "ASSIGNED" and held by vehicle "MH-12-AB-1002"
    And fleet asset "T-400" has run 8000 km

  Scenario: A holder kind the type does not allow is refused
    Given a fleet asset type "PALLET" held by branches only
    And fleet asset "P-1" of type "PALLET" is in stock
    When fleet asset "P-1" is assigned to vehicle "MH-12-AB-1001" at odometer 0
    Then the fleet desk refuses it with code "holder-kind-not-allowed"

  Scenario: Lost then found, and scrapped for good
    Given fleet asset "B-1" of type "BATTERY" is in stock
    When fleet asset "B-1" is marked "LOST" because "not at the depot"
    Then fleet asset "B-1" is "LOST" and held by nobody
    When fleet asset "B-1" is marked "IN_STOCK" because "found behind the shelf"
    Then the fleet desk accepts it
    When fleet asset "B-1" is marked "SCRAPPED" because "end of life"
    And fleet asset "B-1" is marked "IN_STOCK" because "second thoughts"
    Then the fleet desk refuses it with code "asset-final"
    And fleet asset "B-1" has 4 ledger rows

  Scenario: The ledger cannot be edited or emptied, and the item cannot be written to by hand
    Given fleet asset "B-2" of type "BATTERY" is in stock
    When someone changes a ledger row of fleet asset "B-2" directly
    Then the fleet database refuses it mentioning "append-only"
    When someone deletes a ledger row of fleet asset "B-2" directly
    Then the fleet database refuses it mentioning "append-only"
    When someone sets the status of fleet asset "B-2" directly
    Then the fleet database refuses it mentioning "cannot be written directly"
    When someone deletes fleet asset "B-2" directly
    Then the fleet database refuses it mentioning "never deleted"

  Scenario: A container is added by an ISO 6346 number whose check digit is right
    When a container "CSQU3054383" is quick added
    Then the fleet desk accepts it
    When a container "CSQU3054384" is quick added
    Then the fleet desk refuses it with code "container-number-invalid"
    When a container "csqu 305438-3" is quick added
    Then the fleet desk refuses it with code "asset-number-taken"
