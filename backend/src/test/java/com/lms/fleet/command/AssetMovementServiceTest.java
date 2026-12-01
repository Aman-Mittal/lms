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

import java.util.EnumSet;
import java.util.Optional;
import java.util.UUID;

import com.lms.fleet.command.FleetAssets.Movement;
import com.lms.fleet.command.domain.AssetCategory;
import com.lms.fleet.command.domain.AssetItem;
import com.lms.fleet.command.domain.AssetStatus;
import com.lms.fleet.command.domain.AssetType;
import com.lms.fleet.command.domain.HolderKind;
import com.lms.fleet.command.domain.HolderRef;
import com.lms.fleet.command.domain.MovementType;
import com.lms.shared.error.BusinessRuleViolationException;
import com.lms.shared.error.ResourceNotFoundException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.OptimisticLockingFailureException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** The movement rules without a database: what may be assigned, to whom, with which readings, and in what order. */
class AssetMovementServiceTest {

    private final FleetAssets assets = mock(FleetAssets.class);
    private final FleetHolders holders = mock(FleetHolders.class);
    private AssetMovementService service;

    private final UUID tenant = UUID.randomUUID();
    private final UUID itemId = UUID.randomUUID();
    private final UUID vehicle = UUID.randomUUID();
    private final UUID otherVehicle = UUID.randomUUID();
    private final UUID driver = UUID.randomUUID();

    private AssetType tyre() {
        return new AssetType(UUID.randomUUID(), tenant, "TYRE", "Tyre", AssetCategory.NUMBERED, "EA",
                EnumSet.of(HolderKind.VEHICLE, HolderKind.BRANCH), true, false, true, 0L);
    }

    private AssetType battery() {
        return new AssetType(UUID.randomUUID(), tenant, "BATTERY", "Battery", AssetCategory.NUMBERED, "EA",
                EnumSet.of(HolderKind.VEHICLE, HolderKind.BRANCH), false, false, true, 0L);
    }

    private AssetItem item(AssetType type, AssetStatus status, HolderRef holder, Long fit, long version) {
        return new AssetItem(itemId, tenant, type.id(), UUID.randomUUID(), "T-1", null, null, null, null, status,
                holder, fit, 0, version);
    }

    private void given(AssetType type, AssetItem item) {
        when(assets.lockItem(itemId)).thenReturn(Optional.of(item));
        when(assets.findType(type.id())).thenReturn(Optional.of(type));
    }

    private Movement appended() {
        ArgumentCaptor<Movement> captor = ArgumentCaptor.captor();
        verify(assets).append(any(), captor.capture());
        return captor.getValue();
    }

    private static void refusedWith(Runnable action, String code) {
        assertThatThrownBy(action::run).isInstanceOfSatisfying(BusinessRuleViolationException.class,
                e -> assertThat(e.code()).isEqualTo(code));
    }

    @BeforeEach
    void service() {
        service = new AssetMovementService(assets, holders);
    }

    @Test
    @DisplayName("assigning an item in stock to a vehicle records the fitting odometer")
    void assignFitsTyre() {
        AssetType tyre = tyre();
        given(tyre, item(tyre, AssetStatus.IN_STOCK, null, null, 3));

        service.assign(itemId, 3L, new HolderRef(HolderKind.VEHICLE, vehicle), 120_000L, "front left");

        Movement m = appended();
        assertThat(m.type()).isEqualTo(MovementType.ASSIGN);
        assertThat(m.fromStatus()).isEqualTo(AssetStatus.IN_STOCK);
        assertThat(m.toStatus()).isEqualTo(AssetStatus.ASSIGNED);
        assertThat(m.to()).isEqualTo(new HolderRef(HolderKind.VEHICLE, vehicle));
        assertThat(m.fitOdometerKm()).isEqualTo(120_000L);
    }

    @Test
    @DisplayName("a tyre cannot be fitted without an odometer reading")
    void fittingNeedsOdometer() {
        AssetType tyre = tyre();
        given(tyre, item(tyre, AssetStatus.IN_STOCK, null, null, 0));
        refusedWith(() -> service.assign(itemId, null, new HolderRef(HolderKind.VEHICLE, vehicle), null, null),
                "odometer-required");
        verify(assets, never()).append(any(), any());
    }

    @Test
    @DisplayName("an item that does not track an odometer takes none")
    void untrackedIgnoresOdometer() {
        AssetType battery = battery();
        given(battery, item(battery, AssetStatus.IN_STOCK, null, null, 0));
        service.assign(itemId, null, new HolderRef(HolderKind.VEHICLE, vehicle), null, null);
        assertThat(appended().fitOdometerKm()).isNull();
    }

    @Test
    @DisplayName("a holder kind the type does not allow is refused, and the holder is not even looked up")
    void holderKindNotAllowed() {
        AssetType battery = battery();
        given(battery, item(battery, AssetStatus.IN_STOCK, null, null, 0));
        refusedWith(() -> service.assign(itemId, null, new HolderRef(HolderKind.DRIVER, driver), null, null),
                "holder-kind-not-allowed");
        verify(holders, never()).require(any());
    }

    @Test
    @DisplayName("a holder that is not this tenant's record is refused as not found")
    void unknownHolder() {
        AssetType battery = battery();
        given(battery, item(battery, AssetStatus.IN_STOCK, null, null, 0));
        HolderRef foreign = new HolderRef(HolderKind.VEHICLE, vehicle);
        doThrow(new ResourceNotFoundException("Vehicle", vehicle)).when(holders).require(foreign);
        assertThatThrownBy(() -> service.assign(itemId, null, foreign, null, null))
                .isInstanceOf(ResourceNotFoundException.class);
        verify(assets, never()).append(any(), any());
    }

    @Test
    @DisplayName("an item already assigned must be transferred, not assigned again; one out of service cannot be assigned")
    void assignNeedsStock() {
        AssetType battery = battery();
        given(battery, item(battery, AssetStatus.ASSIGNED, new HolderRef(HolderKind.BRANCH, UUID.randomUUID()), null, 0));
        refusedWith(() -> service.assign(itemId, null, new HolderRef(HolderKind.VEHICLE, vehicle), null, null),
                "asset-already-assigned");

        given(battery, item(battery, AssetStatus.DAMAGED, null, null, 0));
        refusedWith(() -> service.assign(itemId, null, new HolderRef(HolderKind.VEHICLE, vehicle), null, null),
                "asset-not-in-stock");
    }

    @Test
    @DisplayName("a stale version is a lost update, not a refusal of the rule")
    void staleVersion() {
        AssetType battery = battery();
        given(battery, item(battery, AssetStatus.IN_STOCK, null, null, 5));
        assertThatThrownBy(() -> service.assign(itemId, 4L, new HolderRef(HolderKind.BRANCH, UUID.randomUUID()), null, null))
                .isInstanceOf(OptimisticLockingFailureException.class);
    }

    @Test
    @DisplayName("a missing item is not found")
    void missing() {
        when(assets.lockItem(itemId)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.giveBack(itemId, null, null, null)).isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    @DisplayName("returning a tyre from a vehicle accumulates the distance run: removal less fitting")
    void returnAccumulatesKm() {
        AssetType tyre = tyre();
        given(tyre, item(tyre, AssetStatus.ASSIGNED, new HolderRef(HolderKind.VEHICLE, vehicle), 120_000L, 1));

        service.giveBack(itemId, null, 150_500L, null);

        Movement m = appended();
        assertThat(m.type()).isEqualTo(MovementType.RETURN);
        assertThat(m.toStatus()).isEqualTo(AssetStatus.IN_STOCK);
        assertThat(m.to()).isNull();
        assertThat(m.odometerKm()).isEqualTo(150_500L);
        assertThat(m.kmRun()).isEqualTo(30_500L);
    }

    @Test
    @DisplayName("a removal odometer below the fitting reading is refused")
    void removalBelowFit() {
        AssetType tyre = tyre();
        given(tyre, item(tyre, AssetStatus.ASSIGNED, new HolderRef(HolderKind.VEHICLE, vehicle), 120_000L, 1));
        refusedWith(() -> service.giveBack(itemId, null, 119_999L, null), "odometer-below-fit");
        refusedWith(() -> service.giveBack(itemId, null, null, null), "odometer-required");
        verify(assets, never()).append(any(), any());
    }

    @Test
    @DisplayName("returning an item that is not assigned is refused")
    void returnNeedsAssigned() {
        AssetType tyre = tyre();
        given(tyre, item(tyre, AssetStatus.IN_STOCK, null, null, 1));
        refusedWith(() -> service.giveBack(itemId, null, null, null), "asset-not-assigned");
    }

    @Test
    @DisplayName("a transfer between vehicles takes the removal reading of one and the fitting reading of the other")
    void transferBetweenVehicles() {
        AssetType tyre = tyre();
        given(tyre, item(tyre, AssetStatus.ASSIGNED, new HolderRef(HolderKind.VEHICLE, vehicle), 1_000L, 1));
        HolderRef to = new HolderRef(HolderKind.VEHICLE, otherVehicle);

        refusedWith(() -> service.transfer(itemId, null, to, 5_000L, null, null), "odometer-required");
        service.transfer(itemId, null, to, 5_000L, 77_000L, "rotation");

        Movement m = appended();
        assertThat(m.type()).isEqualTo(MovementType.TRANSFER);
        assertThat(m.from()).isEqualTo(new HolderRef(HolderKind.VEHICLE, vehicle));
        assertThat(m.to()).isEqualTo(to);
        assertThat(m.kmRun()).isEqualTo(4_000L);
        assertThat(m.fitOdometerKm()).isEqualTo(77_000L);
    }

    @Test
    @DisplayName("a transfer to the holder it already has is refused")
    void transferToSameHolder() {
        AssetType battery = battery();
        HolderRef here = new HolderRef(HolderKind.BRANCH, UUID.randomUUID());
        given(battery, item(battery, AssetStatus.ASSIGNED, here, null, 1));
        refusedWith(() -> service.transfer(itemId, null, here, null, null, null), "holder-unchanged");
    }

    @Test
    @DisplayName("a status change needs a reason, follows the table, and takes an assigned item off its holder")
    void statusChange() {
        AssetType battery = battery();
        HolderRef on = new HolderRef(HolderKind.VEHICLE, vehicle);
        given(battery, item(battery, AssetStatus.ASSIGNED, on, null, 1));

        assertThatThrownBy(() -> service.changeStatus(itemId, null, AssetStatus.DAMAGED, " ", null))
                .isInstanceOf(IllegalArgumentException.class);
        service.changeStatus(itemId, null, AssetStatus.DAMAGED, "cracked case", null);

        Movement m = appended();
        assertThat(m.type()).isEqualTo(MovementType.STATUS_CHANGE);
        assertThat(m.from()).isEqualTo(on);
        assertThat(m.to()).isNull();
        assertThat(m.toStatus()).isEqualTo(AssetStatus.DAMAGED);
    }

    @Test
    @DisplayName("a finished item takes no status change, and ASSIGNED is reached only by assigning")
    void statusRefusals() {
        AssetType battery = battery();
        given(battery, item(battery, AssetStatus.SCRAPPED, null, null, 1));
        refusedWith(() -> service.changeStatus(itemId, null, AssetStatus.IN_STOCK, "oops", null), "asset-final");

        given(battery, item(battery, AssetStatus.IN_STOCK, null, null, 1));
        refusedWith(() -> service.changeStatus(itemId, null, AssetStatus.ASSIGNED, "x", null), "asset-use-assignment");

        given(battery, item(battery, AssetStatus.ASSIGNED, new HolderRef(HolderKind.BRANCH, UUID.randomUUID()), null, 1));
        refusedWith(() -> service.changeStatus(itemId, null, AssetStatus.IN_STOCK, "x", null), "asset-use-return");

        given(battery, item(battery, AssetStatus.LOST, null, null, 1));
        service.changeStatus(itemId, null, AssetStatus.IN_STOCK, "found in the yard", null);
        assertThat(appended().toStatus()).isEqualTo(AssetStatus.IN_STOCK);
    }

    @Test
    @DisplayName("taking a tracked tyre out of service while it is on a vehicle needs the odometer too")
    void scrapTyreOnVehicle() {
        AssetType tyre = tyre();
        given(tyre, item(tyre, AssetStatus.ASSIGNED, new HolderRef(HolderKind.VEHICLE, vehicle), 10_000L, 1));
        refusedWith(() -> service.changeStatus(itemId, null, AssetStatus.SCRAPPED, "worn out", null), "odometer-required");
        service.changeStatus(itemId, null, AssetStatus.SCRAPPED, "worn out", 60_000L);
        assertThat(appended().kmRun()).isEqualTo(50_000L);
    }
}
