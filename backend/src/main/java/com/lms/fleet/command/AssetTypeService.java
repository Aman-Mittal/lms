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
package com.lms.fleet.command;

import java.util.Set;
import java.util.UUID;

import com.lms.fleet.command.domain.AssetCategory;
import com.lms.fleet.command.domain.AssetType;
import com.lms.fleet.command.domain.CostingMethod;
import com.lms.fleet.command.domain.HolderKind;
import com.lms.shared.audit.AuditTrail;
import com.lms.shared.config.Json;
import com.lms.shared.error.BusinessRuleViolationException;
import com.lms.shared.error.ResourceNotFoundException;
import com.lms.shared.tenant.TenantContext;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** The kinds of fleet asset a tenant keeps: created, edited under the version read, switched off and on. */
@Service
public class AssetTypeService {

    private final FleetAssets assets;
    private final AuditTrail audit;

    AssetTypeService(FleetAssets assets, AuditTrail audit) {
        this.assets = assets;
        this.audit = audit;
    }

    @Transactional
    @PreAuthorize("hasAuthority('FLEET_ASSET_MANAGE')")
    public UUID create(String code, String name, AssetCategory category, String uom, Set<HolderKind> holders,
                       boolean odometerTracked) {
        return create(code, name, category, uom, holders, odometerTracked, null, null);
    }

    /**
     * As above, with how a consumable is valued (first in first out unless said otherwise) and, for a fuel, its grade.
     */
    @Transactional
    @PreAuthorize("hasAuthority('FLEET_ASSET_MANAGE')")
    public UUID create(String code, String name, AssetCategory category, String uom, Set<HolderKind> holders,
                       boolean odometerTracked, CostingMethod costingMethod, String fuelGrade) {
        AssetType type = AssetType.draft(TenantContext.requireTenantId(), code, name, category, uom, holders,
                odometerTracked, false, costingMethod, fuelGrade);
        assets.insertType(type);
        audit.recordAtomically("FLEET_ASSET_TYPE_CREATED", "FLEET_ASSET_TYPE", type.id(), null, snapshot(type, null));
        return type.id();
    }

    /**
     * Edits the name, unit, allowed holders and odometer flag of a type, under the version read. The unit and
     * the odometer flag are frozen once the type has items ({@code uom-frozen}); a holder kind an item is
     * already on may not be taken away ({@code holder-kind-in-use}).
     */
    @Transactional
    @PreAuthorize("hasAuthority('FLEET_ASSET_MANAGE')")
    public void edit(UUID id, long expectedVersion, String name, String uom, Set<HolderKind> holders,
                     boolean odometerTracked) {
        AssetType before = load(id, expectedVersion);
        edit(before, name, uom, holders, odometerTracked, before.costingMethod(), before.fuelGrade());
    }

    /**
     * As above, with the costing method and fuel grade (left as they are when absent), which freeze like the unit once the type has stock
     * movements ({@code costing-frozen}).
     */
    @Transactional
    @PreAuthorize("hasAuthority('FLEET_ASSET_MANAGE')")
    public void edit(UUID id, long expectedVersion, String name, String uom, Set<HolderKind> holders,
                     boolean odometerTracked, CostingMethod costingMethod, String fuelGrade) {
        AssetType before = load(id, expectedVersion);
        // Absent means unchanged; a blank fuel grade switches the fuel designation off.
        edit(before, name, uom, holders, odometerTracked, costingMethod == null ? before.costingMethod() : costingMethod,
                fuelGrade == null ? before.fuelGrade() : fuelGrade);
    }

    private void edit(AssetType before, String name, String uom, Set<HolderKind> holders, boolean odometerTracked,
                      CostingMethod costingMethod, String fuelGrade) {
        UUID id = before.id();
        AssetType wanted = AssetType.draft(before.tenantId(), before.code(), name, before.category(), uom, holders,
                odometerTracked, before.systemType(), costingMethod, fuelGrade);
        AssetType edited = new AssetType(before.id(), before.tenantId(), before.code(), wanted.name(),
                before.category(), wanted.uom(), wanted.allowedHolderKinds(), wanted.odometerTracked(),
                before.systemType(), before.active(), before.version(), wanted.costingMethod(), wanted.fuelGrade());
        if ((edited.costingMethod() != before.costingMethod()
                || !java.util.Objects.equals(edited.fuelGrade(), before.fuelGrade()))
                && assets.stockMovementCount(id) > 0) {
            throw new BusinessRuleViolationException("costing-frozen",
                    "Type " + before.code() + " has stock movements; its costing method and fuel grade can no longer change");
        }
        if (!edited.uom().equals(before.uom()) && assets.stockMovementCount(id) > 0) {
            throw new BusinessRuleViolationException("uom-frozen",
                    "Type " + before.code() + " has stock movements; its unit can no longer change");
        }
        long items = assets.itemCount(id);
        if (items > 0 && (!edited.uom().equals(before.uom()) || edited.odometerTracked() != before.odometerTracked())) {
            throw new BusinessRuleViolationException("uom-frozen",
                    "Type " + before.code() + " has " + items + " item(s); its unit and odometer tracking can no longer change");
        }
        for (HolderKind kind : before.allowedHolderKinds()) {
            if (!edited.allowedHolderKinds().contains(kind) && itemsHeldBy(id, kind) > 0) {
                throw new BusinessRuleViolationException("holder-kind-in-use",
                        "Items of type " + before.code() + " are held by a " + kind + " right now");
            }
        }
        assets.updateType(edited);
        audit.recordAtomically("FLEET_ASSET_TYPE_UPDATED", "FLEET_ASSET_TYPE", id, snapshot(before, null),
                snapshot(edited, null));
    }

    @Transactional
    @PreAuthorize("hasAuthority('FLEET_ASSET_MANAGE')")
    public void deactivate(UUID id, Long expectedVersion, String reason) {
        requireReason(reason);
        AssetType before = load(id, expectedVersion);
        if (!before.active()) {
            throw new BusinessRuleViolationException("asset-type-already-inactive",
                    "Type " + before.code() + " is already switched off");
        }
        AssetType after = withActive(before, false);
        assets.updateType(after);
        audit.recordAtomically("FLEET_ASSET_TYPE_DEACTIVATED", "FLEET_ASSET_TYPE", id, snapshot(before, null),
                snapshot(after, reason));
    }

    @Transactional
    @PreAuthorize("hasAuthority('FLEET_ASSET_MANAGE')")
    public void reactivate(UUID id, Long expectedVersion, String reason) {
        requireReason(reason);
        AssetType before = load(id, expectedVersion);
        if (before.active()) {
            throw new BusinessRuleViolationException("asset-type-not-inactive",
                    "Type " + before.code() + " is on, not switched off");
        }
        AssetType after = withActive(before, true);
        assets.updateType(after);
        audit.recordAtomically("FLEET_ASSET_TYPE_REACTIVATED", "FLEET_ASSET_TYPE", id, snapshot(before, null),
                snapshot(after, reason));
    }

    private long itemsHeldBy(UUID typeId, HolderKind kind) {
        return assets.heldCount(typeId, kind);
    }

    private AssetType load(UUID id, Long expectedVersion) {
        AssetType type = assets.findType(id).orElseThrow(() -> new ResourceNotFoundException("Asset type", id));
        if (expectedVersion != null && (type.version() == null || !type.version().equals(expectedVersion))) {
            throw new OptimisticLockingFailureException("Asset type " + type.code() + " changed since it was read");
        }
        return type;
    }

    private static AssetType withActive(AssetType t, boolean active) {
        return new AssetType(t.id(), t.tenantId(), t.code(), t.name(), t.category(), t.uom(), t.allowedHolderKinds(),
                t.odometerTracked(), t.systemType(), active, t.version(), t.costingMethod(), t.fuelGrade());
    }

    private static void requireReason(String reason) {
        if (reason == null || reason.isBlank()) {
            throw new IllegalArgumentException("A reason is required");
        }
    }

    private static Json snapshot(AssetType t, String reason) {
        return Json.object("code", t.code(), "name", t.name(), "category", t.category().name(), "uom", t.uom(),
                "holders", t.allowedHolderKinds().stream().map(Enum::name).sorted().toList().toString(),
                "odometerTracked", String.valueOf(t.odometerTracked()), "active", String.valueOf(t.active()),
                "costingMethod", t.costingMethod().name(), "fuelGrade", t.fuelGrade(),
                "reason", reason);
    }
}
