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

import java.util.List;
import java.util.UUID;

import com.lms.fleet.command.AssetBulkService.AssignItem;
import com.lms.fleet.command.AssetBulkService.ItemResult;
import com.lms.fleet.command.AssetBulkService.Outcome;
import com.lms.fleet.command.domain.HolderKind;
import com.lms.fleet.command.domain.HolderRef;
import com.lms.shared.error.BusinessRuleViolationException;
import com.lms.shared.error.ResourceNotFoundException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.security.access.AccessDeniedException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;

/** Bulk assignment: each item on its own, and the answer says which went through and why the others did not. */
class AssetBulkServiceTest {

    private final AssetMovementService movements = mock(AssetMovementService.class);
    private final AssetBulkService bulk = new AssetBulkService(movements);

    private static AssignItem item(UUID id) {
        return new AssignItem(id, new HolderRef(HolderKind.BRANCH, UUID.randomUUID()), null);
    }

    @Test
    @DisplayName("one bad row does not fail the batch; every item is answered in the order asked")
    void perItemResults() {
        AssignItem ok = item(UUID.randomUUID());
        AssignItem taken = item(UUID.randomUUID());
        AssignItem missing = item(UUID.randomUUID());
        AssignItem foreign = item(UUID.randomUUID());
        AssignItem stale = item(UUID.randomUUID());
        AssignItem odd = item(UUID.randomUUID());
        doThrow(new BusinessRuleViolationException("asset-already-assigned", "Already held"))
                .when(movements).assign(taken.assetId(), null, taken.holder(), null, "batch");
        doThrow(new ResourceNotFoundException("Asset", missing.assetId()))
                .when(movements).assign(missing.assetId(), null, missing.holder(), null, "batch");
        doThrow(new AccessDeniedException("no")).when(movements)
                .assign(foreign.assetId(), null, foreign.holder(), null, "batch");
        doThrow(new OptimisticLockingFailureException("moved")).when(movements)
                .assign(stale.assetId(), null, stale.holder(), null, "batch");
        doThrow(new IllegalArgumentException("odd")).when(movements)
                .assign(odd.assetId(), null, odd.holder(), null, "batch");

        List<ItemResult> results = bulk.assignAll(List.of(ok, taken, missing, foreign, stale, odd), "batch");

        assertThat(results).extracting(ItemResult::assetId)
                .containsExactly(ok.assetId(), taken.assetId(), missing.assetId(), foreign.assetId(), stale.assetId(),
                        odd.assetId());
        assertThat(results).extracting(ItemResult::outcome).containsExactly(Outcome.ASSIGNED, Outcome.REFUSED,
                Outcome.REFUSED, Outcome.REFUSED, Outcome.REFUSED, Outcome.REFUSED);
        assertThat(results).extracting(ItemResult::code).containsExactly(null, "asset-already-assigned", "not-found",
                "access-denied", "concurrent-modification", "invalid-request");
    }
}
