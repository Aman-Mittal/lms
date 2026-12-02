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

/** A model with its type, its group and the attributes its profile carries; {@code version} is the ETag. */
public record AssetModelView(
        UUID id,
        UUID typeId,
        String typeCode,
        String typeName,
        UUID groupId,
        String groupCode,
        String groupName,
        String code,
        String name,
        String attributeProfile,
        String tyreSize,
        Integer plyRating,
        Boolean tubeless,
        BigDecimal capacityAh,
        BigDecimal voltage,
        boolean active,
        long itemCount,
        Long version) {
}
