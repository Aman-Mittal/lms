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

import java.time.LocalDate;
import java.util.UUID;

/**
 * A numbered item with its type and, when it is held, who holds it; {@code version} is what an edit sends back.
 *
 * @param holderKind  BRANCH, VEHICLE, DRIVER or TRIP; null unless the item is assigned
 * @param holderLabel the holder's own name: the unit's name, the registration number, the driver's name, the trip number
 */
public record AssetItemView(
        UUID id,
        UUID typeId,
        String typeCode,
        String typeName,
        String category,
        boolean odometerTracked,
        UUID orgUnitId,
        String assetNo,
        String serialNo,
        String make,
        String model,
        LocalDate purchaseDate,
        String status,
        String holderKind,
        UUID holderId,
        String holderLabel,
        Long fitOdometerKm,
        long totalKm,
        Long version,
        UUID modelId,
        String modelName) {
}
