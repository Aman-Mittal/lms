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
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import com.lms.fleet.command.domain.AssetModel;
import com.lms.fleet.command.domain.FuelRateWindow;
import com.lms.fleet.command.domain.FuelRateWindow.Held;
import com.lms.fleet.command.domain.MaterialGroup;
import com.lms.fleet.command.domain.ModelProfile;
import com.lms.shared.error.BusinessRuleViolationException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** Reads and writes material groups, models and fuel rates for the command services. Explicit row mappers. */
@Component
class FleetCatalog {

    private static final String MODEL_COLUMNS = """
            id, tenant_id, type_id, group_id, code, name, attribute_profile, tyre_size, ply_rating, tubeless,
            capacity_ah, voltage, active, version
            """;

    private static final RowMapper<MaterialGroup> GROUP = (rs, row) -> new MaterialGroup(
            rs.getObject("id", UUID.class), rs.getObject("tenant_id", UUID.class), rs.getString("code"),
            rs.getString("name"), rs.getBoolean("active"), rs.getObject("version", Long.class));

    private static final RowMapper<AssetModel> MODEL = (rs, row) -> new AssetModel(
            rs.getObject("id", UUID.class), rs.getObject("tenant_id", UUID.class), rs.getObject("type_id", UUID.class),
            rs.getObject("group_id", UUID.class), rs.getString("code"), rs.getString("name"),
            ModelProfile.valueOf(rs.getString("attribute_profile")), attributesOf(rs), rs.getBoolean("active"),
            rs.getObject("version", Long.class));

    private final JdbcClient jdbc;

    FleetCatalog(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    private static ModelProfile.Attributes attributesOf(ResultSet rs) throws SQLException {
        return new ModelProfile.Attributes(rs.getString("tyre_size"), rs.getObject("ply_rating", Integer.class),
                rs.getObject("tubeless", Boolean.class), rs.getBigDecimal("capacity_ah"), rs.getBigDecimal("voltage"));
    }

    // ----------------------------------------------------------------- groups

    Optional<MaterialGroup> findGroup(UUID id) {
        return jdbc.sql("SELECT id, tenant_id, code, name, active, version FROM fleet_material_group WHERE id = :id")
                .param("id", id).query(GROUP).optional();
    }

    void insertGroup(MaterialGroup g) {
        try {
            jdbc.sql("""
                            INSERT INTO fleet_material_group (id, tenant_id, code, name, active, version)
                            VALUES (:id, :tenant, :code, :name, TRUE, 0)
                            """)
                    .param("id", g.id()).param("tenant", g.tenantId()).param("code", g.code()).param("name", g.name())
                    .update();
        } catch (DataIntegrityViolationException e) {
            if (String.valueOf(e.getMostSpecificCause().getMessage()).contains("fleet_material_group_code_unique")) {
                throw new BusinessRuleViolationException("material-group-code-taken",
                        "There is already a material group " + g.code());
            }
            throw e;
        }
    }

    void updateGroup(MaterialGroup g) {
        int rows = jdbc.sql("""
                        UPDATE fleet_material_group SET name = :name, active = :active, version = version + 1, updated_at = now()
                         WHERE id = :id AND version = :version
                        """)
                .param("name", g.name()).param("active", g.active()).param("id", g.id()).param("version", g.version())
                .update();
        if (rows == 0) {
            throw new OptimisticLockingFailureException("Material group " + g.code() + " changed since it was read");
        }
    }

    // ----------------------------------------------------------------- models

    Optional<AssetModel> findModel(UUID id) {
        return jdbc.sql("SELECT " + MODEL_COLUMNS + " FROM fleet_asset_model WHERE id = :id")
                .param("id", id).query(MODEL).optional();
    }

    void insertModel(AssetModel m) {
        try {
            jdbc.sql("""
                            INSERT INTO fleet_asset_model (id, tenant_id, type_id, group_id, code, name, attribute_profile,
                                                           tyre_size, ply_rating, tubeless, capacity_ah, voltage, active, version)
                            VALUES (:id, :tenant, :type, :group, :code, :name, :profile, :tyreSize, :ply, :tubeless,
                                    :capacity, :voltage, TRUE, 0)
                            """)
                    .param("id", m.id()).param("tenant", m.tenantId()).param("type", m.typeId())
                    .param("group", m.groupId()).param("code", m.code()).param("name", m.name())
                    .param("profile", m.profile().name()).param("tyreSize", m.attributes().tyreSize())
                    .param("ply", m.attributes().plyRating()).param("tubeless", m.attributes().tubeless())
                    .param("capacity", m.attributes().capacityAh()).param("voltage", m.attributes().voltage())
                    .update();
        } catch (DataIntegrityViolationException e) {
            if (String.valueOf(e.getMostSpecificCause().getMessage()).contains("fleet_asset_model_code_unique")) {
                throw new BusinessRuleViolationException("model-code-taken",
                        "There is already a model " + m.code() + " of this asset type");
            }
            throw e;
        }
    }

    void updateModel(AssetModel m) {
        int rows = jdbc.sql("""
                        UPDATE fleet_asset_model
                           SET name = :name, group_id = :group, tyre_size = :tyreSize, ply_rating = :ply, tubeless = :tubeless,
                               capacity_ah = :capacity, voltage = :voltage, active = :active, version = version + 1,
                               updated_at = now()
                         WHERE id = :id AND version = :version
                        """)
                .param("name", m.name()).param("group", m.groupId()).param("tyreSize", m.attributes().tyreSize())
                .param("ply", m.attributes().plyRating()).param("tubeless", m.attributes().tubeless())
                .param("capacity", m.attributes().capacityAh()).param("voltage", m.attributes().voltage())
                .param("active", m.active()).param("id", m.id()).param("version", m.version())
                .update();
        if (rows == 0) {
            throw new OptimisticLockingFailureException("Model " + m.code() + " changed since it was read");
        }
    }

    // -------------------------------------------------------------- fuel rates

    /** Serialises the rate changes of one key to the end of the transaction, so the plan below is judged against what is there. */
    void lockRateKey(UUID tenantId, UUID orgUnitId, String storageLocation, String fuelGrade) {
        jdbc.sql("SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))) AS locked")
                .param("key", tenantId + "|" + orgUnitId + "|" + storageLocation + "|" + fuelGrade)
                .query(Integer.class).single();
    }

    /** The rates of the key that overlap the dates. */
    List<Held> ratesOverlapping(UUID orgUnitId, String storageLocation, String fuelGrade, FuelRateWindow wanted) {
        return jdbc.sql("""
                        SELECT id, effective_from, effective_to FROM fleet_fuel_rate
                         WHERE org_unit_id = :unit AND storage_location = :location AND fuel_grade = :grade
                           AND during && daterange(CAST(:from AS date), CAST(:to AS date), '[]')
                         ORDER BY effective_from
                        """)
                .param("unit", orgUnitId).param("location", storageLocation).param("grade", fuelGrade)
                .param("from", wanted.from()).param("to", wanted.to())
                .query((rs, row) -> new Held(rs.getObject("id", UUID.class), new FuelRateWindow(
                        rs.getObject("effective_from", LocalDate.class), rs.getObject("effective_to", LocalDate.class))))
                .list();
    }

    /** Closes an open rate: the only change a rate ever takes. */
    void closeRate(UUID id, LocalDate closeOn) {
        jdbc.sql("UPDATE fleet_fuel_rate SET effective_to = :to WHERE id = :id AND effective_to IS NULL")
                .param("to", closeOn).param("id", id).update();
    }

    void insertRate(UUID id, UUID tenantId, UUID orgUnitId, String storageLocation, String fuelGrade, BigDecimal price,
                    FuelRateWindow window, String note, String actor) {
        try {
            jdbc.sql("""
                            INSERT INTO fleet_fuel_rate (id, tenant_id, org_unit_id, storage_location, fuel_grade,
                                                         price_per_unit, effective_from, effective_to, note, actor, created_at)
                            VALUES (:id, :tenant, :unit, :location, :grade, :price, :from, :to, :note, :actor, :at)
                            """)
                    .param("id", id).param("tenant", tenantId).param("unit", orgUnitId).param("location", storageLocation)
                    .param("grade", fuelGrade).param("price", price).param("from", window.from()).param("to", window.to())
                    .param("note", note).param("actor", actor).param("at", Timestamp.from(java.time.Instant.now()))
                    .update();
        } catch (DataIntegrityViolationException e) {
            if (String.valueOf(e.getMostSpecificCause().getMessage()).contains("fleet_fuel_rate_no_overlap")) {
                throw new BusinessRuleViolationException("fuel-rate-overlap",
                        "Another rate for this branch, storage location and grade holds on some of those dates");
            }
            throw e;
        }
    }
}
