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
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import com.lms.fleet.command.domain.CostLayers.Consumption;
import com.lms.fleet.command.domain.CostLayers.Layer;
import com.lms.shared.error.BusinessRuleViolationException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** What a draw from stock cost, layer by layer, first in first out and last in first out. */
class CostLayersTest {

    private static Layer layer(String day, long seq, String remaining, String cost) {
        return new Layer(UUID.randomUUID(), LocalDate.parse(day), seq, new BigDecimal(remaining), new BigDecimal(cost));
    }

    private final List<Layer> layers = List.of(
            layer("2026-01-01", 1, "10", "100.0000"),
            layer("2026-02-01", 2, "10", "120.0000"),
            layer("2026-03-01", 3, "5", "150.0000"));

    @Test
    @DisplayName("FIFO draws the oldest layer first, and a draw that spans layers costs each part at its own price")
    void fifo() {
        Consumption c = CostLayers.consume(layers, new BigDecimal("14"), CostingMethod.FIFO);
        assertThat(c.taken()).extracting(CostLayers.Taken::quantity)
                .containsExactly(new BigDecimal("10"), new BigDecimal("4"));
        assertThat(c.totalCost()).isEqualByComparingTo("1480.0000");
        assertThat(c.averageUnitCost()).isEqualByComparingTo("105.7143");
        assertThat(c.quantity()).isEqualByComparingTo("14");
    }

    @Test
    @DisplayName("LIFO draws the newest layer first")
    void lifo() {
        Consumption c = CostLayers.consume(layers, new BigDecimal("8"), CostingMethod.LIFO);
        assertThat(c.taken()).extracting(CostLayers.Taken::unitCost)
                .containsExactly(new BigDecimal("150.0000"), new BigDecimal("120.0000"));
        assertThat(c.totalCost()).isEqualByComparingTo("1110.0000");
    }

    @Test
    @DisplayName("the layer order does not depend on the order they are given in; a tie on date is broken by sequence")
    void orderedByDateThenSequence() {
        Layer a = layer("2026-01-01", 2, "5", "10.0000");
        Layer b = layer("2026-01-01", 1, "5", "20.0000");
        assertThat(CostLayers.consume(List.of(a, b), new BigDecimal("5"), CostingMethod.FIFO).totalCost())
                .isEqualByComparingTo("100.0000");
        assertThat(CostLayers.consume(List.of(b, a), new BigDecimal("5"), CostingMethod.LIFO).totalCost())
                .isEqualByComparingTo("50.0000");
    }

    @Test
    @DisplayName("a draw of more than is held is refused, and says how much there is")
    void insufficient() {
        assertThatThrownBy(() -> CostLayers.consume(layers, new BigDecimal("25.001"), CostingMethod.FIFO))
                .isInstanceOfSatisfying(BusinessRuleViolationException.class, e -> {
                    assertThat(e.code()).isEqualTo("insufficient-stock");
                    assertThat(e.getMessage()).contains("25");
                });
    }

    @Test
    @DisplayName("an exact draw uses everything; empty layers are ignored; decimals are kept")
    void exactAndDecimal() {
        assertThat(CostLayers.consume(layers, new BigDecimal("25"), CostingMethod.FIFO).taken()).hasSize(3);
        Layer empty = layer("2026-01-01", 1, "0", "1.0000");
        Layer litres = layer("2026-01-02", 2, "40.5", "90.1234");
        Consumption c = CostLayers.consume(List.of(empty, litres), new BigDecimal("12.345"), CostingMethod.FIFO);
        assertThat(c.taken()).hasSize(1);
        assertThat(c.totalCost()).isEqualByComparingTo("1112.5734");
    }

    @Test
    @DisplayName("a quantity that is not positive is a programming error, not a refusal")
    void positiveOnly() {
        assertThatThrownBy(() -> CostLayers.consume(layers, BigDecimal.ZERO, CostingMethod.FIFO))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
