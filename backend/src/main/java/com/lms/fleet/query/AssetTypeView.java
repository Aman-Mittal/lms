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

import java.util.List;
import java.util.UUID;

/** An asset type; {@code version} is the ETag an edit or a switch-off sends back as If-Match. */
public record AssetTypeView(
        UUID id,
        String code,
        String name,
        String category,
        String uom,
        List<String> allowedHolderKinds,
        boolean odometerTracked,
        boolean systemType,
        boolean active,
        long itemCount,
        Long version,
        String costingMethod,
        String fuelGrade) {
}
