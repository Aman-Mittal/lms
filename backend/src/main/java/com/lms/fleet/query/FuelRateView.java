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
 * A fuel price for a branch and grade over an inclusive range of dates. A rate is never edited, so there is no version.
 *
 * @param storageLocation null for a rate covering the whole branch
 * @param effectiveTo     null while the rate is open-ended
 */
public record FuelRateView(
        UUID id,
        UUID orgUnitId,
        String orgUnitName,
        String storageLocation,
        String fuelGrade,
        BigDecimal pricePerUnit,
        LocalDate effectiveFrom,
        LocalDate effectiveTo,
        String note,
        String actor,
        Instant createdAt) {
}
