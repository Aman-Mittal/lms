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

import com.lms.shared.error.BusinessRuleViolationException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** The status transition table, state by state. */
class AssetStatusTest {

    @Test
    @DisplayName("an item in stock may be assigned, damaged, lost, repaired, scrapped or sold")
    void fromStock() {
        assertThat(AssetStatus.IN_STOCK.next()).containsExactlyInAnyOrder(AssetStatus.ASSIGNED, AssetStatus.DAMAGED,
                AssetStatus.LOST, AssetStatus.UNDER_REPAIR, AssetStatus.SCRAPPED, AssetStatus.SOLD);
    }

    @Test
    @DisplayName("a lost item can be found, which puts it back in stock, or written off")
    void lostThenFound() {
        assertThat(AssetStatus.LOST.next()).containsExactlyInAnyOrder(AssetStatus.IN_STOCK, AssetStatus.SCRAPPED);
        AssetStatus.LOST.requireMoveTo(AssetStatus.IN_STOCK);
    }

    @Test
    @DisplayName("repair or retread returns an item to stock, or finds it beyond repair")
    void repair() {
        assertThat(AssetStatus.UNDER_REPAIR.next()).contains(AssetStatus.IN_STOCK, AssetStatus.DAMAGED);
    }

    @ParameterizedTest
    @EnumSource(value = AssetStatus.class, names = {"SCRAPPED", "SOLD"})
    @DisplayName("scrapped and sold are final: nothing follows them")
    void finalStates(AssetStatus status) {
        assertThat(status.isFinal()).isTrue();
        for (AssetStatus target : AssetStatus.values()) {
            assertThatThrownBy(() -> status.requireMoveTo(target))
                    .isInstanceOfSatisfying(BusinessRuleViolationException.class,
                            e -> assertThat(e.code()).isEqualTo("asset-final"));
        }
    }

    @Test
    @DisplayName("a move the table does not list is refused with a code that names no final state")
    void unlisted() {
        assertThatThrownBy(() -> AssetStatus.LOST.requireMoveTo(AssetStatus.SOLD))
                .isInstanceOfSatisfying(BusinessRuleViolationException.class,
                        e -> assertThat(e.code()).isEqualTo("asset-transition-refused"));
        assertThatThrownBy(() -> AssetStatus.DAMAGED.requireMoveTo(AssetStatus.ASSIGNED))
                .isInstanceOf(BusinessRuleViolationException.class);
    }

    @ParameterizedTest
    @EnumSource(AssetStatus.class)
    @DisplayName("no state moves to itself")
    void noSelfMove(AssetStatus status) {
        assertThat(status.next()).doesNotContain(status);
    }
}
