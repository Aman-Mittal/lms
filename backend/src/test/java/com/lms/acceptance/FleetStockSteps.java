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
import java.time.LocalDate;
import java.util.EnumSet;
import java.util.UUID;
import java.util.function.Supplier;

import com.lms.fleet.command.AssetModelService;
import com.lms.fleet.command.AssetTypeService;
import com.lms.fleet.command.FuelRateService;
import com.lms.fleet.command.StockService;
import com.lms.fleet.command.domain.AssetCategory;
import com.lms.fleet.command.domain.CostingMethod;
import com.lms.fleet.command.domain.HolderKind;
import com.lms.fleet.command.domain.HolderRef;
import com.lms.fleet.command.domain.ModelProfile;
import com.lms.fleet.query.FleetCatalogQueryService;
import com.lms.fleet.query.FleetStockQueryService;
import com.lms.fleet.query.FuelRateView;
import com.lms.shared.error.BusinessRuleViolationException;
import com.lms.shared.error.ResourceNotFoundException;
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
 * Step definitions for {@code fleet_stock.feature}. Every expression says "fleet stock", "fleet fuel rate" or
 * "fleet stock desk": step text is global across all step classes.
 */
public class FleetStockSteps {

    @Autowired
    private ScenarioWorld world;
    @Autowired
    private AssetTypeService types;
    @Autowired
    private StockService stock;
    @Autowired
    private FuelRateService rates;
    @Autowired
    private AssetModelService models;
    @Autowired
    private FleetStockQueryService stockQueries;
    @Autowired
    private FleetCatalogQueryService catalogQueries;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private PlatformTransactionManager transactionManager;

    private RuntimeException failure;
    private RuntimeException databaseFailure;
    private BigDecimal lastIssueCost;

    // ------------------------------------------------------------------ given

    @Given("a fleet stock type {string} counted in litres and valued {string}")
    public void stockType(String code, String method) {
        world.putRef("fleet-type:" + code, types.create(code, code + " stock", AssetCategory.STOCKED_CONSUMABLE, "L",
                EnumSet.of(HolderKind.VEHICLE, HolderKind.DRIVER), false, CostingMethod.valueOf(method), null));
    }

    @Given("a fleet stock fuel type {string} of grade {string}")
    public void fuelType(String code, String grade) {
        world.putRef("fleet-type:" + code, types.create(code, code + " fuel", AssetCategory.STOCKED_CONSUMABLE, "L",
                EnumSet.of(HolderKind.VEHICLE), false, CostingMethod.FIFO, grade));
    }

    @Given("fleet stock of {string} receives {string} at {string} per unit on {string}")
    public void receives(String type, String quantity, String cost, String date) {
        stock.receive(world.ref("fleet-type:" + type), world.orgUnitId(), new BigDecimal(quantity), new BigDecimal(cost),
                LocalDate.parse(date), "opening lot");
    }

    @Given("a fleet fuel rate of {string} for grade {string} is added from {string}")
    public void rateFrom(String price, String grade, String from) {
        rates.create(world.orgUnitId(), null, grade, new BigDecimal(price), LocalDate.parse(from), null, null);
    }

    @Given("a fleet fuel rate of {string} for grade {string} is added from {string} to {string}")
    public void rateRange(String price, String grade, String from, String to) {
        attempt(() -> rates.create(world.orgUnitId(), null, grade, new BigDecimal(price), LocalDate.parse(from),
                LocalDate.parse(to), null));
    }

    @Given("a fleet stock model {string} of type {string}")
    public void model(String code, String type) {
        world.putRef("fleet-model:" + code, models.create(world.ref("fleet-type:" + type), null, code, code + " model",
                ModelProfile.NONE, null, null, null, null, null));
    }

    // ------------------------------------------------------------------- when

    @When("fleet stock of {string} issues {string} to vehicle {string} on {string}")
    public void issues(String type, String quantity, String vehicle, String date) {
        lastIssueCost = null;
        attempt(() -> lastIssueCost = stock.issue(world.ref("fleet-type:" + type), world.orgUnitId(),
                new HolderRef(HolderKind.VEHICLE, world.ref("fleet-vehicle:" + vehicle)), new BigDecimal(quantity),
                LocalDate.parse(date), null, null).totalCost());
    }

    @When("fleet stock of {string} moves {string} from the head office to the north depot")
    public void movesNorth(String type, String quantity) {
        attempt(() -> stock.transfer(world.ref("fleet-type:" + type), world.orgUnitId(), north(), new BigDecimal(quantity),
                LocalDate.parse("2026-03-02"), null));
    }

    @When("fleet stock of {string} moves {string} from the north depot to the head office")
    public void movesHome(String type, String quantity) {
        attempt(() -> stock.transfer(world.ref("fleet-type:" + type), north(), world.orgUnitId(), new BigDecimal(quantity),
                LocalDate.parse("2026-03-02"), null));
    }

    @When("fleet stock of {string} has {string} written off as {string} because {string}")
    public void writtenOff(String type, String quantity, String code, String reason) {
        attempt(() -> stock.writeOff(world.ref("fleet-type:" + type), world.orgUnitId(), new BigDecimal(quantity), code,
                LocalDate.parse("2026-03-03"), reason));
    }

    @When("someone changes a fleet stock movement directly")
    public void editLedger() {
        rawSql(() -> jdbc.sql("UPDATE fleet_stock_movement SET reason = 'edited'").update());
    }

    @When("someone deletes a fleet stock movement directly")
    public void deleteLedger() {
        rawSql(() -> jdbc.sql("DELETE FROM fleet_stock_movement").update());
    }

    @When("someone sets the fleet stock balance of {string} directly")
    public void setBalance(String type) {
        rawSql(() -> jdbc.sql("UPDATE fleet_stock_balance SET on_hand = 999 WHERE type_id = :id")
                .param("id", world.ref("fleet-type:" + type)).update());
    }

    @When("someone takes {string} of {string} out of the fleet stock ledger directly")
    public void takeOut(String quantity, String type) {
        rawSql(() -> jdbc.sql("""
                INSERT INTO fleet_stock_movement (id, tenant_id, type_id, branch_id, movement_type, quantity, reason,
                                                  occurred_on, actor, occurred_at)
                VALUES (gen_random_uuid(), :tenant, :type, :branch, 'ADJUST', :quantity, 'by hand', DATE '2026-03-04', 'raw', now())
                """).param("tenant", TenantContext.requireTenantId()).param("type", world.ref("fleet-type:" + type))
                .param("branch", world.orgUnitId()).param("quantity", new BigDecimal(quantity).negate()).update());
    }

    @When("someone edits the price of a fleet fuel rate directly")
    public void editRate() {
        rawSql(() -> jdbc.sql("UPDATE fleet_fuel_rate SET price_per_unit = 1").update());
    }

    @When("someone deletes a fleet fuel rate directly")
    public void deleteRate() {
        rawSql(() -> jdbc.sql("DELETE FROM fleet_fuel_rate").update());
    }

    @When("someone inserts a fleet fuel rate for grade {string} from {string} directly")
    public void insertRate(String grade, String from) {
        rawSql(() -> jdbc.sql("""
                INSERT INTO fleet_fuel_rate (id, tenant_id, org_unit_id, storage_location, fuel_grade, price_per_unit,
                                             effective_from, effective_to, actor)
                VALUES (gen_random_uuid(), :tenant, :unit, '', :grade, 11, CAST(:from AS date), NULL, 'raw')
                """).param("tenant", TenantContext.requireTenantId()).param("unit", world.orgUnitId())
                .param("grade", grade).param("from", from).update());
    }

    @When("someone gives fleet asset {string} the model {string} directly")
    public void giveModel(String number, String model) {
        rawSql(() -> jdbc.sql("UPDATE fleet_asset_item SET model_id = :model WHERE id = :id")
                .param("model", world.ref("fleet-model:" + model)).param("id", world.ref("fleet-asset:" + number)).update());
    }

    // ------------------------------------------------------------------- then

    @Then("the fleet stock desk accepts it")
    public void accepted() {
        assertThat(failure).as("the fleet stock desk refused: %s", failure == null ? "" : failure.getMessage()).isNull();
    }

    @Then("the fleet stock desk refuses it with code {string}")
    public void refused(String code) {
        assertThat(failure).as("the fleet stock desk should have refused").isInstanceOf(BusinessRuleViolationException.class);
        assertThat(((BusinessRuleViolationException) failure).code()).isEqualTo(code);
    }

    @Then("the last fleet stock issue cost {string}")
    public void issueCost(String cost) {
        assertThat(failure).as("the issue was refused").isNull();
        assertThat(lastIssueCost).isEqualByComparingTo(cost);
    }

    @Then("fleet stock of {string} on hand at the head office is {string}")
    public void onHandHead(String type, String quantity) {
        assertThat(onHand(type, world.orgUnitId())).isEqualByComparingTo(quantity);
    }

    @Then("fleet stock of {string} on hand at the north depot is {string}")
    public void onHandNorth(String type, String quantity) {
        assertThat(onHand(type, north())).isEqualByComparingTo(quantity);
    }

    @Then("the fleet fuel rate applicable for grade {string} on {string} costs {string}")
    public void applicable(String grade, String date, String price) {
        FuelRateView rate = inTransaction(() -> catalogQueries.applicableRate(world.orgUnitId(), grade, null, LocalDate.parse(date)));
        assertThat(rate.pricePerUnit()).isEqualByComparingTo(price);
    }

    @Then("no fleet fuel rate applies for grade {string} on {string}")
    public void noneApplies(String grade, String date) {
        try {
            inTransaction(() -> catalogQueries.applicableRate(world.orgUnitId(), grade, null, LocalDate.parse(date)));
            throw new AssertionError("a fuel rate applied on " + date);
        } catch (ResourceNotFoundException expected) {
            assertThat(expected.getMessage()).contains(grade);
        }
    }

    @Then("the fleet stock database refuses it mentioning {string}")
    public void databaseRefused(String fragment) {
        assertThat(databaseFailure).as("the database should have refused").isNotNull();
        assertThat(NestedExceptionUtils.getMostSpecificCause(databaseFailure).getMessage()).contains(fragment);
    }

    // ---------------------------------------------------------------- helpers

    private UUID north() {
        return world.orgUnitId("/acme/north/");
    }

    private BigDecimal onHand(String type, UUID branch) {
        return inTransaction(() -> {
            var rows = stockQueries.balances(branch, world.ref("fleet-type:" + type), null, 10).items();
            return rows.isEmpty() ? BigDecimal.ZERO : rows.get(0).onHand();
        });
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
