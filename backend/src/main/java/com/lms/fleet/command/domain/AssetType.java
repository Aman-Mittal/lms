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

import java.util.Set;
import java.util.UUID;

import com.lms.shared.error.BusinessRuleViolationException;

/**
 * A kind of fleet asset: what it is called, how it is counted, in what unit, and where it may be held.
 *
 * <p>Code and category never change. The unit and the odometer flag are frozen once the type has items.
 */
public record AssetType(
        UUID id,
        UUID tenantId,
        String code,
        String name,
        AssetCategory category,
        String uom,
        Set<HolderKind> allowedHolderKinds,
        boolean odometerTracked,
        boolean systemType,
        boolean active,
        Long version) {

    public AssetType {
        allowedHolderKinds = allowedHolderKinds == null ? Set.of() : Set.copyOf(allowedHolderKinds);
    }

    /** Cleans and checks a type's particulars; the one place the rules about them are written. */
    public static AssetType draft(UUID tenantId, String code, String name, AssetCategory category, String uom,
                                  Set<HolderKind> holders, boolean odometerTracked, boolean systemType) {
        if (code == null || code.isBlank() || name == null || name.isBlank()) {
            throw new BusinessRuleViolationException("asset-type-incomplete", "An asset type needs a code and a name");
        }
        if (category == null) {
            throw new BusinessRuleViolationException("asset-type-incomplete", "An asset type needs a category");
        }
        if (holders == null || holders.isEmpty()) {
            throw new BusinessRuleViolationException("asset-type-holders-required",
                    "An asset type must allow at least one kind of holder");
        }
        if (odometerTracked && !holders.contains(HolderKind.VEHICLE)) {
            throw new BusinessRuleViolationException("asset-type-odometer-needs-vehicle",
                    "An odometer is read when an item is fitted to a vehicle, so the type must allow vehicles as holders");
        }
        String unit = uom == null || uom.isBlank() ? "EA" : uom.strip().toUpperCase(java.util.Locale.ROOT);
        return new AssetType(UUID.randomUUID(), tenantId, code.strip().toUpperCase(java.util.Locale.ROOT), name.strip(),
                category, unit, holders, odometerTracked, systemType, true, null);
    }

    /** Items exist only for a numbered type; the other categories are kept by a later wave. */
    public AssetType requireNumbered() {
        if (category != AssetCategory.NUMBERED) {
            throw new BusinessRuleViolationException("asset-type-not-numbered",
                    "Type " + code + " is " + category + "; numbered items are kept only for NUMBERED types");
        }
        return this;
    }

    public AssetType requireActive() {
        if (!active) {
            throw new BusinessRuleViolationException("asset-type-inactive",
                    "Type " + code + " is switched off and takes no new items");
        }
        return this;
    }

    public void requireAllows(HolderKind kind) {
        if (!allowedHolderKinds.contains(kind)) {
            throw new BusinessRuleViolationException("holder-kind-not-allowed",
                    "Type " + code + " may not be held by a " + kind + "; it allows " + allowedHolderKinds);
        }
    }
}
