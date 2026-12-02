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

import com.lms.shared.query.Slice;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Reads of the quantity ledger: stock on hand, the movements with filters, and what each vehicle drew over a range. */
@Service
@Transactional(readOnly = true)
@PreAuthorize("hasAuthority('FLEET_ASSET_READ')")
public class FleetStockQueryService {

    private static final List<String> KINDS = List.of("RECEIPT", "ISSUE", "RETURN", "TRANSFER", "ADJUST", "WRITE_OFF");

    private static final RowMapper<StockBalanceView> BALANCE = (rs, row) -> new StockBalanceView(
            rs.getObject("id", UUID.class), rs.getObject("branch_id", UUID.class), rs.getString("branch_name"),
            rs.getObject("type_id", UUID.class), rs.getString("type_code"), rs.getString("type_name"),
            rs.getString("uom"), rs.getString("category"), rs.getString("costing_method"), rs.getString("fuel_grade"),
            rs.getBigDecimal("on_hand"), rs.getBigDecimal("stock_value"));

    private static final RowMapper<StockMovementView> MOVEMENT = (rs, row) -> new StockMovementView(
            rs.getObject("id", UUID.class), rs.getObject("type_id", UUID.class), rs.getString("type_code"),
            rs.getString("type_name"), rs.getString("uom"), rs.getObject("branch_id", UUID.class),
            rs.getString("branch_name"), rs.getString("movement_type"), rs.getBigDecimal("quantity"),
            rs.getBigDecimal("unit_cost"), rs.getBigDecimal("total_cost"), rs.getString("cost_basis"),
            rs.getString("holder_kind"), rs.getObject("holder_id", UUID.class), rs.getString("holder_label"),
            rs.getObject("counterpart_branch_id", UUID.class), rs.getString("counterpart_name"),
            rs.getObject("fuel_rate_id", UUID.class), rs.getString("storage_location"), rs.getString("reason_code"),
            rs.getString("reason"), rs.getObject("occurred_on", LocalDate.class), rs.getString("actor"),
            rs.getObject("occurred_at", java.time.OffsetDateTime.class).toInstant());

    private static final RowMapper<VehicleIssueView> VEHICLE_ISSUE = (rs, row) -> new VehicleIssueView(
            rs.getObject("vehicle_id", UUID.class), rs.getString("registration_no"), rs.getLong("issue_count"),
            rs.getBigDecimal("fuel_quantity"), rs.getBigDecimal("fuel_cost"), rs.getBigDecimal("other_cost"),
            rs.getBigDecimal("total_cost"));

    private final JdbcClient jdbc;

    FleetStockQueryService(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** Stock on hand per branch and type, by type code then branch name, optionally of one branch or one type. */
    public Slice<StockBalanceView> balances(UUID branchId, UUID typeId, String cursor, Integer limit) {
        int pageSize = Slice.clampLimit(limit);
        List<StockBalanceView> rows = jdbc.sql("""
                        SELECT b.id, b.branch_id, u.name AS branch_name, b.type_id, t.code AS type_code, t.name AS type_name,
                               t.uom, t.category, t.costing_method, t.fuel_grade, b.on_hand,
                               coalesce((SELECT sum(l.quantity_remaining * l.unit_cost) FROM fleet_stock_layer l
                                          WHERE l.branch_id = b.branch_id AND l.type_id = b.type_id), 0) AS stock_value
                          FROM fleet_stock_balance b
                          JOIN org_unit u ON u.id = b.branch_id
                          JOIN fleet_asset_type t ON t.id = b.type_id
                         WHERE (CAST(:branchId AS uuid) IS NULL OR b.branch_id = CAST(:branchId AS uuid))
                           AND (CAST(:typeId AS uuid) IS NULL OR b.type_id = CAST(:typeId AS uuid))
                           AND (CAST(:after AS uuid) IS NULL OR (t.code, u.name, b.id) >
                                (SELECT t2.code, u2.name, b2.id FROM fleet_stock_balance b2
                                   JOIN org_unit u2 ON u2.id = b2.branch_id
                                   JOIN fleet_asset_type t2 ON t2.id = b2.type_id
                                  WHERE b2.id = CAST(:after AS uuid)))
                         ORDER BY t.code, u.name, b.id
                         LIMIT :limit
                        """)
                .param("branchId", branchId).param("typeId", typeId).param("after", cursorId(cursor))
                .param("limit", pageSize + 1)
                .query(BALANCE).list();
        return Slice.of(rows, pageSize, r -> r.id().toString());
    }

    /**
     * The ledger newest first, narrowed by type, branch, a holder (kind and, or, a particular vehicle or driver), the kind of
     * movement and a range of business dates (inclusive).
     */
    public Slice<StockMovementView> movements(UUID typeId, UUID branchId, String holderKind, UUID holderId, String kind,
                                              LocalDate from, LocalDate to, String cursor, Integer limit) {
        int pageSize = Slice.clampLimit(limit);
        String movementKind = upper(kind);
        if (movementKind != null && !KINDS.contains(movementKind)) {
            throw new IllegalArgumentException("kind must be one of " + KINDS + ", not " + kind);
        }
        String holder = upper(holderKind);
        if (holder != null && !List.of("VEHICLE", "DRIVER").contains(holder)) {
            throw new IllegalArgumentException("holderKind must be VEHICLE or DRIVER, not " + holderKind);
        }
        if (from != null && to != null && to.isBefore(from)) {
            throw new IllegalArgumentException("to is before from");
        }
        List<StockMovementView> rows = jdbc.sql("""
                        SELECT m.id, m.type_id, t.code AS type_code, t.name AS type_name, t.uom, m.branch_id,
                               u.name AS branch_name, m.movement_type, m.quantity, m.unit_cost, m.total_cost, m.cost_basis,
                               CASE WHEN m.holder_vehicle_id IS NOT NULL THEN 'VEHICLE'
                                    WHEN m.holder_driver_id IS NOT NULL THEN 'DRIVER' END AS holder_kind,
                               coalesce(m.holder_vehicle_id, m.holder_driver_id) AS holder_id,
                               coalesce((SELECT v.registration_no FROM vehicle v WHERE v.id = m.holder_vehicle_id),
                                        (SELECT d.full_name FROM driver d WHERE d.id = m.holder_driver_id)) AS holder_label,
                               m.counterpart_branch_id,
                               (SELECT c.name FROM org_unit c WHERE c.id = m.counterpart_branch_id) AS counterpart_name,
                               m.fuel_rate_id, m.storage_location, m.reason_code, m.reason, m.occurred_on, m.actor, m.occurred_at
                          FROM fleet_stock_movement m
                          JOIN fleet_asset_type t ON t.id = m.type_id
                          JOIN org_unit u ON u.id = m.branch_id
                         WHERE (CAST(:typeId AS uuid) IS NULL OR m.type_id = CAST(:typeId AS uuid))
                           AND (CAST(:branchId AS uuid) IS NULL OR m.branch_id = CAST(:branchId AS uuid))
                           AND (CAST(:kind AS text) IS NULL OR m.movement_type = CAST(:kind AS text))
                           AND (CAST(:holderKind AS text) IS NULL
                                OR (CAST(:holderKind AS text) = 'VEHICLE' AND m.holder_vehicle_id IS NOT NULL)
                                OR (CAST(:holderKind AS text) = 'DRIVER' AND m.holder_driver_id IS NOT NULL))
                           AND (CAST(:holderId AS uuid) IS NULL
                                OR CAST(:holderId AS uuid) IN (m.holder_vehicle_id, m.holder_driver_id))
                           AND (CAST(:from AS date) IS NULL OR m.occurred_on >= CAST(:from AS date))
                           AND (CAST(:to AS date) IS NULL OR m.occurred_on <= CAST(:to AS date))
                           AND (CAST(:after AS uuid) IS NULL OR (m.occurred_at, m.id) <
                                (SELECT a.occurred_at, a.id FROM fleet_stock_movement a WHERE a.id = CAST(:after AS uuid)))
                         ORDER BY m.occurred_at DESC, m.id DESC
                         LIMIT :limit
                        """)
                .param("typeId", typeId).param("branchId", branchId).param("kind", movementKind)
                .param("holderKind", holder).param("holderId", holderId).param("from", from).param("to", to)
                .param("after", cursorId(cursor)).param("limit", pageSize + 1)
                .query(MOVEMENT).list();
        return Slice.of(rows, pageSize, r -> r.id().toString());
    }

    /**
     * What each vehicle drew from stock over the range (business dates, inclusive; either end may be left open), net of
     * returns: how many issues, the fuel by quantity and cost, the cost of everything else.
     */
    public Slice<VehicleIssueView> issuesPerVehicle(LocalDate from, LocalDate to, UUID vehicleId, UUID typeId,
                                                    String cursor, Integer limit) {
        int pageSize = Slice.clampLimit(limit);
        if (from != null && to != null && to.isBefore(from)) {
            throw new IllegalArgumentException("to is before from");
        }
        List<VehicleIssueView> rows = jdbc.sql("""
                        SELECT v.id AS vehicle_id, v.registration_no,
                               count(*) FILTER (WHERE m.movement_type = 'ISSUE') AS issue_count,
                               coalesce(sum(-m.quantity) FILTER (WHERE t.fuel_grade IS NOT NULL), 0) AS fuel_quantity,
                               coalesce(sum(CASE m.movement_type WHEN 'ISSUE' THEN m.total_cost ELSE -m.total_cost END)
                                        FILTER (WHERE t.fuel_grade IS NOT NULL), 0) AS fuel_cost,
                               coalesce(sum(CASE m.movement_type WHEN 'ISSUE' THEN m.total_cost ELSE -m.total_cost END)
                                        FILTER (WHERE t.fuel_grade IS NULL), 0) AS other_cost,
                               coalesce(sum(CASE m.movement_type WHEN 'ISSUE' THEN m.total_cost ELSE -m.total_cost END), 0) AS total_cost
                          FROM fleet_stock_movement m
                          JOIN fleet_asset_type t ON t.id = m.type_id
                          JOIN vehicle v ON v.id = m.holder_vehicle_id
                         WHERE m.movement_type IN ('ISSUE', 'RETURN')
                           AND (CAST(:from AS date) IS NULL OR m.occurred_on >= CAST(:from AS date))
                           AND (CAST(:to AS date) IS NULL OR m.occurred_on <= CAST(:to AS date))
                           AND (CAST(:vehicleId AS uuid) IS NULL OR v.id = CAST(:vehicleId AS uuid))
                           AND (CAST(:typeId AS uuid) IS NULL OR m.type_id = CAST(:typeId AS uuid))
                           AND (CAST(:after AS uuid) IS NULL OR (v.registration_no, v.id) >
                                (SELECT a.registration_no, a.id FROM vehicle a WHERE a.id = CAST(:after AS uuid)))
                         GROUP BY v.id, v.registration_no
                         ORDER BY v.registration_no, v.id
                         LIMIT :limit
                        """)
                .param("from", from).param("to", to).param("vehicleId", vehicleId).param("typeId", typeId)
                .param("after", cursorId(cursor)).param("limit", pageSize + 1)
                .query(VEHICLE_ISSUE).list();
        return Slice.of(rows, pageSize, r -> r.vehicleId().toString());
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
