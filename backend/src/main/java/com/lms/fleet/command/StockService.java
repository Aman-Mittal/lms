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
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import com.lms.fleet.command.FleetStock.Rate;
import com.lms.fleet.command.domain.AssetType;
import com.lms.fleet.command.domain.CostLayers;
import com.lms.fleet.command.domain.CostLayers.Consumption;
import com.lms.fleet.command.domain.CostLayers.Taken;
import com.lms.fleet.command.domain.HolderKind;
import com.lms.fleet.command.domain.HolderRef;
import com.lms.fleet.command.domain.StockMovementKind;
import com.lms.shared.error.BusinessRuleViolationException;
import com.lms.shared.error.ResourceNotFoundException;
import com.lms.shared.tenant.TenantContext;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Receiving, issuing, returning, transferring, adjusting and writing off the fleet's consumables, each a single
 * transaction that appends to the quantity ledger; the database moves the balance and refuses to take it below zero.
 *
 * <p>What a unit cost is worked out from the receipt layers (first in first out, or last in first out, as the
 * type says), except fuel issued to a vehicle, which is valued at the fuel rate that holds on the day. The
 * layers a draw uses are locked first, so two draws on one stock run one after the other.
 */
@Service
public class StockService {

    private static final String MOVE_AT =
            "hasAuthority('FLEET_ASSET_MANAGE') and @abac.permitsIn('FLEET_STOCK_MOVE', #branchId)";
    private static final String MOVE_AT_AND_HOLDER = MOVE_AT
            + " and @abac.permits('FLEET_STOCK_MOVE', 'FLEET_HOLDER_' + #holder.kind().name(), #holder.id())";
    private static final String TRANSFER_BETWEEN = "hasAuthority('FLEET_ASSET_MANAGE')"
            + " and @abac.permitsIn('FLEET_STOCK_MOVE', #fromBranchId) and @abac.permitsIn('FLEET_STOCK_MOVE', #toBranchId)";

    static final Set<String> ADJUST_REASONS = Set.of("LOST", "SHORTAGE", "FOUND", "COUNT_CORRECTION", "OTHER");
    static final Set<String> WRITE_OFF_REASONS = Set.of("DAMAGED", "EXPIRED", "OBSOLETE", "OTHER");

    /** What a movement was worth: its id, the unit cost and the total. */
    public record Result(UUID id, BigDecimal unitCost, BigDecimal totalCost, String costBasis) {
    }

    private final FleetAssets assets;
    private final FleetStock stock;
    private final FleetHolders holders;

    StockService(FleetAssets assets, FleetStock stock, FleetHolders holders) {
        this.assets = assets;
        this.stock = stock;
        this.holders = holders;
    }

    /** Stock coming in, at a cost, on a date, with a reason (no purchase order yet). Opens a receipt layer. */
    @Transactional
    @PreAuthorize(MOVE_AT)
    public Result receive(UUID typeId, UUID branchId, BigDecimal quantity, BigDecimal unitCost, LocalDate receiptDate,
                          String reason) {
        AssetType type = stocked(typeId).requireActive();
        holders.requireUnit(branchId);
        BigDecimal qty = positive(quantity);
        BigDecimal cost = cost(unitCost);
        LocalDate on = day(receiptDate);
        UUID id = UUID.randomUUID();
        stock.append(row(id, type, branchId, StockMovementKind.RECEIPT, qty, cost, total(qty, cost), "INPUT", on)
                .withReason(null, text(reason)));
        stock.openLayer(tenant(), branchId, type.id(), id, on, qty, cost);
        return new Result(id, cost, total(qty, cost), "INPUT");
    }

    /**
     * Stock handed to a vehicle or driver. Valued from the layers; a fuel type is valued at the fuel rate that holds
     * at the branch (and the storage location, when one is named) on the day, and refused with
     * {@code fuel-rate-missing} when none does.
     */
    @Transactional
    @PreAuthorize(MOVE_AT_AND_HOLDER)
    public Result issue(UUID typeId, UUID branchId, HolderRef holder, BigDecimal quantity, LocalDate issueDate,
                        String storageLocation, String reason) {
        AssetType type = stocked(typeId);
        BigDecimal qty = positive(quantity);
        LocalDate on = day(issueDate);
        requireIssuable(type, holder);
        holders.requireUnit(branchId);
        holders.require(holder);
        String location = storageLocation == null || storageLocation.isBlank() ? null : storageLocation.strip();
        Rate rate = null;
        if (type.fuelGrade() != null) {
            rate = stock.applicableRate(branchId, type.fuelGrade(), location == null ? "" : location, on)
                    .orElseThrow(() -> new BusinessRuleViolationException("fuel-rate-missing",
                            "No " + type.fuelGrade() + " rate holds at this branch on " + on + "; add one first"));
        }
        Consumption used = draw(type, branchId, qty);
        BigDecimal unitCost = rate == null ? used.averageUnitCost() : rate.price();
        BigDecimal totalCost = rate == null ? used.totalCost() : total(qty, rate.price());
        UUID id = UUID.randomUUID();
        stock.append(row(id, type, branchId, StockMovementKind.ISSUE, qty.negate(), unitCost, totalCost,
                rate == null ? "LAYERS" : "RATE", on).withHolder(holder).withReason(null, text(reason))
                .withFuel(rate == null ? null : rate.id(), location));
        return new Result(id, unitCost, totalCost, rate == null ? "LAYERS" : "RATE");
    }

    /**
     * Stock handed back by a vehicle or driver, no more than they are holding. Comes back at the cost it went out at,
     * unless a cost is stated.
     */
    @Transactional
    @PreAuthorize(MOVE_AT_AND_HOLDER)
    public Result giveBack(UUID typeId, UUID branchId, HolderRef holder, BigDecimal quantity, BigDecimal unitCost,
                           LocalDate returnDate, String reason) {
        AssetType type = stocked(typeId);
        BigDecimal qty = positive(quantity);
        LocalDate on = day(returnDate);
        requireHolderKind(holder);
        holders.requireUnit(branchId);
        holders.require(holder);
        UUID vehicle = holder.kind() == HolderKind.VEHICLE ? holder.id() : null;
        UUID driver = holder.kind() == HolderKind.DRIVER ? holder.id() : null;
        BigDecimal held = stock.netIssued(type.id(), vehicle, driver);
        if (held.compareTo(qty) < 0) {
            throw new BusinessRuleViolationException("return-exceeds-issued",
                    "That " + holder.kind() + " holds only " + held.stripTrailingZeros().toPlainString()
                            + " of " + type.code() + "; " + qty.stripTrailingZeros().toPlainString() + " cannot come back");
        }
        BigDecimal each = unitCost != null ? cost(unitCost) : stock.averageIssueCost(type.id(), vehicle, driver)
                .orElseThrow(() -> new BusinessRuleViolationException("unit-cost-required", "A cost per unit is needed"))
                .setScale(CostLayers.COST_SCALE, RoundingMode.HALF_UP);
        UUID id = UUID.randomUUID();
        stock.append(row(id, type, branchId, StockMovementKind.RETURN, qty, each, total(qty, each), "INPUT", on)
                .withHolder(holder).withReason(null, text(reason)));
        stock.openLayer(tenant(), branchId, type.id(), id, on, qty, each);
        return new Result(id, each, total(qty, each), "INPUT");
    }

    /**
     * Moves stock from one branch to another: two rows with one reference, the layers drawn at the source reopened at the
     * destination at the costs they carried.
     */
    @Transactional
    @PreAuthorize(TRANSFER_BETWEEN)
    public Result transfer(UUID typeId, UUID fromBranchId, UUID toBranchId, BigDecimal quantity, LocalDate transferDate,
                           String reason) {
        AssetType type = stocked(typeId);
        BigDecimal qty = positive(quantity);
        LocalDate on = day(transferDate);
        if (fromBranchId.equals(toBranchId)) {
            throw new BusinessRuleViolationException("transfer-same-branch", "Stock is transferred between two different branches");
        }
        holders.requireUnit(fromBranchId);
        holders.requireUnit(toBranchId);
        Consumption used = draw(type, fromBranchId, qty);
        UUID ref = UUID.randomUUID();
        UUID outId = UUID.randomUUID();
        UUID inId = UUID.randomUUID();
        BigDecimal unit = used.averageUnitCost();
        BigDecimal totalCost = used.totalCost();
        stock.append(transferRow(outId, type, fromBranchId, toBranchId, ref, qty.negate(), unit, totalCost, on, reason));
        stock.append(transferRow(inId, type, toBranchId, fromBranchId, ref, qty, unit, totalCost, on, reason));
        for (Taken t : used.taken()) {
            stock.openLayer(tenant(), toBranchId, type.id(), inId, t.receivedOn(), t.quantity(), t.unitCost());
        }
        return new Result(outId, unit, totalCost, "LAYERS");
    }

    /**
     * A signed correction with a reason code: LOST and SHORTAGE take stock away, FOUND puts it back, a count correction
     * or other reason goes either way. Putting stock on needs a unit cost.
     */
    @Transactional
    @PreAuthorize(MOVE_AT)
    public Result adjust(UUID typeId, UUID branchId, BigDecimal signedQuantity, String reasonCode, BigDecimal unitCost,
                         LocalDate adjustDate, String reason) {
        AssetType type = stocked(typeId);
        holders.requireUnit(branchId);
        if (signedQuantity == null || signedQuantity.signum() == 0) {
            throw new BusinessRuleViolationException("quantity-invalid", "An adjustment needs a quantity other than zero");
        }
        BigDecimal qty = scaled(signedQuantity);
        String code = code(reasonCode, ADJUST_REASONS, "adjustment");
        String why = requiredReason(reason);
        LocalDate on = day(adjustDate);
        boolean adds = qty.signum() > 0;
        if (adds && ("LOST".equals(code) || "SHORTAGE".equals(code))) {
            throw new BusinessRuleViolationException("adjustment-direction", code + " takes stock away; the quantity must be negative");
        }
        if (!adds && "FOUND".equals(code)) {
            throw new BusinessRuleViolationException("adjustment-direction", "FOUND puts stock back; the quantity must be positive");
        }
        UUID id = UUID.randomUUID();
        if (adds) {
            type.requireActive();
            if (unitCost == null) {
                throw new BusinessRuleViolationException("unit-cost-required", "Stock put on by an adjustment needs a cost per unit");
            }
            BigDecimal each = cost(unitCost);
            stock.append(row(id, type, branchId, StockMovementKind.ADJUST, qty, each, total(qty, each), "INPUT", on)
                    .withReason(code, why));
            stock.openLayer(tenant(), branchId, type.id(), id, on, qty, each);
            return new Result(id, each, total(qty, each), "INPUT");
        }
        Consumption used = draw(type, branchId, qty.negate());
        stock.append(row(id, type, branchId, StockMovementKind.ADJUST, qty, used.averageUnitCost(), used.totalCost(), "LAYERS", on)
                .withReason(code, why));
        return new Result(id, used.averageUnitCost(), used.totalCost(), "LAYERS");
    }

    /** Takes damaged, expired or obsolete stock out of the books, at what it cost, with a reason. */
    @Transactional
    @PreAuthorize(MOVE_AT)
    public Result writeOff(UUID typeId, UUID branchId, BigDecimal quantity, String reasonCode, LocalDate writeOffDate,
                           String reason) {
        AssetType type = stocked(typeId);
        holders.requireUnit(branchId);
        BigDecimal qty = positive(quantity);
        String code = code(reasonCode, WRITE_OFF_REASONS, "write-off");
        String why = requiredReason(reason);
        Consumption used = draw(type, branchId, qty);
        UUID id = UUID.randomUUID();
        stock.append(row(id, type, branchId, StockMovementKind.WRITE_OFF, qty.negate(), used.averageUnitCost(),
                used.totalCost(), "LAYERS", day(writeOffDate)).withReason(code, why));
        return new Result(id, used.averageUnitCost(), used.totalCost(), "LAYERS");
    }

    // ------------------------------------------------------------------ rules

    private AssetType stocked(UUID typeId) {
        return assets.findType(typeId).orElseThrow(() -> new ResourceNotFoundException("Asset type", typeId))
                .requireQuantityKept();
    }

    /** Locks the layers, draws the quantity by the type's method and uses the layers up. */
    private Consumption draw(AssetType type, UUID branchId, BigDecimal quantity) {
        List<CostLayers.Layer> layers = stock.lockOpenLayers(branchId, type.id(), type.costingMethod());
        Consumption used = CostLayers.consume(layers, quantity, type.costingMethod());
        used.taken().forEach(t -> stock.useLayer(t.layerId(), t.quantity()));
        return used;
    }

    private static void requireHolderKind(HolderRef holder) {
        if (holder.kind() != HolderKind.VEHICLE && holder.kind() != HolderKind.DRIVER) {
            throw new BusinessRuleViolationException("stock-holder-invalid",
                    "Stock is issued to a vehicle or a driver, not a " + holder.kind());
        }
    }

    private static void requireIssuable(AssetType type, HolderRef holder) {
        requireHolderKind(holder);
        type.requireAllows(holder.kind());
        if (type.fuelGrade() != null && holder.kind() != HolderKind.VEHICLE) {
            throw new BusinessRuleViolationException("fuel-needs-vehicle", "Fuel is issued to a vehicle");
        }
    }

    private static BigDecimal positive(BigDecimal quantity) {
        if (quantity == null || quantity.signum() <= 0) {
            throw new BusinessRuleViolationException("quantity-invalid", "The quantity must be above zero");
        }
        return scaled(quantity);
    }

    private static BigDecimal scaled(BigDecimal quantity) {
        if (quantity.stripTrailingZeros().scale() > CostLayers.QUANTITY_SCALE) {
            throw new BusinessRuleViolationException("quantity-scale",
                    "A quantity has at most " + CostLayers.QUANTITY_SCALE + " decimal places");
        }
        return quantity.setScale(CostLayers.QUANTITY_SCALE, RoundingMode.UNNECESSARY);
    }

    private static BigDecimal cost(BigDecimal unitCost) {
        if (unitCost == null || unitCost.signum() < 0) {
            throw new BusinessRuleViolationException("unit-cost-invalid", "A cost per unit cannot be negative");
        }
        if (unitCost.stripTrailingZeros().scale() > CostLayers.COST_SCALE) {
            throw new BusinessRuleViolationException("unit-cost-invalid",
                    "A cost per unit has at most " + CostLayers.COST_SCALE + " decimal places");
        }
        return unitCost.setScale(CostLayers.COST_SCALE, RoundingMode.UNNECESSARY);
    }

    private static BigDecimal total(BigDecimal quantity, BigDecimal unitCost) {
        return quantity.multiply(unitCost).setScale(CostLayers.COST_SCALE, RoundingMode.HALF_UP);
    }

    private static LocalDate day(LocalDate date) {
        return date == null ? LocalDate.now(ZoneOffset.UTC) : date;
    }

    private static String code(String reasonCode, Set<String> allowed, String what) {
        String code = reasonCode == null || reasonCode.isBlank() ? "OTHER"
                : reasonCode.strip().toUpperCase(java.util.Locale.ROOT);
        if (!allowed.contains(code)) {
            throw new BusinessRuleViolationException("reason-code-invalid",
                    code + " is not a reason for a " + what + "; use one of " + allowed.stream().sorted().toList());
        }
        return code;
    }

    private static String requiredReason(String reason) {
        if (reason == null || reason.isBlank()) {
            throw new BusinessRuleViolationException("reason-required", "A reason is required");
        }
        return reason.strip();
    }

    private static String text(String reason) {
        return reason == null || reason.isBlank() ? null : reason.strip();
    }

    private static UUID tenant() {
        return TenantContext.requireTenantId();
    }

    private static FleetStock.Row row(UUID id, AssetType type, UUID branchId, StockMovementKind kind, BigDecimal quantity,
                                      BigDecimal unitCost, BigDecimal totalCost, String basis, LocalDate on) {
        return new FleetStock.Row(id, tenant(), type.id(), branchId, kind, quantity, unitCost, totalCost, basis, null,
                null, null, null, null, null, null, null, on);
    }

    private static FleetStock.Row transferRow(UUID id, AssetType type, UUID branchId, UUID counterpart, UUID ref,
                                              BigDecimal quantity, BigDecimal unitCost, BigDecimal totalCost,
                                              LocalDate on, String reason) {
        FleetStock.Row r = row(id, type, branchId, StockMovementKind.TRANSFER, quantity, unitCost, totalCost, "LAYERS", on);
        return new FleetStock.Row(r.id(), r.tenantId(), r.typeId(), r.branchId(), r.kind(), r.quantity(), r.unitCost(),
                r.totalCost(), r.costBasis(), null, null, counterpart, ref, null, null, null, text(reason), on);
    }
}
