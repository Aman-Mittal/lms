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
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

/**
 * One row of the quantity ledger. The quantity is signed: what the movement did to the branch's balance.
 *
 * @param holderKind VEHICLE or DRIVER on an issue or a return; null otherwise
 * @param costBasis  INPUT (stated), LAYERS (worked out from the receipt layers) or RATE (a fuel issue at the fuel rate)
 */
public record StockMovementView(
        UUID id,
        UUID typeId,
        String typeCode,
        String typeName,
        String uom,
        UUID branchId,
        String branchName,
        String movementType,
        BigDecimal quantity,
        BigDecimal unitCost,
        BigDecimal totalCost,
        String costBasis,
        String holderKind,
        UUID holderId,
        String holderLabel,
        UUID counterpartBranchId,
        String counterpartBranchName,
        UUID fuelRateId,
        String storageLocation,
        String reasonCode,
        String reason,
        LocalDate occurredOn,
        String actor,
        Instant occurredAt) {
}
