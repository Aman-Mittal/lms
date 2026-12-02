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

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import com.lms.fleet.command.domain.FuelRateWindow.Held;
import com.lms.fleet.command.domain.FuelRateWindow.Plan;
import com.lms.shared.error.BusinessRuleViolationException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** The fuel rate ranges: inclusive at both ends, no overlap, an open one closed by the next. */
class FuelRateWindowTest {

    private static LocalDate d(String s) {
        return LocalDate.parse(s);
    }

    private static FuelRateWindow w(String from, String to) {
        return new FuelRateWindow(d(from), to == null ? null : d(to));
    }

    private static void refused(List<Held> held, FuelRateWindow wanted) {
        assertThatThrownBy(() -> FuelRateWindow.plan(held, wanted)).isInstanceOfSatisfying(
                BusinessRuleViolationException.class, e -> assertThat(e.code()).isEqualTo("fuel-rate-overlap"));
    }

    @Test
    @DisplayName("both ends are inclusive: a rate ending on a day overlaps one beginning on it")
    void inclusive() {
        assertThat(w("2026-01-01", "2026-01-31").overlaps(w("2026-01-31", "2026-02-28"))).isTrue();
        assertThat(w("2026-01-01", "2026-01-31").overlaps(w("2026-02-01", "2026-02-28"))).isFalse();
        assertThat(w("2026-01-01", "2026-01-31").contains(d("2026-01-31"))).isTrue();
        assertThat(w("2026-01-01", "2026-01-31").contains(d("2026-02-01"))).isFalse();
        assertThat(w("2026-01-01", null).contains(d("2040-01-01"))).isTrue();
        assertThat(w("2026-01-01", null).contains(d("2025-12-31"))).isFalse();
    }

    @Test
    @DisplayName("an open-ended rate overlaps everything that is not wholly before it")
    void openEnded() {
        assertThat(w("2026-03-01", null).overlaps(w("2030-01-01", "2030-01-02"))).isTrue();
        assertThat(w("2026-03-01", null).overlaps(w("2026-01-01", "2026-02-28"))).isFalse();
        assertThat(w("2026-03-01", null).overlaps(w("2026-01-01", "2026-03-01"))).isTrue();
    }

    @Test
    @DisplayName("an end before the start is refused")
    void backwards() {
        assertThatThrownBy(() -> w("2026-02-01", "2026-01-31")).isInstanceOfSatisfying(
                BusinessRuleViolationException.class, e -> assertThat(e.code()).isEqualTo("fuel-rate-range-invalid"));
        assertThat(w("2026-02-01", "2026-02-01").contains(d("2026-02-01"))).isTrue();
    }

    @Test
    @DisplayName("a new rate after nothing, or in a gap, needs nothing closed")
    void clear() {
        assertThat(FuelRateWindow.plan(List.of(), w("2026-01-01", null)).closesAnother()).isFalse();
        Held january = new Held(UUID.randomUUID(), w("2026-01-01", "2026-01-31"));
        assertThat(FuelRateWindow.plan(List.of(january), w("2026-02-01", null)).closesAnother()).isFalse();
    }

    @Test
    @DisplayName("a new rate beginning after the open-ended one closes it the day before")
    void closesOpenRate() {
        Held open = new Held(UUID.randomUUID(), w("2026-01-01", null));
        Plan plan = FuelRateWindow.plan(List.of(open), w("2026-03-01", null));
        assertThat(plan.closeId()).isEqualTo(open.id());
        assertThat(plan.closeOn()).isEqualTo(d("2026-02-28"));
    }

    @Test
    @DisplayName("a new rate beginning on or before the open-ended one's start cannot close it, so is refused")
    void cannotCloseBackwards() {
        Held open = new Held(UUID.randomUUID(), w("2026-03-01", null));
        refused(List.of(open), w("2026-03-01", null));
        refused(List.of(open), w("2026-02-01", null));
        refused(List.of(open), w("2026-02-01", "2026-03-01"));
    }

    @Test
    @DisplayName("a rate that overlaps a closed one is refused")
    void closedOverlap() {
        Held january = new Held(UUID.randomUUID(), w("2026-01-01", "2026-01-31"));
        refused(List.of(january), w("2026-01-31", null));
        refused(List.of(january), w("2026-01-10", "2026-01-12"));
    }

    @Test
    @DisplayName("a rate that overlaps two held is refused even when one is open")
    void twoClashes() {
        Held closed = new Held(UUID.randomUUID(), w("2026-01-01", "2026-01-31"));
        Held open = new Held(UUID.randomUUID(), w("2026-03-01", null));
        refused(List.of(closed, open), w("2026-01-15", null));
    }
}
