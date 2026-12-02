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

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.EnumSet;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import com.lms.fleet.command.domain.AssetCategory;
import com.lms.fleet.command.domain.AssetItem;
import com.lms.fleet.command.domain.AssetStatus;
import com.lms.fleet.command.domain.AssetType;
import com.lms.fleet.command.domain.CostingMethod;
import com.lms.fleet.command.domain.HolderKind;
import com.lms.fleet.command.domain.HolderRef;
import com.lms.fleet.command.domain.MovementType;
import com.lms.shared.error.BusinessRuleViolationException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;

/**
 * Reads and writes the fleet tables for the command services.
 *
 * <p>Plain SQL with hand-written row mappers: the rows are mapped by name, not by reflection, so
 * the native image needs no extra metadata. Status, holder and kilometres are never written here
 * except by appending a movement; the database derives them.
 */
@Component
class FleetAssets {

    private static final String TYPE_COLUMNS = """
            id, tenant_id, code, name, category, uom, array_to_string(allowed_holder_kinds, ',') AS holders,
            odometer_tracked, system_type, active, version, costing_method, fuel_grade
            """;

    private static final String ITEM_COLUMNS = """
            id, tenant_id, type_id, org_unit_id, asset_no, serial_no, make, model, purchase_date, status,
            holder_kind, coalesce(holder_unit_id, holder_vehicle_id, holder_driver_id, holder_trip_id) AS holder_id,
            fit_odometer_km, total_km, version, model_id
            """;

    private static final RowMapper<AssetType> TYPE = (rs, row) -> new AssetType(
            rs.getObject("id", UUID.class), rs.getObject("tenant_id", UUID.class), rs.getString("code"),
            rs.getString("name"), AssetCategory.valueOf(rs.getString("category")), rs.getString("uom"),
            kindsOf(rs.getString("holders")), rs.getBoolean("odometer_tracked"), rs.getBoolean("system_type"),
            rs.getBoolean("active"), rs.getObject("version", Long.class),
            CostingMethod.valueOf(rs.getString("costing_method")), rs.getString("fuel_grade"));

    private static final RowMapper<AssetItem> ITEM = (rs, row) -> new AssetItem(
            rs.getObject("id", UUID.class), rs.getObject("tenant_id", UUID.class), rs.getObject("type_id", UUID.class),
            rs.getObject("org_unit_id", UUID.class), rs.getString("asset_no"), rs.getString("serial_no"),
            rs.getString("make"), rs.getString("model"), rs.getObject("purchase_date", LocalDate.class),
            AssetStatus.valueOf(rs.getString("status")), holderOf(rs), rs.getObject("fit_odometer_km", Long.class),
            rs.getLong("total_km"), rs.getObject("version", Long.class), rs.getObject("model_id", UUID.class));

    private final JdbcClient jdbc;

    FleetAssets(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    private static HolderRef holderOf(ResultSet rs) throws SQLException {
        String kind = rs.getString("holder_kind");
        return kind == null ? null : new HolderRef(HolderKind.valueOf(kind), rs.getObject("holder_id", UUID.class));
    }

    private static Set<HolderKind> kindsOf(String joined) {
        Set<HolderKind> kinds = EnumSet.noneOf(HolderKind.class);
        Arrays.stream(joined.split(",")).filter(s -> !s.isBlank()).map(HolderKind::valueOf).forEach(kinds::add);
        return kinds;
    }

    private static String joined(Set<HolderKind> kinds) {
        return String.join(",", kinds.stream().map(Enum::name).sorted().toList());
    }

    // ------------------------------------------------------------------ types

    Optional<AssetType> findType(UUID id) {
        return jdbc.sql("SELECT " + TYPE_COLUMNS + " FROM fleet_asset_type WHERE id = :id")
                .param("id", id).query(TYPE).optional();
    }

    Optional<AssetType> findTypeByCode(String code) {
        return jdbc.sql("SELECT " + TYPE_COLUMNS + " FROM fleet_asset_type WHERE code = :code")
                .param("code", code).query(TYPE).optional();
    }

    long itemCount(UUID typeId) {
        return jdbc.sql("SELECT count(*) FROM fleet_asset_item WHERE type_id = :id")
                .param("id", typeId).query(Long.class).single();
    }

    /** Adds a system type unless the tenant already has one by that code: two first quick adds do not fight. */
    void ensureSystemType(AssetType type) {
        jdbc.sql("""
                        INSERT INTO fleet_asset_type (id, tenant_id, code, name, category, uom, allowed_holder_kinds,
                                                      odometer_tracked, system_type, active, version)
                        VALUES (:id, :tenantId, :code, :name, :category, :uom, string_to_array(:holders, ','),
                                FALSE, TRUE, TRUE, 0)
                        ON CONFLICT (tenant_id, code) DO NOTHING
                        """)
                .param("id", type.id()).param("tenantId", type.tenantId()).param("code", type.code())
                .param("name", type.name()).param("category", type.category().name()).param("uom", type.uom())
                .param("holders", joined(type.allowedHolderKinds()))
                .update();
    }

    /** How many rows the type has in the quantity ledger; its costing method and fuel grade freeze once it has any. */
    long stockMovementCount(UUID typeId) {
        return jdbc.sql("SELECT count(*) FROM fleet_stock_movement WHERE type_id = :id")
                .param("id", typeId).query(Long.class).single();
    }

    /** The type a model belongs to, and whether it is on; empty when there is no such model for this tenant. */
    Optional<ModelOwner> modelOwner(UUID modelId) {
        return jdbc.sql("SELECT type_id, active FROM fleet_asset_model WHERE id = :id").param("id", modelId)
                .query((rs, row) -> new ModelOwner(rs.getObject("type_id", UUID.class), rs.getBoolean("active")))
                .optional();
    }

    /** The type a model is of, and whether it is switched on. */
    record ModelOwner(UUID typeId, boolean active) {
    }

    /** How many items of the type are held by a holder of this kind right now. */
    long heldCount(UUID typeId, HolderKind kind) {
        return jdbc.sql("SELECT count(*) FROM fleet_asset_item WHERE type_id = :id AND holder_kind = :kind")
                .param("id", typeId).param("kind", kind.name()).query(Long.class).single();
    }

    /** Adds a type; the unique code is the database's to hold, so a lost race reads as the rule it is. */
    void insertType(AssetType type) {
        try {
            jdbc.sql("""
                            INSERT INTO fleet_asset_type (id, tenant_id, code, name, category, uom, allowed_holder_kinds,
                                                          odometer_tracked, system_type, active, version,
                                                          costing_method, fuel_grade)
                            VALUES (:id, :tenantId, :code, :name, :category, :uom, string_to_array(:holders, ','),
                                    :odometer, :system, TRUE, 0, :costing, :fuelGrade)
                            """)
                    .param("id", type.id()).param("tenantId", type.tenantId()).param("code", type.code())
                    .param("name", type.name()).param("category", type.category().name()).param("uom", type.uom())
                    .param("holders", joined(type.allowedHolderKinds())).param("odometer", type.odometerTracked())
                    .param("system", type.systemType()).param("costing", type.costingMethod().name())
                    .param("fuelGrade", type.fuelGrade())
                    .update();
        } catch (DataIntegrityViolationException e) {
            if (String.valueOf(e.getMostSpecificCause().getMessage()).contains("fleet_asset_type_code_unique")) {
                throw new BusinessRuleViolationException("asset-type-code-taken",
                        "There is already an asset type " + type.code());
            }
            throw e;
        }
    }

    /** Saves the editable particulars of a type read at {@code type.version()}; a stale read matches no row. */
    void updateType(AssetType type) {
        int rows = jdbc.sql("""
                        UPDATE fleet_asset_type
                           SET name = :name, uom = :uom, allowed_holder_kinds = string_to_array(:holders, ','),
                               odometer_tracked = :odometer, active = :active, costing_method = :costing,
                               fuel_grade = :fuelGrade, version = version + 1, updated_at = now()
                         WHERE id = :id AND version = :version
                        """)
                .param("name", type.name()).param("uom", type.uom()).param("holders", joined(type.allowedHolderKinds()))
                .param("odometer", type.odometerTracked()).param("active", type.active()).param("id", type.id())
                .param("version", type.version()).param("costing", type.costingMethod().name())
                .param("fuelGrade", type.fuelGrade())
                .update();
        if (rows == 0) {
            throw new OptimisticLockingFailureException("Asset type " + type.code() + " changed since it was read");
        }
    }

    // ------------------------------------------------------------------ items

    Optional<AssetItem> findItem(UUID id) {
        return jdbc.sql("SELECT " + ITEM_COLUMNS + " FROM fleet_asset_item WHERE id = :id")
                .param("id", id).query(ITEM).optional();
    }

    /** The item, locked for the rest of the transaction, so two movements of one item run one after the other. */
    Optional<AssetItem> lockItem(UUID id) {
        return jdbc.sql("SELECT " + ITEM_COLUMNS + " FROM fleet_asset_item WHERE id = :id FOR UPDATE")
                .param("id", id).query(ITEM).optional();
    }

    /**
     * Adds an item. The number is unique per tenant and type by constraint, not by a look first: of two
     * people adding the same number, one gets 409 {@code asset-number-taken}.
     */
    void insertItem(AssetItem item) {
        try {
            jdbc.sql("""
                            INSERT INTO fleet_asset_item (id, tenant_id, type_id, org_unit_id, asset_no, serial_no, make,
                                                          model, purchase_date, version, model_id)
                            VALUES (:id, :tenantId, :typeId, :orgUnitId, :assetNo, :serialNo, :make, :model, :purchaseDate, 0,
                                    :modelId)
                            """)
                    .param("id", item.id()).param("tenantId", item.tenantId()).param("typeId", item.typeId())
                    .param("orgUnitId", item.orgUnitId()).param("assetNo", item.assetNo())
                    .param("serialNo", item.serialNo()).param("make", item.make()).param("model", item.model())
                    .param("purchaseDate", item.purchaseDate()).param("modelId", item.modelId())
                    .update();
        } catch (DataIntegrityViolationException e) {
            if (String.valueOf(e.getMostSpecificCause().getMessage()).contains("fleet_asset_item_no_unique")) {
                throw new BusinessRuleViolationException("asset-number-taken",
                        "There is already an asset numbered " + item.assetNo() + " of this type");
            }
            throw e;
        }
    }

    /** Saves the descriptive fields of an item read at {@code item.version()}. */
    void updateItem(AssetItem item) {
        int rows = jdbc.sql("""
                        UPDATE fleet_asset_item
                           SET serial_no = :serialNo, make = :make, model = :model, purchase_date = :purchaseDate,
                               model_id = :modelId, version = version + 1, updated_at = now()
                         WHERE id = :id AND version = :version
                        """)
                .param("serialNo", item.serialNo()).param("make", item.make()).param("model", item.model())
                .param("purchaseDate", item.purchaseDate()).param("modelId", item.modelId()).param("id", item.id())
                .param("version", item.version())
                .update();
        if (rows == 0) {
            throw new OptimisticLockingFailureException("Asset " + item.assetNo() + " changed since it was read");
        }
    }

    // ----------------------------------------------------------------- ledger

    /** One movement to append; the database moves the item to where it says. */
    record Movement(UUID itemId, MovementType type, AssetStatus fromStatus, AssetStatus toStatus, HolderRef from,
                    HolderRef to, Long odometerKm, Long fitOdometerKm, Long kmRun, String reason) {
    }

    /**
     * Appends a movement. The service has already checked the move, so a refusal from the database means
     * somebody moved the same item in between, and is reported as the lost race it is.
     */
    void append(UUID tenantId, Movement m) {
        try {
            jdbc.sql("""
                            INSERT INTO fleet_asset_movement (id, tenant_id, item_id, movement_type, from_status, to_status,
                                                              from_holder_kind, from_holder_id, to_holder_kind, to_holder_id,
                                                              odometer_km, fit_odometer_km, km_run, reason, actor, occurred_at,
                                                              version)
                            VALUES (:id, :tenantId, :itemId, :type, :fromStatus, :toStatus, :fromKind, :fromId, :toKind, :toId,
                                    :odometer, :fit, :kmRun, :reason, :actor, :at, 0)
                            """)
                    .param("id", UUID.randomUUID()).param("tenantId", tenantId).param("itemId", m.itemId())
                    .param("type", m.type().name())
                    .param("fromStatus", m.fromStatus() == null ? null : m.fromStatus().name())
                    .param("toStatus", m.toStatus().name())
                    .param("fromKind", m.from() == null ? null : m.from().kind().name())
                    .param("fromId", m.from() == null ? null : m.from().id())
                    .param("toKind", m.to() == null ? null : m.to().kind().name())
                    .param("toId", m.to() == null ? null : m.to().id())
                    .param("odometer", m.odometerKm()).param("fit", m.fitOdometerKm()).param("kmRun", m.kmRun())
                    .param("reason", m.reason()).param("actor", actor()).param("at", java.sql.Timestamp.from(Instant.now()))
                    .update();
        } catch (DataIntegrityViolationException e) {
            String detail = String.valueOf(e.getMostSpecificCause().getMessage());
            if (detail.contains("no longer where")) {
                throw new OptimisticLockingFailureException("The asset moved while this was being done");
            }
            if (detail.contains("below the reading")) {
                throw new BusinessRuleViolationException("odometer-below-fit",
                        "The odometer is below the reading the item was fitted at");
            }
            throw e;
        }
    }

    static String actor() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        return authentication == null || authentication.getName() == null ? "system" : authentication.getName();
    }

}
