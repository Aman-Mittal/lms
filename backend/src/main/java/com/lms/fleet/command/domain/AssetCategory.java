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
package com.lms.fleet.command.domain;

/** How a type is counted: serialised one by one, drawn from a stock, or kept for good. */
public enum AssetCategory {
    /** Each item carries its own number: a tyre, a battery, a container. */
    NUMBERED,
    /** Counted in quantity at a branch and used up: lubricant, spares, fuel. Kept in the quantity ledger. */
    STOCKED_CONSUMABLE,
    /** Issued and not used up, not numbered: a tarpaulin, a rope. Kept in the quantity ledger. */
    NON_CONSUMABLE
}
