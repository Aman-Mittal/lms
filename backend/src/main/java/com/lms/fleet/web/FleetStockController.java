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
package com.lms.fleet.web;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;

import com.lms.fleet.command.StockService;
import com.lms.fleet.command.domain.HolderKind;
import com.lms.fleet.command.domain.HolderRef;
import com.lms.fleet.query.FleetStockQueryService;
import com.lms.fleet.query.StockBalanceView;
import com.lms.fleet.query.StockMovementView;
import com.lms.fleet.query.VehicleIssueView;
import com.lms.shared.query.Slice;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** The fleet's consumables: stock on hand per branch, the ledger, receiving, issuing, returning, moving and writing off. */
@RestController
public class FleetStockController {

    private final StockService stock;
    private final FleetStockQueryService queries;

    public FleetStockController(StockService stock, FleetStockQueryService queries) {
        this.stock = stock;
        this.queries = queries;
    }

    @GetMapping("/api/v1/fleet/stock/balances")
    public Slice<StockBalanceView> balances(@RequestParam(required = false) UUID branchId,
                                            @RequestParam(required = false) UUID typeId,
                                            @RequestParam(required = false) String cursor,
                                            @RequestParam(required = false) Integer limit) {
        return queries.balances(branchId, typeId, cursor, limit);
    }

    @GetMapping("/api/v1/fleet/stock/movements")
    public Slice<StockMovementView> movements(@RequestParam(required = false) UUID typeId,
                                              @RequestParam(required = false) UUID branchId,
                                              @RequestParam(required = false) String holderKind,
                                              @RequestParam(required = false) UUID holderId,
                                              @RequestParam(required = false) String kind,
                                              @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                              @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
                                              @RequestParam(required = false) String cursor,
                                              @RequestParam(required = false) Integer limit) {
        return queries.movements(typeId, branchId, holderKind, holderId, kind, from, to, cursor, limit);
    }

    /** What each vehicle drew over the range, net of returns, with fuel quantity and cost. */
    @GetMapping("/api/v1/fleet/stock/vehicle-issues")
    public Slice<VehicleIssueView> issuesPerVehicle(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
            @RequestParam(required = false) UUID vehicleId, @RequestParam(required = false) UUID typeId,
            @RequestParam(required = false) String cursor, @RequestParam(required = false) Integer limit) {
        return queries.issuesPerVehicle(from, to, vehicleId, typeId, cursor, limit);
    }

    @PostMapping("/api/v1/fleet/stock/receipts")
    public ResponseEntity<StockService.Result> receive(@Valid @RequestBody ReceiptRequest request) {
        return created(stock.receive(request.typeId(), request.branchId(), request.quantity(), request.unitCost(),
                request.receiptDate(), request.reason()));
    }

    @PostMapping("/api/v1/fleet/stock/issues")
    public ResponseEntity<StockService.Result> issue(@Valid @RequestBody IssueRequest request) {
        return created(stock.issue(request.typeId(), request.branchId(),
                new HolderRef(request.holderKind(), request.holderId()), request.quantity(), request.issueDate(),
                request.storageLocation(), request.reason()));
    }

    @PostMapping("/api/v1/fleet/stock/returns")
    public ResponseEntity<StockService.Result> giveBack(@Valid @RequestBody ReturnRequest request) {
        return created(stock.giveBack(request.typeId(), request.branchId(),
                new HolderRef(request.holderKind(), request.holderId()), request.quantity(), request.unitCost(),
                request.returnDate(), request.reason()));
    }

    @PostMapping("/api/v1/fleet/stock/transfers")
    public ResponseEntity<StockService.Result> transfer(@Valid @RequestBody TransferRequest request) {
        return created(stock.transfer(request.typeId(), request.fromBranchId(), request.toBranchId(),
                request.quantity(), request.transferDate(), request.reason()));
    }

    @PostMapping("/api/v1/fleet/stock/adjustments")
    public ResponseEntity<StockService.Result> adjust(@Valid @RequestBody AdjustmentRequest request) {
        return created(stock.adjust(request.typeId(), request.branchId(), request.quantity(), request.reasonCode(),
                request.unitCost(), request.adjustDate(), request.reason()));
    }

    @PostMapping("/api/v1/fleet/stock/write-offs")
    public ResponseEntity<StockService.Result> writeOff(@Valid @RequestBody WriteOffRequest request) {
        return created(stock.writeOff(request.typeId(), request.branchId(), request.quantity(), request.reasonCode(),
                request.writeOffDate(), request.reason()));
    }

    private static ResponseEntity<StockService.Result> created(StockService.Result result) {
        return ResponseEntity.status(HttpStatus.CREATED).body(result);
    }

    public record ReceiptRequest(@NotNull UUID typeId, @NotNull UUID branchId, @NotNull BigDecimal quantity,
                                 @NotNull @PositiveOrZero BigDecimal unitCost, LocalDate receiptDate,
                                 @Size(max = 500) String reason) {
    }

    public record IssueRequest(@NotNull UUID typeId, @NotNull UUID branchId, @NotNull HolderKind holderKind,
                               @NotNull UUID holderId, @NotNull BigDecimal quantity, LocalDate issueDate,
                               @Size(max = 120) String storageLocation, @Size(max = 500) String reason) {
    }

    public record ReturnRequest(@NotNull UUID typeId, @NotNull UUID branchId, @NotNull HolderKind holderKind,
                                @NotNull UUID holderId, @NotNull BigDecimal quantity, @PositiveOrZero BigDecimal unitCost,
                                LocalDate returnDate, @Size(max = 500) String reason) {
    }

    public record TransferRequest(@NotNull UUID typeId, @NotNull UUID fromBranchId, @NotNull UUID toBranchId,
                                  @NotNull BigDecimal quantity, LocalDate transferDate, @Size(max = 500) String reason) {
    }

    public record AdjustmentRequest(@NotNull UUID typeId, @NotNull UUID branchId, @NotNull BigDecimal quantity,
                                    String reasonCode, @PositiveOrZero BigDecimal unitCost, LocalDate adjustDate,
                                    @Size(max = 500) String reason) {
    }

    public record WriteOffRequest(@NotNull UUID typeId, @NotNull UUID branchId, @NotNull BigDecimal quantity,
                                  String reasonCode, LocalDate writeOffDate, @Size(max = 500) String reason) {
    }
}
