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

import com.lms.shared.error.BusinessRuleViolationException;

/**
 * The dates a fuel rate holds, inclusive at both ends; no end date means it holds until it is closed.
 *
 * <p>Rates for one key (branch, storage location, grade) may not overlap. Adding a rate may close the one that
 * is open-ended and began earlier, the day before the new one starts; any other overlap is refused. The database
 * holds the same rule with an exclusion constraint; this is the one place it is worked out first, so the refusal
 * can say which rate is in the way.
 */
public record FuelRateWindow(LocalDate from, LocalDate to) {

    public FuelRateWindow {
        if (from == null) {
            throw new BusinessRuleViolationException("fuel-rate-from-required", "A fuel rate needs an effective-from date");
        }
        if (to != null && to.isBefore(from)) {
            throw new BusinessRuleViolationException("fuel-rate-range-invalid",
                    "The effective-to date " + to + " is before the effective-from date " + from);
        }
    }

    public boolean contains(LocalDate day) {
        return !day.isBefore(from) && (to == null || !day.isAfter(to));
    }

    public boolean overlaps(FuelRateWindow other) {
        boolean startsBeforeOtherEnds = other.to == null || !from.isAfter(other.to);
        boolean otherStartsBeforeEnd = to == null || !other.from.isAfter(to);
        return startsBeforeOtherEnds && otherStartsBeforeEnd;
    }

    /** A rate already held: its id and dates. */
    public record Held(UUID id, FuelRateWindow window) {
    }

    /** What adding a rate does to the ones held: nothing, or closes one at a date. */
    public record Plan(UUID closeId, LocalDate closeOn) {

        public boolean closesAnother() {
            return closeId != null;
        }
    }

    /**
     * Decides how {@code wanted} fits among {@code held}.
     *
     * @throws BusinessRuleViolationException {@code fuel-rate-overlap} when it overlaps a rate that cannot be closed
     */
    public static Plan plan(List<Held> held, FuelRateWindow wanted) {
        List<Held> clashes = held.stream().filter(h -> h.window().overlaps(wanted)).toList();
        if (clashes.isEmpty()) {
            return new Plan(null, null);
        }
        if (clashes.size() == 1) {
            Held only = clashes.get(0);
            if (only.window().to() == null && only.window().from().isBefore(wanted.from())) {
                return new Plan(only.id(), wanted.from().minusDays(1));
            }
        }
        FuelRateWindow first = clashes.get(0).window();
        throw new BusinessRuleViolationException("fuel-rate-overlap",
                "A rate already holds from " + first.from() + (first.to() == null ? " onwards" : " to " + first.to())
                        + "; the new rate would overlap it");
    }
}
