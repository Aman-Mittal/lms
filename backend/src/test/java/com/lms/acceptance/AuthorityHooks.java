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
package com.lms.acceptance;

import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

import com.lms.masterdata.command.FleetCommandService;
import com.lms.masterdata.command.domain.BusinessPartner;
import io.cucumber.java.After;
import io.cucumber.java.Before;
import io.cucumber.java.en.Given;
import io.cucumber.java.en.Then;
import io.cucumber.java.en.When;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;

/**
 * Gives every scenario an authenticated principal.
 *
 * <p>The command services are guarded by {@code @PreAuthorize}, so without this
 * the suite would fail everywhere with an access-denied error that says nothing
 * about the rule under test. Scenarios about <em>business</em> rules should not
 * have to restate who is signed in, in the same way they do not restate that a
 * database is running.
 *
 * <p>The default principal holds every permission, which is exactly why
 * {@code identity.feature} also contains scenarios that take one away. A
 * blanket grant with nothing testing the other side would make the
 * authorisation annotations look enforced while proving nothing.
 */
public class AuthorityHooks {

    @Autowired
    private ScenarioWorld world;
    @Autowired
    private FleetCommandService fleet;

    private RuntimeException failure;

    /**
     * The permission vocabulary seeded by V2.
     *
     * <p>Listed rather than read from the database on purpose: if somebody adds
     * a permission to the migration and a {@code @PreAuthorize} that uses it,
     * this list not having it is how they find out, rather than the suite
     * silently granting whatever exists.
     */
    static final List<String> ALL_PERMISSIONS = List.of(
            "PARTNER_CREATE", "PARTNER_READ", "PARTNER_UPDATE",
            "ACCESS_POLICY_MANAGE",
            "VEHICLE_CREATE", "VEHICLE_READ", "VEHICLE_UPDATE",
            "DRIVER_CREATE", "DRIVER_READ", "DRIVER_UPDATE",
            "TERMINAL_CREATE", "TERMINAL_READ", "TERMINAL_UPDATE", "TERMINAL_DELETE",
            "WAREHOUSE_READ", "WAREHOUSE_SETUP", "WAREHOUSE_OPERATE", "INVENTORY_ADJUST",
            "FLEET_ASSET_READ", "FLEET_ASSET_MANAGE", "FLEET_FUEL_RATE_MANAGE",
            "ORDER_CREATE", "ORDER_READ", "ORDER_UPDATE", "ORDER_FORCE_CLOSE",
            "LOAD_CREATE", "LOAD_READ", "LOAD_ALLOCATE",
            "TRIP_READ", "TRIP_EXECUTE",
            "MILKRUN_READ", "MILKRUN_PLAN", "MILKRUN_EXECUTE",
            "TELEMATICS_INGEST",
            "MULTIMODAL_READ", "MULTIMODAL_PLAN", "MULTIMODAL_TRACK",
            "TARIFF_MANAGE", "ROUTING_GUIDE_MANAGE",
            "INVOICE_READ", "INVOICE_APPROVE",
            "CLIENT_CONTRACT_MANAGE", "CLIENT_CONTRACT_APPROVE", "CLIENT_BILLING_RUN", "CLIENT_BILLING_READ",
            "CLIENT_MARGIN_READ",
            "CLIENT_CREDIT_NOTE_ISSUE",
            "CREDIT_LIMIT_REQUEST", "CREDIT_LIMIT_APPROVE", "CREDIT_OVERRIDE",
            "NUMBER_SERIES_MANAGE", "SETTINGS_READ", "SETTINGS_MANAGE", "ORG_UNIT_MANAGE",
            "EXCEPTION_READ", "EXCEPTION_RAISE", "EXCEPTION_MANAGE", "EXCEPTION_CLOSE",
            "AUDIT_READ",
            "POD_RECORD", "POD_READ", "SETTLEMENT_HOLD_RELEASE",
            "APPROVAL_READ", "APPROVAL_POLICY_MANAGE", "ORDER_APPROVE", "POD_REVERSE", "POD_REVERSAL_APPROVE",
            "GATE_REGISTER", "GATE_PASS_MANAGE",
            "CHARGE_CATALOGUE_MANAGE", "MANUAL_CHARGE_RECORD", "MANUAL_CHARGE_APPROVE", "PAYABLES_MANAGE",
            "ADVANCE_REQUEST", "ADVANCE_APPROVE", "POD_PAPER_KEY", "EWAY_BILL_MANAGE");

    /**
     * Runs before the tenant-scope hooks, because a step that issues a command
     * needs both and the ordering between them does not matter -- but leaving
     * either unset produces a failure that points at the wrong thing.
     */
    @Before(order = 0)
    public void authenticateWithEveryPermission() {
        authenticateWith(ALL_PERMISSIONS);
    }

    @After(order = 0)
    public void clearAuthentication() {
        // The context is thread-bound and the suite reuses threads. Left behind,
        // it would grant the next scenario permissions it never asked for --
        // which would make a scenario that tests a denial pass or fail
        // depending on what ran before it.
        SecurityContextHolder.clearContext();
    }

    @Given("the signed-in user lacks {string}")
    public void userLacks(String permission) {
        authenticateWith(ALL_PERMISSIONS.stream()
                .filter(held -> !held.equals(permission))
                .toList());
    }

    @Given("the signed-in user holds only {string}")
    public void userHoldsOnly(String permissions) {
        authenticateWith(Arrays.stream(permissions.split(","))
                .map(String::trim)
                .filter(code -> !code.isEmpty())
                .toList());
    }

    /**
     * A command chosen because it is the simplest one that is guarded.
     *
     * <p>Registering a partner touches one table and has no prerequisites, so a
     * failure here can only be about authorisation -- which is what these two
     * scenarios are for.
     */
    @When("a partner {string} is registered")
    public void registerPartner(String code) {
        failure = null;
        try {
            world.putRef(code, fleet.registerPartner(world.orgUnitId(), world.uniqueCode(code),
                    code + " Ltd", BusinessPartner.PartnerType.CUSTOMER, "TAX-" + code));
        } catch (AccessDeniedException e) {
            failure = e;
        }
    }

    @Then("the command is refused as unauthorised")
    public void refusedAsUnauthorised() {
        org.assertj.core.api.Assertions.assertThat(failure)
                .as("the command should have been refused for lack of permission")
                .isInstanceOf(AccessDeniedException.class);
    }

    @Then("the command succeeds")
    public void commandSucceeds() {
        org.assertj.core.api.Assertions.assertThat(failure)
                .as("the command should have been permitted but failed with: %s",
                        failure == null ? "" : failure.getMessage())
                .isNull();
    }

    private static void authenticateWith(List<String> permissions) {
        Set<SimpleGrantedAuthority> authorities = permissions.stream()
                .map(SimpleGrantedAuthority::new)
                .collect(Collectors.toSet());

        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken("acceptance-user", "n/a", authorities));
    }
}
