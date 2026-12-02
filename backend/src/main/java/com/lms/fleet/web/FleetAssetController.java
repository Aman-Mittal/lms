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

import java.net.URI;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import com.lms.fleet.command.AssetBulkService;
import com.lms.fleet.command.AssetItemService;
import com.lms.fleet.command.AssetMovementService;
import com.lms.fleet.command.domain.AssetStatus;
import com.lms.fleet.command.domain.HolderKind;
import com.lms.fleet.command.domain.HolderRef;
import com.lms.fleet.query.AssetItemView;
import com.lms.fleet.query.AssetMovementView;
import com.lms.fleet.query.FleetAssetQueryService;
import com.lms.shared.query.Slice;
import com.lms.shared.web.IdResponse;
import com.lms.shared.web.IfMatch;
import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Numbered fleet assets: the register, adding, assigning, transferring, returning, status and history. */
@RestController
public class FleetAssetController {

    private final AssetItemService items;
    private final AssetMovementService movements;
    private final AssetBulkService bulk;
    private final FleetAssetQueryService queries;

    public FleetAssetController(AssetItemService items, AssetMovementService movements, AssetBulkService bulk,
                                FleetAssetQueryService queries) {
        this.items = items;
        this.movements = movements;
        this.bulk = bulk;
        this.queries = queries;
    }

    @GetMapping("/api/v1/fleet/assets")
    public Slice<AssetItemView> list(@RequestParam(required = false) UUID typeId,
                                     @RequestParam(required = false) String status,
                                     @RequestParam(required = false) String holderKind,
                                     @RequestParam(required = false) UUID holderId,
                                     @RequestParam(required = false) String q,
                                     @RequestParam(required = false) String cursor,
                                     @RequestParam(required = false) Integer limit) {
        return queries.items(typeId, status, holderKind, holderId, q, cursor, limit);
    }

    @GetMapping("/api/v1/fleet/assets/{id}")
    public ResponseEntity<AssetItemView> get(@PathVariable UUID id) {
        AssetItemView view = queries.item(id);
        return ResponseEntity.ok().eTag(IfMatch.etag(view.version())).body(view);
    }

    @GetMapping("/api/v1/fleet/assets/{id}/movements")
    public Slice<AssetMovementView> history(@PathVariable UUID id, @RequestParam(required = false) String cursor,
                                            @RequestParam(required = false) Integer limit) {
        return queries.history(id, cursor, limit);
    }

    @PostMapping("/api/v1/fleet/assets")
    public ResponseEntity<IdResponse> create(@Valid @RequestBody CreateAssetRequest request) {
        UUID id = items.create(request.typeId(), request.orgUnitId(), request.assetNo(), request.serialNo(),
                request.make(), request.model(), request.purchaseDate(), request.modelId());
        return ResponseEntity.created(URI.create("/api/v1/fleet/assets/" + id)).body(new IdResponse(id));
    }

    @PostMapping("/api/v1/fleet/containers")
    public ResponseEntity<IdResponse> addContainer(@Valid @RequestBody QuickAddContainerRequest request) {
        UUID id = items.quickAddContainer(request.orgUnitId(), request.containerNo(), request.make(),
                request.model(), request.purchaseDate());
        return ResponseEntity.created(URI.create("/api/v1/fleet/assets/" + id)).body(new IdResponse(id));
    }

    @PostMapping("/api/v1/fleet/wagons")
    public ResponseEntity<IdResponse> addWagon(@Valid @RequestBody QuickAddWagonRequest request) {
        UUID id = items.quickAddWagon(request.orgUnitId(), request.wagonNo(), request.make(), request.model(),
                request.purchaseDate());
        return ResponseEntity.created(URI.create("/api/v1/fleet/assets/" + id)).body(new IdResponse(id));
    }

    /** Edits serial, make, model and purchase date together, under the version read (If-Match, required). */
    @PutMapping("/api/v1/fleet/assets/{id}")
    public ResponseEntity<Void> edit(@PathVariable UUID id,
                                     @RequestHeader(value = "If-Match", required = false) String ifMatch,
                                     @Valid @RequestBody EditAssetRequest request) {
        items.edit(id, IfMatch.version(ifMatch, "the asset's version"), request.serialNo(), request.make(),
                request.model(), request.purchaseDate(), request.modelId());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/api/v1/fleet/assets/{id}/assignments")
    public ResponseEntity<Void> assign(@PathVariable UUID id,
                                       @RequestHeader(value = "If-Match", required = false) String ifMatch,
                                       @Valid @RequestBody AssignRequest request) {
        movements.assign(id, IfMatch.optionalVersion(ifMatch, "the asset's version"),
                new HolderRef(request.holderKind(), request.holderId()), request.odometerKm(), request.reason());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/api/v1/fleet/assets/{id}/transfers")
    public ResponseEntity<Void> transfer(@PathVariable UUID id,
                                         @RequestHeader(value = "If-Match", required = false) String ifMatch,
                                         @Valid @RequestBody TransferRequest request) {
        movements.transfer(id, IfMatch.optionalVersion(ifMatch, "the asset's version"),
                new HolderRef(request.holderKind(), request.holderId()), request.removalOdometerKm(),
                request.fitOdometerKm(), request.reason());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/api/v1/fleet/assets/{id}/returns")
    public ResponseEntity<Void> giveBack(@PathVariable UUID id,
                                         @RequestHeader(value = "If-Match", required = false) String ifMatch,
                                         @RequestBody(required = false) @Valid ReturnRequest request) {
        movements.giveBack(id, IfMatch.optionalVersion(ifMatch, "the asset's version"),
                request == null ? null : request.odometerKm(), request == null ? null : request.reason());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/api/v1/fleet/assets/{id}/status")
    public ResponseEntity<Void> changeStatus(@PathVariable UUID id,
                                             @RequestHeader(value = "If-Match", required = false) String ifMatch,
                                             @Valid @RequestBody StatusRequest request) {
        movements.changeStatus(id, IfMatch.optionalVersion(ifMatch, "the asset's version"), request.status(),
                request.reason(), request.odometerKm());
        return ResponseEntity.noContent().build();
    }

    /** Assigns each named item on its own; one refused row does not fail the others. */
    @PostMapping("/api/v1/fleet/assets/assignments")
    public BulkResult assignAll(@Valid @RequestBody BulkAssignRequest request) {
        return new BulkResult(bulk.assignAll(request.items().stream()
                .map(i -> new AssetBulkService.AssignItem(i.assetId(), new HolderRef(i.holderKind(), i.holderId()),
                        i.odometerKm()))
                .toList(), request.reason()));
    }

    public record CreateAssetRequest(@NotNull UUID typeId, @NotNull UUID orgUnitId, @NotBlank String assetNo,
                                     String serialNo, String make, String model, LocalDate purchaseDate, UUID modelId) {
    }

    public record QuickAddContainerRequest(@NotNull UUID orgUnitId, @NotBlank String containerNo, String make,
                                           String model, LocalDate purchaseDate) {
    }

    public record QuickAddWagonRequest(@NotNull UUID orgUnitId, @NotBlank String wagonNo, String make, String model,
                                       LocalDate purchaseDate) {
    }

    public record EditAssetRequest(String serialNo, String make, String model, LocalDate purchaseDate, UUID modelId) {
    }

    public record AssignRequest(@NotNull HolderKind holderKind, @NotNull UUID holderId,
                                @PositiveOrZero Long odometerKm, @Size(max = 500) String reason) {
    }

    public record TransferRequest(@NotNull HolderKind holderKind, @NotNull UUID holderId,
                                  @PositiveOrZero Long removalOdometerKm, @PositiveOrZero Long fitOdometerKm,
                                  @Size(max = 500) String reason) {
    }

    public record ReturnRequest(@PositiveOrZero Long odometerKm, @Size(max = 500) String reason) {
    }

    public record StatusRequest(@NotNull AssetStatus status, @NotBlank @Size(max = 500) String reason,
                                @PositiveOrZero Long odometerKm) {
    }

    public record BulkAssignItem(@NotNull UUID assetId, @NotNull HolderKind holderKind, @NotNull UUID holderId,
                                 @PositiveOrZero Long odometerKm) {
    }

    public record BulkAssignRequest(
            @NotEmpty @Size(max = AssetBulkService.MAX_ITEMS) List<@NotNull @Valid BulkAssignItem> items,
            @Size(max = 500) String reason) {

        @AssertTrue(message = "must not name an asset more than once")
        public boolean isEachAssetNamedOnce() {
            return items == null || items.stream().filter(java.util.Objects::nonNull)
                    .map(BulkAssignItem::assetId).distinct().count() == items.size();
        }
    }

    /** Every item's outcome, in the order asked. */
    public record BulkResult(List<AssetBulkService.ItemResult> items) {
    }
}
