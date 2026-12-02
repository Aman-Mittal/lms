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
        Long version,
        CostingMethod costingMethod,
        String fuelGrade) {

    public AssetType {
        allowedHolderKinds = allowedHolderKinds == null ? Set.of() : Set.copyOf(allowedHolderKinds);
        costingMethod = costingMethod == null ? CostingMethod.FIFO : costingMethod;
    }

    /** A type valued first in, first out and not a fuel. */
    public AssetType(UUID id, UUID tenantId, String code, String name, AssetCategory category, String uom,
                     Set<HolderKind> allowedHolderKinds, boolean odometerTracked, boolean systemType, boolean active,
                     Long version) {
        this(id, tenantId, code, name, category, uom, allowedHolderKinds, odometerTracked, systemType, active, version,
                CostingMethod.FIFO, null);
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

    /** As {@link #draft(UUID, String, String, AssetCategory, String, Set, boolean, boolean)}, with how it is valued and its fuel grade. */
    public static AssetType draft(UUID tenantId, String code, String name, AssetCategory category, String uom,
                                  Set<HolderKind> holders, boolean odometerTracked, boolean systemType,
                                  CostingMethod costingMethod, String fuelGrade) {
        AssetType base = draft(tenantId, code, name, category, uom, holders, odometerTracked, systemType);
        String grade = fuelGrade == null || fuelGrade.isBlank() ? null : fuelGrade.strip().toUpperCase(java.util.Locale.ROOT);
        if (grade != null && category != AssetCategory.STOCKED_CONSUMABLE) {
            throw new BusinessRuleViolationException("fuel-grade-needs-consumable",
                    "Only a stocked consumable can be a fuel; " + base.code() + " is " + category);
        }
        return new AssetType(base.id(), base.tenantId(), base.code(), base.name(), base.category(), base.uom(),
                base.allowedHolderKinds(), base.odometerTracked(), base.systemType(), true, null, costingMethod, grade);
    }

    /** Whether this type is counted in quantity at a branch rather than item by item. */
    public boolean quantityKept() {
        return category != AssetCategory.NUMBERED;
    }

    /** Stock is kept only for the types counted in quantity. */
    public AssetType requireQuantityKept() {
        if (!quantityKept()) {
            throw new BusinessRuleViolationException("asset-type-not-stocked",
                    "Type " + code + " is NUMBERED; its items are tracked one by one, not by quantity");
        }
        return this;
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
