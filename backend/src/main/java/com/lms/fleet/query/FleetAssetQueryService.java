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

import java.util.Arrays;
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

/** Reads of the fleet register: types, items with filters, one item, and an item's history. */
@Service
@Transactional(readOnly = true)
@PreAuthorize("hasAuthority('FLEET_ASSET_READ')")
public class FleetAssetQueryService {

    private static final RowMapper<AssetTypeView> TYPE = (rs, row) -> new AssetTypeView(
            rs.getObject("id", UUID.class), rs.getString("code"), rs.getString("name"), rs.getString("category"),
            rs.getString("uom"), Arrays.stream(rs.getString("holders").split(",")).filter(s -> !s.isBlank()).toList(),
            rs.getBoolean("odometer_tracked"), rs.getBoolean("system_type"), rs.getBoolean("active"),
            rs.getLong("item_count"), rs.getObject("version", Long.class), rs.getString("costing_method"),
            rs.getString("fuel_grade"));

    private static final RowMapper<AssetItemView> ITEM = (rs, row) -> new AssetItemView(
            rs.getObject("id", UUID.class), rs.getObject("type_id", UUID.class), rs.getString("type_code"),
            rs.getString("type_name"), rs.getString("category"), rs.getBoolean("odometer_tracked"),
            rs.getObject("org_unit_id", UUID.class), rs.getString("asset_no"), rs.getString("serial_no"),
            rs.getString("make"), rs.getString("model"), rs.getObject("purchase_date", java.time.LocalDate.class),
            rs.getString("status"), rs.getString("holder_kind"), rs.getObject("holder_id", UUID.class),
            rs.getString("holder_label"), rs.getObject("fit_odometer_km", Long.class), rs.getLong("total_km"),
            rs.getObject("version", Long.class), rs.getObject("model_id", UUID.class), rs.getString("model_name"));

    private static final RowMapper<AssetMovementView> MOVEMENT = (rs, row) -> new AssetMovementView(
            rs.getObject("id", UUID.class), rs.getString("movement_type"), rs.getString("from_status"),
            rs.getString("to_status"), rs.getString("from_holder_kind"), rs.getObject("from_holder_id", UUID.class),
            rs.getString("to_holder_kind"), rs.getObject("to_holder_id", UUID.class),
            rs.getObject("odometer_km", Long.class), rs.getObject("fit_odometer_km", Long.class),
            rs.getObject("km_run", Long.class), rs.getString("reason"), rs.getString("actor"),
            rs.getObject("occurred_at", java.time.OffsetDateTime.class).toInstant());

    private static final String TYPE_SELECT = """
            SELECT t.id, t.code, t.name, t.category, t.uom, array_to_string(t.allowed_holder_kinds, ',') AS holders,
                   t.odometer_tracked, t.system_type, t.active, t.version, t.costing_method, t.fuel_grade,
                   (SELECT count(*) FROM fleet_asset_item i WHERE i.type_id = t.id) AS item_count
              FROM fleet_asset_type t
            """;

    private static final String ITEM_SELECT = """
            SELECT i.id, i.type_id, t.code AS type_code, t.name AS type_name, t.category, t.odometer_tracked,
                   i.org_unit_id, i.asset_no, i.serial_no, i.make, i.model, i.purchase_date, i.status, i.holder_kind,
                   coalesce(i.holder_unit_id, i.holder_vehicle_id, i.holder_driver_id, i.holder_trip_id) AS holder_id,
                   CASE i.holder_kind
                        WHEN 'BRANCH' THEN (SELECT u.name FROM org_unit u WHERE u.id = i.holder_unit_id)
                        WHEN 'VEHICLE' THEN (SELECT v.registration_no FROM vehicle v WHERE v.id = i.holder_vehicle_id)
                        WHEN 'DRIVER' THEN (SELECT d.full_name FROM driver d WHERE d.id = i.holder_driver_id)
                        WHEN 'TRIP' THEN (SELECT x.trip_no FROM trip x WHERE x.id = i.holder_trip_id)
                   END AS holder_label,
                   i.fit_odometer_km, i.total_km, i.version, i.model_id,
                   (SELECT m.name FROM fleet_asset_model m WHERE m.id = i.model_id) AS model_name
              FROM fleet_asset_item i
              JOIN fleet_asset_type t ON t.id = i.type_id
            """;

    private final JdbcClient jdbc;

    FleetAssetQueryService(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** The active types by code unless {@code status} says otherwise, optionally of one category. */
    public Slice<AssetTypeView> types(String category, String status, String q, String cursor, Integer limit) {
        int pageSize = Slice.clampLimit(limit);
        List<AssetTypeView> rows = jdbc.sql(TYPE_SELECT + """
                         WHERE (CAST(:after AS text) IS NULL OR t.code > CAST(:after AS text))
                           AND (CAST(:category AS text) IS NULL OR t.category = CAST(:category AS text))
                           AND (CAST(:active AS boolean) IS NULL OR t.active = CAST(:active AS boolean))
                           AND (CAST(:q AS text) IS NULL OR lower(t.code) LIKE CAST(:q AS text)
                                OR lower(t.name) LIKE CAST(:q AS text))
                         ORDER BY t.code
                         LIMIT :limit
                        """)
                .param("after", blankToNull(cursor)).param("category", category(category))
                .param("active", ActiveFilter.of(status)).param("q", Search.containsPattern(q))
                .param("limit", pageSize + 1)
                .query(TYPE).list();
        return Slice.of(rows, pageSize, AssetTypeView::code);
    }

    public AssetTypeView type(UUID id) {
        return jdbc.sql(TYPE_SELECT + " WHERE t.id = :id").param("id", id).query(TYPE).optional()
                .orElseThrow(() -> new ResourceNotFoundException("Asset type", id));
    }

    /** Items by number, narrowed by type, status, holder kind, a particular holder, or text in the number, serial, make or model. */
    public Slice<AssetItemView> items(UUID typeId, String status, String holderKind, UUID holderId, String q,
                                      String cursor, Integer limit) {
        int pageSize = Slice.clampLimit(limit);
        List<AssetItemView> rows = jdbc.sql(ITEM_SELECT + """
                         WHERE (CAST(:typeId AS uuid) IS NULL OR i.type_id = CAST(:typeId AS uuid))
                           AND (CAST(:status AS text) IS NULL OR i.status = CAST(:status AS text))
                           AND (CAST(:holderKind AS text) IS NULL OR i.holder_kind = CAST(:holderKind AS text))
                           AND (CAST(:holderId AS uuid) IS NULL OR CAST(:holderId AS uuid) IN
                                (i.holder_unit_id, i.holder_vehicle_id, i.holder_driver_id, i.holder_trip_id))
                           AND (CAST(:q AS text) IS NULL OR lower(i.asset_no) LIKE CAST(:q AS text)
                                OR lower(coalesce(i.serial_no, '')) LIKE CAST(:q AS text)
                                OR lower(coalesce(i.make, '')) LIKE CAST(:q AS text)
                                OR lower(coalesce(i.model, '')) LIKE CAST(:q AS text))
                           AND (CAST(:after AS uuid) IS NULL OR (i.asset_no, i.id) >
                                (SELECT a.asset_no, a.id FROM fleet_asset_item a WHERE a.id = CAST(:after AS uuid)))
                         ORDER BY i.asset_no, i.id
                         LIMIT :limit
                        """)
                .param("typeId", typeId).param("status", upper(status)).param("holderKind", upper(holderKind))
                .param("holderId", holderId).param("q", Search.containsPattern(q)).param("after", cursorId(cursor))
                .param("limit", pageSize + 1)
                .query(ITEM).list();
        return Slice.of(rows, pageSize, r -> r.id().toString());
    }

    public AssetItemView item(UUID id) {
        return jdbc.sql(ITEM_SELECT + " WHERE i.id = :id").param("id", id).query(ITEM).optional()
                .orElseThrow(() -> new ResourceNotFoundException("Asset", id));
    }

    /** An item's ledger rows, newest first. */
    public Slice<AssetMovementView> history(UUID itemId, String cursor, Integer limit) {
        item(itemId);
        int pageSize = Slice.clampLimit(limit);
        List<AssetMovementView> rows = jdbc.sql("""
                        SELECT m.id, m.movement_type, m.from_status, m.to_status, m.from_holder_kind, m.from_holder_id,
                               m.to_holder_kind, m.to_holder_id, m.odometer_km, m.fit_odometer_km, m.km_run, m.reason,
                               m.actor, m.occurred_at
                          FROM fleet_asset_movement m
                         WHERE m.item_id = :itemId
                           AND (CAST(:after AS uuid) IS NULL OR (m.occurred_at, m.id) <
                                (SELECT a.occurred_at, a.id FROM fleet_asset_movement a WHERE a.id = CAST(:after AS uuid)))
                         ORDER BY m.occurred_at DESC, m.id DESC
                         LIMIT :limit
                        """)
                .param("itemId", itemId).param("after", cursorId(cursor)).param("limit", pageSize + 1)
                .query(MOVEMENT).list();
        return Slice.of(rows, pageSize, r -> r.id().toString());
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s;
    }

    private static String upper(String s) {
        return s == null || s.isBlank() ? null : s.strip().toUpperCase(Locale.ROOT);
    }

    private static String category(String s) {
        String c = upper(s);
        if (c != null && !List.of("NUMBERED", "STOCKED_CONSUMABLE", "NON_CONSUMABLE").contains(c)) {
            throw new IllegalArgumentException("category must be NUMBERED, STOCKED_CONSUMABLE or NON_CONSUMABLE, not " + s);
        }
        return c;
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
