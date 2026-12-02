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

import java.time.LocalDate;
import java.util.UUID;

/**
 * One numbered item as the ledger left it. Status, holder and kilometres are the ledger's; the
 * descriptive fields are the only ones a person edits.
 *
 * @param holder        null unless the item is ASSIGNED
 * @param fitOdometerKm the vehicle's odometer when this item was fitted to it, while it is there
 * @param totalKm       the distance run on vehicles it has since come off
 * @param modelId       the model of its own type it is an instance of, when it carries one
 */
public record AssetItem(
        UUID id,
        UUID tenantId,
        UUID typeId,
        UUID orgUnitId,
        String assetNo,
        String serialNo,
        String make,
        String model,
        LocalDate purchaseDate,
        AssetStatus status,
        HolderRef holder,
        Long fitOdometerKm,
        long totalKm,
        Long version,
        UUID modelId) {

    /** An item with no model. */
    public AssetItem(UUID id, UUID tenantId, UUID typeId, UUID orgUnitId, String assetNo, String serialNo, String make,
                     String model, LocalDate purchaseDate, AssetStatus status, HolderRef holder, Long fitOdometerKm,
                     long totalKm, Long version) {
        this(id, tenantId, typeId, orgUnitId, assetNo, serialNo, make, model, purchaseDate, status, holder,
                fitOdometerKm, totalKm, version, null);
    }
}
