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
import java.util.EnumSet;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import com.lms.fleet.command.FleetStock.Rate;
import com.lms.fleet.command.domain.AssetCategory;
import com.lms.fleet.command.domain.AssetType;
import com.lms.fleet.command.domain.CostLayers.Layer;
import com.lms.fleet.command.domain.CostingMethod;
import com.lms.fleet.command.domain.HolderKind;
import com.lms.fleet.command.domain.HolderRef;
import com.lms.fleet.command.domain.StockMovementKind;
import com.lms.shared.error.BusinessRuleViolationException;
import com.lms.shared.tenant.TenantContext;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** The stock rules without a database: what may be issued to whom, what a fuel issue costs, and which adjustments are legal. */
class StockServiceTest {

    private final FleetAssets assets = mock(FleetAssets.class);
    private final FleetStock stock = mock(FleetStock.class);
    private final FleetHolders holders = mock(FleetHolders.class);
    private StockService service;

    private final UUID tenant = UUID.randomUUID();
    private final UUID branch = UUID.randomUUID();
    private final UUID other = UUID.randomUUID();
    private final UUID vehicle = UUID.randomUUID();
    private final UUID driver = UUID.randomUUID();
    private final LocalDate day = LocalDate.parse("2026-03-10");

    private AssetType oil(CostingMethod method) {
        return new AssetType(UUID.randomUUID(), tenant, "OIL", "Engine oil", AssetCategory.STOCKED_CONSUMABLE, "L",
                EnumSet.of(HolderKind.VEHICLE, HolderKind.DRIVER), false, false, true, 0L, method, null);
    }

    private AssetType diesel() {
        return new AssetType(UUID.randomUUID(), tenant, "DSL", "Diesel", AssetCategory.STOCKED_CONSUMABLE, "L",
                EnumSet.of(HolderKind.VEHICLE, HolderKind.DRIVER), false, false, true, 0L, CostingMethod.FIFO, "DIESEL");
    }

    private Layer layer(String remaining, String cost, long seq) {
        return new Layer(UUID.randomUUID(), LocalDate.parse("2026-01-0" + seq), seq, new BigDecimal(remaining), new BigDecimal(cost));
    }

    private void given(AssetType type, Layer... layers) {
        when(assets.findType(type.id())).thenReturn(Optional.of(type));
        when(stock.lockOpenLayers(any(), eq(type.id()), any())).thenReturn(List.of(layers));
    }

    private FleetStock.Row appended() {
        ArgumentCaptor<FleetStock.Row> captor = ArgumentCaptor.captor();
        verify(stock).append(captor.capture());
        return captor.getValue();
    }

    private static void refusedWith(Runnable action, String code) {
        assertThatThrownBy(action::run).isInstanceOfSatisfying(BusinessRuleViolationException.class,
                e -> assertThat(e.code()).isEqualTo(code));
    }

    @BeforeEach
    void service() {
        TenantContext.set(tenant, "/acme/");
        service = new StockService(assets, stock, holders);
    }

    @AfterEach
    void unbind() {
        TenantContext.clear();
    }

    @Test
    @DisplayName("a receipt opens a layer at its cost")
    void receipt() {
        AssetType type = oil(CostingMethod.FIFO);
        given(type);
        StockService.Result r = service.receive(type.id(), branch, new BigDecimal("20.5"), new BigDecimal("90"), day, "first lot");
        assertThat(r.totalCost()).isEqualByComparingTo("1845");
        assertThat(appended().kind()).isEqualTo(StockMovementKind.RECEIPT);
        verify(stock).openLayer(any(), eq(branch), eq(type.id()), eq(r.id()), eq(day), eq(new BigDecimal("20.500")),
                eq(new BigDecimal("90.0000")));
    }

    @Test
    @DisplayName("quantities have at most three decimals, costs four, and must be positive")
    void scales() {
        AssetType type = oil(CostingMethod.FIFO);
        given(type);
        refusedWith(() -> service.receive(type.id(), branch, new BigDecimal("1.2345"), BigDecimal.ONE, day, null), "quantity-scale");
        refusedWith(() -> service.receive(type.id(), branch, BigDecimal.ZERO, BigDecimal.ONE, day, null), "quantity-invalid");
        refusedWith(() -> service.receive(type.id(), branch, BigDecimal.ONE, new BigDecimal("1.23456"), day, null), "unit-cost-invalid");
        refusedWith(() -> service.receive(type.id(), branch, BigDecimal.ONE, new BigDecimal("-1"), day, null), "unit-cost-invalid");
        verify(stock, never()).append(any());
    }

    @Test
    @DisplayName("stock is not kept for a numbered type")
    void numberedRefused() {
        AssetType tyre = new AssetType(UUID.randomUUID(), tenant, "TYRE", "Tyre", AssetCategory.NUMBERED, "EA",
                EnumSet.of(HolderKind.VEHICLE), false, false, true, 0L);
        when(assets.findType(tyre.id())).thenReturn(Optional.of(tyre));
        refusedWith(() -> service.receive(tyre.id(), branch, BigDecimal.ONE, BigDecimal.ONE, day, null), "asset-type-not-stocked");
    }

    @Test
    @DisplayName("an issue is costed from the layers the type's method draws, and uses them up")
    void issueFromLayers() {
        AssetType type = oil(CostingMethod.LIFO);
        Layer old = layer("10", "100", 1);
        Layer recent = layer("10", "120", 2);
        given(type, recent, old);
        StockService.Result r = service.issue(type.id(), branch, new HolderRef(HolderKind.VEHICLE, vehicle),
                new BigDecimal("12"), day, null, null);
        assertThat(r.costBasis()).isEqualTo("LAYERS");
        assertThat(r.totalCost()).isEqualByComparingTo("1400");
        FleetStock.Row row = appended();
        assertThat(row.quantity()).isEqualByComparingTo("-12");
        assertThat(row.vehicleId()).isEqualTo(vehicle);
        verify(stock).useLayer(recent.id(), new BigDecimal("10"));
        verify(stock).useLayer(old.id(), new BigDecimal("2.000"));
    }

    @Test
    @DisplayName("an issue of more than is on hand is refused and uses nothing")
    void issueInsufficient() {
        AssetType type = oil(CostingMethod.FIFO);
        given(type, layer("3", "100", 1));
        refusedWith(() -> service.issue(type.id(), branch, new HolderRef(HolderKind.VEHICLE, vehicle),
                new BigDecimal("4"), day, null, null), "insufficient-stock");
        verify(stock, never()).useLayer(any(), any());
        verify(stock, never()).append(any());
    }

    @Test
    @DisplayName("stock is issued to a vehicle or a driver only, and to a kind the type allows")
    void issueHolders() {
        AssetType type = oil(CostingMethod.FIFO);
        given(type, layer("9", "1", 1));
        refusedWith(() -> service.issue(type.id(), branch, new HolderRef(HolderKind.TRIP, UUID.randomUUID()),
                BigDecimal.ONE, day, null, null), "stock-holder-invalid");
        AssetType vehiclesOnly = new AssetType(UUID.randomUUID(), tenant, "SPARE", "Spare", AssetCategory.STOCKED_CONSUMABLE,
                "EA", EnumSet.of(HolderKind.VEHICLE), false, false, true, 0L);
        when(assets.findType(vehiclesOnly.id())).thenReturn(Optional.of(vehiclesOnly));
        refusedWith(() -> service.issue(vehiclesOnly.id(), branch, new HolderRef(HolderKind.DRIVER, driver),
                BigDecimal.ONE, day, null, null), "holder-kind-not-allowed");
    }

    @Test
    @DisplayName("fuel is valued at the applicable rate, not the layers, and drawn from the layers all the same")
    void fuelAtRate() {
        AssetType type = diesel();
        Layer layer = layer("500", "80", 1);
        given(type, layer);
        UUID rateId = UUID.randomUUID();
        when(stock.applicableRate(branch, "DIESEL", "Tank 1", day)).thenReturn(Optional.of(new Rate(rateId, new BigDecimal("95.5"))));
        StockService.Result r = service.issue(type.id(), branch, new HolderRef(HolderKind.VEHICLE, vehicle),
                new BigDecimal("40"), day, " Tank 1 ", null);
        assertThat(r.costBasis()).isEqualTo("RATE");
        assertThat(r.unitCost()).isEqualByComparingTo("95.5");
        assertThat(r.totalCost()).isEqualByComparingTo("3820");
        FleetStock.Row row = appended();
        assertThat(row.fuelRateId()).isEqualTo(rateId);
        assertThat(row.storageLocation()).isEqualTo("Tank 1");
        verify(stock).useLayer(layer.id(), new BigDecimal("40.000"));
    }

    @Test
    @DisplayName("a fuel issue with no applicable rate is refused, and fuel goes to a vehicle only")
    void fuelRefusals() {
        AssetType type = diesel();
        given(type, layer("500", "80", 1));
        when(stock.applicableRate(any(), anyString(), anyString(), any())).thenReturn(Optional.empty());
        refusedWith(() -> service.issue(type.id(), branch, new HolderRef(HolderKind.VEHICLE, vehicle),
                BigDecimal.ONE, day, null, null), "fuel-rate-missing");
        refusedWith(() -> service.issue(type.id(), branch, new HolderRef(HolderKind.DRIVER, driver),
                BigDecimal.ONE, day, null, null), "fuel-needs-vehicle");
        verify(stock, never()).append(any());
    }

    @Test
    @DisplayName("a return is no more than the holder holds, at the cost it went out at unless a cost is stated")
    void returns() {
        AssetType type = oil(CostingMethod.FIFO);
        given(type);
        when(stock.netIssued(type.id(), vehicle, null)).thenReturn(new BigDecimal("5"));
        when(stock.averageIssueCost(type.id(), vehicle, null)).thenReturn(Optional.of(new BigDecimal("110.00000")));
        refusedWith(() -> service.giveBack(type.id(), branch, new HolderRef(HolderKind.VEHICLE, vehicle),
                new BigDecimal("5.001"), null, day, null), "return-exceeds-issued");
        StockService.Result r = service.giveBack(type.id(), branch, new HolderRef(HolderKind.VEHICLE, vehicle),
                new BigDecimal("2"), null, day, "not needed");
        assertThat(r.unitCost()).isEqualByComparingTo("110");
        assertThat(r.totalCost()).isEqualByComparingTo("220");
        verify(stock).openLayer(any(), eq(branch), eq(type.id()), eq(r.id()), eq(day), eq(new BigDecimal("2.000")),
                eq(new BigDecimal("110.0000")));
    }

    @Test
    @DisplayName("a transfer writes two rows with one reference and reopens each drawn layer at its own cost")
    void transfer() {
        AssetType type = oil(CostingMethod.FIFO);
        Layer a = layer("4", "100", 1);
        Layer b = layer("10", "120", 2);
        given(type, a, b);
        service.transfer(type.id(), branch, other, new BigDecimal("6"), day, null);
        ArgumentCaptor<FleetStock.Row> rows = ArgumentCaptor.captor();
        verify(stock, times(2)).append(rows.capture());
        FleetStock.Row out = rows.getAllValues().get(0);
        FleetStock.Row in = rows.getAllValues().get(1);
        assertThat(out.branchId()).isEqualTo(branch);
        assertThat(out.quantity()).isEqualByComparingTo("-6");
        assertThat(in.branchId()).isEqualTo(other);
        assertThat(in.quantity()).isEqualByComparingTo("6");
        assertThat(in.transferRef()).isEqualTo(out.transferRef()).isNotNull();
        verify(stock).openLayer(any(), eq(other), eq(type.id()), eq(in.id()), eq(a.receivedOn()), eq(new BigDecimal("4")),
                eq(new BigDecimal("100")));
        verify(stock).openLayer(any(), eq(other), eq(type.id()), eq(in.id()), eq(b.receivedOn()), eq(new BigDecimal("2.000")),
                eq(new BigDecimal("120")));
        refusedWith(() -> service.transfer(type.id(), branch, branch, BigDecimal.ONE, day, null), "transfer-same-branch");
    }

    @Test
    @DisplayName("an adjustment's reason code decides its direction; adding stock needs a cost and a reason")
    void adjustments() {
        AssetType type = oil(CostingMethod.FIFO);
        given(type, layer("10", "100", 1));
        refusedWith(() -> service.adjust(type.id(), branch, new BigDecimal("2"), "LOST", null, day, "gone"), "adjustment-direction");
        refusedWith(() -> service.adjust(type.id(), branch, new BigDecimal("-2"), "FOUND", null, day, "found"), "adjustment-direction");
        refusedWith(() -> service.adjust(type.id(), branch, BigDecimal.ZERO, "OTHER", null, day, "x"), "quantity-invalid");
        refusedWith(() -> service.adjust(type.id(), branch, new BigDecimal("-2"), "LOST", null, day, " "), "reason-required");
        refusedWith(() -> service.adjust(type.id(), branch, new BigDecimal("-2"), "MAGIC", null, day, "x"), "reason-code-invalid");
        refusedWith(() -> service.adjust(type.id(), branch, new BigDecimal("2"), "FOUND", null, day, "found"), "unit-cost-required");
        verify(stock, never()).append(any());

        StockService.Result lost = service.adjust(type.id(), branch, new BigDecimal("-2"), "LOST", null, day, "spilled");
        assertThat(lost.totalCost()).isEqualByComparingTo("200");
        assertThat(appended().reasonCode()).isEqualTo("LOST");
    }

    @Test
    @DisplayName("a write-off needs a known reason code and a reason, and draws at cost")
    void writeOff() {
        AssetType type = oil(CostingMethod.FIFO);
        given(type, layer("10", "100", 1));
        refusedWith(() -> service.writeOff(type.id(), branch, BigDecimal.ONE, "DAMAGED", day, null), "reason-required");
        refusedWith(() -> service.writeOff(type.id(), branch, BigDecimal.ONE, "LOST", day, "x"), "reason-code-invalid");
        StockService.Result r = service.writeOff(type.id(), branch, new BigDecimal("3"), "damaged", day, "drum split");
        assertThat(r.totalCost()).isEqualByComparingTo("300");
        FleetStock.Row row = appended();
        assertThat(row.kind()).isEqualTo(StockMovementKind.WRITE_OFF);
        assertThat(row.quantity()).isEqualByComparingTo("-3");
        assertThat(row.reasonCode()).isEqualTo("DAMAGED");
    }
}
