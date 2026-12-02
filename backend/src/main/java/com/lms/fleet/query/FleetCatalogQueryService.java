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

import java.time.LocalDate;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

import com.lms.shared.error.ResourceNotFoundException;
import com.lms.shared.query.ActiveFilter;
import com.lms.shared.query.Search;
import com.lms.shared.query.Slice;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Reads of material groups, models and fuel rates, and the fuel rate that applies on a day. */
@Service
@Transactional(readOnly = true)
@PreAuthorize("hasAuthority('FLEET_ASSET_READ')")
public class FleetCatalogQueryService {

    private static final RowMapper<MaterialGroupView> GROUP = (rs, row) -> new MaterialGroupView(
            rs.getObject("id", UUID.class), rs.getString("code"), rs.getString("name"), rs.getBoolean("active"),
            rs.getLong("model_count"), rs.getObject("version", Long.class));

    private static final RowMapper<AssetModelView> MODEL = (rs, row) -> new AssetModelView(
            rs.getObject("id", UUID.class), rs.getObject("type_id", UUID.class), rs.getString("type_code"),
            rs.getString("type_name"), rs.getObject("group_id", UUID.class), rs.getString("group_code"),
            rs.getString("group_name"), rs.getString("code"), rs.getString("name"), rs.getString("attribute_profile"),
            rs.getString("tyre_size"), rs.getObject("ply_rating", Integer.class), rs.getObject("tubeless", Boolean.class),
            rs.getBigDecimal("capacity_ah"), rs.getBigDecimal("voltage"), rs.getBoolean("active"),
            rs.getLong("item_count"), rs.getObject("version", Long.class));

    private static final RowMapper<FuelRateView> RATE = (rs, row) -> new FuelRateView(
            rs.getObject("id", UUID.class), rs.getObject("org_unit_id", UUID.class), rs.getString("org_unit_name"),
            rs.getString("storage_location"), rs.getString("fuel_grade"), rs.getBigDecimal("price_per_unit"),
            rs.getObject("effective_from", LocalDate.class), rs.getObject("effective_to", LocalDate.class),
            rs.getString("note"), rs.getString("actor"),
            rs.getObject("created_at", java.time.OffsetDateTime.class).toInstant());

    private static final String GROUP_SELECT = """
            SELECT g.id, g.code, g.name, g.active, g.version,
                   (SELECT count(*) FROM fleet_asset_model m WHERE m.group_id = g.id) AS model_count
              FROM fleet_material_group g
            """;

    private static final String MODEL_SELECT = """
            SELECT m.id, m.type_id, t.code AS type_code, t.name AS type_name, m.group_id, g.code AS group_code,
                   g.name AS group_name, m.code, m.name, m.attribute_profile, m.tyre_size, m.ply_rating, m.tubeless,
                   m.capacity_ah, m.voltage, m.active, m.version,
                   (SELECT count(*) FROM fleet_asset_item i WHERE i.model_id = m.id) AS item_count
              FROM fleet_asset_model m
              JOIN fleet_asset_type t ON t.id = m.type_id
              LEFT JOIN fleet_material_group g ON g.id = m.group_id
            """;

    private static final String RATE_SELECT = """
            SELECT r.id, r.org_unit_id, u.name AS org_unit_name, nullif(r.storage_location, '') AS storage_location,
                   r.fuel_grade, r.price_per_unit, r.effective_from, r.effective_to, r.note, r.actor, r.created_at
              FROM fleet_fuel_rate r
              JOIN org_unit u ON u.id = r.org_unit_id
            """;

    private final JdbcClient jdbc;

    FleetCatalogQueryService(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public Slice<MaterialGroupView> groups(String status, String q, String cursor, Integer limit) {
        int pageSize = Slice.clampLimit(limit);
        List<MaterialGroupView> rows = jdbc.sql(GROUP_SELECT + """
                         WHERE (CAST(:after AS text) IS NULL OR g.code > CAST(:after AS text))
                           AND (CAST(:active AS boolean) IS NULL OR g.active = CAST(:active AS boolean))
                           AND (CAST(:q AS text) IS NULL OR lower(g.code) LIKE CAST(:q AS text)
                                OR lower(g.name) LIKE CAST(:q AS text))
                         ORDER BY g.code
                         LIMIT :limit
                        """)
                .param("after", blankToNull(cursor)).param("active", ActiveFilter.of(status))
                .param("q", Search.containsPattern(q)).param("limit", pageSize + 1)
                .query(GROUP).list();
        return Slice.of(rows, pageSize, MaterialGroupView::code);
    }

    public MaterialGroupView group(UUID id) {
        return jdbc.sql(GROUP_SELECT + " WHERE g.id = :id").param("id", id).query(GROUP).optional()
                .orElseThrow(() -> new ResourceNotFoundException("Material group", id));
    }

    /** Models by type code then code, narrowed by type, group, active status or text in the code and name. */
    public Slice<AssetModelView> models(UUID typeId, UUID groupId, String status, String q, String cursor, Integer limit) {
        int pageSize = Slice.clampLimit(limit);
        List<AssetModelView> rows = jdbc.sql(MODEL_SELECT + """
                         WHERE (CAST(:typeId AS uuid) IS NULL OR m.type_id = CAST(:typeId AS uuid))
                           AND (CAST(:groupId AS uuid) IS NULL OR m.group_id = CAST(:groupId AS uuid))
                           AND (CAST(:active AS boolean) IS NULL OR m.active = CAST(:active AS boolean))
                           AND (CAST(:q AS text) IS NULL OR lower(m.code) LIKE CAST(:q AS text)
                                OR lower(m.name) LIKE CAST(:q AS text))
                           AND (CAST(:after AS uuid) IS NULL OR (t.code, m.code, m.id) >
                                (SELECT t2.code, m2.code, m2.id FROM fleet_asset_model m2
                                   JOIN fleet_asset_type t2 ON t2.id = m2.type_id WHERE m2.id = CAST(:after AS uuid)))
                         ORDER BY t.code, m.code, m.id
                         LIMIT :limit
                        """)
                .param("typeId", typeId).param("groupId", groupId).param("active", ActiveFilter.of(status))
                .param("q", Search.containsPattern(q)).param("after", cursorId(cursor)).param("limit", pageSize + 1)
                .query(MODEL).list();
        return Slice.of(rows, pageSize, r -> r.id().toString());
    }

    public AssetModelView model(UUID id) {
        return jdbc.sql(MODEL_SELECT + " WHERE m.id = :id").param("id", id).query(MODEL).optional()
                .orElseThrow(() -> new ResourceNotFoundException("Asset model", id));
    }

    /** Rates newest first, narrowed by branch, grade and, with {@code on}, only those that hold on that day. */
    public Slice<FuelRateView> rates(UUID orgUnitId, String fuelGrade, LocalDate on, String cursor, Integer limit) {
        int pageSize = Slice.clampLimit(limit);
        List<FuelRateView> rows = jdbc.sql(RATE_SELECT + """
                         WHERE (CAST(:unit AS uuid) IS NULL OR r.org_unit_id = CAST(:unit AS uuid))
                           AND (CAST(:grade AS text) IS NULL OR r.fuel_grade = CAST(:grade AS text))
                           AND (CAST(:on AS date) IS NULL OR r.during @> CAST(:on AS date))
                           AND (CAST(:after AS uuid) IS NULL OR (r.effective_from, r.id) <
                                (SELECT a.effective_from, a.id FROM fleet_fuel_rate a WHERE a.id = CAST(:after AS uuid)))
                         ORDER BY r.effective_from DESC, r.id DESC
                         LIMIT :limit
                        """)
                .param("unit", orgUnitId).param("grade", upper(fuelGrade)).param("on", on)
                .param("after", cursorId(cursor)).param("limit", pageSize + 1)
                .query(RATE).list();
        return Slice.of(rows, pageSize, r -> r.id().toString());
    }

    /**
     * The rate that holds at the branch for the grade on the day: the storage location's own when it has one, else the
     * branch's. 404 when none does.
     */
    public FuelRateView applicableRate(UUID orgUnitId, String fuelGrade, String storageLocation, LocalDate on) {
        String grade = upper(fuelGrade);
        if (grade == null) {
            throw new IllegalArgumentException("fuelGrade is required");
        }
        LocalDate day = on == null ? LocalDate.now(java.time.ZoneOffset.UTC) : on;
        String location = storageLocation == null ? "" : storageLocation.strip();
        return jdbc.sql(RATE_SELECT + """
                         WHERE r.org_unit_id = :unit AND r.fuel_grade = :grade AND r.storage_location IN (:location, '')
                           AND r.during @> CAST(:on AS date)
                         ORDER BY (r.storage_location = '') LIMIT 1
                        """)
                .param("unit", orgUnitId).param("grade", grade).param("location", location).param("on", day)
                .query(RATE).optional()
                .orElseThrow(() -> new ResourceNotFoundException(
                        "No " + grade + " fuel rate holds at that branch on " + day));
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s;
    }

    private static String upper(String s) {
        return s == null || s.isBlank() ? null : s.strip().toUpperCase(Locale.ROOT);
    }

    private static UUID cursorId(String cursor) {
        if (cursor == null || cursor.isBlank()) {
            return null;
        }
        try {
            return UUID.fromString(cursor.strip());
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("cursor is not one this list gave", e);
        }
    }
}
