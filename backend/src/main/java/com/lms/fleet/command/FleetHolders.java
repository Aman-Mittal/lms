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
package com.lms.fleet.command;

import java.util.UUID;

import com.lms.fleet.command.domain.HolderRef;
import com.lms.shared.error.ResourceNotFoundException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * Confirms that a holder named in a request is a record of the caller's tenant.
 *
 * <p>A foreign key is checked by the database as the table's owner, which row-level security does not
 * bind; so an item could otherwise be assigned to another tenant's vehicle by naming its id. This read
 * runs under the caller's tenant scope, where another tenant's row does not exist: the answer is the same
 * 404 as for an id nobody has.
 */
@Component
class FleetHolders {

    private final JdbcClient jdbc;

    FleetHolders(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    void require(HolderRef holder) {
        String table = switch (holder.kind()) {
            case BRANCH -> "org_unit";
            case VEHICLE -> "vehicle";
            case DRIVER -> "driver";
            case TRIP -> "trip";
        };
        boolean exists = jdbc.sql("SELECT EXISTS (SELECT 1 FROM " + table + " WHERE id = :id)")
                .param("id", holder.id()).query(Boolean.class).single();
        if (!exists) {
            throw new ResourceNotFoundException(holder.kind().name().charAt(0)
                    + holder.kind().name().substring(1).toLowerCase(java.util.Locale.ROOT), holder.id());
        }
    }

    /** Whether the organisational unit belongs to the caller's tenant. */
    void requireUnit(UUID orgUnitId) {
        require(new HolderRef(com.lms.fleet.command.domain.HolderKind.BRANCH, orgUnitId));
    }
}
