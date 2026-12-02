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
  FuelRateDraft, FuelRateFilter, FuelRateRow, MaterialGroupRow, ModelDraft, ModelEdit, ModelRow, StockBalanceRow, StockDraft,
  StockMovementFilter, StockMovementRow, StockPage, StockResult, VehicleIssueRow,
} from '../../../../shared/fleet-stock';
import type { FleetStockAdapter } from './fleet-stock-adapter';
import { GeneratedGatewayFleet } from './generated-gateway-fleet';

/**
 * The fleet stock tab, the fuel rates tab and the models admin. Thin on purpose: the generated service and the mapping live in
 * fleet-stock-adapter.ts, imported on first use, so the root gateway (and the initial bundle) carries none of it.
 */
export abstract class GeneratedGatewayFleetStock extends GeneratedGatewayFleet {
  private readonly stockInjector = inject(Injector);

  private async stockAdapter(): Promise<FleetStockAdapter> {
    const { FleetStockAdapter: Adapter } = await import('./fleet-stock-adapter');
    return new Adapter(this.stockInjector, (request, map) => this.call(request, map));
  }

  async fleetStockBalances(branchId: string, typeId: string, cursor?: string): Promise<StockPage<StockBalanceRow>> {
    return (await this.stockAdapter()).balances(branchId, typeId, cursor);
  }
  async fleetStockMovements(filter: StockMovementFilter, cursor?: string): Promise<StockPage<StockMovementRow>> {
    return (await this.stockAdapter()).movements(filter, cursor);
  }
  async fleetVehicleIssues(from: string, to: string, cursor?: string): Promise<StockPage<VehicleIssueRow>> {
    return (await this.stockAdapter()).vehicleIssues(from, to, cursor);
  }
  async fleetStockAct(draft: StockDraft): Promise<StockResult> { return (await this.stockAdapter()).act(draft); }
  async fleetFuelRates(filter: FuelRateFilter, cursor?: string): Promise<StockPage<FuelRateRow>> {
    return (await this.stockAdapter()).fuelRates(filter, cursor);
  }
  async createFleetFuelRate(draft: FuelRateDraft): Promise<string> { return (await this.stockAdapter()).createFuelRate(draft); }
  async fleetApplicableRate(orgUnitId: string, fuelGrade: string, storageLocation: string, on: string): Promise<FuelRateRow | null> {
    return (await this.stockAdapter()).applicableRate(orgUnitId, fuelGrade, storageLocation, on);
  }
  async fleetGroups(status: string, q: string): Promise<MaterialGroupRow[]> { return (await this.stockAdapter()).groups(status, q); }
  async createFleetGroup(code: string, name: string): Promise<string> { return (await this.stockAdapter()).createGroup(code, name); }
  async updateFleetGroup(id: string, version: number, name: string): Promise<void> {
    return (await this.stockAdapter()).updateGroup(id, version, name);
  }
  async setFleetGroupActive(id: string, version: number, active: boolean, reason: string): Promise<void> {
    return (await this.stockAdapter()).setGroupActive(id, version, active, reason);
  }
  async fleetModels(typeId: string, groupId: string, status: string, q: string): Promise<ModelRow[]> {
    return (await this.stockAdapter()).models(typeId, groupId, status, q);
  }
  async createFleetModel(draft: ModelDraft): Promise<string> { return (await this.stockAdapter()).createModel(draft); }
  async updateFleetModel(id: string, version: number, edit: ModelEdit): Promise<void> {
    return (await this.stockAdapter()).updateModel(id, version, edit);
  }
  async setFleetModelActive(id: string, version: number, active: boolean, reason: string): Promise<void> {
    return (await this.stockAdapter()).setModelActive(id, version, active, reason);
  }
}
