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
package com.lms.fleet.query;

import java.util.Map;
import java.util.UUID;

import com.lms.identity.access.ResourceAttributeProvider;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * What access policies may know about a fleet asset, and about the holder it is going to.
 *
 * <p>Only where each lives: the organisational unit the item belongs to, and the unit of the branch,
 * vehicle, driver or trip named as the holder. A policy ("only inside your own subtree") then judges both
 * the item and where it is going. An id that is not this tenant's reads as no record, and the service
 * refuses it as not found.
 */
@Configuration(proxyBeanMethods = false)
class FleetAccessAttributes {

    /** One provider: a resource type, and a query that answers the unit of the record with that id. */
    private record UnitOf(String resourceType, String sql, JdbcClient jdbc) implements ResourceAttributeProvider {

        @Override
        public Map<String, Object> attributesOf(UUID id) {
            return jdbc.sql(sql).param("id", id).query(UUID.class).optional()
                    .<Map<String, Object>>map(unit -> Map.of("orgUnitId", unit))
                    .orElseGet(Map::of);
        }
    }

    @Bean
    ResourceAttributeProvider fleetAssetAttributes(JdbcClient jdbc) {
        return new UnitOf("FLEET_ASSET", "SELECT org_unit_id FROM fleet_asset_item WHERE id = :id", jdbc);
    }

    @Bean
    ResourceAttributeProvider fleetBranchHolderAttributes(JdbcClient jdbc) {
        return new UnitOf("FLEET_HOLDER_BRANCH", "SELECT id FROM org_unit WHERE id = :id", jdbc);
    }

    @Bean
    ResourceAttributeProvider fleetVehicleHolderAttributes(JdbcClient jdbc) {
        return new UnitOf("FLEET_HOLDER_VEHICLE", "SELECT org_unit_id FROM vehicle WHERE id = :id", jdbc);
    }

    @Bean
    ResourceAttributeProvider fleetDriverHolderAttributes(JdbcClient jdbc) {
        return new UnitOf("FLEET_HOLDER_DRIVER", "SELECT org_unit_id FROM driver WHERE id = :id", jdbc);
    }

    @Bean
    ResourceAttributeProvider fleetTripHolderAttributes(JdbcClient jdbc) {
        return new UnitOf("FLEET_HOLDER_TRIP", "SELECT org_unit_id FROM trip WHERE id = :id", jdbc);
    }
}
