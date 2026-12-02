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
package com.lms.web;

import java.math.BigDecimal;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;

import com.lms.acceptance.TenantSeeds;
import com.lms.acceptance.TenantSeeds.Seeded;
import com.lms.acceptance.TestFixtures;
import com.lms.identity.security.TokenService;
import com.lms.web.ApiTestKit.Outcome;
import com.lms.web.ApiTestKit.Tenant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import tools.jackson.databind.JsonNode;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The fleet's consumables over HTTP (issue 283): the quantity ledger with receipts, issues, returns, transfers, adjustments
 * and write-offs; valuation by layers, FIFO and LIFO; fuel rates that never overlap; material groups and models; and the
 * refusal of another tenant's ids.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class FleetStockApiTest {

    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:17.7-alpine")
            .withDatabaseName("lms").withUsername("lms").withPassword("lms");

    static {
        POSTGRES.start();
    }

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @LocalServerPort
    private int port;
    @Autowired
    private TestFixtures fixtures;
    @Autowired
    private TokenService tokens;
    @Autowired
    private TenantSeeds seeds;
    @Autowired
    private JdbcClient jdbc;

    private ApiTestKit kit;
    private String[] everything;
    private Seeded a;
    private Seeded b;
    private Tenant callerA;
    private Tenant callerB;
    private UUID aVehicle;
    private UUID aDriver;
    private UUID bVehicle;
    private UUID bDriver;
    private UUID north;
    private String salt;

    @BeforeAll
    void twoTenants() {
        kit = new ApiTestKit(fixtures, tokens, port);
        everything = seeds.allPermissions().toArray(String[]::new);
        a = seeds.seed(3.0);
        b = seeds.seed(4.0);
        callerA = kit.tenantOf(a.tenantId(), a.orgUnitId(), a.orgPath());
        callerB = kit.tenantOf(b.tenantId(), b.orgUnitId(), b.orgPath());
        aVehicle = first("vehicle", a);
        aDriver = driver(a, "A");
        bDriver = driver(b, "B");
        bVehicle = first("vehicle", b);
        salt = UUID.randomUUID().toString().substring(0, 8);
        north = fixtures.createOrgUnit(a.tenantId(), a.orgPath() + "north-" + salt + "/", "North", "BRANCH", a.orgUnitId());
    }

    private UUID first(String table, Seeded of) {
        return jdbc.sql("SELECT id FROM " + table + " WHERE tenant_id = :t LIMIT 1")
                .param("t", of.tenantId()).query(UUID.class).list().get(0);
    }

    /** A driver of the tenant, inserted directly: the fixtures seed none. */
    private UUID driver(Seeded of, String tag) {
        UUID id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO driver (id, tenant_id, org_unit_id, full_name, licence_no, licence_class, version)
                VALUES (:id, :t, :u, :name, :licence, 'HMV', 0)
                """).param("id", id).param("t", of.tenantId()).param("u", of.orgUnitId()).param("name", "Driver " + tag)
                .param("licence", "DL-" + tag + "-" + UUID.randomUUID().toString().substring(0, 8)).update();
        return id;
    }

    // ---------------------------------------------------------------- helpers

    private Outcome post(Tenant who, String path, String body) {
        return kit.post(who, path, body, everything);
    }

    private Outcome get(Tenant who, String path) {
        return kit.get(who, path, everything);
    }

    private Outcome postMatching(Tenant who, String path, String ifMatch, String body) {
        java.net.http.HttpRequest.Builder request = java.net.http.HttpRequest.newBuilder(
                        java.net.URI.create("http://localhost:" + port + path))
                .header("Content-Type", "application/json")
                .header("Authorization", "Bearer " + kit.token(who, everything))
                .POST(java.net.http.HttpRequest.BodyPublishers.ofString(body));
        if (ifMatch != null) {
            request.header("If-Match", ifMatch);
        }
        return kit.send(request.build());
    }

    private void expect(String what, Outcome outcome, int status, String code) {
        assertThat(outcome.status()).as(what + ": " + outcome.body()).isEqualTo(status);
        if (code != null) {
            assertThat(outcome.code()).as(what).isEqualTo(code);
        }
    }

    private UUID created(String what, Outcome outcome) {
        assertThat(outcome.status()).as(what + ": " + outcome.body()).isEqualTo(201);
        return UUID.fromString(kit.parse(outcome).get("id").asString());
    }

    private String code(String kind) {
        return kind + "-" + salt;
    }

    /** A consumable of litres, held by vehicles and drivers. */
    private UUID consumable(Tenant who, String code, String extra) {
        return created("type " + code, post(who, "/api/v1/fleet/asset-types", "{\"code\":\"" + code
                + "\",\"name\":\"" + code + " stock\",\"category\":\"STOCKED_CONSUMABLE\",\"uom\":\"L\","
                + "\"allowedHolderKinds\":[\"VEHICLE\",\"DRIVER\"]" + extra + "}"));
    }

    private JsonNode receive(Tenant who, UUID type, UUID branch, String qty, String cost, String date) {
        Outcome o = post(who, "/api/v1/fleet/stock/receipts", "{\"typeId\":\"" + type + "\",\"branchId\":\"" + branch
                + "\",\"quantity\":" + qty + ",\"unitCost\":" + cost + ",\"receiptDate\":\"" + date
                + "\",\"reason\":\"opening lot\"}");
        expect("receipt", o, 201, null);
        return kit.parse(o);
    }

    private Outcome issue(Tenant who, UUID type, UUID branch, String holderKind, UUID holder, String qty, String date) {
        return post(who, "/api/v1/fleet/stock/issues", "{\"typeId\":\"" + type + "\",\"branchId\":\"" + branch
                + "\",\"holderKind\":\"" + holderKind + "\",\"holderId\":\"" + holder + "\",\"quantity\":" + qty
                + ",\"issueDate\":\"" + date + "\"}");
    }

    private BigDecimal onHand(Tenant who, UUID type, UUID branch) {
        JsonNode rows = kit.parse(get(who, "/api/v1/fleet/stock/balances?typeId=" + type + "&branchId=" + branch)).get("items");
        return rows.isEmpty() ? BigDecimal.ZERO : rows.get(0).get("onHand").decimalValue();
    }

    private static void sameNumber(JsonNode node, String expected) {
        assertThat(node.decimalValue()).isEqualByComparingTo(expected);
    }

    private UUID rate(Tenant who, UUID unit, String grade, String location, String price, String from, String to) {
        return created("rate", rateOutcome(who, unit, grade, location, price, from, to));
    }

    private Outcome rateOutcome(Tenant who, UUID unit, String grade, String location, String price, String from, String to) {
        return post(who, "/api/v1/fleet/fuel-rates", "{\"orgUnitId\":\"" + unit + "\",\"fuelGrade\":\"" + grade + "\","
                + (location == null ? "" : "\"storageLocation\":\"" + location + "\",") + "\"pricePerUnit\":" + price
                + ",\"effectiveFrom\":\"" + from + "\"" + (to == null ? "" : ",\"effectiveTo\":\"" + to + "\"") + "}");
    }

    // ------------------------------------------------------------ the ledger

    @Test
    @DisplayName("receipts, an issue costed across layers, a return, a transfer, an adjustment and a write-off keep the balance and its value")
    void ledgerLifecycle() {
        UUID oil = consumable(callerA, code("OIL"), "");
        JsonNode first = receive(callerA, oil, a.orgUnitId(), "10", "100", "2026-03-01");
        sameNumber(first.get("totalCost"), "1000");
        receive(callerA, oil, a.orgUnitId(), "10", "120", "2026-03-05");
        assertThat(onHand(callerA, oil, a.orgUnitId())).isEqualByComparingTo("20");

        Outcome issued = issue(callerA, oil, a.orgUnitId(), "VEHICLE", aVehicle, "12", "2026-03-10");
        expect("issue", issued, 201, null);
        sameNumber(kit.parse(issued).get("totalCost"), "1240");
        assertThat(kit.parse(issued).get("costBasis").asString()).isEqualTo("LAYERS");
        JsonNode balance = kit.parse(get(callerA, "/api/v1/fleet/stock/balances?typeId=" + oil)).get("items").get(0);
        sameNumber(balance.get("onHand"), "8");
        sameNumber(balance.get("value"), "960");
        assertThat(balance.get("costingMethod").asString()).isEqualTo("FIFO");

        expect("more than on hand", issue(callerA, oil, a.orgUnitId(), "DRIVER", aDriver, "8.001", "2026-03-10"), 409,
                "insufficient-stock");
        expect("too many decimals", issue(callerA, oil, a.orgUnitId(), "DRIVER", aDriver, "1.0001", "2026-03-10"), 409,
                "quantity-scale");
        expect("a branch is not a holder of an issue", issue(callerA, oil, a.orgUnitId(), "BRANCH", a.orgUnitId(), "1",
                "2026-03-10"), 409, "stock-holder-invalid");
        assertThat(onHand(callerA, oil, a.orgUnitId())).isEqualByComparingTo("8");

        expect("return more than issued", post(callerA, "/api/v1/fleet/stock/returns", "{\"typeId\":\"" + oil
                + "\",\"branchId\":\"" + a.orgUnitId() + "\",\"holderKind\":\"VEHICLE\",\"holderId\":\"" + aVehicle
                + "\",\"quantity\":12.5}"), 409, "return-exceeds-issued");
        Outcome returned = post(callerA, "/api/v1/fleet/stock/returns", "{\"typeId\":\"" + oil + "\",\"branchId\":\""
                + a.orgUnitId() + "\",\"holderKind\":\"VEHICLE\",\"holderId\":\"" + aVehicle
                + "\",\"quantity\":2,\"returnDate\":\"2026-03-11\",\"reason\":\"not needed\"}");
        expect("return", returned, 201, null);
        sameNumber(kit.parse(returned).get("unitCost"), "103.3333");
        assertThat(onHand(callerA, oil, a.orgUnitId())).isEqualByComparingTo("10");

        Outcome moved = post(callerA, "/api/v1/fleet/stock/transfers", "{\"typeId\":\"" + oil + "\",\"fromBranchId\":\""
                + a.orgUnitId() + "\",\"toBranchId\":\"" + north + "\",\"quantity\":4,\"transferDate\":\"2026-03-12\"}");
        expect("transfer", moved, 201, null);
        assertThat(onHand(callerA, oil, a.orgUnitId())).isEqualByComparingTo("6");
        assertThat(onHand(callerA, oil, north)).isEqualByComparingTo("4");
        expect("transfer to itself", post(callerA, "/api/v1/fleet/stock/transfers", "{\"typeId\":\"" + oil
                + "\",\"fromBranchId\":\"" + north + "\",\"toBranchId\":\"" + north + "\",\"quantity\":1}"), 409,
                "transfer-same-branch");

        expect("lost needs a negative quantity", post(callerA, "/api/v1/fleet/stock/adjustments", "{\"typeId\":\"" + oil
                + "\",\"branchId\":\"" + north + "\",\"quantity\":1,\"reasonCode\":\"LOST\",\"reason\":\"x\"}"), 409,
                "adjustment-direction");
        expect("an adjustment needs a reason", post(callerA, "/api/v1/fleet/stock/adjustments", "{\"typeId\":\"" + oil
                + "\",\"branchId\":\"" + north + "\",\"quantity\":-1,\"reasonCode\":\"LOST\"}"), 409, "reason-required");
        expect("lost", post(callerA, "/api/v1/fleet/stock/adjustments", "{\"typeId\":\"" + oil + "\",\"branchId\":\""
                + north + "\",\"quantity\":-1,\"reasonCode\":\"LOST\",\"reason\":\"spilled\"}"), 201, null);
        expect("found needs a cost", post(callerA, "/api/v1/fleet/stock/adjustments", "{\"typeId\":\"" + oil
                + "\",\"branchId\":\"" + north + "\",\"quantity\":1,\"reasonCode\":\"FOUND\",\"reason\":\"x\"}"), 409,
                "unit-cost-required");
        expect("found", post(callerA, "/api/v1/fleet/stock/adjustments", "{\"typeId\":\"" + oil + "\",\"branchId\":\""
                + north + "\",\"quantity\":1,\"reasonCode\":\"FOUND\",\"unitCost\":110,\"reason\":\"under a pallet\"}"),
                201, null);
        expect("write-off needs a reason", post(callerA, "/api/v1/fleet/stock/write-offs", "{\"typeId\":\"" + oil
                + "\",\"branchId\":\"" + north + "\",\"quantity\":1,\"reasonCode\":\"DAMAGED\"}"), 409, "reason-required");
        expect("write-off", post(callerA, "/api/v1/fleet/stock/write-offs", "{\"typeId\":\"" + oil + "\",\"branchId\":\""
                + north + "\",\"quantity\":2,\"reasonCode\":\"DAMAGED\",\"reason\":\"drum split\"}"), 201, null);
        assertThat(onHand(callerA, oil, north)).isEqualByComparingTo("2");
        expect("write off more than is there", post(callerA, "/api/v1/fleet/stock/write-offs", "{\"typeId\":\"" + oil
                + "\",\"branchId\":\"" + north + "\",\"quantity\":2.5,\"reasonCode\":\"OTHER\",\"reason\":\"x\"}"), 409,
                "insufficient-stock");
    }

    @Test
    @DisplayName("LIFO draws the newest layer first, and the costing method freezes once the type has stock movements")
    void lifoAndFreeze() {
        UUID id = consumable(callerA, code("LIF"), ",\"costingMethod\":\"LIFO\"");
        receive(callerA, id, a.orgUnitId(), "5", "50", "2026-01-01");
        receive(callerA, id, a.orgUnitId(), "5", "70", "2026-02-01");
        Outcome out = issue(callerA, id, a.orgUnitId(), "VEHICLE", aVehicle, "6", "2026-02-10");
        expect("issue", out, 201, null);
        sameNumber(kit.parse(out).get("totalCost"), "400");

        String path = "/api/v1/fleet/asset-types/" + id;
        expect("method change after movements", kit.putMatching(callerA, path, kit.etagOf(callerA, path, everything),
                "{\"name\":\"x\",\"uom\":\"L\",\"allowedHolderKinds\":[\"VEHICLE\",\"DRIVER\"],\"costingMethod\":\"FIFO\"}",
                everything), 409, "costing-frozen");
        expect("unit change after movements", kit.putMatching(callerA, path, kit.etagOf(callerA, path, everything),
                "{\"name\":\"x\",\"uom\":\"KG\",\"allowedHolderKinds\":[\"VEHICLE\",\"DRIVER\"]}", everything), 409,
                "uom-frozen");
        expect("a rename is fine and keeps LIFO", kit.putMatching(callerA, path, kit.etagOf(callerA, path, everything),
                "{\"name\":\"Renamed\",\"uom\":\"L\",\"allowedHolderKinds\":[\"VEHICLE\",\"DRIVER\"]}", everything), 204, null);
        assertThat(kit.parse(get(callerA, path)).get("costingMethod").asString()).isEqualTo("LIFO");

        expect("no numbered items of a consumable type", post(callerA, "/api/v1/fleet/assets", "{\"typeId\":\"" + id
                + "\",\"orgUnitId\":\"" + a.orgUnitId() + "\",\"assetNo\":\"C-1\"}"), 409, "asset-type-not-numbered");
        UUID numbered = created("numbered", post(callerA, "/api/v1/fleet/asset-types", "{\"code\":\"" + code("NUM")
                + "\",\"name\":\"n\",\"category\":\"NUMBERED\",\"allowedHolderKinds\":[\"BRANCH\"]}"));
        expect("no stock of a numbered type", post(callerA, "/api/v1/fleet/stock/receipts", "{\"typeId\":\"" + numbered
                + "\",\"branchId\":\"" + a.orgUnitId() + "\",\"quantity\":1,\"unitCost\":1}"), 409, "asset-type-not-stocked");
        expect("a fuel grade needs a consumable", post(callerA, "/api/v1/fleet/asset-types", "{\"code\":\"" + code("BADF")
                + "\",\"name\":\"n\",\"category\":\"NUMBERED\",\"allowedHolderKinds\":[\"BRANCH\"],\"fuelGrade\":\"DIESEL\"}"),
                409, "fuel-grade-needs-consumable");
    }

    @Test
    @DisplayName("two issues at once cannot take the stock below zero: the first wins, the other is told insufficient-stock")
    void racingIssues() {
        UUID id = consumable(callerA, code("RAC"), "");
        receive(callerA, id, a.orgUnitId(), "10", "10", "2026-01-01");
        List<Callable<Outcome>> calls = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            calls.add(() -> issue(callerA, id, a.orgUnitId(), "VEHICLE", aVehicle, "6", "2026-01-02"));
        }
        List<Outcome> outcomes = ApiTestKit.race(calls, Duration.ofSeconds(30));
        assertThat(outcomes.stream().filter(o -> o.status() == 201)).hasSize(1);
        assertThat(outcomes.stream().filter(o -> o.status() == 409).map(Outcome::code)).containsOnly("insufficient-stock");
        assertThat(onHand(callerA, id, a.orgUnitId())).isEqualByComparingTo("4");
    }

    // ----------------------------------------------------------- reads

    @Test
    @DisplayName("the ledger filters by type, branch, holder, kind and dates and pages by cursor; issues per vehicle total fuel and cost")
    void readsAndReports() {
        UUID oil = consumable(callerA, code("RD1"), "");
        UUID diesel = consumable(callerA, code("RD2"), ",\"fuelGrade\":\"DSL" + salt + "\"");
        receive(callerA, oil, a.orgUnitId(), "100", "10", "2026-04-01");
        receive(callerA, diesel, a.orgUnitId(), "1000", "80", "2026-04-01");
        rate(callerA, a.orgUnitId(), "DSL" + salt, null, "90.5", "2026-04-01", null);
        expect("issue oil", issue(callerA, oil, a.orgUnitId(), "VEHICLE", aVehicle, "10", "2026-04-05"), 201, null);
        expect("issue oil to a driver", issue(callerA, oil, a.orgUnitId(), "DRIVER", aDriver, "5", "2026-04-06"), 201, null);
        expect("fuel", issue(callerA, diesel, a.orgUnitId(), "VEHICLE", aVehicle, "100.5", "2026-04-07"), 201, null);
        expect("fuel later", issue(callerA, diesel, a.orgUnitId(), "VEHICLE", aVehicle, "50", "2026-05-01"), 201, null);

        String types = "?typeId=" + oil;
        assertThat(kit.parse(get(callerA, "/api/v1/fleet/stock/movements" + types)).get("items")).hasSize(3);
        assertThat(kit.parse(get(callerA, "/api/v1/fleet/stock/movements" + types + "&kind=ISSUE")).get("items")).hasSize(2);
        assertThat(kit.parse(get(callerA, "/api/v1/fleet/stock/movements" + types + "&holderKind=DRIVER")).get("items")).hasSize(1);
        assertThat(kit.parse(get(callerA, "/api/v1/fleet/stock/movements" + types + "&holderKind=VEHICLE&holderId=" + aVehicle))
                .get("items")).hasSize(1);
        assertThat(kit.parse(get(callerA, "/api/v1/fleet/stock/movements" + types + "&from=2026-04-06&to=2026-04-30&kind=ISSUE"))
                .get("items")).hasSize(1);
        assertThat(kit.parse(get(callerA, "/api/v1/fleet/stock/movements" + types + "&branchId=" + north)).get("items")).isEmpty();
        expect("bad kind", get(callerA, "/api/v1/fleet/stock/movements?kind=NOPE"), 400, null);
        expect("bad range", get(callerA, "/api/v1/fleet/stock/movements?from=2026-05-01&to=2026-04-01"), 400, null);
        JsonNode page = kit.parse(get(callerA, "/api/v1/fleet/stock/movements" + types + "&limit=2"));
        assertThat(page.get("items")).hasSize(2);
        assertThat(page.get("hasMore").asBoolean()).isTrue();
        assertThat(kit.parse(get(callerA, "/api/v1/fleet/stock/movements" + types + "&limit=2&cursor="
                + page.get("nextCursor").asString())).get("items")).hasSize(1);
        JsonNode issueRow = kit.parse(get(callerA, "/api/v1/fleet/stock/movements?typeId=" + diesel + "&kind=ISSUE&limit=1"))
                .get("items").get(0);
        assertThat(issueRow.get("costBasis").asString()).isEqualTo("RATE");
        assertThat(issueRow.get("holderKind").asString()).isEqualTo("VEHICLE");

        JsonNode april = kit.parse(get(callerA, "/api/v1/fleet/stock/vehicle-issues?vehicleId=" + aVehicle
                + "&from=2026-04-01&to=2026-04-30&typeId=" + diesel)).get("items");
        assertThat(april).hasSize(1);
        sameNumber(april.get(0).get("fuelQuantity"), "100.5");
        sameNumber(april.get(0).get("fuelCost"), "9095.25");
        JsonNode both = kit.parse(get(callerA, "/api/v1/fleet/stock/vehicle-issues?vehicleId=" + aVehicle
                + "&from=2026-04-01&to=2026-05-31")).get("items");
        sameNumber(both.get(0).get("fuelQuantity"), "150.5");
        sameNumber(both.get(0).get("fuelCost"), "13620.25");
        sameNumber(both.get(0).get("otherCost"), "100");
        sameNumber(both.get(0).get("totalCost"), "13720.25");
        assertThat(both.get(0).get("issueCount").asLong()).isEqualTo(3);
        assertThat(kit.parse(get(callerA, "/api/v1/fleet/stock/vehicle-issues?vehicleId=" + aVehicle
                + "&from=2027-01-01")).get("items")).isEmpty();
    }

    // --------------------------------------------------------------- fuel

    @Test
    @DisplayName("a fuel rate change closes the old range the day before and adds the new one; inclusive ranges never overlap")
    void fuelRates() {
        String grade = "PET" + salt;
        UUID first = rate(callerA, a.orgUnitId(), grade, null, "100", "2026-01-01", null);
        expect("a rate that began earlier", rateOutcome(callerA, a.orgUnitId(), grade, null, "99", "2025-12-01", null), 409,
                "fuel-rate-overlap");
        expect("the same day", rateOutcome(callerA, a.orgUnitId(), grade, null, "99", "2026-01-01", null), 409, "fuel-rate-overlap");
        UUID second = rate(callerA, a.orgUnitId(), grade, null, "104.5", "2026-03-01", null);

        JsonNode applicable = kit.parse(get(callerA, "/api/v1/fleet/fuel-rates/applicable?orgUnitId=" + a.orgUnitId()
                + "&fuelGrade=" + grade + "&on=2026-02-28"));
        assertThat(applicable.get("id").asString()).isEqualTo(first.toString());
        assertThat(applicable.get("effectiveTo").asString()).isEqualTo("2026-02-28");
        sameNumber(applicable.get("pricePerUnit"), "100");
        assertThat(kit.parse(get(callerA, "/api/v1/fleet/fuel-rates/applicable?orgUnitId=" + a.orgUnitId() + "&fuelGrade="
                + grade + "&on=2026-03-01")).get("id").asString()).isEqualTo(second.toString());
        expect("before any rate", get(callerA, "/api/v1/fleet/fuel-rates/applicable?orgUnitId=" + a.orgUnitId() + "&fuelGrade="
                + grade + "&on=2025-12-31"), 404, null);
        expect("another grade", get(callerA, "/api/v1/fleet/fuel-rates/applicable?orgUnitId=" + a.orgUnitId()
                + "&fuelGrade=OTHER" + salt + "&on=2026-03-01"), 404, null);

        // A bounded rate in the future, then one that would run into it.
        expect("a future bounded rate cannot be added behind an open one", rateOutcome(callerA, a.orgUnitId(), grade, null, "1",
                "2026-03-01", "2026-03-31"), 409, "fuel-rate-overlap");
        String other = "PEB" + salt;
        rate(callerA, a.orgUnitId(), other, null, "50", "2026-06-01", "2026-06-30");
        expect("the day after is free", rateOutcome(callerA, a.orgUnitId(), other, null, "55", "2026-07-01", null), 201, null);
        expect("the last day is taken", rateOutcome(callerA, a.orgUnitId(), other, null, "55", "2026-06-30", "2026-07-02"), 409,
                "fuel-rate-overlap");
        expect("end before start", rateOutcome(callerA, a.orgUnitId(), other, null, "55", "2026-08-02", "2026-08-01"), 409,
                "fuel-rate-range-invalid");
        expect("a price", rateOutcome(callerA, a.orgUnitId(), other, null, "0", "2026-08-02", null), 400, null);

        JsonNode all = kit.parse(get(callerA, "/api/v1/fleet/fuel-rates?fuelGrade=" + grade)).get("items");
        assertThat(all).hasSize(2);
        assertThat(all.get(0).get("id").asString()).isEqualTo(second.toString());
        assertThat(kit.parse(get(callerA, "/api/v1/fleet/fuel-rates?fuelGrade=" + grade + "&on=2026-02-01")).get("items")).hasSize(1);
        int rows = jdbc.sql("SELECT count(*) FROM fleet_fuel_rate WHERE id = :id AND effective_to = DATE '2026-02-28'")
                .param("id", first).query(Integer.class).single();
        assertThat(rows).isEqualTo(1);
    }

    @Test
    @DisplayName("a storage location's own rate wins over the branch's, and of several rates added at once only one holds")
    void fuelLocationsAndRaces() {
        String grade = "LOC" + salt;
        rate(callerA, a.orgUnitId(), grade, null, "90", "2026-01-01", null);
        UUID tank = rate(callerA, a.orgUnitId(), grade, "Tank 2", "95", "2026-01-01", null);
        assertThat(kit.parse(get(callerA, "/api/v1/fleet/fuel-rates/applicable?orgUnitId=" + a.orgUnitId() + "&fuelGrade="
                + grade + "&storageLocation=Tank%202&on=2026-02-01")).get("id").asString())
                .isEqualTo(tank.toString());
        sameNumber(kit.parse(get(callerA, "/api/v1/fleet/fuel-rates/applicable?orgUnitId=" + a.orgUnitId() + "&fuelGrade="
                + grade + "&storageLocation=Tank%209&on=2026-02-01")).get("pricePerUnit"), "90");

        String raced = "RAC" + salt;
        List<Callable<Outcome>> calls = new ArrayList<>();
        for (int i = 0; i < 6; i++) {
            String price = "1" + i;
            calls.add(() -> rateOutcome(callerA, a.orgUnitId(), raced, null, price, "2026-05-01", null));
        }
        List<Outcome> outcomes = ApiTestKit.race(calls, Duration.ofSeconds(30));
        assertThat(outcomes.stream().filter(o -> o.status() == 201)).hasSize(1);
        assertThat(outcomes.stream().filter(o -> o.status() == 409).map(Outcome::code)).containsOnly("fuel-rate-overlap");

        // The database holds it too: a hand-written overlapping row, and an edit, are refused.
        String raw = "RAW" + salt;
        rate(callerA, a.orgUnitId(), raw, null, "10", "2026-01-01", "2026-01-31");
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> jdbc.sql("""
                INSERT INTO fleet_fuel_rate (id, tenant_id, org_unit_id, storage_location, fuel_grade, price_per_unit,
                                             effective_from, effective_to, actor)
                VALUES (gen_random_uuid(), :t, :u, '', :g, 11, DATE '2026-01-31', DATE '2026-02-10', 'raw')
                """).param("t", a.tenantId()).param("u", a.orgUnitId()).param("g", raw.toUpperCase(java.util.Locale.ROOT)).update())
                .hasMessageContaining("fleet_fuel_rate_no_overlap");
    }

    @Test
    @DisplayName("fuel issued to a vehicle is valued at the applicable rate on the issue date, and refused when none applies")
    void fuelIssue() {
        String grade = "FIS" + salt;
        UUID diesel = consumable(callerA, code("FIS"), ",\"fuelGrade\":\"" + grade + "\"");
        receive(callerA, diesel, a.orgUnitId(), "500", "70", "2026-01-01");
        expect("no rate yet", issue(callerA, diesel, a.orgUnitId(), "VEHICLE", aVehicle, "10", "2026-02-01"), 409, "fuel-rate-missing");
        assertThat(onHand(callerA, diesel, a.orgUnitId())).isEqualByComparingTo("500");
        rate(callerA, a.orgUnitId(), grade, null, "90", "2026-02-01", "2026-02-28");
        rate(callerA, a.orgUnitId(), grade, null, "95", "2026-03-01", null);

        Outcome feb = issue(callerA, diesel, a.orgUnitId(), "VEHICLE", aVehicle, "20", "2026-02-28");
        expect("issue on the last day", feb, 201, null);
        sameNumber(kit.parse(feb).get("totalCost"), "1800");
        assertThat(kit.parse(feb).get("costBasis").asString()).isEqualTo("RATE");
        Outcome mar = issue(callerA, diesel, a.orgUnitId(), "VEHICLE", aVehicle, "20", "2026-03-01");
        sameNumber(kit.parse(mar).get("totalCost"), "1900");
        expect("a date with no rate", issue(callerA, diesel, a.orgUnitId(), "VEHICLE", aVehicle, "1", "2026-01-31"), 409,
                "fuel-rate-missing");
        expect("fuel to a driver", issue(callerA, diesel, a.orgUnitId(), "DRIVER", aDriver, "1", "2026-03-01"), 409, "fuel-needs-vehicle");
        assertThat(onHand(callerA, diesel, a.orgUnitId())).isEqualByComparingTo("460");
    }

    // ------------------------------------------------ groups and models

    @Test
    @DisplayName("material groups: created, listed, edited under If-Match, switched off and on with a reason")
    void groups() {
        String code = code("GRP").toUpperCase(java.util.Locale.ROOT);
        UUID id = created("group", post(callerA, "/api/v1/fleet/material-groups", "{\"code\":\"" + code + "\",\"name\":\"Tyres\"}"));
        expect("duplicate", post(callerA, "/api/v1/fleet/material-groups", "{\"code\":\"" + code + "\",\"name\":\"x\"}"), 409,
                "material-group-code-taken");
        expect("blank name", post(callerA, "/api/v1/fleet/material-groups", "{\"code\":\"Z\",\"name\":\"\"}"), 400, null);
        String path = "/api/v1/fleet/material-groups/" + id;
        expect("edit without If-Match", kit.put(callerA, path, "{\"name\":\"Casings\"}", everything), 400, null);
        String version = kit.etagOf(callerA, path, everything);
        expect("edit", kit.putMatching(callerA, path, version, "{\"name\":\"Casings\"}", everything), 204, null);
        expect("stale", kit.putMatching(callerA, path, version, "{\"name\":\"Again\"}", everything), 409, "concurrent-modification");
        expect("deactivate needs a reason", postMatching(callerA, path + "/deactivate", null, "{}"), 400, null);
        expect("deactivate", postMatching(callerA, path + "/deactivate", null, "{\"reason\":\"retired\"}"), 204, null);
        expect("twice", postMatching(callerA, path + "/deactivate", null, "{\"reason\":\"again\"}"), 409, "material-group-already-inactive");
        assertThat(kit.parse(get(callerA, "/api/v1/fleet/material-groups?q=" + code)).get("items")).isEmpty();
        JsonNode listed = kit.parse(get(callerA, "/api/v1/fleet/material-groups?status=ALL&q=" + code)).get("items");
        assertThat(listed).hasSize(1);
        assertThat(listed.get(0).get("name").asString()).isEqualTo("Casings");
        expect("reactivate", postMatching(callerA, path + "/reactivate", null, "{\"reason\":\"needed\"}"), 204, null);
        expect("reactivate twice", postMatching(callerA, path + "/reactivate", null, "{\"reason\":\"again\"}"), 409, "material-group-not-inactive");
    }

    @Test
    @DisplayName("models carry the attributes of their profile, are edited under If-Match, and an item carries only a model of its own type")
    void models() {
        UUID tyreType = created("type", post(callerA, "/api/v1/fleet/asset-types", "{\"code\":\"" + code("MT") + "\",\"name\":\"Tyre\","
                + "\"category\":\"NUMBERED\",\"allowedHolderKinds\":[\"VEHICLE\",\"BRANCH\"]}"));
        UUID batteryType = created("type", post(callerA, "/api/v1/fleet/asset-types", "{\"code\":\"" + code("MB") + "\",\"name\":\"Battery\","
                + "\"category\":\"NUMBERED\",\"allowedHolderKinds\":[\"VEHICLE\",\"BRANCH\"]}"));
        UUID group = created("group", post(callerA, "/api/v1/fleet/material-groups", "{\"code\":\"" + code("MG") + "\",\"name\":\"Rolling\"}"));

        expect("a tyre needs a size", post(callerA, "/api/v1/fleet/asset-models", "{\"typeId\":\"" + tyreType
                + "\",\"code\":\"M1\",\"name\":\"x\",\"attributeProfile\":\"TYRE\",\"plyRating\":16}"), 409, "model-attributes-invalid");
        expect("a battery needs a voltage", post(callerA, "/api/v1/fleet/asset-models", "{\"typeId\":\"" + batteryType
                + "\",\"code\":\"M1\",\"name\":\"x\",\"attributeProfile\":\"BATTERY\",\"capacityAh\":150}"), 409,
                "model-attributes-invalid");
        UUID tyre = created("tyre model", post(callerA, "/api/v1/fleet/asset-models", "{\"typeId\":\"" + tyreType + "\",\"groupId\":\""
                + group + "\",\"code\":\"295\",\"name\":\"295/80R22.5\",\"attributeProfile\":\"TYRE\",\"tyreSize\":\"295/80R22.5\","
                + "\"plyRating\":16,\"tubeless\":true}"));
        UUID battery = created("battery model", post(callerA, "/api/v1/fleet/asset-models", "{\"typeId\":\"" + batteryType
                + "\",\"code\":\"150AH\",\"name\":\"150 Ah\",\"attributeProfile\":\"BATTERY\",\"capacityAh\":150,\"voltage\":12}"));
        expect("duplicate code", post(callerA, "/api/v1/fleet/asset-models", "{\"typeId\":\"" + tyreType
                + "\",\"code\":\"295\",\"name\":\"x\"}"), 409, "model-code-taken");

        JsonNode view = kit.parse(get(callerA, "/api/v1/fleet/asset-models/" + tyre));
        assertThat(view.get("tyreSize").asString()).isEqualTo("295/80R22.5");
        assertThat(view.get("plyRating").asInt()).isEqualTo(16);
        assertThat(view.get("groupName").asString()).isEqualTo("Rolling");
        assertThat(kit.parse(get(callerA, "/api/v1/fleet/asset-models?typeId=" + tyreType)).get("items")).hasSize(1);
        assertThat(kit.parse(get(callerA, "/api/v1/fleet/asset-models?groupId=" + group)).get("items")).hasSize(1);

        String path = "/api/v1/fleet/asset-models/" + tyre;
        expect("edit without If-Match", kit.put(callerA, path, "{\"name\":\"x\",\"tyreSize\":\"a\",\"plyRating\":10}", everything), 400, null);
        String version = kit.etagOf(callerA, path, everything);
        expect("edit", kit.putMatching(callerA, path, version, "{\"name\":\"295 radial\",\"tyreSize\":\"295/80R22.5\","
                + "\"plyRating\":18}", everything), 204, null);
        expect("stale", kit.putMatching(callerA, path, version, "{\"name\":\"again\",\"tyreSize\":\"x\",\"plyRating\":10}", everything),
                409, "concurrent-modification");
        expect("bad ply on edit", kit.putMatching(callerA, path, kit.etagOf(callerA, path, everything),
                "{\"name\":\"x\",\"tyreSize\":\"x\",\"plyRating\":99}", everything), 409, "model-attributes-invalid");

        UUID item = created("item", post(callerA, "/api/v1/fleet/assets", "{\"typeId\":\"" + tyreType + "\",\"orgUnitId\":\""
                + a.orgUnitId() + "\",\"assetNo\":\"" + code("MI-1") + "\",\"modelId\":\"" + tyre + "\"}"));
        JsonNode asset = kit.parse(get(callerA, "/api/v1/fleet/assets/" + item));
        assertThat(asset.get("modelId").asString()).isEqualTo(tyre.toString());
        assertThat(asset.get("modelName").asString()).isEqualTo("295 radial");
        expect("a model of another type", post(callerA, "/api/v1/fleet/assets", "{\"typeId\":\"" + tyreType + "\",\"orgUnitId\":\""
                + a.orgUnitId() + "\",\"assetNo\":\"" + code("MI-2") + "\",\"modelId\":\"" + battery + "\"}"), 409, "model-wrong-type");
        String itemPath = "/api/v1/fleet/assets/" + item;
        expect("edit to a model of another type", kit.putMatching(callerA, itemPath, kit.etagOf(callerA, itemPath, everything),
                "{\"modelId\":\"" + battery + "\"}", everything), 409, "model-wrong-type");
        expect("edit clears the model", kit.putMatching(callerA, itemPath, kit.etagOf(callerA, itemPath, everything), "{\"make\":\"Acme\"}",
                everything), 204, null);
        assertThat(kit.parse(get(callerA, itemPath)).has("modelId") && !kit.parse(get(callerA, itemPath)).get("modelId").isNull()).isFalse();

        expect("deactivate", postMatching(callerA, path + "/deactivate", null, "{\"reason\":\"obsolete\"}"), 204, null);
        expect("no new item on an inactive model", post(callerA, "/api/v1/fleet/assets", "{\"typeId\":\"" + tyreType + "\",\"orgUnitId\":\""
                + a.orgUnitId() + "\",\"assetNo\":\"" + code("MI-3") + "\",\"modelId\":\"" + tyre + "\"}"), 409, "model-inactive");
        assertThat(kit.parse(get(callerA, "/api/v1/fleet/asset-models?typeId=" + tyreType)).get("items")).isEmpty();
        expect("reactivate", postMatching(callerA, path + "/reactivate", null, "{\"reason\":\"back\"}"), 204, null);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> jdbc.sql("UPDATE fleet_asset_item SET model_id = :m WHERE id = :i")
                .param("m", battery).param("i", item).update()).hasMessageContaining("fleet_asset_item_model_of_type");
    }

    // ------------------------------------------------------------ permissions

    @Test
    @DisplayName("reading stock needs FLEET_ASSET_READ, moving it FLEET_ASSET_MANAGE, and a fuel rate FLEET_FUEL_RATE_MANAGE")
    void permissions() {
        UUID id = consumable(callerA, code("PRM"), "");
        String receipt = "{\"typeId\":\"" + id + "\",\"branchId\":\"" + a.orgUnitId() + "\",\"quantity\":1,\"unitCost\":1}";
        expect("no rights", kit.get(callerA, "/api/v1/fleet/stock/balances", "ORDER_READ"), 403, null);
        expect("read", kit.get(callerA, "/api/v1/fleet/stock/balances", "FLEET_ASSET_READ"), 200, null);
        expect("read cannot receive", kit.post(callerA, "/api/v1/fleet/stock/receipts", receipt, "FLEET_ASSET_READ"), 403, null);
        expect("manage alone cannot read", kit.get(callerA, "/api/v1/fleet/stock/movements", "FLEET_ASSET_MANAGE"), 403, null);
        expect("manage receives", kit.post(callerA, "/api/v1/fleet/stock/receipts", receipt, "FLEET_ASSET_MANAGE"), 201, null);
        String rate = "{\"orgUnitId\":\"" + a.orgUnitId() + "\",\"fuelGrade\":\"PRM" + salt + "\",\"pricePerUnit\":1,\"effectiveFrom\":\"2026-01-01\"}";
        expect("asset manage cannot set a rate", kit.post(callerA, "/api/v1/fleet/fuel-rates", rate, "FLEET_ASSET_MANAGE"), 403, null);
        expect("read cannot set a rate", kit.post(callerA, "/api/v1/fleet/fuel-rates", rate, "FLEET_ASSET_READ"), 403, null);
        expect("the rate permission sets one", kit.post(callerA, "/api/v1/fleet/fuel-rates", rate, "FLEET_FUEL_RATE_MANAGE"), 201, null);
        expect("rates are read with FLEET_ASSET_READ", kit.get(callerA, "/api/v1/fleet/fuel-rates", "FLEET_ASSET_READ"), 200, null);
        expect("the rate permission does not read", kit.get(callerA, "/api/v1/fleet/fuel-rates", "FLEET_FUEL_RATE_MANAGE"), 403, null);
        expect("read cannot add a group", kit.post(callerA, "/api/v1/fleet/material-groups", "{\"code\":\"Q\",\"name\":\"q\"}",
                "FLEET_ASSET_READ"), 403, null);
    }

    @Test
    @DisplayName("access policy: stock moves only at a branch inside the caller's subtree, and only to a holder in it")
    void subtreePolicy() {
        UUID id = consumable(callerA, code("POL"), "");
        Tenant northCaller = kit.tenantOf(a.tenantId(), north, a.orgPath() + "north-" + salt + "/");
        receive(callerA, id, a.orgUnitId(), "10", "5", "2026-01-01");
        String body = "{\"typeId\":\"" + id + "\",\"branchId\":\"%s\",\"quantity\":1,\"unitCost\":1}";
        expect("receive at the root", post(northCaller, "/api/v1/fleet/stock/receipts", body.formatted(a.orgUnitId())), 403, null);
        expect("receive at its own branch", post(northCaller, "/api/v1/fleet/stock/receipts", body.formatted(north)), 201, null);
        expect("issue from the root", issue(northCaller, id, a.orgUnitId(), "VEHICLE", aVehicle, "1", "2026-01-02"), 403, null);
        expect("issue at its own branch to a vehicle of the root", issue(northCaller, id, north, "VEHICLE", aVehicle, "1", "2026-01-02"), 403, null);
        expect("transfer out of the root", post(northCaller, "/api/v1/fleet/stock/transfers", "{\"typeId\":\"" + id + "\",\"fromBranchId\":\""
                + a.orgUnitId() + "\",\"toBranchId\":\"" + north + "\",\"quantity\":1}"), 403, null);
        expect("transfer into the root", post(northCaller, "/api/v1/fleet/stock/transfers", "{\"typeId\":\"" + id + "\",\"fromBranchId\":\""
                + north + "\",\"toBranchId\":\"" + a.orgUnitId() + "\",\"quantity\":1}"), 403, null);
        expect("a rate at the root", post(northCaller, "/api/v1/fleet/fuel-rates", "{\"orgUnitId\":\"" + a.orgUnitId()
                + "\",\"fuelGrade\":\"POL" + salt + "\",\"pricePerUnit\":1,\"effectiveFrom\":\"2026-01-01\"}"), 403, null);
    }

    // ------------------------------------------------------------ other tenant

    @Test
    @DisplayName("another tenant's ids in a body or a path are refused: type, branch, vehicle, driver, group, model and rate")
    void foreignIds() {
        UUID aType = consumable(callerA, code("FOA"), "");
        UUID bType = consumable(callerB, code("FOB"), "");
        receive(callerA, aType, a.orgUnitId(), "10", "5", "2026-01-01");
        receive(callerB, bType, b.orgUnitId(), "10", "5", "2026-01-01");
        UUID aGroup = created("group", post(callerA, "/api/v1/fleet/material-groups", "{\"code\":\"" + code("FG") + "\",\"name\":\"g\"}"));
        UUID aModel = created("model", post(callerA, "/api/v1/fleet/asset-models", "{\"typeId\":\"" + aType + "\",\"code\":\"FM\",\"name\":\"m\"}"));
        UUID bNumbered = created("type", post(callerB, "/api/v1/fleet/asset-types", "{\"code\":\"" + code("FOC")
                + "\",\"name\":\"n\",\"category\":\"NUMBERED\",\"allowedHolderKinds\":[\"BRANCH\"]}"));
        UUID aRate = rate(callerA, a.orgUnitId(), "FOR" + salt, null, "1", "2026-01-01", null);

        refused("a foreign type", post(callerB, "/api/v1/fleet/stock/receipts", "{\"typeId\":\"" + aType + "\",\"branchId\":\""
                + b.orgUnitId() + "\",\"quantity\":1,\"unitCost\":1}"));
        refused("a foreign branch", post(callerB, "/api/v1/fleet/stock/receipts", "{\"typeId\":\"" + bType + "\",\"branchId\":\""
                + a.orgUnitId() + "\",\"quantity\":1,\"unitCost\":1}"));
        refused("an issue from a foreign branch", issue(callerB, bType, a.orgUnitId(), "VEHICLE", bVehicle, "1", "2026-01-02"));
        refused("an issue of a foreign type", issue(callerB, aType, b.orgUnitId(), "VEHICLE", bVehicle, "1", "2026-01-02"));
        refused("an issue to a foreign vehicle", issue(callerB, bType, b.orgUnitId(), "VEHICLE", aVehicle, "1", "2026-01-02"));
        refused("an issue to a foreign driver", issue(callerB, bType, b.orgUnitId(), "DRIVER", aDriver, "1", "2026-01-02"));
        refused("a return from a foreign vehicle", post(callerB, "/api/v1/fleet/stock/returns", "{\"typeId\":\"" + bType + "\",\"branchId\":\""
                + b.orgUnitId() + "\",\"holderKind\":\"VEHICLE\",\"holderId\":\"" + aVehicle + "\",\"quantity\":1,\"unitCost\":1}"));
        refused("a transfer to a foreign branch", post(callerB, "/api/v1/fleet/stock/transfers", "{\"typeId\":\"" + bType
                + "\",\"fromBranchId\":\"" + b.orgUnitId() + "\",\"toBranchId\":\"" + a.orgUnitId() + "\",\"quantity\":1}"));
        refused("an adjustment at a foreign branch", post(callerB, "/api/v1/fleet/stock/adjustments", "{\"typeId\":\"" + bType
                + "\",\"branchId\":\"" + a.orgUnitId() + "\",\"quantity\":-1,\"reasonCode\":\"LOST\",\"reason\":\"x\"}"));
        refused("a write-off of a foreign type", post(callerB, "/api/v1/fleet/stock/write-offs", "{\"typeId\":\"" + aType
                + "\",\"branchId\":\"" + b.orgUnitId() + "\",\"quantity\":1,\"reasonCode\":\"DAMAGED\",\"reason\":\"x\"}"));
        refused("a rate at a foreign branch", rateOutcome(callerB, a.orgUnitId(), "FOR" + salt, null, "1", "2026-02-01", null));
        refused("a model of a foreign type", post(callerB, "/api/v1/fleet/asset-models", "{\"typeId\":\"" + aType + "\",\"code\":\"X\",\"name\":\"x\"}"));
        refused("a model in a foreign group", post(callerB, "/api/v1/fleet/asset-models", "{\"typeId\":\"" + bType + "\",\"groupId\":\""
                + aGroup + "\",\"code\":\"X\",\"name\":\"x\"}"));
        refused("an item with a foreign model", post(callerB, "/api/v1/fleet/assets", "{\"typeId\":\"" + bNumbered + "\",\"orgUnitId\":\""
                + b.orgUnitId() + "\",\"assetNo\":\"X1\",\"modelId\":\"" + aModel + "\"}"));
        refused("a foreign group: read", get(callerB, "/api/v1/fleet/material-groups/" + aGroup));
        refused("a foreign group: deactivate", postMatching(callerB, "/api/v1/fleet/material-groups/" + aGroup + "/deactivate", null, "{\"reason\":\"x\"}"));
        refused("a foreign model: read", get(callerB, "/api/v1/fleet/asset-models/" + aModel));
        refused("a foreign model: deactivate", postMatching(callerB, "/api/v1/fleet/asset-models/" + aModel + "/deactivate", null, "{\"reason\":\"x\"}"));

        assertThat(kit.parse(get(callerB, "/api/v1/fleet/stock/balances?typeId=" + aType)).get("items")).isEmpty();
        assertThat(kit.parse(get(callerB, "/api/v1/fleet/stock/movements?typeId=" + aType)).get("items")).isEmpty();
        assertThat(kit.parse(get(callerB, "/api/v1/fleet/fuel-rates?orgUnitId=" + a.orgUnitId())).get("items")).isEmpty();
        assertThat(kit.parse(get(callerB, "/api/v1/fleet/fuel-rates")).get("items").toString()).doesNotContain(aRate.toString());
        assertThat(kit.parse(get(callerB, "/api/v1/fleet/stock/vehicle-issues?vehicleId=" + aVehicle)).get("items")).isEmpty();

        expect("the control: its own driver", issue(callerB, bType, b.orgUnitId(), "DRIVER", bDriver, "1", "2026-01-02"), 201, null);
        assertThat(onHand(callerA, aType, a.orgUnitId())).isEqualByComparingTo("10");
    }

    private void refused(String what, Outcome outcome) {
        assertThat(outcome.status()).as(what + ": " + outcome.body()).isBetween(400, 499);
    }
}
