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
 * Fleet assets over HTTP (issue 281): types, numbered items with a database-held unique number, holders,
 * the status table, the append-only history, bulk assignment, and the refusal of another tenant's ids.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class FleetAssetApiTest {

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
    private UUID aTrip;
    private UUID bVehicle;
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
        bVehicle = first("vehicle", b);
        aTrip = a.id("trip");
        salt = UUID.randomUUID().toString().substring(0, 8);
    }

    private UUID first(String table, Seeded of) {
        return jdbc.sql("SELECT id FROM " + table + " WHERE tenant_id = :t LIMIT 1")
                .param("t", of.tenantId()).query(UUID.class).list().get(0);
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

    private UUID type(Tenant who, String code, String category, String holders, boolean tracked) {
        return created("type " + code, post(who, "/api/v1/fleet/asset-types", "{\"code\":\"" + code
                + "\",\"name\":\"" + code + " type\",\"category\":\"" + category + "\",\"allowedHolderKinds\":["
                + holders + "],\"odometerTracked\":" + tracked + "}"));
    }

    private UUID asset(Tenant who, UUID typeId, UUID unit, String number) {
        return created("asset " + number, post(who, "/api/v1/fleet/assets", "{\"typeId\":\"" + typeId
                + "\",\"orgUnitId\":\"" + unit + "\",\"assetNo\":\"" + number + "\"}"));
    }

    private JsonNode item(Tenant who, UUID id) {
        return kit.parse(get(who, "/api/v1/fleet/assets/" + id));
    }

    private static String holder(String kind, UUID id) {
        return "\"holderKind\":\"" + kind + "\",\"holderId\":\"" + id + "\"";
    }

    private String code(String kind) {
        return kind + "-" + salt;
    }

    // ------------------------------------------------------------------ types

    @Test
    @DisplayName("a type is created, listed by category and by active, edited under its version, and switched off and on")
    void typeLifecycle() {
        String code = code("LIFE");
        UUID id = type(callerA, code, "NUMBERED", "\"VEHICLE\",\"BRANCH\"", false);
        expect("duplicate code", post(callerA, "/api/v1/fleet/asset-types", "{\"code\":\"" + code
                + "\",\"name\":\"x\",\"category\":\"NUMBERED\",\"allowedHolderKinds\":[\"BRANCH\"]}"), 409,
                "asset-type-code-taken");
        expect("no holder", post(callerA, "/api/v1/fleet/asset-types",
                "{\"code\":\"" + code("NOH") + "\",\"name\":\"x\",\"category\":\"NUMBERED\",\"allowedHolderKinds\":[]}"),
                400, null);
        type(callerA, code("OIL"), "STOCKED_CONSUMABLE", "\"VEHICLE\"", false);

        JsonNode numbered = kit.parse(get(callerA, "/api/v1/fleet/asset-types?category=NUMBERED&q=" + code));
        assertThat(numbered.get("items")).hasSize(1);
        assertThat(kit.parse(get(callerA, "/api/v1/fleet/asset-types?category=STOCKED_CONSUMABLE&q=" + code("OIL")))
                .get("items")).hasSize(1);
        expect("bad category", get(callerA, "/api/v1/fleet/asset-types?category=NOPE"), 400, null);

        String path = "/api/v1/fleet/asset-types/" + id;
        expect("edit without If-Match", kit.put(callerA, path,
                "{\"name\":\"Renamed\",\"uom\":\"EA\",\"allowedHolderKinds\":[\"BRANCH\"]}", everything), 400, null);
        String version = kit.etagOf(callerA, path, everything);
        expect("edit", kit.putMatching(callerA, path, version,
                "{\"name\":\"Renamed\",\"uom\":\"EA\",\"allowedHolderKinds\":[\"BRANCH\",\"TRIP\"]}", everything), 204, null);
        expect("stale edit", kit.putMatching(callerA, path, version,
                "{\"name\":\"Again\",\"uom\":\"EA\",\"allowedHolderKinds\":[\"BRANCH\"]}", everything), 409,
                "concurrent-modification");

        expect("deactivate needs a reason", postMatching(callerA, path + "/deactivate", null, "{}"), 400, null);
        expect("deactivate", postMatching(callerA, path + "/deactivate", null, "{\"reason\":\"retired\"}"), 204, null);
        expect("twice", postMatching(callerA, path + "/deactivate", null, "{\"reason\":\"again\"}"), 409,
                "asset-type-already-inactive");
        assertThat(kit.parse(get(callerA, "/api/v1/fleet/asset-types?q=" + code)).get("items")).isEmpty();
        assertThat(kit.parse(get(callerA, "/api/v1/fleet/asset-types?status=ALL&q=" + code)).get("items")).hasSize(1);
        expect("no item in an inactive type", post(callerA, "/api/v1/fleet/assets", "{\"typeId\":\"" + id
                + "\",\"orgUnitId\":\"" + a.orgUnitId() + "\",\"assetNo\":\"X\"}"), 409, "asset-type-inactive");
        expect("reactivate", postMatching(callerA, path + "/reactivate", null, "{\"reason\":\"needed\"}"), 204, null);
    }

    @Test
    @DisplayName("the unit is frozen once the type has items, and a holder kind in use cannot be taken away")
    void typeFreezes() {
        UUID id = type(callerA, code("FRZ"), "NUMBERED", "\"VEHICLE\",\"BRANCH\"", false);
        String path = "/api/v1/fleet/asset-types/" + id;
        expect("change before items", kit.putMatching(callerA, path, kit.etagOf(callerA, path, everything),
                "{\"name\":\"Frozen\",\"uom\":\"SET\",\"allowedHolderKinds\":[\"VEHICLE\",\"BRANCH\"]}", everything), 204, null);

        UUID item = asset(callerA, id, a.orgUnitId(), code("FRZ-1"));
        expect("uom after items", kit.putMatching(callerA, path, kit.etagOf(callerA, path, everything),
                "{\"name\":\"Frozen\",\"uom\":\"KG\",\"allowedHolderKinds\":[\"VEHICLE\",\"BRANCH\"]}", everything), 409,
                "uom-frozen");

        expect("assign to a vehicle", post(callerA, "/api/v1/fleet/assets/" + item + "/assignments",
                "{" + holder("VEHICLE", aVehicle) + "}"), 204, null);
        expect("drop vehicles while one is held", kit.putMatching(callerA, path, kit.etagOf(callerA, path, everything),
                "{\"name\":\"Frozen\",\"uom\":\"SET\",\"allowedHolderKinds\":[\"BRANCH\"]}", everything), 409,
                "holder-kind-in-use");
    }

    // ------------------------------------------------------------------ items

    @Test
    @DisplayName("an asset number is unique per type, by the database: of two at once, one wins and the other is told 409")
    void numberIsUnique() {
        UUID id = type(callerA, code("UNI"), "NUMBERED", "\"BRANCH\"", false);
        String number = code("N-1");
        String body = "{\"typeId\":\"" + id + "\",\"orgUnitId\":\"" + a.orgUnitId() + "\",\"assetNo\":\"" + number + "\"}";
        List<Callable<Outcome>> calls = new ArrayList<>();
        for (int i = 0; i < 6; i++) {
            calls.add(() -> post(callerA, "/api/v1/fleet/assets", body));
        }
        List<Outcome> outcomes = ApiTestKit.race(calls, Duration.ofSeconds(30));
        assertThat(outcomes.stream().filter(o -> o.status() == 201)).hasSize(1);
        assertThat(outcomes.stream().filter(o -> o.status() == 409).map(Outcome::code)).containsOnly("asset-number-taken");

        UUID other = type(callerA, code("UNJ"), "NUMBERED", "\"BRANCH\"", false);
        asset(callerA, other, a.orgUnitId(), number);
        expect("consumable type", post(callerA, "/api/v1/fleet/assets", "{\"typeId\":\""
                + type(callerA, code("CON"), "STOCKED_CONSUMABLE", "\"BRANCH\"", false) + "\",\"orgUnitId\":\""
                + a.orgUnitId() + "\",\"assetNo\":\"C-1\"}"), 409, "asset-type-not-numbered");
    }

    @Test
    @DisplayName("descriptive fields are edited together under the version read; status and holder are not editable here")
    void editFields() {
        UUID id = asset(callerA, type(callerA, code("EDT"), "NUMBERED", "\"BRANCH\"", false), a.orgUnitId(), code("E-1"));
        String path = "/api/v1/fleet/assets/" + id;
        expect("without If-Match", kit.put(callerA, path, "{\"make\":\"Acme\"}", everything), 400, null);
        String version = kit.etagOf(callerA, path, everything);
        expect("edit", kit.putMatching(callerA, path, version,
                "{\"serialNo\":\"S-9\",\"make\":\"Acme\",\"model\":\"M1\",\"purchaseDate\":\"2026-01-31\"}", everything),
                204, null);
        expect("stale", kit.putMatching(callerA, path, version, "{\"make\":\"Other\"}", everything), 409,
                "concurrent-modification");
        JsonNode now = item(callerA, id);
        assertThat(now.get("serialNo").asString()).isEqualTo("S-9");
        assertThat(now.get("purchaseDate").asString()).isEqualTo("2026-01-31");
        assertThat(now.get("status").asString()).isEqualTo("IN_STOCK");
    }

    // ---------------------------------------------------------------- holders

    @Test
    @DisplayName("assign, transfer and return move the item and write the history; a tyre's kilometres accumulate")
    void holdersAndHistory() {
        UUID tyreType = type(callerA, code("TYR"), "NUMBERED", "\"VEHICLE\",\"BRANCH\",\"TRIP\"", true);
        UUID id = asset(callerA, tyreType, a.orgUnitId(), code("T-1"));
        String base = "/api/v1/fleet/assets/" + id;

        expect("fitting needs an odometer", post(callerA, base + "/assignments", "{" + holder("VEHICLE", aVehicle) + "}"),
                409, "odometer-required");
        expect("assign", post(callerA, base + "/assignments", "{" + holder("VEHICLE", aVehicle)
                + ",\"odometerKm\":10000,\"reason\":\"new tyre\"}"), 204, null);
        JsonNode held = item(callerA, id);
        assertThat(held.get("status").asString()).isEqualTo("ASSIGNED");
        assertThat(held.get("holderKind").asString()).isEqualTo("VEHICLE");
        assertThat(held.get("holderId").asString()).isEqualTo(aVehicle.toString());
        assertThat(held.get("fitOdometerKm").asLong()).isEqualTo(10000);
        expect("assign again", post(callerA, base + "/assignments", "{" + holder("BRANCH", a.orgUnitId()) + "}"), 409,
                "asset-already-assigned");
        expect("same holder", post(callerA, base + "/transfers", "{" + holder("VEHICLE", aVehicle)
                + ",\"removalOdometerKm\":10500,\"fitOdometerKm\":10500}"), 409, "holder-unchanged");

        expect("transfer to a trip", post(callerA, base + "/transfers", "{" + holder("TRIP", aTrip)
                + ",\"removalOdometerKm\":9000}"), 409, "odometer-below-fit");
        expect("transfer", post(callerA, base + "/transfers", "{" + holder("TRIP", aTrip)
                + ",\"removalOdometerKm\":12500}"), 204, null);
        assertThat(item(callerA, id).get("totalKm").asLong()).isEqualTo(2500);
        assertThat(item(callerA, id).get("holderKind").asString()).isEqualTo("TRIP");

        expect("return", post(callerA, base + "/returns", "{\"reason\":\"trip over\"}"), 204, null);
        JsonNode stocked = item(callerA, id);
        assertThat(stocked.get("status").asString()).isEqualTo("IN_STOCK");
        assertThat(stocked.has("holderKind") && !stocked.get("holderKind").isNull()).isFalse();
        expect("return twice", post(callerA, base + "/returns", "{}"), 409, "asset-not-assigned");

        JsonNode history = kit.parse(get(callerA, base + "/movements"));
        assertThat(history.get("items")).hasSize(4);
        assertThat(history.get("items").get(0).get("movementType").asString()).isEqualTo("RETURN");
        assertThat(history.get("items").get(3).get("movementType").asString()).isEqualTo("CREATE");
        JsonNode first = kit.parse(get(callerA, base + "/movements?limit=2"));
        assertThat(first.get("items")).hasSize(2);
        assertThat(first.get("hasMore").asBoolean()).isTrue();
        assertThat(kit.parse(get(callerA, base + "/movements?limit=2&cursor=" + first.get("nextCursor").asString()))
                .get("items")).hasSize(2);

        assertThat(kit.parse(get(callerA, "/api/v1/fleet/assets?typeId=" + tyreType + "&status=IN_STOCK")).get("items"))
                .hasSize(1);
        assertThat(kit.parse(get(callerA, "/api/v1/fleet/assets?typeId=" + tyreType + "&status=ASSIGNED")).get("items"))
                .isEmpty();
    }

    @Test
    @DisplayName("a holder kind the type does not allow is refused")
    void holderKindAllowed() {
        UUID id = asset(callerA, type(callerA, code("BRO"), "NUMBERED", "\"BRANCH\"", false), a.orgUnitId(), code("B-1"));
        expect("vehicle", post(callerA, "/api/v1/fleet/assets/" + id + "/assignments",
                "{" + holder("VEHICLE", aVehicle) + "}"), 409, "holder-kind-not-allowed");
        expect("branch", post(callerA, "/api/v1/fleet/assets/" + id + "/assignments",
                "{" + holder("BRANCH", a.orgUnitId()) + "}"), 204, null);
    }

    @Test
    @DisplayName("bulk assignment answers each item on its own, and one bad row does not fail the batch")
    void bulk() {
        UUID typeId = type(callerA, code("BLK"), "NUMBERED", "\"BRANCH\",\"VEHICLE\"", false);
        UUID one = asset(callerA, typeId, a.orgUnitId(), code("K-1"));
        UUID two = asset(callerA, typeId, a.orgUnitId(), code("K-2"));
        UUID held = asset(callerA, typeId, a.orgUnitId(), code("K-3"));
        expect("pre-assign", post(callerA, "/api/v1/fleet/assets/" + held + "/assignments",
                "{" + holder("BRANCH", a.orgUnitId()) + "}"), 204, null);
        UUID nobody = UUID.randomUUID();

        Outcome outcome = post(callerA, "/api/v1/fleet/assets/assignments", "{\"reason\":\"batch\",\"items\":["
                + "{\"assetId\":\"" + one + "\"," + holder("VEHICLE", aVehicle) + "},"
                + "{\"assetId\":\"" + held + "\"," + holder("VEHICLE", aVehicle) + "},"
                + "{\"assetId\":\"" + nobody + "\"," + holder("VEHICLE", aVehicle) + "},"
                + "{\"assetId\":\"" + two + "\"," + holder("VEHICLE", bVehicle) + "}]}");
        expect("bulk", outcome, 200, null);
        JsonNode items = kit.parse(outcome).get("items");
        assertThat(items).hasSize(4);
        assertThat(items.get(0).get("outcome").asString()).isEqualTo("ASSIGNED");
        assertThat(items.get(1).get("outcome").asString()).isEqualTo("REFUSED");
        assertThat(items.get(1).get("code").asString()).isEqualTo("asset-already-assigned");
        assertThat(items.get(2).get("code").asString()).isEqualTo("not-found");
        assertThat(items.get(3).get("code").asString()).isEqualTo("not-found");
        assertThat(item(callerA, one).get("status").asString()).isEqualTo("ASSIGNED");
        assertThat(item(callerA, two).get("status").asString()).isEqualTo("IN_STOCK");

        expect("the same asset twice", post(callerA, "/api/v1/fleet/assets/assignments", "{\"items\":["
                + "{\"assetId\":\"" + two + "\"," + holder("BRANCH", a.orgUnitId()) + "},"
                + "{\"assetId\":\"" + two + "\"," + holder("BRANCH", a.orgUnitId()) + "}]}"), 400, null);
    }

    // ----------------------------------------------------------------- status

    @Test
    @DisplayName("the status table: a reason is required, lost can be found, scrapped is final, nothing is deleted")
    void statusTable() {
        UUID id = asset(callerA, type(callerA, code("STA"), "NUMBERED", "\"BRANCH\"", false), a.orgUnitId(), code("S-1"));
        String path = "/api/v1/fleet/assets/" + id + "/status";
        expect("no reason", post(callerA, path, "{\"status\":\"LOST\"}"), 400, null);
        expect("assigned by status", post(callerA, path, "{\"status\":\"ASSIGNED\",\"reason\":\"x\"}"), 409,
                "asset-use-assignment");
        expect("lost", post(callerA, path, "{\"status\":\"LOST\",\"reason\":\"gone\"}"), 204, null);
        expect("lost to sold", post(callerA, path, "{\"status\":\"SOLD\",\"reason\":\"x\"}"), 409,
                "asset-transition-refused");
        expect("found", post(callerA, path, "{\"status\":\"IN_STOCK\",\"reason\":\"found\"}"), 204, null);
        expect("held then scrapped", post(callerA, "/api/v1/fleet/assets/" + id + "/assignments",
                "{" + holder("BRANCH", a.orgUnitId()) + "}"), 204, null);
        expect("assigned back to stock by status", post(callerA, path, "{\"status\":\"IN_STOCK\",\"reason\":\"x\"}"), 409,
                "asset-use-return");
        expect("scrap while held", post(callerA, path, "{\"status\":\"SCRAPPED\",\"reason\":\"worn\"}"), 204, null);
        JsonNode scrapped = item(callerA, id);
        assertThat(scrapped.get("status").asString()).isEqualTo("SCRAPPED");
        assertThat(scrapped.has("holderKind") && !scrapped.get("holderKind").isNull()).isFalse();
        expect("final", post(callerA, path, "{\"status\":\"IN_STOCK\",\"reason\":\"undo\"}"), 409, "asset-final");
        expect("not assignable", post(callerA, "/api/v1/fleet/assets/" + id + "/assignments",
                "{" + holder("BRANCH", a.orgUnitId()) + "}"), 409, "asset-not-in-stock");
        expect("stale version", postMatching(callerA, path, "\"0\"", "{\"status\":\"SOLD\",\"reason\":\"x\"}"), 409,
                "concurrent-modification");
        assertThat(kit.parse(get(callerA, "/api/v1/fleet/assets/" + id + "/movements")).get("items")).hasSize(5);
    }

    // -------------------------------------------------------------- quick add

    @Test
    @DisplayName("a container is added by an ISO 6346 number with a right check digit, a wagon by its number")
    void quickAdd() {
        UUID container = created("container", post(callerA, "/api/v1/fleet/containers", "{\"orgUnitId\":\""
                + a.orgUnitId() + "\",\"containerNo\":\"csqu 305438-3\",\"make\":\"Acme\"}"));
        JsonNode view = item(callerA, container);
        assertThat(view.get("assetNo").asString()).isEqualTo("CSQU3054383");
        assertThat(view.get("typeCode").asString()).isEqualTo("CONTAINER");
        expect("wrong digit", post(callerA, "/api/v1/fleet/containers", "{\"orgUnitId\":\"" + a.orgUnitId()
                + "\",\"containerNo\":\"CSQU3054384\"}"), 409, "container-number-invalid");
        expect("repeat", post(callerA, "/api/v1/fleet/containers", "{\"orgUnitId\":\"" + a.orgUnitId()
                + "\",\"containerNo\":\"CSQU3054383\"}"), 409, "asset-number-taken");
        created("wagon", post(callerA, "/api/v1/fleet/wagons", "{\"orgUnitId\":\"" + a.orgUnitId()
                + "\",\"wagonNo\":\"wg-" + salt + "\"}"));
        expect("short wagon", post(callerA, "/api/v1/fleet/wagons", "{\"orgUnitId\":\"" + a.orgUnitId()
                + "\",\"wagonNo\":\"x\"}"), 409, "wagon-number-invalid");
        assertThat(kit.parse(get(callerA, "/api/v1/fleet/asset-types?q=WAGON")).get("items").get(0)
                .get("systemType").asBoolean()).isTrue();
    }

    // ------------------------------------------------------------ permissions

    @Test
    @DisplayName("reading needs FLEET_ASSET_READ and every change needs FLEET_ASSET_MANAGE")
    void permissions() {
        UUID typeId = type(callerA, code("PRM"), "NUMBERED", "\"BRANCH\"", false);
        UUID id = asset(callerA, typeId, a.orgUnitId(), code("R-1"));
        expect("no rights", kit.get(callerA, "/api/v1/fleet/assets", "ORDER_READ"), 403, null);
        expect("read", kit.get(callerA, "/api/v1/fleet/assets/" + id, "FLEET_ASSET_READ"), 200, null);
        expect("read cannot add", kit.post(callerA, "/api/v1/fleet/assets", "{\"typeId\":\"" + typeId + "\",\"orgUnitId\":\""
                + a.orgUnitId() + "\",\"assetNo\":\"Z\"}", "FLEET_ASSET_READ"), 403, null);
        expect("read cannot move", kit.post(callerA, "/api/v1/fleet/assets/" + id + "/status",
                "{\"status\":\"LOST\",\"reason\":\"x\"}", "FLEET_ASSET_READ"), 403, null);
        expect("read cannot define a type", kit.post(callerA, "/api/v1/fleet/asset-types",
                "{\"code\":\"Q\",\"name\":\"q\",\"category\":\"NUMBERED\",\"allowedHolderKinds\":[\"BRANCH\"]}",
                "FLEET_ASSET_READ"), 403, null);
        expect("manage alone cannot read", kit.get(callerA, "/api/v1/fleet/assets", "FLEET_ASSET_MANAGE"), 403, null);
    }

    @Test
    @DisplayName("access policy: a caller below the item's unit cannot act on it, nor send it to a holder outside their subtree")
    void subtreePolicy() {
        UUID north = fixtures.createOrgUnit(a.tenantId(), a.orgPath() + "north-" + salt + "/", "North", "BRANCH", a.orgUnitId());
        Tenant northCaller = kit.tenantOf(a.tenantId(), north, a.orgPath() + "north-" + salt + "/");
        UUID typeId = type(callerA, code("ABA"), "NUMBERED", "\"BRANCH\",\"VEHICLE\"", false);
        UUID atRoot = asset(callerA, typeId, a.orgUnitId(), code("A-1"));

        expect("act on an item outside the subtree", post(northCaller, "/api/v1/fleet/assets/" + atRoot + "/status",
                "{\"status\":\"LOST\",\"reason\":\"x\"}"), 403, null);
        expect("add under a unit outside the subtree", post(northCaller, "/api/v1/fleet/assets", "{\"typeId\":\"" + typeId
                + "\",\"orgUnitId\":\"" + a.orgUnitId() + "\",\"assetNo\":\"" + code("A-2") + "\"}"), 403, null);

        UUID own = asset(northCaller, typeId, north, code("A-3"));
        expect("send to a vehicle of the root unit", post(northCaller, "/api/v1/fleet/assets/" + own + "/assignments",
                "{" + holder("VEHICLE", aVehicle) + "}"), 403, null);
        expect("send to its own branch", post(northCaller, "/api/v1/fleet/assets/" + own + "/assignments",
                "{" + holder("BRANCH", north) + "}"), 204, null);
    }

    // ------------------------------------------------------------ other tenant

    @Test
    @DisplayName("another tenant's ids in a body or a path are refused: type, unit, vehicle, trip and item")
    void foreignIds() {
        UUID aType = type(callerA, code("FOR"), "NUMBERED", "\"BRANCH\",\"VEHICLE\",\"TRIP\"", false);
        UUID aItem = asset(callerA, aType, a.orgUnitId(), code("F-1"));
        UUID bType = type(callerB, code("FOB"), "NUMBERED", "\"BRANCH\",\"VEHICLE\",\"TRIP\"", false);
        UUID bItem = asset(callerB, bType, b.orgUnitId(), code("F-2"));

        refused("a foreign type", post(callerB, "/api/v1/fleet/assets", "{\"typeId\":\"" + aType + "\",\"orgUnitId\":\""
                + b.orgUnitId() + "\",\"assetNo\":\"F-9\"}"));
        refused("a foreign unit", post(callerB, "/api/v1/fleet/assets", "{\"typeId\":\"" + bType + "\",\"orgUnitId\":\""
                + a.orgUnitId() + "\",\"assetNo\":\"F-9\"}"));
        refused("a foreign vehicle", post(callerB, "/api/v1/fleet/assets/" + bItem + "/assignments",
                "{" + holder("VEHICLE", aVehicle) + "}"));
        refused("a foreign trip", post(callerB, "/api/v1/fleet/assets/" + bItem + "/assignments",
                "{" + holder("TRIP", aTrip) + "}"));
        refused("a foreign branch", post(callerB, "/api/v1/fleet/assets/" + bItem + "/assignments",
                "{" + holder("BRANCH", a.orgUnitId()) + "}"));
        refused("a foreign item: assign", post(callerB, "/api/v1/fleet/assets/" + aItem + "/assignments",
                "{" + holder("VEHICLE", bVehicle) + "}"));
        refused("a foreign item: status", post(callerB, "/api/v1/fleet/assets/" + aItem + "/status",
                "{\"status\":\"SCRAPPED\",\"reason\":\"x\"}"));
        refused("a foreign item: read", get(callerB, "/api/v1/fleet/assets/" + aItem));
        refused("a foreign item: history", get(callerB, "/api/v1/fleet/assets/" + aItem + "/movements"));
        refused("a foreign type: read", get(callerB, "/api/v1/fleet/asset-types/" + aType));

        expect("the control: its own vehicle", post(callerB, "/api/v1/fleet/assets/" + bItem + "/assignments",
                "{" + holder("VEHICLE", bVehicle) + "}"), 204, null);
        assertThat(item(callerA, aItem).get("status").asString()).isEqualTo("IN_STOCK");
        assertThat(kit.parse(get(callerB, "/api/v1/fleet/assets?q=" + code("F-1"))).get("items")).isEmpty();
    }

    private void refused(String what, Outcome outcome) {
        assertThat(outcome.status()).as(what + ": " + outcome.body()).isBetween(400, 499);
    }
}
