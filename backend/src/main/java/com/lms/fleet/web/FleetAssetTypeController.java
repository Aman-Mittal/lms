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
import java.util.Set;
import java.util.UUID;

import com.lms.fleet.command.AssetTypeService;
import com.lms.fleet.command.domain.AssetCategory;
import com.lms.fleet.command.domain.CostingMethod;
import com.lms.fleet.command.domain.HolderKind;
import com.lms.fleet.query.AssetTypeView;
import com.lms.fleet.query.FleetAssetQueryService;
import com.lms.shared.query.Slice;
import com.lms.shared.web.IdResponse;
import com.lms.shared.web.IfMatch;
import com.lms.shared.web.ReasonRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** The kinds of fleet asset a tenant keeps. */
@RestController
public class FleetAssetTypeController {

    private final AssetTypeService types;
    private final FleetAssetQueryService queries;

    public FleetAssetTypeController(AssetTypeService types, FleetAssetQueryService queries) {
        this.types = types;
        this.queries = queries;
    }

    @GetMapping("/api/v1/fleet/asset-types")
    public Slice<AssetTypeView> list(@RequestParam(required = false) String category,
                                     @RequestParam(required = false) String status,
                                     @RequestParam(required = false) String q,
                                     @RequestParam(required = false) String cursor,
                                     @RequestParam(required = false) Integer limit) {
        return queries.types(category, status, q, cursor, limit);
    }

    @GetMapping("/api/v1/fleet/asset-types/{id}")
    public ResponseEntity<AssetTypeView> get(@PathVariable UUID id) {
        AssetTypeView view = queries.type(id);
        return ResponseEntity.ok().eTag(IfMatch.etag(view.version())).body(view);
    }

    @PostMapping("/api/v1/fleet/asset-types")
    public ResponseEntity<IdResponse> create(@Valid @RequestBody CreateAssetTypeRequest request) {
        UUID id = types.create(request.code(), request.name(), request.category(), request.uom(),
                request.allowedHolderKinds(), Boolean.TRUE.equals(request.odometerTracked()), request.costingMethod(),
                request.fuelGrade());
        return ResponseEntity.created(URI.create("/api/v1/fleet/asset-types/" + id)).body(new IdResponse(id));
    }

    /** Edits under the version read, sent as If-Match (required). The unit freezes once the type has items. */
    @PutMapping("/api/v1/fleet/asset-types/{id}")
    public ResponseEntity<Void> edit(@PathVariable UUID id,
                                     @RequestHeader(value = "If-Match", required = false) String ifMatch,
                                     @Valid @RequestBody EditAssetTypeRequest request) {
        types.edit(id, IfMatch.version(ifMatch, "the asset type's version"), request.name(), request.uom(),
                request.allowedHolderKinds(), Boolean.TRUE.equals(request.odometerTracked()), request.costingMethod(),
                request.fuelGrade());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/api/v1/fleet/asset-types/{id}/deactivate")
    public ResponseEntity<Void> deactivate(@PathVariable UUID id,
                                           @RequestHeader(value = "If-Match", required = false) String ifMatch,
                                           @Valid @RequestBody ReasonRequest request) {
        types.deactivate(id, IfMatch.optionalVersion(ifMatch, "the asset type's version"), request.reason());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/api/v1/fleet/asset-types/{id}/reactivate")
    public ResponseEntity<Void> reactivate(@PathVariable UUID id,
                                           @RequestHeader(value = "If-Match", required = false) String ifMatch,
                                           @Valid @RequestBody ReasonRequest request) {
        types.reactivate(id, IfMatch.optionalVersion(ifMatch, "the asset type's version"), request.reason());
        return ResponseEntity.noContent().build();
    }

    public record CreateAssetTypeRequest(@NotBlank String code, @NotBlank String name, @NotNull AssetCategory category,
                                         String uom, @NotEmpty Set<HolderKind> allowedHolderKinds,
                                         Boolean odometerTracked, CostingMethod costingMethod, String fuelGrade) {
    }

    public record EditAssetTypeRequest(@NotBlank String name, @NotBlank String uom,
                                       @NotEmpty Set<HolderKind> allowedHolderKinds, Boolean odometerTracked,
                                       CostingMethod costingMethod, String fuelGrade) {
    }
}
