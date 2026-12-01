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

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;

import com.lms.fleet.command.domain.HolderRef;
import com.lms.shared.error.BusinessRuleViolationException;
import com.lms.shared.error.ResourceNotFoundException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;

/**
 * Assigns many items in one request, each on its own: one bad row does not fail the batch.
 *
 * <p>Each item runs through {@link AssetMovementService#assign}, in its own transaction and under its own
 * access check, one after another, so the request holds one connection at a time and a refused item leaves
 * nothing behind. The answer names every item's outcome in the order asked, with the code one request would
 * have given.
 */
@Service
public class AssetBulkService {

    public static final int MAX_ITEMS = 200;

    public enum Outcome {
        ASSIGNED, REFUSED
    }

    /** One item to assign. */
    public record AssignItem(UUID assetId, HolderRef holder, Long odometerKm) {
    }

    /** What became of one item. */
    public record ItemResult(UUID assetId, Outcome outcome, String code, String message) {
    }

    private final AssetMovementService movements;

    AssetBulkService(AssetMovementService movements) {
        this.movements = movements;
    }

    @PreAuthorize("hasAuthority('FLEET_ASSET_MANAGE')")
    public List<ItemResult> assignAll(List<AssignItem> items, String reason) {
        List<ItemResult> results = new ArrayList<>(items.size());
        for (AssignItem item : items) {
            results.add(attempt(item.assetId(), () -> {
                movements.assign(item.assetId(), null, item.holder(), item.odometerKm(), reason);
                return new ItemResult(item.assetId(), Outcome.ASSIGNED, null, null);
            }));
        }
        return results;
    }

    private static ItemResult attempt(UUID id, Supplier<ItemResult> action) {
        try {
            return action.get();
        } catch (BusinessRuleViolationException e) {
            return refused(id, e.code(), e.getMessage());
        } catch (ResourceNotFoundException e) {
            return refused(id, "not-found", e.getMessage());
        } catch (AccessDeniedException e) {
            return refused(id, "access-denied", "You may not assign this asset to that holder");
        } catch (IllegalArgumentException e) {
            return refused(id, "invalid-request", e.getMessage());
        } catch (OptimisticLockingFailureException e) {
            return refused(id, "concurrent-modification", "The asset moved while this was being done; read it again");
        } catch (DuplicateKeyException e) {
            return refused(id, "duplicate-resource", "That movement was already recorded");
        }
    }

    private static ItemResult refused(UUID id, String code, String message) {
        return new ItemResult(id, Outcome.REFUSED, code, message);
    }
}
