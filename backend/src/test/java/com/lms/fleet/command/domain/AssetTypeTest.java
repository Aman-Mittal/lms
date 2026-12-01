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
package com.lms.fleet.command.domain;

import java.util.EnumSet;
import java.util.Set;
import java.util.UUID;

import com.lms.shared.error.BusinessRuleViolationException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** What a type must say about itself, and the holder kinds it allows. */
class AssetTypeTest {

    private static final UUID TENANT = UUID.randomUUID();

    private static AssetType type(Set<HolderKind> holders, boolean tracked) {
        return AssetType.draft(TENANT, " tyre ", " Tyre ", AssetCategory.NUMBERED, null, holders, tracked, false);
    }

    @Test
    @DisplayName("a type is stored in capitals, with a unit of EA unless it says otherwise")
    void normalised() {
        AssetType t = type(EnumSet.of(HolderKind.VEHICLE, HolderKind.BRANCH), true);
        assertThat(t.code()).isEqualTo("TYRE");
        assertThat(t.name()).isEqualTo("Tyre");
        assertThat(t.uom()).isEqualTo("EA");
        assertThat(t.active()).isTrue();
    }

    @Test
    @DisplayName("a type with no holder kind is refused")
    void holdersRequired() {
        assertThatThrownBy(() -> type(Set.of(), false)).isInstanceOfSatisfying(BusinessRuleViolationException.class,
                e -> assertThat(e.code()).isEqualTo("asset-type-holders-required"));
    }

    @Test
    @DisplayName("an odometer-tracked type must be allowed on a vehicle")
    void odometerNeedsVehicle() {
        assertThatThrownBy(() -> type(EnumSet.of(HolderKind.BRANCH), true))
                .isInstanceOfSatisfying(BusinessRuleViolationException.class,
                        e -> assertThat(e.code()).isEqualTo("asset-type-odometer-needs-vehicle"));
    }

    @Test
    @DisplayName("a holder the type does not allow is refused")
    void holderKindAllowed() {
        AssetType t = type(EnumSet.of(HolderKind.VEHICLE), false);
        t.requireAllows(HolderKind.VEHICLE);
        assertThatThrownBy(() -> t.requireAllows(HolderKind.DRIVER))
                .isInstanceOfSatisfying(BusinessRuleViolationException.class,
                        e -> assertThat(e.code()).isEqualTo("holder-kind-not-allowed"));
    }

    @Test
    @DisplayName("items are kept only for numbered types")
    void numberedOnly() {
        AssetType consumable = AssetType.draft(TENANT, "OIL", "Lubricant", AssetCategory.STOCKED_CONSUMABLE, "L",
                EnumSet.of(HolderKind.VEHICLE), false, false);
        assertThatThrownBy(consumable::requireNumbered).isInstanceOfSatisfying(BusinessRuleViolationException.class,
                e -> assertThat(e.code()).isEqualTo("asset-type-not-numbered"));
    }
}
