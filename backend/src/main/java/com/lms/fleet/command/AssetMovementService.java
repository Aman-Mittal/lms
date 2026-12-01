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

import com.lms.fleet.command.FleetAssets.Movement;
import com.lms.fleet.command.domain.AssetItem;
import com.lms.fleet.command.domain.AssetStatus;
import com.lms.fleet.command.domain.AssetType;
import com.lms.fleet.command.domain.HolderKind;
import com.lms.fleet.command.domain.HolderRef;
import com.lms.fleet.command.domain.MovementType;
import com.lms.shared.error.BusinessRuleViolationException;
import com.lms.shared.error.ResourceNotFoundException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Assigning, transferring, returning and changing the status of one item, each a single transaction that
 * appends one row to the ledger; the database moves the item to match.
 *
 * <p>The item is locked first, so two movements of it run one after the other and each is judged against what
 * the other left. The rules are written here so a refusal reads as a business rule, and repeated in the
 * trigger so they hold against a writer that did not come through here.
 */
@Service
public class AssetMovementService {

    private static final String MANAGE_ITEM =
            "hasAuthority('FLEET_ASSET_MANAGE') and @abac.permits('FLEET_ASSET_MANAGE', 'FLEET_ASSET', #id)";
    private static final String MANAGE_ITEM_AND_HOLDER = MANAGE_ITEM
            + " and @abac.permits('FLEET_ASSET_MANAGE', 'FLEET_HOLDER_' + #holder.kind().name(), #holder.id())";

    private final FleetAssets assets;
    private final FleetHolders holders;

    AssetMovementService(FleetAssets assets, FleetHolders holders) {
        this.assets = assets;
        this.holders = holders;
    }

    /**
     * Puts an item that is in stock in the hands of a holder the type allows. For an odometer-tracked type
     * going on a vehicle, {@code odometerKm} is the vehicle's reading at fitting.
     */
    @Transactional
    @PreAuthorize(MANAGE_ITEM_AND_HOLDER)
    public void assign(UUID id, Long expectedVersion, HolderRef holder, Long odometerKm, String reason) {
        AssetItem item = lock(id, expectedVersion);
        AssetType type = typeOf(item);
        if (item.status() != AssetStatus.IN_STOCK) {
            throw new BusinessRuleViolationException(item.status() == AssetStatus.ASSIGNED
                    ? "asset-already-assigned" : "asset-not-in-stock",
                    item.status() == AssetStatus.ASSIGNED
                            ? "Asset " + item.assetNo() + " is held by a " + item.holder().kind() + "; transfer it, or return it first"
                            : "Asset " + item.assetNo() + " is " + item.status() + ", not in stock, and cannot be assigned");
        }
        type.requireAllows(holder.kind());
        holders.require(holder);
        Long fit = fitReading(type, holder, odometerKm);
        assets.append(item.tenantId(), new Movement(id, MovementType.ASSIGN, AssetStatus.IN_STOCK, AssetStatus.ASSIGNED,
                null, holder, null, fit, null, text(reason)));
    }

    /**
     * Moves an assigned item to another holder in one step. Leaving a vehicle takes the removal odometer, which
     * must not be below the fitting reading; arriving on a vehicle takes the new fitting reading.
     */
    @Transactional
    @PreAuthorize(MANAGE_ITEM_AND_HOLDER)
    public void transfer(UUID id, Long expectedVersion, HolderRef holder, Long removalOdometerKm,
                         Long fitOdometerKm, String reason) {
        AssetItem item = lock(id, expectedVersion);
        AssetType type = typeOf(item);
        requireAssigned(item);
        if (item.holder().equals(holder)) {
            throw new BusinessRuleViolationException("holder-unchanged",
                    "Asset " + item.assetNo() + " is already held by that " + holder.kind());
        }
        type.requireAllows(holder.kind());
        holders.require(holder);
        Long run = removal(type, item, removalOdometerKm);
        Long fit = fitReading(type, holder, fitOdometerKm);
        assets.append(item.tenantId(), new Movement(id, MovementType.TRANSFER, AssetStatus.ASSIGNED, AssetStatus.ASSIGNED,
                item.holder(), holder, removalOdometerKm, fit, run, text(reason)));
    }

    /** Takes an assigned item back into stock; off a tracked vehicle it takes the removal odometer. */
    @Transactional
    @PreAuthorize(MANAGE_ITEM)
    public void giveBack(UUID id, Long expectedVersion, Long odometerKm, String reason) {
        AssetItem item = lock(id, expectedVersion);
        AssetType type = typeOf(item);
        requireAssigned(item);
        Long run = removal(type, item, odometerKm);
        assets.append(item.tenantId(), new Movement(id, MovementType.RETURN, AssetStatus.ASSIGNED, AssetStatus.IN_STOCK,
                item.holder(), null, odometerKm, null, run, text(reason)));
    }

    /**
     * Moves an item along the status table (damaged, lost, found, under repair, scrapped, sold), with a reason.
     * An item that is assigned leaves its holder when it goes out of service. ASSIGNED is not a target here, and
     * an assigned item is returned, not set back to in stock.
     */
    @Transactional
    @PreAuthorize(MANAGE_ITEM)
    public void changeStatus(UUID id, Long expectedVersion, AssetStatus target, String reason, Long odometerKm) {
        if (reason == null || reason.isBlank()) {
            throw new IllegalArgumentException("A reason is required");
        }
        if (target == null) {
            throw new IllegalArgumentException("A status is required");
        }
        AssetItem item = lock(id, expectedVersion);
        AssetType type = typeOf(item);
        item.status().requireMoveTo(target);
        if (target == AssetStatus.ASSIGNED) {
            throw new BusinessRuleViolationException("asset-use-assignment",
                    "An asset becomes ASSIGNED by being assigned to a holder, not by a status change");
        }
        if (item.status() == AssetStatus.ASSIGNED && target == AssetStatus.IN_STOCK) {
            throw new BusinessRuleViolationException("asset-use-return",
                    "Asset " + item.assetNo() + " is held; return it to put it back in stock");
        }
        Long run = item.status() == AssetStatus.ASSIGNED ? removal(type, item, odometerKm) : null;
        assets.append(item.tenantId(), new Movement(id, MovementType.STATUS_CHANGE, item.status(), target, item.holder(),
                null, item.status() == AssetStatus.ASSIGNED ? odometerKm : null, null, run, reason.strip()));
    }

    // ------------------------------------------------------------------ rules

    private AssetItem lock(UUID id, Long expectedVersion) {
        AssetItem item = assets.lockItem(id).orElseThrow(() -> new ResourceNotFoundException("Asset", id));
        if (expectedVersion != null && (item.version() == null || !item.version().equals(expectedVersion))) {
            throw new OptimisticLockingFailureException("Asset " + item.assetNo() + " changed since it was read");
        }
        return item;
    }

    private AssetType typeOf(AssetItem item) {
        return assets.findType(item.typeId()).orElseThrow(() -> new ResourceNotFoundException("Asset type", item.typeId()));
    }

    private static void requireAssigned(AssetItem item) {
        if (item.status() != AssetStatus.ASSIGNED) {
            throw new BusinessRuleViolationException("asset-not-assigned",
                    "Asset " + item.assetNo() + " is " + item.status() + ", not assigned to anyone");
        }
    }

    /** The reading an item is fitted at: required for a tracked type going on a vehicle, otherwise none. */
    private static Long fitReading(AssetType type, HolderRef holder, Long odometerKm) {
        if (!type.odometerTracked() || holder.kind() != HolderKind.VEHICLE) {
            return null;
        }
        if (odometerKm == null) {
            throw new BusinessRuleViolationException("odometer-required",
                    "Fitting " + type.code() + " to a vehicle needs the vehicle's odometer reading");
        }
        requireNotNegative(odometerKm);
        return odometerKm;
    }

    /**
     * The distance an item ran on the vehicle it is leaving: the removal reading less the fitting reading.
     * Null when the item is not on a vehicle or its type is not tracked. Refuses a removal reading that is
     * missing or below the fitting reading.
     */
    private static Long removal(AssetType type, AssetItem item, Long removalKm) {
        if (!type.odometerTracked() || item.holder() == null || item.holder().kind() != HolderKind.VEHICLE) {
            return null;
        }
        if (removalKm == null) {
            throw new BusinessRuleViolationException("odometer-required",
                    "Taking " + type.code() + " off a vehicle needs the vehicle's odometer reading");
        }
        requireNotNegative(removalKm);
        long fitted = item.fitOdometerKm() == null ? 0 : item.fitOdometerKm();
        if (removalKm < fitted) {
            throw new BusinessRuleViolationException("odometer-below-fit",
                    "The removal reading " + removalKm + " is below the " + fitted + " the item was fitted at");
        }
        return removalKm - fitted;
    }

    private static void requireNotNegative(long km) {
        if (km < 0) {
            throw new BusinessRuleViolationException("odometer-invalid", "An odometer reading cannot be negative");
        }
    }

    private static String text(String reason) {
        return reason == null || reason.isBlank() ? null : reason.strip();
    }
}
