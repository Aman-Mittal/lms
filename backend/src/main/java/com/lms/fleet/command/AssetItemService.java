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

import java.time.LocalDate;
import java.util.EnumSet;
import java.util.UUID;

import com.lms.fleet.command.domain.AssetCategory;
import com.lms.fleet.command.domain.AssetItem;
import com.lms.fleet.command.domain.AssetStatus;
import com.lms.fleet.command.domain.AssetType;
import com.lms.fleet.command.domain.ContainerNumber;
import com.lms.fleet.command.domain.HolderKind;
import com.lms.fleet.command.domain.MovementType;
import com.lms.shared.audit.AuditTrail;
import com.lms.shared.config.Json;
import com.lms.shared.error.BusinessRuleViolationException;
import com.lms.shared.error.ResourceNotFoundException;
import com.lms.shared.tenant.TenantContext;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Numbered items: added, with their number held unique by the database, and their descriptive fields edited. */
@Service
public class AssetItemService {

    static final String CONTAINER = "CONTAINER";
    static final String WAGON = "WAGON";

    private static final int MAX_TEXT = 120;

    private final FleetAssets assets;
    private final FleetHolders holders;
    private final AuditTrail audit;

    AssetItemService(FleetAssets assets, FleetHolders holders, AuditTrail audit) {
        this.assets = assets;
        this.holders = holders;
        this.audit = audit;
    }

    /** Adds a numbered item, in stock, under {@code orgUnitId}. 409 {@code asset-number-taken} when the number is used. */
    @Transactional
    @PreAuthorize("hasAuthority('FLEET_ASSET_MANAGE') and @abac.permitsIn('FLEET_ASSET_MANAGE', #orgUnitId)")
    public UUID create(UUID typeId, UUID orgUnitId, String assetNo, String serialNo, String make, String model,
                       LocalDate purchaseDate) {
        return create(typeId, orgUnitId, assetNo, serialNo, make, model, purchaseDate, null);
    }

    /** As above, carrying a model of the item's own type (a tyre size and ply, a battery capacity). */
    @Transactional
    @PreAuthorize("hasAuthority('FLEET_ASSET_MANAGE') and @abac.permitsIn('FLEET_ASSET_MANAGE', #orgUnitId)")
    public UUID create(UUID typeId, UUID orgUnitId, String assetNo, String serialNo, String make, String model,
                       LocalDate purchaseDate, UUID modelId) {
        AssetType type = assets.findType(typeId).orElseThrow(() -> new ResourceNotFoundException("Asset type", typeId));
        return add(type, orgUnitId, assetNo, serialNo, make, model, purchaseDate, modelId);
    }

    /** A container, by its ISO 6346 number, into the CONTAINER type, which is created the first time it is needed. */
    @Transactional
    @PreAuthorize("hasAuthority('FLEET_ASSET_MANAGE') and @abac.permitsIn('FLEET_ASSET_MANAGE', #orgUnitId)")
    public UUID quickAddContainer(UUID orgUnitId, String containerNo, String make, String model, LocalDate purchaseDate) {
        String number = ContainerNumber.requireContainer(containerNo);
        AssetType type = systemType(CONTAINER, "Container", EnumSet.of(HolderKind.BRANCH, HolderKind.VEHICLE, HolderKind.TRIP));
        return add(type, orgUnitId, number, null, make, model, purchaseDate, null);
    }

    /** A wagon, by its number, into the WAGON type. */
    @Transactional
    @PreAuthorize("hasAuthority('FLEET_ASSET_MANAGE') and @abac.permitsIn('FLEET_ASSET_MANAGE', #orgUnitId)")
    public UUID quickAddWagon(UUID orgUnitId, String wagonNo, String make, String model, LocalDate purchaseDate) {
        String number = ContainerNumber.requireWagon(wagonNo);
        AssetType type = systemType(WAGON, "Wagon", EnumSet.of(HolderKind.BRANCH, HolderKind.TRIP));
        return add(type, orgUnitId, number, null, make, model, purchaseDate, null);
    }

    /**
     * Edits serial, make, model and purchase date together, under the version read: all of it or none. Status
     * and holder are moved by the movement actions, not here.
     */
    @Transactional
    @PreAuthorize("hasAuthority('FLEET_ASSET_MANAGE') and @abac.permits('FLEET_ASSET_MANAGE', 'FLEET_ASSET', #id)")
    public void edit(UUID id, long expectedVersion, String serialNo, String make, String model, LocalDate purchaseDate) {
        edit(id, expectedVersion, serialNo, make, model, purchaseDate, null);
    }

    /** As above, with the model: all of it or none, and an absent model clears it. */
    @Transactional
    @PreAuthorize("hasAuthority('FLEET_ASSET_MANAGE') and @abac.permits('FLEET_ASSET_MANAGE', 'FLEET_ASSET', #id)")
    public void edit(UUID id, long expectedVersion, String serialNo, String make, String model, LocalDate purchaseDate,
                     UUID modelId) {
        AssetItem before = assets.findItem(id).orElseThrow(() -> new ResourceNotFoundException("Asset", id));
        if (before.version() == null || before.version() != expectedVersion) {
            throw new OptimisticLockingFailureException("Asset " + before.assetNo() + " changed since it was read");
        }
        AssetItem after = new AssetItem(before.id(), before.tenantId(), before.typeId(), before.orgUnitId(),
                before.assetNo(), clean(serialNo, "serial number"), clean(make, "make"), clean(model, "model"),
                purchaseDate, before.status(), before.holder(), before.fitOdometerKm(), before.totalKm(), before.version(),
                modelId);
        requireModelOfType(before.typeId(), modelId, before.modelId());
        assets.updateItem(after);
        audit.recordAtomically("FLEET_ASSET_UPDATED", "FLEET_ASSET", id, snapshot(before), snapshot(after));
    }

    private UUID add(AssetType type, UUID orgUnitId, String assetNo, String serialNo, String make, String model,
                     LocalDate purchaseDate, UUID modelId) {
        type.requireNumbered().requireActive();
        requireModelOfType(type.id(), modelId, null);
        holders.requireUnit(orgUnitId);
        String number = clean(assetNo, "asset number");
        if (number == null) {
            throw new BusinessRuleViolationException("asset-number-required", "An asset needs a number");
        }
        AssetItem item = new AssetItem(UUID.randomUUID(), TenantContext.requireTenantId(), type.id(), orgUnitId, number,
                clean(serialNo, "serial number"), clean(make, "make"), clean(model, "model"), purchaseDate,
                AssetStatus.IN_STOCK, null, null, 0, null, modelId);
        assets.insertItem(item);
        assets.append(item.tenantId(), new FleetAssets.Movement(item.id(), MovementType.CREATE, null,
                AssetStatus.IN_STOCK, null, null, null, null, null, null));
        audit.recordAtomically("FLEET_ASSET_CREATED", "FLEET_ASSET", item.id(), null, snapshot(item));
        return item.id();
    }

    /**
     * A model named on an item must be one of this tenant's, of the item's own type, and switched on (unless the
     * item already carries it). The database holds the type match too; this says which rule refused.
     */
    private void requireModelOfType(UUID typeId, UUID modelId, UUID current) {
        if (modelId == null) {
            return;
        }
        FleetAssets.ModelOwner owner = assets.modelOwner(modelId)
                .orElseThrow(() -> new ResourceNotFoundException("Asset model", modelId));
        if (!owner.typeId().equals(typeId)) {
            throw new BusinessRuleViolationException("model-wrong-type", "That model belongs to another asset type");
        }
        if (!owner.active() && !modelId.equals(current)) {
            throw new BusinessRuleViolationException("model-inactive", "That model is switched off");
        }
    }

    private AssetType systemType(String code, String name, EnumSet<HolderKind> kinds) {
        assets.ensureSystemType(AssetType.draft(TenantContext.requireTenantId(), code, name, AssetCategory.NUMBERED, "EA",
                kinds, false, true));
        return assets.findTypeByCode(code).orElseThrow(() -> new ResourceNotFoundException("Asset type " + code));
    }

    private static String clean(String text, String what) {
        if (text == null || text.isBlank()) {
            return null;
        }
        String value = text.strip();
        if (value.length() > MAX_TEXT) {
            throw new BusinessRuleViolationException("asset-text-too-long",
                    "The " + what + " may be at most " + MAX_TEXT + " characters");
        }
        return value;
    }

    private static Json snapshot(AssetItem i) {
        return Json.object("assetNo", i.assetNo(), "serialNo", i.serialNo(), "make", i.make(), "model", i.model(),
                "modelId", i.modelId() == null ? null : i.modelId().toString(),
                "purchaseDate", i.purchaseDate() == null ? null : i.purchaseDate().toString(),
                "status", i.status().name());
    }
}
