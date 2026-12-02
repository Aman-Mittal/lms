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

import java.util.Locale;
import java.util.UUID;

import com.lms.fleet.command.domain.MaterialGroup;
import com.lms.shared.audit.AuditTrail;
import com.lms.shared.config.Json;
import com.lms.shared.error.BusinessRuleViolationException;
import com.lms.shared.error.ResourceNotFoundException;
import com.lms.shared.tenant.TenantContext;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Material groups: created, edited under the version read, switched off and on with a reason. */
@Service
public class MaterialGroupService {

    private final FleetCatalog catalog;
    private final AuditTrail audit;

    MaterialGroupService(FleetCatalog catalog, AuditTrail audit) {
        this.catalog = catalog;
        this.audit = audit;
    }

    @Transactional
    @PreAuthorize("hasAuthority('FLEET_ASSET_MANAGE')")
    public UUID create(String code, String name) {
        if (code == null || code.isBlank() || name == null || name.isBlank()) {
            throw new BusinessRuleViolationException("material-group-incomplete", "A material group needs a code and a name");
        }
        MaterialGroup group = new MaterialGroup(UUID.randomUUID(), TenantContext.requireTenantId(),
                code.strip().toUpperCase(Locale.ROOT), name.strip(), true, null);
        catalog.insertGroup(group);
        audit.recordAtomically("FLEET_MATERIAL_GROUP_CREATED", "FLEET_MATERIAL_GROUP", group.id(), null, snapshot(group, null));
        return group.id();
    }

    @Transactional
    @PreAuthorize("hasAuthority('FLEET_ASSET_MANAGE')")
    public void edit(UUID id, long expectedVersion, String name) {
        if (name == null || name.isBlank()) {
            throw new BusinessRuleViolationException("material-group-incomplete", "A material group needs a name");
        }
        MaterialGroup before = load(id, expectedVersion);
        MaterialGroup after = new MaterialGroup(id, before.tenantId(), before.code(), name.strip(), before.active(), before.version());
        catalog.updateGroup(after);
        audit.recordAtomically("FLEET_MATERIAL_GROUP_UPDATED", "FLEET_MATERIAL_GROUP", id, snapshot(before, null), snapshot(after, null));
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
        MaterialGroup before = load(id, expectedVersion);
        if (before.active() == active) {
            throw new BusinessRuleViolationException(active ? "material-group-not-inactive" : "material-group-already-inactive",
                    "Group " + before.code() + (active ? " is on, not switched off" : " is already switched off"));
        }
        MaterialGroup after = new MaterialGroup(id, before.tenantId(), before.code(), before.name(), active, before.version());
        catalog.updateGroup(after);
        audit.recordAtomically(active ? "FLEET_MATERIAL_GROUP_REACTIVATED" : "FLEET_MATERIAL_GROUP_DEACTIVATED",
                "FLEET_MATERIAL_GROUP", id, snapshot(before, null), snapshot(after, reason));
    }

    private MaterialGroup load(UUID id, Long expectedVersion) {
        MaterialGroup group = catalog.findGroup(id).orElseThrow(() -> new ResourceNotFoundException("Material group", id));
        if (expectedVersion != null && (group.version() == null || !group.version().equals(expectedVersion))) {
            throw new OptimisticLockingFailureException("Material group " + group.code() + " changed since it was read");
        }
        return group;
    }

    private static Json snapshot(MaterialGroup g, String reason) {
        return Json.object("code", g.code(), "name", g.name(), "active", String.valueOf(g.active()), "reason", reason);
    }
}
