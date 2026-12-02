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
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import com.lms.fleet.command.domain.CostLayers.Layer;
import com.lms.fleet.command.domain.CostingMethod;
import com.lms.fleet.command.domain.HolderKind;
import com.lms.fleet.command.domain.HolderRef;
import com.lms.fleet.command.domain.StockMovementKind;
import com.lms.shared.error.BusinessRuleViolationException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * Reads and writes the quantity ledger, its receipt layers and the applicable fuel rate for the stock service.
 *
 * <p>Plain SQL with explicit row mappers. The balance is never written here: appending a movement makes the
 * database move it, and a movement that would take it below zero is refused by the database, and reported as
 * {@code insufficient-stock}.
 */
@Component
class FleetStock {

    private final JdbcClient jdbc;

    FleetStock(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** One row to append; the database moves the balance by its quantity. */
    record Row(UUID id, UUID tenantId, UUID typeId, UUID branchId, StockMovementKind kind, BigDecimal quantity,
               BigDecimal unitCost, BigDecimal totalCost, String costBasis, UUID vehicleId, UUID driverId,
               UUID counterpartBranchId, UUID transferRef, UUID fuelRateId, String storageLocation, String reasonCode,
               String reason, LocalDate occurredOn) {

        Row withReason(String code, String why) {
            return new Row(id, tenantId, typeId, branchId, kind, quantity, unitCost, totalCost, costBasis, vehicleId,
                    driverId, counterpartBranchId, transferRef, fuelRateId, storageLocation, code, why, occurredOn);
        }

        Row withHolder(HolderRef holder) {
            return new Row(id, tenantId, typeId, branchId, kind, quantity, unitCost, totalCost, costBasis,
                    holder.kind() == HolderKind.VEHICLE ? holder.id() : null,
                    holder.kind() == HolderKind.DRIVER ? holder.id() : null, counterpartBranchId, transferRef,
                    fuelRateId, storageLocation, reasonCode, reason, occurredOn);
        }

        Row withFuel(UUID rate, String location) {
            return new Row(id, tenantId, typeId, branchId, kind, quantity, unitCost, totalCost, costBasis, vehicleId,
                    driverId, counterpartBranchId, transferRef, rate, location, reasonCode, reason, occurredOn);
        }
    }

    /** A fuel rate found for a date. */
    record Rate(UUID id, BigDecimal price) {
    }

    /**
     * The open layers of a type at a branch, locked until the transaction ends so two draws on one stock run one
     * after the other, in the order the costing method will use them.
     */
    List<Layer> lockOpenLayers(UUID branchId, UUID typeId, CostingMethod method) {
        String order = method == CostingMethod.LIFO ? "received_on DESC, seq DESC" : "received_on ASC, seq ASC";
        return jdbc.sql("""
                        SELECT id, received_on, seq, quantity_remaining, unit_cost
                          FROM fleet_stock_layer
                         WHERE branch_id = :branch AND type_id = :type AND quantity_remaining > 0
                         ORDER BY\s""" + order + " FOR UPDATE")
                .param("branch", branchId).param("type", typeId)
                .query((rs, row) -> new Layer(rs.getObject("id", UUID.class), rs.getObject("received_on", LocalDate.class),
                        rs.getLong("seq"), rs.getBigDecimal("quantity_remaining"), rs.getBigDecimal("unit_cost")))
                .list();
    }

    void useLayer(UUID layerId, BigDecimal quantity) {
        jdbc.sql("UPDATE fleet_stock_layer SET quantity_remaining = quantity_remaining - :q WHERE id = :id")
                .param("q", quantity).param("id", layerId).update();
    }

    void openLayer(UUID tenantId, UUID branchId, UUID typeId, UUID movementId, LocalDate receivedOn, BigDecimal quantity,
                   BigDecimal unitCost) {
        jdbc.sql("""
                        INSERT INTO fleet_stock_layer (id, tenant_id, branch_id, type_id, source_movement_id, received_on,
                                                       quantity_received, quantity_remaining, unit_cost)
                        VALUES (:id, :tenant, :branch, :type, :movement, :on, :q, :q, :cost)
                        """)
                .param("id", UUID.randomUUID()).param("tenant", tenantId).param("branch", branchId)
                .param("type", typeId).param("movement", movementId).param("on", receivedOn).param("q", quantity)
                .param("cost", unitCost).update();
    }

    /** What the holder has had issued and not yet returned, of this type. */
    BigDecimal netIssued(UUID typeId, UUID vehicleId, UUID driverId) {
        return jdbc.sql("""
                        SELECT coalesce(sum(-quantity), 0) FROM fleet_stock_movement
                         WHERE type_id = :type AND movement_type IN ('ISSUE', 'RETURN')
                           AND holder_vehicle_id IS NOT DISTINCT FROM CAST(:vehicle AS uuid) AND holder_driver_id IS NOT DISTINCT FROM CAST(:driver AS uuid)
                        """)
                .param("type", typeId).param("vehicle", vehicleId).param("driver", driverId)
                .query(BigDecimal.class).single();
    }

    /** The average cost per unit of what was issued to the holder, or empty when nothing was. */
    Optional<BigDecimal> averageIssueCost(UUID typeId, UUID vehicleId, UUID driverId) {
        return jdbc.sql("""
                        SELECT sum(total_cost) / nullif(sum(-quantity), 0) FROM fleet_stock_movement
                         WHERE type_id = :type AND movement_type = 'ISSUE'
                           AND holder_vehicle_id IS NOT DISTINCT FROM CAST(:vehicle AS uuid) AND holder_driver_id IS NOT DISTINCT FROM CAST(:driver AS uuid)
                        """)
                .param("type", typeId).param("vehicle", vehicleId).param("driver", driverId)
                .query(BigDecimal.class).optional();
    }

    /** The rate that holds at the branch for the grade on the day: the storage location's own, else the branch's. */
    Optional<Rate> applicableRate(UUID branchId, String grade, String storageLocation, LocalDate on) {
        return jdbc.sql("""
                        SELECT id, price_per_unit FROM fleet_fuel_rate
                         WHERE org_unit_id = :branch AND fuel_grade = :grade AND storage_location IN (:location, '')
                           AND during @> CAST(:on AS date)
                         ORDER BY (storage_location = '') LIMIT 1
                        """)
                .param("branch", branchId).param("grade", grade).param("location", storageLocation).param("on", on)
                .query((rs, row) -> new Rate(rs.getObject("id", UUID.class), rs.getBigDecimal("price_per_unit")))
                .optional();
    }

    /** Appends a row. A balance the row would take below zero is refused by the database and reported as such. */
    void append(Row r) {
        try {
            jdbc.sql("""
                            INSERT INTO fleet_stock_movement (id, tenant_id, type_id, branch_id, movement_type, quantity,
                                                              unit_cost, total_cost, cost_basis, holder_vehicle_id,
                                                              holder_driver_id, counterpart_branch_id, transfer_ref,
                                                              fuel_rate_id, storage_location, reason_code, reason,
                                                              occurred_on, actor, occurred_at)
                            VALUES (:id, :tenant, :type, :branch, :kind, :quantity, :unitCost, :totalCost, :basis, :vehicle,
                                    :driver, :counterpart, :transferRef, :rate, :location, :reasonCode, :reason, :on,
                                    :actor, :at)
                            """)
                    .param("id", r.id()).param("tenant", r.tenantId()).param("type", r.typeId())
                    .param("branch", r.branchId()).param("kind", r.kind().name()).param("quantity", r.quantity())
                    .param("unitCost", r.unitCost()).param("totalCost", r.totalCost()).param("basis", r.costBasis())
                    .param("vehicle", r.vehicleId()).param("driver", r.driverId())
                    .param("counterpart", r.counterpartBranchId()).param("transferRef", r.transferRef())
                    .param("rate", r.fuelRateId()).param("location", r.storageLocation())
                    .param("reasonCode", r.reasonCode()).param("reason", r.reason()).param("on", r.occurredOn())
                    .param("actor", FleetAssets.actor()).param("at", Timestamp.from(Instant.now()))
                    .update();
        } catch (DataIntegrityViolationException e) {
            if (String.valueOf(e.getMostSpecificCause().getMessage()).contains("fleet_stock_balance_never_negative")) {
                throw new BusinessRuleViolationException("insufficient-stock",
                        "The stock on hand at that branch would go below zero");
            }
            throw e;
        }
    }
}
