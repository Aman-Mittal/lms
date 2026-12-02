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

/**
 * The small typed set of attributes a model carries, by what kind of thing it is: a tyre has a size and a ply
 * rating, a battery a capacity and a voltage, anything else none.
 */
public enum ModelProfile {
    NONE, TYRE, BATTERY;

    /** The attributes of one model; the fields its profile does not use are null. */
    public record Attributes(String tyreSize, Integer plyRating, Boolean tubeless, BigDecimal capacityAh,
                             BigDecimal voltage) {
    }

    /** Checks the attributes against the profile and drops the ones it does not use. */
    public Attributes validate(String tyreSize, Integer plyRating, Boolean tubeless, BigDecimal capacityAh,
                               BigDecimal voltage) {
        switch (this) {
            case TYRE -> {
                if (tyreSize == null || tyreSize.isBlank()) {
                    throw invalid("A tyre model needs a size");
                }
                if (plyRating == null || plyRating < 1 || plyRating > 40) {
                    throw invalid("A tyre model needs a ply rating from 1 to 40");
                }
                return new Attributes(tyreSize.strip(), plyRating, tubeless, null, null);
            }
            case BATTERY -> {
                if (capacityAh == null || capacityAh.signum() <= 0) {
                    throw invalid("A battery model needs a capacity in Ah above zero");
                }
                if (voltage == null || voltage.signum() <= 0) {
                    throw invalid("A battery model needs a voltage above zero");
                }
                return new Attributes(null, null, null, capacityAh, voltage);
            }
            default -> {
                return new Attributes(null, null, null, null, null);
            }
        }
    }

    private static BusinessRuleViolationException invalid(String message) {
        return new BusinessRuleViolationException("model-attributes-invalid", message);
    }
}
