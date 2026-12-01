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

import java.math.BigDecimal;
import java.util.EnumSet;
import java.util.UUID;
import java.util.function.Supplier;

import com.lms.fleet.command.AssetItemService;
import com.lms.fleet.command.AssetMovementService;
import com.lms.fleet.command.AssetTypeService;
import com.lms.fleet.command.domain.AssetCategory;
import com.lms.fleet.command.domain.AssetStatus;
import com.lms.fleet.command.domain.HolderKind;
import com.lms.fleet.command.domain.HolderRef;
import com.lms.fleet.query.AssetItemView;
import com.lms.fleet.query.FleetAssetQueryService;
import com.lms.masterdata.command.FleetCommandService;
import com.lms.shared.error.BusinessRuleViolationException;
import com.lms.shared.tenant.TenantContext;
import io.cucumber.java.en.Given;
import io.cucumber.java.en.Then;
import io.cucumber.java.en.When;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Step definitions for {@code fleet_assets.feature}. Every expression says "fleet asset" or
 * "fleet desk": step text is global across all step classes.
 */
public class FleetAssetSteps {

    @Autowired
    private ScenarioWorld world;
    @Autowired
    private AssetTypeService types;
    @Autowired
    private AssetItemService items;
    @Autowired
    private AssetMovementService movements;
    @Autowired
    private FleetAssetQueryService queries;
    @Autowired
    private FleetCommandService fleet;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private PlatformTransactionManager transactionManager;

    private RuntimeException failure;
    private RuntimeException databaseFailure;

    // ------------------------------------------------------------------ given

    @Given("a fleet asset type {string} for tyres, held by vehicles or branches, tracking the odometer")
    public void tyreType(String code) {
        world.putRef("fleet-type:" + code, types.create(code, code + " type", AssetCategory.NUMBERED, "EA",
                EnumSet.of(HolderKind.VEHICLE, HolderKind.BRANCH), true));
    }

    @Given("a fleet asset type {string} held by vehicles or branches")
    public void batteryType(String code) {
        world.putRef("fleet-type:" + code, types.create(code, code + " type", AssetCategory.NUMBERED, "EA",
                EnumSet.of(HolderKind.VEHICLE, HolderKind.BRANCH), false));
    }

    @Given("a fleet asset type {string} held by branches only")
    public void branchOnlyType(String code) {
        world.putRef("fleet-type:" + code, types.create(code, code + " type", AssetCategory.NUMBERED, "EA",
                EnumSet.of(HolderKind.BRANCH), false));
    }

    @Given("a fleet vehicle {string}")
    public void aVehicle(String registration) {
        world.putRef("fleet-vehicle:" + registration, fleet.registerVehicle(world.orgUnitId(), null,
                world.uniqueCode(registration), "TRUCK", "RIGID", "2-AXLE", BigDecimal.valueOf(26000),
                BigDecimal.valueOf(6000), BigDecimal.valueOf(60), false, false));
    }

    @Given("fleet asset {string} of type {string} is in stock")
    public void anAsset(String number, String type) {
        world.putRef("fleet-asset:" + number, items.create(world.ref("fleet-type:" + type), world.orgUnitId(),
                number, null, null, null, null));
    }

    // ------------------------------------------------------------------- when

    @When("fleet asset {string} is added to type {string}")
    public void addAsset(String number, String type) {
        attempt(() -> items.create(world.ref("fleet-type:" + type), world.orgUnitId(), number, null, null, null, null));
    }

    @Given("fleet asset {string} is assigned to vehicle {string} at odometer {long}")
    @When("fleet asset {string} is assigned to vehicle {string} at odometer {long}")
    public void assign(String number, String vehicle, long odometer) {
        attempt(() -> movements.assign(asset(number), null,
                new HolderRef(HolderKind.VEHICLE, world.ref("fleet-vehicle:" + vehicle)), odometer, null));
    }

    @When("fleet asset {string} is transferred to vehicle {string} leaving at {long} and fitted at {long}")
    public void transfer(String number, String vehicle, long leaving, long fitted) {
        attempt(() -> movements.transfer(asset(number), null,
                new HolderRef(HolderKind.VEHICLE, world.ref("fleet-vehicle:" + vehicle)), leaving, fitted, null));
    }

    @When("fleet asset {string} is returned at odometer {long}")
    public void giveBack(String number, long odometer) {
        attempt(() -> movements.giveBack(asset(number), null, odometer, null));
    }

    @When("fleet asset {string} is marked {string} because {string}")
    public void mark(String number, String status, String reason) {
        attempt(() -> movements.changeStatus(asset(number), null, AssetStatus.valueOf(status), reason, null));
    }

    @When("a container {string} is quick added")
    public void container(String number) {
        attempt(() -> items.quickAddContainer(world.orgUnitId(), number, null, null, null));
    }

    @When("someone changes a ledger row of fleet asset {string} directly")
    public void editLedger(String number) {
        rawSql(() -> jdbc.sql("UPDATE fleet_asset_movement SET reason = 'edited' WHERE item_id = :id")
                .param("id", asset(number)).update());
    }

    @When("someone deletes a ledger row of fleet asset {string} directly")
    public void deleteLedger(String number) {
        rawSql(() -> jdbc.sql("DELETE FROM fleet_asset_movement WHERE item_id = :id")
                .param("id", asset(number)).update());
    }

    @When("someone sets the status of fleet asset {string} directly")
    public void setStatus(String number) {
        rawSql(() -> jdbc.sql("UPDATE fleet_asset_item SET status = 'SOLD' WHERE id = :id")
                .param("id", asset(number)).update());
    }

    @When("someone deletes fleet asset {string} directly")
    public void deleteAsset(String number) {
        rawSql(() -> jdbc.sql("DELETE FROM fleet_asset_item WHERE id = :id").param("id", asset(number)).update());
    }

    // ------------------------------------------------------------------- then

    @Then("the fleet desk accepts it")
    public void accepted() {
        assertThat(failure).as("the fleet desk refused: %s", failure == null ? "" : failure.getMessage()).isNull();
    }

    @Then("the fleet desk refuses it with code {string}")
    public void refused(String code) {
        assertThat(failure).as("the fleet desk should have refused").isInstanceOf(BusinessRuleViolationException.class);
        assertThat(((BusinessRuleViolationException) failure).code()).isEqualTo(code);
    }

    @Then("fleet asset {string} is {string} and held by vehicle {string}")
    public void heldByVehicle(String number, String status, String vehicle) {
        AssetItemView view = view(number);
        assertThat(view.status()).isEqualTo(status);
        assertThat(view.holderKind()).isEqualTo("VEHICLE");
        assertThat(view.holderId()).isEqualTo(world.ref("fleet-vehicle:" + vehicle));
    }

    @Then("fleet asset {string} is {string} and held by nobody")
    public void heldByNobody(String number, String status) {
        AssetItemView view = view(number);
        assertThat(view.status()).isEqualTo(status);
        assertThat(view.holderKind()).isNull();
        assertThat(view.holderId()).isNull();
    }

    @Then("fleet asset {string} has run {long} km")
    public void km(String number, long km) {
        assertThat(view(number).totalKm()).isEqualTo(km);
    }

    @Then("fleet asset {string} has {int} ledger rows")
    public void ledgerRows(String number, int rows) {
        assertThat(inTransaction(() -> queries.history(asset(number), null, 200).items())).hasSize(rows);
    }

    @Then("the fleet database refuses it mentioning {string}")
    public void databaseRefused(String fragment) {
        assertThat(databaseFailure).as("the database should have refused").isNotNull();
        assertThat(NestedExceptionUtils.getMostSpecificCause(databaseFailure).getMessage()).contains(fragment);
    }

    // ---------------------------------------------------------------- helpers

    private UUID asset(String number) {
        return world.ref("fleet-asset:" + number);
    }

    private AssetItemView view(String number) {
        return inTransaction(() -> queries.item(asset(number)));
    }

    private void attempt(Runnable action) {
        failure = null;
        try {
            action.run();
        } catch (RuntimeException e) {
            failure = e;
        }
    }

    private void rawSql(Supplier<Integer> statement) {
        databaseFailure = null;
        try {
            inTransaction(statement);
        } catch (RuntimeException e) {
            databaseFailure = e;
        }
    }

    private <T> T inTransaction(Supplier<T> action) {
        TenantContext.requireTenantId();
        return new TransactionTemplate(transactionManager).execute(status -> action.get());
    }
}
