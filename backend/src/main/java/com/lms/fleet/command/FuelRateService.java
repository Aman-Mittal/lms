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
import java.time.LocalDate;
import java.util.Locale;
import java.util.UUID;

import com.lms.fleet.command.domain.FuelRateWindow;
import com.lms.fleet.command.domain.FuelRateWindow.Plan;
import com.lms.shared.audit.AuditTrail;
import com.lms.shared.config.Json;
import com.lms.shared.error.BusinessRuleViolationException;
import com.lms.shared.tenant.TenantContext;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Fuel prices per branch, storage location and grade, each for an inclusive range of dates.
 *
 * <p>A rate is never edited. Adding one that begins after the open-ended rate now in force closes that rate the
 * day before, in the same transaction; any other overlap is refused. Changes to one key run one after the other,
 * and the database's exclusion constraint holds the rule against a writer that did not come through here.
 */
@Service
public class FuelRateService {

    private final FleetCatalog catalog;
    private final FleetHolders holders;
    private final AuditTrail audit;

    FuelRateService(FleetCatalog catalog, FleetHolders holders, AuditTrail audit) {
        this.catalog = catalog;
        this.holders = holders;
        this.audit = audit;
    }

    /**
     * Adds a rate effective from a date, optionally to a date (both inclusive). Returns its id.
     *
     * @param storageLocation a tank or pump at the branch, or null for a rate that covers the whole branch
     */
    @Transactional
    @PreAuthorize("hasAuthority('FLEET_FUEL_RATE_MANAGE') and @abac.permitsIn('FLEET_STOCK_MOVE', #orgUnitId)")
    public UUID create(UUID orgUnitId, String storageLocation, String fuelGrade, BigDecimal pricePerUnit,
                       LocalDate effectiveFrom, LocalDate effectiveTo, String note) {
        holders.requireUnit(orgUnitId);
        if (fuelGrade == null || fuelGrade.isBlank()) {
            throw new BusinessRuleViolationException("fuel-grade-required", "A fuel rate needs a fuel grade");
        }
        if (pricePerUnit == null || pricePerUnit.signum() <= 0 || pricePerUnit.stripTrailingZeros().scale() > 4) {
            throw new BusinessRuleViolationException("fuel-price-invalid",
                    "The price per unit must be above zero, to at most four decimal places");
        }
        String grade = fuelGrade.strip().toUpperCase(Locale.ROOT);
        String location = storageLocation == null ? "" : storageLocation.strip();
        FuelRateWindow window = new FuelRateWindow(effectiveFrom, effectiveTo);
        UUID tenant = TenantContext.requireTenantId();
        catalog.lockRateKey(tenant, orgUnitId, location, grade);
        Plan plan = FuelRateWindow.plan(catalog.ratesOverlapping(orgUnitId, location, grade, window), window);
        if (plan.closesAnother()) {
            catalog.closeRate(plan.closeId(), plan.closeOn());
        }
        UUID id = UUID.randomUUID();
        catalog.insertRate(id, tenant, orgUnitId, location, grade, pricePerUnit, window,
                note == null || note.isBlank() ? null : note.strip(), FleetAssets.actor());
        audit.recordAtomically("FLEET_FUEL_RATE_ADDED", "FLEET_FUEL_RATE", id, null,
                Json.object("orgUnitId", orgUnitId.toString(), "storageLocation", location, "fuelGrade", grade,
                        "pricePerUnit", pricePerUnit.toPlainString(), "effectiveFrom", effectiveFrom.toString(),
                        "effectiveTo", effectiveTo == null ? null : effectiveTo.toString(),
                        "closedRate", plan.closesAnother() ? plan.closeId().toString() : null));
        return id;
    }
}
