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
import java.time.LocalDate;
import java.util.UUID;

import com.lms.fleet.command.FuelRateService;
import com.lms.fleet.query.FleetCatalogQueryService;
import com.lms.fleet.query.FuelRateView;
import com.lms.shared.query.Slice;
import com.lms.shared.web.IdResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Fuel prices per branch, storage location and grade, effective over inclusive date ranges. */
@RestController
public class FleetFuelRateController {

    private final FuelRateService rates;
    private final FleetCatalogQueryService queries;

    public FleetFuelRateController(FuelRateService rates, FleetCatalogQueryService queries) {
        this.rates = rates;
        this.queries = queries;
    }

    @GetMapping("/api/v1/fleet/fuel-rates")
    public Slice<FuelRateView> list(@RequestParam(required = false) UUID orgUnitId,
                                    @RequestParam(required = false) String fuelGrade,
                                    @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate on,
                                    @RequestParam(required = false) String cursor,
                                    @RequestParam(required = false) Integer limit) {
        return queries.rates(orgUnitId, fuelGrade, on, cursor, limit);
    }

    /** The rate that holds on a day (today when omitted); 404 when none does. */
    @GetMapping("/api/v1/fleet/fuel-rates/applicable")
    public FuelRateView applicable(@RequestParam UUID orgUnitId, @RequestParam String fuelGrade,
                                   @RequestParam(required = false) String storageLocation,
                                   @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate on) {
        return queries.applicableRate(orgUnitId, fuelGrade, storageLocation, on);
    }

    /**
     * Adds a rate. When a rate of the same key is open-ended and began earlier, it is closed the day before this one begins,
     * in the same transaction; any other overlap is refused with 409 {@code fuel-rate-overlap}.
     */
    @PostMapping("/api/v1/fleet/fuel-rates")
    public ResponseEntity<IdResponse> create(@Valid @RequestBody CreateFuelRateRequest request) {
        UUID id = rates.create(request.orgUnitId(), request.storageLocation(), request.fuelGrade(),
                request.pricePerUnit(), request.effectiveFrom(), request.effectiveTo(), request.note());
        return ResponseEntity.created(URI.create("/api/v1/fleet/fuel-rates/" + id)).body(new IdResponse(id));
    }

    public record CreateFuelRateRequest(@NotNull UUID orgUnitId, @Size(max = 120) String storageLocation,
                                        @NotBlank @Size(max = 40) String fuelGrade, @NotNull @Positive BigDecimal pricePerUnit,
                                        @NotNull LocalDate effectiveFrom, LocalDate effectiveTo,
                                        @Size(max = 500) String note) {
    }
}
