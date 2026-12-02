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
package com.lms.fleet.query;

import java.math.BigDecimal;
import java.util.UUID;

/** What a branch holds of a consumable type, and what it is worth by the receipt layers still in it. */
public record StockBalanceView(
        UUID id,
        UUID branchId,
        String branchName,
        UUID typeId,
        String typeCode,
        String typeName,
        String uom,
        String category,
        String costingMethod,
        String fuelGrade,
        BigDecimal onHand,
        BigDecimal value) {
}
