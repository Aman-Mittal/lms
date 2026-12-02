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

import java.math.BigDecimal;
import java.util.Locale;
import java.util.UUID;

import com.lms.fleet.command.domain.AssetModel;
import com.lms.fleet.command.domain.ModelProfile;
import com.lms.shared.audit.AuditTrail;
import com.lms.shared.config.Json;
import com.lms.shared.error.BusinessRuleViolationException;
import com.lms.shared.error.ResourceNotFoundException;
import com.lms.shared.tenant.TenantContext;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Models of an asset type: created, edited under the version read, switched off and on with a reason. The code, the
 * type and the attribute profile are fixed at creation; the attributes are checked against the profile.
 */
@Service
public class AssetModelService {

    private final FleetCatalog catalog;
    private final FleetAssets assets;
    private final AuditTrail audit;

    AssetModelService(FleetCatalog catalog, FleetAssets assets, AuditTrail audit) {
        this.catalog = catalog;
        this.assets = assets;
        this.audit = audit;
    }

    @Transactional
    @PreAuthorize("hasAuthority('FLEET_ASSET_MANAGE')")
    public UUID create(UUID typeId, UUID groupId, String code, String name, ModelProfile profile, String tyreSize,
                       Integer plyRating, Boolean tubeless, BigDecimal capacityAh, BigDecimal voltage) {
        if (code == null || code.isBlank() || name == null || name.isBlank()) {
            throw new BusinessRuleViolationException("model-incomplete", "A model needs a code and a name");
        }
        if (assets.findType(typeId).isEmpty()) {
            throw new ResourceNotFoundException("Asset type", typeId);
        }
        requireGroup(groupId);
        ModelProfile kind = profile == null ? ModelProfile.NONE : profile;
        AssetModel model = new AssetModel(UUID.randomUUID(), TenantContext.requireTenantId(), typeId, groupId,
                code.strip().toUpperCase(Locale.ROOT), name.strip(), kind,
                kind.validate(tyreSize, plyRating, tubeless, capacityAh, voltage), true, null);
        catalog.insertModel(model);
        audit.recordAtomically("FLEET_ASSET_MODEL_CREATED", "FLEET_ASSET_MODEL", model.id(), null, snapshot(model, null));
        return model.id();
    }

    @Transactional
    @PreAuthorize("hasAuthority('FLEET_ASSET_MANAGE')")
    public void edit(UUID id, long expectedVersion, UUID groupId, String name, String tyreSize, Integer plyRating,
                     Boolean tubeless, BigDecimal capacityAh, BigDecimal voltage) {
        if (name == null || name.isBlank()) {
            throw new BusinessRuleViolationException("model-incomplete", "A model needs a name");
        }
        AssetModel before = load(id, expectedVersion);
        if (groupId != null && !groupId.equals(before.groupId())) {
            requireGroup(groupId);
        }
        AssetModel after = new AssetModel(id, before.tenantId(), before.typeId(), groupId, before.code(), name.strip(),
                before.profile(), before.profile().validate(tyreSize, plyRating, tubeless, capacityAh, voltage),
                before.active(), before.version());
        catalog.updateModel(after);
        audit.recordAtomically("FLEET_ASSET_MODEL_UPDATED", "FLEET_ASSET_MODEL", id, snapshot(before, null), snapshot(after, null));
    }

    @Transactional
    @PreAuthorize("hasAuthority('FLEET_ASSET_MANAGE')")
    public void deactivate(UUID id, Long expectedVersion, String reason) {
        switchTo(id, expectedVersion, reason, false);
    }

    @Transactional
    @PreAuthorize("hasAuthority('FLEET_ASSET_MANAGE')")
    public void reactivate(UUID id, Long expectedVersion, String reason) {
        switchTo(id, expectedVersion, reason, true);
    }

    private void switchTo(UUID id, Long expectedVersion, String reason, boolean active) {
        if (reason == null || reason.isBlank()) {
            throw new IllegalArgumentException("A reason is required");
        }
        AssetModel before = load(id, expectedVersion);
        if (before.active() == active) {
            throw new BusinessRuleViolationException(active ? "model-not-inactive" : "model-already-inactive",
                    "Model " + before.code() + (active ? " is on, not switched off" : " is already switched off"));
        }
        AssetModel after = new AssetModel(id, before.tenantId(), before.typeId(), before.groupId(), before.code(),
                before.name(), before.profile(), before.attributes(), active, before.version());
        catalog.updateModel(after);
        audit.recordAtomically(active ? "FLEET_ASSET_MODEL_REACTIVATED" : "FLEET_ASSET_MODEL_DEACTIVATED",
                "FLEET_ASSET_MODEL", id, snapshot(before, null), snapshot(after, reason));
    }

    private void requireGroup(UUID groupId) {
        if (groupId != null && catalog.findGroup(groupId).isEmpty()) {
            throw new ResourceNotFoundException("Material group", groupId);
        }
    }

    private AssetModel load(UUID id, Long expectedVersion) {
        AssetModel model = catalog.findModel(id).orElseThrow(() -> new ResourceNotFoundException("Asset model", id));
        if (expectedVersion != null && (model.version() == null || !model.version().equals(expectedVersion))) {
            throw new OptimisticLockingFailureException("Model " + model.code() + " changed since it was read");
        }
        return model;
    }

    private static Json snapshot(AssetModel m, String reason) {
        ModelProfile.Attributes a = m.attributes();
        return Json.object("code", m.code(), "name", m.name(), "profile", m.profile().name(),
                "groupId", m.groupId() == null ? null : m.groupId().toString(), "tyreSize", a.tyreSize(),
                "plyRating", a.plyRating() == null ? null : a.plyRating().toString(),
                "capacityAh", a.capacityAh() == null ? null : a.capacityAh().toPlainString(),
                "voltage", a.voltage() == null ? null : a.voltage().toPlainString(),
                "active", String.valueOf(m.active()), "reason", reason);
    }
}
