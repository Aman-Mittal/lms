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

import com.lms.shared.error.BusinessRuleViolationException;

/**
 * Where an item is in its life, and the table of moves between states.
 *
 * <p>ASSIGNED is entered by assigning and left by returning or transferring, never by a status
 * action, because it carries a holder. Scrapped and sold are final.
 */
public enum AssetStatus {
    IN_STOCK, ASSIGNED, DAMAGED, LOST, UNDER_REPAIR, SCRAPPED, SOLD;

    /** The states reachable from this one, by any action. */
    public Set<AssetStatus> next() {
        return switch (this) {
            case IN_STOCK -> EnumSet.of(ASSIGNED, DAMAGED, LOST, UNDER_REPAIR, SCRAPPED, SOLD);
            case ASSIGNED -> EnumSet.of(IN_STOCK, DAMAGED, LOST, UNDER_REPAIR, SCRAPPED, SOLD);
            // Found again, or written off.
            case LOST -> EnumSet.of(IN_STOCK, SCRAPPED);
            case DAMAGED -> EnumSet.of(IN_STOCK, UNDER_REPAIR, LOST, SCRAPPED, SOLD);
            // Repaired or retreaded, found beyond repair, or given up on.
            case UNDER_REPAIR -> EnumSet.of(IN_STOCK, DAMAGED, SCRAPPED, SOLD);
            case SCRAPPED, SOLD -> EnumSet.noneOf(AssetStatus.class);
        };
    }

    public boolean isFinal() {
        return next().isEmpty();
    }

    /** Refuses a move the table does not list, naming the states and saying whether the item is finished. */
    public void requireMoveTo(AssetStatus target) {
        if (!next().contains(target)) {
            throw new BusinessRuleViolationException(isFinal() ? "asset-final" : "asset-transition-refused",
                    isFinal()
                            ? "The asset is " + this + " and its status can no longer change"
                            : "An asset that is " + this + " cannot become " + target);
        }
    }
}
