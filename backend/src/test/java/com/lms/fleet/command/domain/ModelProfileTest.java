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

import java.math.BigDecimal;

import com.lms.shared.error.BusinessRuleViolationException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** The attributes a model carries, by profile. */
class ModelProfileTest {

    private static void refused(Runnable action) {
        assertThatThrownBy(action::run).isInstanceOfSatisfying(BusinessRuleViolationException.class,
                e -> assertThat(e.code()).isEqualTo("model-attributes-invalid"));
    }

    @Test
    @DisplayName("a tyre needs a size and a ply rating from 1 to 40; battery fields are dropped")
    void tyre() {
        ModelProfile.Attributes a = ModelProfile.TYRE.validate(" 295/80R22.5 ", 16, true, BigDecimal.TEN, BigDecimal.ONE);
        assertThat(a.tyreSize()).isEqualTo("295/80R22.5");
        assertThat(a.plyRating()).isEqualTo(16);
        assertThat(a.capacityAh()).isNull();
        assertThat(a.voltage()).isNull();
        refused(() -> ModelProfile.TYRE.validate(" ", 16, null, null, null));
        refused(() -> ModelProfile.TYRE.validate("10.00R20", null, null, null, null));
        refused(() -> ModelProfile.TYRE.validate("10.00R20", 0, null, null, null));
        refused(() -> ModelProfile.TYRE.validate("10.00R20", 41, null, null, null));
    }

    @Test
    @DisplayName("a battery needs a capacity and a voltage above zero; tyre fields are dropped")
    void battery() {
        ModelProfile.Attributes a = ModelProfile.BATTERY.validate("x", 3, true, new BigDecimal("150"), new BigDecimal("12"));
        assertThat(a.capacityAh()).isEqualByComparingTo("150");
        assertThat(a.tyreSize()).isNull();
        assertThat(a.plyRating()).isNull();
        refused(() -> ModelProfile.BATTERY.validate(null, null, null, null, new BigDecimal("12")));
        refused(() -> ModelProfile.BATTERY.validate(null, null, null, new BigDecimal("150"), BigDecimal.ZERO));
    }

    @Test
    @DisplayName("no profile carries no attributes")
    void none() {
        ModelProfile.Attributes a = ModelProfile.NONE.validate("x", 3, true, BigDecimal.ONE, BigDecimal.ONE);
        assertThat(a).isEqualTo(new ModelProfile.Attributes(null, null, null, null, null));
    }
}
