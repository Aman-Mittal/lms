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

/**
 * What one vehicle drew from stock over a range of dates, net of what it handed back: fuel by quantity and cost, and the
 * cost of everything else.
 */
public record VehicleIssueView(
        UUID vehicleId,
        String registrationNo,
        long issueCount,
        BigDecimal fuelQuantity,
        BigDecimal fuelCost,
        BigDecimal otherCost,
        BigDecimal totalCost) {
}
