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
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;

import com.lms.shared.error.BusinessRuleViolationException;

/**
 * Works out what a quantity drawn from stock cost, from the receipt layers it is drawn from.
 *
 * <p>Each layer is a receipt (or a return, a transfer in, a positive adjustment) with what is left of it and
 * the unit cost it came in at. FIFO takes from the oldest layer first, LIFO from the newest. A draw that spans
 * layers is costed layer by layer, so a unit never costs a price it was not bought at.
 */
public final class CostLayers {

    /** Money is kept to four decimals, as the ledger columns are. */
    public static final int COST_SCALE = 4;
    public static final int QUANTITY_SCALE = 3;

    private CostLayers() {
    }

    /** A layer as it stands: what is left of it, and its unit cost. {@code seq} breaks a tie between receipts of one day. */
    public record Layer(UUID id, LocalDate receivedOn, long seq, BigDecimal remaining, BigDecimal unitCost) {
    }

    /** A part of a layer used by a draw. */
    public record Taken(UUID layerId, LocalDate receivedOn, BigDecimal quantity, BigDecimal unitCost) {

        public BigDecimal cost() {
            return quantity.multiply(unitCost).setScale(COST_SCALE, RoundingMode.HALF_UP);
        }
    }

    /** Everything a draw used, in the order it used it. */
    public record Consumption(List<Taken> taken) {

        public Consumption {
            taken = List.copyOf(taken);
        }

        public BigDecimal quantity() {
            return taken.stream().map(Taken::quantity).reduce(BigDecimal.ZERO, BigDecimal::add);
        }

        public BigDecimal totalCost() {
            return taken.stream().map(Taken::cost).reduce(BigDecimal.ZERO, BigDecimal::add);
        }

        /** The cost per unit across the whole draw. */
        public BigDecimal averageUnitCost() {
            BigDecimal quantity = quantity();
            return quantity.signum() == 0 ? BigDecimal.ZERO
                    : totalCost().divide(quantity, COST_SCALE, RoundingMode.HALF_UP);
        }
    }

    /**
     * Draws {@code quantity} from the layers by the method.
     *
     * @throws BusinessRuleViolationException {@code insufficient-stock} when the layers do not hold that much
     */
    public static Consumption consume(List<Layer> layers, BigDecimal quantity, CostingMethod method) {
        if (quantity == null || quantity.signum() <= 0) {
            throw new IllegalArgumentException("A quantity to draw must be positive");
        }
        Comparator<Layer> oldestFirst = Comparator.comparing(Layer::receivedOn).thenComparingLong(Layer::seq);
        List<Layer> ordered = new ArrayList<>(layers.stream().filter(l -> l.remaining().signum() > 0).toList());
        ordered.sort(method == CostingMethod.LIFO ? oldestFirst.reversed() : oldestFirst);
        BigDecimal available = ordered.stream().map(Layer::remaining).reduce(BigDecimal.ZERO, BigDecimal::add);
        if (available.compareTo(quantity) < 0) {
            throw new BusinessRuleViolationException("insufficient-stock",
                    "Only " + available.stripTrailingZeros().toPlainString() + " on hand; "
                            + quantity.stripTrailingZeros().toPlainString() + " asked for");
        }
        List<Taken> taken = new ArrayList<>();
        BigDecimal left = quantity;
        for (Layer layer : ordered) {
            if (left.signum() == 0) {
                break;
            }
            BigDecimal use = layer.remaining().min(left);
            taken.add(new Taken(layer.id(), layer.receivedOn(), use, layer.unitCost()));
            left = left.subtract(use);
        }
        return new Consumption(taken);
    }
}
