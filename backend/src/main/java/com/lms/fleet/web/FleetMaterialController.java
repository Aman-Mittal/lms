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
import java.net.URI;
import java.util.UUID;

import com.lms.fleet.command.AssetModelService;
import com.lms.fleet.command.MaterialGroupService;
import com.lms.fleet.command.domain.ModelProfile;
import com.lms.fleet.query.AssetModelView;
import com.lms.fleet.query.FleetCatalogQueryService;
import com.lms.fleet.query.MaterialGroupView;
import com.lms.shared.query.Slice;
import com.lms.shared.web.IdResponse;
import com.lms.shared.web.IfMatch;
import com.lms.shared.web.ReasonRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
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

/** Material groups and the models of asset types. */
@RestController
public class FleetMaterialController {

    private final MaterialGroupService groups;
    private final AssetModelService models;
    private final FleetCatalogQueryService queries;

    public FleetMaterialController(MaterialGroupService groups, AssetModelService models,
                                   FleetCatalogQueryService queries) {
        this.groups = groups;
        this.models = models;
        this.queries = queries;
    }

    // ----------------------------------------------------------------- groups

    @GetMapping("/api/v1/fleet/material-groups")
    public Slice<MaterialGroupView> listGroups(@RequestParam(required = false) String status,
                                               @RequestParam(required = false) String q,
                                               @RequestParam(required = false) String cursor,
                                               @RequestParam(required = false) Integer limit) {
        return queries.groups(status, q, cursor, limit);
    }

    @GetMapping("/api/v1/fleet/material-groups/{id}")
    public ResponseEntity<MaterialGroupView> getGroup(@PathVariable UUID id) {
        MaterialGroupView view = queries.group(id);
        return ResponseEntity.ok().eTag(IfMatch.etag(view.version())).body(view);
    }

    @PostMapping("/api/v1/fleet/material-groups")
    public ResponseEntity<IdResponse> createGroup(@Valid @RequestBody CreateGroupRequest request) {
        UUID id = groups.create(request.code(), request.name());
        return ResponseEntity.created(URI.create("/api/v1/fleet/material-groups/" + id)).body(new IdResponse(id));
    }

    @PutMapping("/api/v1/fleet/material-groups/{id}")
    public ResponseEntity<Void> editGroup(@PathVariable UUID id,
                                          @RequestHeader(value = "If-Match", required = false) String ifMatch,
                                          @Valid @RequestBody EditGroupRequest request) {
        groups.edit(id, IfMatch.version(ifMatch, "the group's version"), request.name());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/api/v1/fleet/material-groups/{id}/deactivate")
    public ResponseEntity<Void> deactivateGroup(@PathVariable UUID id,
                                                @RequestHeader(value = "If-Match", required = false) String ifMatch,
                                                @Valid @RequestBody ReasonRequest request) {
        groups.deactivate(id, IfMatch.optionalVersion(ifMatch, "the group's version"), request.reason());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/api/v1/fleet/material-groups/{id}/reactivate")
    public ResponseEntity<Void> reactivateGroup(@PathVariable UUID id,
                                                @RequestHeader(value = "If-Match", required = false) String ifMatch,
                                                @Valid @RequestBody ReasonRequest request) {
        groups.reactivate(id, IfMatch.optionalVersion(ifMatch, "the group's version"), request.reason());
        return ResponseEntity.noContent().build();
    }

    // ----------------------------------------------------------------- models

    @GetMapping("/api/v1/fleet/asset-models")
    public Slice<AssetModelView> listModels(@RequestParam(required = false) UUID typeId,
                                            @RequestParam(required = false) UUID groupId,
                                            @RequestParam(required = false) String status,
                                            @RequestParam(required = false) String q,
                                            @RequestParam(required = false) String cursor,
                                            @RequestParam(required = false) Integer limit) {
        return queries.models(typeId, groupId, status, q, cursor, limit);
    }

    @GetMapping("/api/v1/fleet/asset-models/{id}")
    public ResponseEntity<AssetModelView> getModel(@PathVariable UUID id) {
        AssetModelView view = queries.model(id);
        return ResponseEntity.ok().eTag(IfMatch.etag(view.version())).body(view);
    }

    @PostMapping("/api/v1/fleet/asset-models")
    public ResponseEntity<IdResponse> createModel(@Valid @RequestBody CreateModelRequest request) {
        UUID id = models.create(request.typeId(), request.groupId(), request.code(), request.name(),
                request.attributeProfile(), request.tyreSize(), request.plyRating(), request.tubeless(),
                request.capacityAh(), request.voltage());
        return ResponseEntity.created(URI.create("/api/v1/fleet/asset-models/" + id)).body(new IdResponse(id));
    }

    /** Edits the name, group and attributes together, under the version read (If-Match, required). */
    @PutMapping("/api/v1/fleet/asset-models/{id}")
    public ResponseEntity<Void> editModel(@PathVariable UUID id,
                                          @RequestHeader(value = "If-Match", required = false) String ifMatch,
                                          @Valid @RequestBody EditModelRequest request) {
        models.edit(id, IfMatch.version(ifMatch, "the model's version"), request.groupId(), request.name(),
                request.tyreSize(), request.plyRating(), request.tubeless(), request.capacityAh(), request.voltage());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/api/v1/fleet/asset-models/{id}/deactivate")
    public ResponseEntity<Void> deactivateModel(@PathVariable UUID id,
                                                @RequestHeader(value = "If-Match", required = false) String ifMatch,
                                                @Valid @RequestBody ReasonRequest request) {
        models.deactivate(id, IfMatch.optionalVersion(ifMatch, "the model's version"), request.reason());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/api/v1/fleet/asset-models/{id}/reactivate")
    public ResponseEntity<Void> reactivateModel(@PathVariable UUID id,
                                                @RequestHeader(value = "If-Match", required = false) String ifMatch,
                                                @Valid @RequestBody ReasonRequest request) {
        models.reactivate(id, IfMatch.optionalVersion(ifMatch, "the model's version"), request.reason());
        return ResponseEntity.noContent().build();
    }

    public record CreateGroupRequest(@NotBlank @Size(max = 40) String code, @NotBlank @Size(max = 120) String name) {
    }

    public record EditGroupRequest(@NotBlank @Size(max = 120) String name) {
    }

    public record CreateModelRequest(@NotNull UUID typeId, UUID groupId, @NotBlank @Size(max = 60) String code,
                                     @NotBlank @Size(max = 120) String name, ModelProfile attributeProfile,
                                     @Size(max = 40) String tyreSize, Integer plyRating, Boolean tubeless,
                                     BigDecimal capacityAh, BigDecimal voltage) {
    }

    public record EditModelRequest(UUID groupId, @NotBlank @Size(max = 120) String name, @Size(max = 40) String tyreSize,
                                   Integer plyRating, Boolean tubeless, BigDecimal capacityAh, BigDecimal voltage) {
    }
}
