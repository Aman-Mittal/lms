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

import java.util.UUID;

/**
 * A model of one asset type: a tyre size and ply, a battery capacity and voltage. Its code, type and profile never
 * change; the name, group and attributes are edited under the version read.
 */
public record AssetModel(
        UUID id,
        UUID tenantId,
        UUID typeId,
        UUID groupId,
        String code,
        String name,
        ModelProfile profile,
        ModelProfile.Attributes attributes,
        boolean active,
        Long version) {
}
