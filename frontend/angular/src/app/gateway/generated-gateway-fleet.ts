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

import { Injector, inject } from '@angular/core';
import type {
  AssetStatus, FleetAssetDraft, FleetAssetFilter, FleetAssetPage, FleetAssetParticulars, FleetBulkItem, FleetBulkOutcome,
  FleetMovementPage, FleetTypeDraft, FleetTypeEdit, FleetTypeRow, HolderChoice,
} from '../../../../shared/fleet-assets';
import type { FleetAdapter } from './fleet-adapter';
import { GeneratedGatewayConsignmentBulk } from './generated-gateway-consignment-bulk';

/**
 * The fleet assets desk. Thin on purpose: the generated service and the mapping live in fleet-adapter.ts, imported on first use,
 * so the root gateway (and the initial bundle) carries none of it.
 */
export abstract class GeneratedGatewayFleet extends GeneratedGatewayConsignmentBulk {
  private readonly fleetInjector = inject(Injector);

  private async fleetAdapter(): Promise<FleetAdapter> {
    const { FleetAdapter: Adapter } = await import('./fleet-adapter');
    return new Adapter(this.fleetInjector, (request, map) => this.call(request, map));
  }

  async fleetTypes(category: string, status: string, q: string): Promise<FleetTypeRow[]> {
    return (await this.fleetAdapter()).types(category, status, q);
  }
  async createFleetType(draft: FleetTypeDraft): Promise<string> { return (await this.fleetAdapter()).createType(draft); }
  async updateFleetType(id: string, version: number, edit: FleetTypeEdit): Promise<void> {
    return (await this.fleetAdapter()).updateType(id, version, edit);
  }
  async setFleetTypeActive(id: string, version: number, active: boolean, reason: string): Promise<void> {
    return (await this.fleetAdapter()).setTypeActive(id, version, active, reason);
  }
  async fleetAssets(filter: FleetAssetFilter, cursor?: string): Promise<FleetAssetPage> {
    return (await this.fleetAdapter()).assets(filter, cursor);
  }
  async createFleetAsset(draft: FleetAssetDraft): Promise<string> { return (await this.fleetAdapter()).createAsset(draft); }
  async addFleetContainer(orgUnitId: string, containerNo: string): Promise<string> {
    return (await this.fleetAdapter()).addContainer(orgUnitId, containerNo);
  }
  async addFleetWagon(orgUnitId: string, wagonNo: string): Promise<string> {
    return (await this.fleetAdapter()).addWagon(orgUnitId, wagonNo);
  }
  async updateFleetAsset(id: string, version: number, particulars: FleetAssetParticulars): Promise<void> {
    return (await this.fleetAdapter()).updateAsset(id, version, particulars);
  }
  async assignFleetAsset(id: string, version: number, holder: HolderChoice, odometerKm: number | null, reason: string):
    Promise<void> {
    return (await this.fleetAdapter()).assign(id, version, holder, odometerKm, reason);
  }
  async transferFleetAsset(id: string, version: number, holder: HolderChoice, removalKm: number | null,
                           fitKm: number | null, reason: string): Promise<void> {
    return (await this.fleetAdapter()).transfer(id, version, holder, removalKm, fitKm, reason);
  }
  async returnFleetAsset(id: string, version: number, odometerKm: number | null, reason: string): Promise<void> {
    return (await this.fleetAdapter()).giveBack(id, version, odometerKm, reason);
  }
  async changeFleetAssetStatus(id: string, version: number, status: AssetStatus, reason: string, odometerKm: number | null):
    Promise<void> {
    return (await this.fleetAdapter()).changeStatus(id, version, status, reason, odometerKm);
  }
  async fleetAssetHistory(id: string, cursor?: string): Promise<FleetMovementPage> {
    return (await this.fleetAdapter()).history(id, cursor);
  }
  async bulkAssignFleetAssets(items: FleetBulkItem[], reason: string): Promise<FleetBulkOutcome[]> {
    return (await this.fleetAdapter()).bulkAssign(items, reason);
  }
}
