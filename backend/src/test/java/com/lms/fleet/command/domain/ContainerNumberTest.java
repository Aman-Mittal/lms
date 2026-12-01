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
import org.junit.jupiter.params.provider.ValueSource;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** ISO 6346 container numbers and the plausibility check on wagon numbers. */
class ContainerNumberTest {

    @ParameterizedTest
    @ValueSource(strings = {"CSQU3054383", "csqu 305438-3", "MSKU9070323", "TGHU6540343"})
    @DisplayName("a number with the right check digit is accepted, in any case and with spaces or hyphens")
    void valid(String raw) {
        assertThat(ContainerNumber.requireContainer(raw)).matches("[A-Z]{4}[0-9]{7}");
    }

    @Test
    @DisplayName("the check digit is worked out from the first ten characters")
    void checkDigit() {
        assertThat(ContainerNumber.checkDigit("CSQU305438")).isEqualTo(3);
        assertThat(ContainerNumber.checkDigit("MSKU907032")).isEqualTo(3);
        assertThat(ContainerNumber.checkDigit("not a number")).isEqualTo(-1);
    }

    @Test
    @DisplayName("a wrong check digit is refused, saying what it should be")
    void wrongDigit() {
        assertThatThrownBy(() -> ContainerNumber.requireContainer("CSQU3054384"))
                .isInstanceOfSatisfying(BusinessRuleViolationException.class, e -> {
                    assertThat(e.code()).isEqualTo("container-number-invalid");
                    assertThat(e.getMessage()).contains("should be 3");
                });
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "CSQU305438", "CSQX3054383", "1234567890A", "CSQU30543831"})
    @DisplayName("a number of the wrong shape is refused")
    void wrongShape(String raw) {
        assertThatThrownBy(() -> ContainerNumber.requireContainer(raw))
                .isInstanceOfSatisfying(BusinessRuleViolationException.class,
                        e -> assertThat(e.code()).isEqualTo("container-number-invalid"));
    }

    @Test
    @DisplayName("a wagon number is kept in capitals once it is four to twenty letters and digits")
    void wagon() {
        assertThat(ContainerNumber.requireWagon(" wg-1234 5678 ")).isEqualTo("WG12345678");
        assertThatThrownBy(() -> ContainerNumber.requireWagon("ab"))
                .isInstanceOfSatisfying(BusinessRuleViolationException.class,
                        e -> assertThat(e.code()).isEqualTo("wagon-number-invalid"));
        assertThatThrownBy(() -> ContainerNumber.requireWagon("WAGON#1"))
                .isInstanceOf(BusinessRuleViolationException.class);
    }
}
