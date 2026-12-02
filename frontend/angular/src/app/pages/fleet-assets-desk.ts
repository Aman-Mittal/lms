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

import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiProblem, LmsGateway, type OrgUnitView } from '../gateway/lms-gateway';
import { Session } from '../session';
import { ConfirmHost } from './confirm-dialog';
import { EntityPicker } from './entity-picker';
import { ErrorBanner } from './error-banner';
import { FleetAssetPanel, type FleetRefusal } from './fleet-asset-panel';
import { FleetFuelRates } from './fleet-fuel-rates';
import { FleetModelsAdmin } from './fleet-models-admin';
import { FleetStockTab } from './fleet-stock-tab';
import { FleetTypeAdmin } from './fleet-type-admin';
import { PageHeader } from './page-header';
import { StatusBadge } from './status-badge';
import type { PendingConfirm } from '../../../../shared/confirm';
import {
  ASSET_STATUSES, FLEET_MANAGE_PERMISSION, HOLDER_KINDS, HOLDER_LABELS, HOLDER_PICK_KIND, MAX_BULK_ASSETS, asksFitReading,
  bulkAssignSummary, holderKindsFor, kilometres, stillPicked, type FleetAssetRow, type FleetBulkOutcome, type FleetTypeRow,
  type HolderKind,
} from '../../../../shared/fleet-assets';
import type { ModelRow } from '../../../../shared/fleet-stock';
import { labelFor } from '../../../../shared/format';

/**
 * Fleet assets: the register of numbered items with filters, adding an item or a container or wagon, the selected item's actions and
 * history, and the assignment of many picked items at once, each judged on its own. The type admin sits above it. Every message is
 * shown here, outside the panels, so it survives a panel closing when the lists are read again.
 */
@Component({
  selector: 'app-fleet-assets-desk',
  imports: [ConfirmHost, EntityPicker, ErrorBanner, FleetAssetPanel, FleetFuelRates, FleetModelsAdmin, FleetStockTab, FleetTypeAdmin,
    FormsModule, PageHeader, StatusBadge],
  template: `
    <app-page-header title="Fleet assets" />
    <app-confirm-host [(pending)]="pending" />
    <p class="muted">The carrier's own tyres, batteries, devices, containers and wagons: who holds each one, what state it is in, and
      everything that happened to it.</p>

    @if (done()) { <p class="ok" role="status" data-testid="fa-done">{{ done() }}</p> }
    @if (refusal(); as f) {
      <app-error-banner [message]="f.message" [code]="f.code" testId="fa-error" codeTestId="fa-refusal" />
    }

    <p class="actions" role="tablist" aria-label="Fleet desk sections" data-testid="fa-tabs">
      @for (t of tabs; track t.id) {
        <button type="button" role="tab" [class.link]="tab() !== t.id" [attr.data-testid]="'fa-tab-' + t.id"
                [attr.aria-selected]="tab() === t.id" (click)="tab.set(t.id)">{{ t.label }}</button>
      }
    </p>

    @if (tab() === 'stock') {
      <app-fleet-stock-tab [types]="types()" [units]="unitOptions()" [canManage]="can()" (done)="say($event)" (refused)="refuse($event)"
                           (confirm)="pending.set($event)" />
    }
    @if (tab() === 'fuel') {
      <app-fleet-fuel-rates [units]="unitOptions()" (done)="say($event)" (refused)="refuse($event)" />
    }
    @if (tab() === 'models') {
      <app-fleet-models-admin [types]="types()" [canManage]="can()" (changed)="loadModels()" (confirm)="pending.set($event)" />
    }

    @if (tab() === 'assets') {
    <app-fleet-type-admin (changed)="loadTypes()" (confirm)="pending.set($event)" />

    <section data-testid="fa-register">
      <h2>Register</h2>
      <form ngNativeValidate class="inline" data-testid="fa-search-form" (ngSubmit)="search()">
        <select aria-label="Filter by type" data-testid="fa-filter-type" [value]="filter().typeId"
                (change)="setFilter('typeId', $any($event.target).value)">
          <option value="" [selected]="filter().typeId === ''">Any type</option>
          @for (t of types(); track t.id) { <option [value]="t.id" [selected]="t.id === filter().typeId">{{ t.code }}</option> }
        </select>
        <select aria-label="Filter by status" data-testid="fa-filter-status" [value]="filter().status"
                (change)="setFilter('status', $any($event.target).value)">
          <option value="" [selected]="filter().status === ''">Any status</option>
          @for (s of statuses; track s) { <option [value]="s" [selected]="s === filter().status">{{ label(s) }}</option> }
        </select>
        <select aria-label="Filter by holder kind" data-testid="fa-filter-holder-kind" [value]="filter().holderKind"
                (change)="setFilter('holderKind', $any($event.target).value)">
          <option value="" [selected]="filter().holderKind === ''">Any holder</option>
          @for (k of kinds; track k) { <option [value]="k" [selected]="k === filter().holderKind">{{ holderLabels[k] }}</option> }
        </select>
        <input name="q" placeholder="Number, serial, make or model" aria-label="Search assets" data-testid="fa-search"
               [value]="filter().q" (input)="setFilter('q', $any($event.target).value)" />
        <button type="submit" data-testid="fa-search-go">Find assets</button>
      </form>

      @if (listError()) { <app-error-banner [message]="listError()" testId="fa-list-error" /> }
      @if (rows().length === 0) {
        <p class="muted" data-testid="fa-list-empty">No assets match.</p>
      } @else {
        <p class="muted" data-testid="fa-picked-count">{{ picked().length }} picked</p>
        <div class="table-wrap"><table data-testid="fa-list">
          <thead><tr>
            @if (can()) {
              <th><input type="checkbox" aria-label="Pick all assets on the page" data-testid="fa-pick-all"
                         [checked]="allPicked()" (change)="pickAll($any($event.target).checked)" /></th>
            }
            <th>Number</th><th>Type</th><th>Serial</th><th>Status</th><th>Held by</th><th>Distance</th><th></th>
          </tr></thead>
          <tbody>
            @for (a of rows(); track a.id) {
              <tr data-testid="fa-item" [attr.data-id]="a.id" [attr.data-no]="a.assetNo">
                @if (can()) {
                  <td><input type="checkbox" [attr.aria-label]="'Pick asset ' + a.assetNo" data-testid="fa-pick"
                             [checked]="picked().includes(a.id)" (change)="pick(a.id, $any($event.target).checked)" /></td>
                }
                <td>{{ a.assetNo }}</td><td>{{ a.typeCode }}</td><td>{{ a.serialNo }}</td>
                <td><app-status-badge [value]="a.status" /></td>
                <td>{{ a.holderKind ? holderLabels[a.holderKind] + ' ' + (a.holderLabel || a.holderId) : '—' }}</td>
                <td>{{ a.totalKm }} km</td>
                <td><button type="button" class="link" data-testid="fa-select" [attr.aria-label]="'Select asset ' + a.assetNo"
                            (click)="select(a.id)">Select</button></td>
              </tr>
            }
          </tbody>
        </table></div>
        @if (next()) {
          <p class="actions"><button type="button" data-testid="fa-page-next" (click)="loadMore()">More assets</button></p>
        }
      }
      @if (pickLimit()) { <p class="muted" role="status" data-testid="fa-pick-limit">At most {{ maxPicked }} assets can be picked at once.</p> }

      @if (can() && picked().length > 0) {
        <form ngNativeValidate data-testid="fa-bulk-form" (ngSubmit)="bulkAssign()">
          <h3>Assign the picked assets</h3>
          <div class="inline">
            <select name="kind" aria-label="Assign picked to a" data-testid="fa-bulk-kind" [value]="bulkKind()"
                    (change)="bulkKind.set($any($event.target).value); bulkHolder.set('')">
              @for (k of kinds; track k) { <option [value]="k" [selected]="k === bulkKind()">{{ holderLabels[k] }}</option> }
            </select>
            @for (k of [bulkKind()]; track k) {
              <app-entity-picker [kind]="pickKind(k)" [(value)]="bulkHolder" [placeholder]="holderLabels[k]"
                                 [ariaLabel]="'Assign picked to ' + holderLabels[k]" testId="fa-bulk-holder" [required]="true" />
            }
            @if (askFit(bulkKind())) {
              <input name="odometer" inputmode="numeric" pattern="[0-9]+" placeholder="Odometer (km), for tracked types"
                     aria-label="Odometer for tracked types" data-testid="fa-bulk-odometer" [value]="bulkOdometer()"
                     (input)="bulkOdometer.set($any($event.target).value)" />
            }
            <input name="reason" placeholder="Reason (optional)" aria-label="Bulk assign reason" data-testid="fa-bulk-reason"
                   [value]="bulkReason()" (input)="bulkReason.set($any($event.target).value)" />
          </div>
          <p class="actions"><button type="submit" data-testid="fa-bulk-assign">Assign picked assets</button></p>
        </form>
      }
      @if (bulkDone()) { <p class="ok" role="status" data-testid="fa-bulk-done">{{ bulkDone() }}</p> }
      @if (bulkResults().length > 0) {
        <div class="table-wrap"><table data-testid="fa-bulk-results">
          <thead><tr><th>Asset</th><th>Result</th></tr></thead>
          <tbody>
            @for (r of bulkResults(); track r.assetId) {
              <tr data-testid="fa-bulk-result" [attr.data-id]="r.assetId" [attr.data-outcome]="r.ok ? 'ok' : 'refused'">
                <td>{{ numberOf(r.assetId) }}</td>
                <td>@if (r.ok) { Assigned } @else { <code data-testid="fa-bulk-result-code">{{ r.code }}</code> {{ r.message }} }</td>
              </tr>
            }
          </tbody>
        </table></div>
      }
    </section>

    @if (can()) {
      <section data-testid="fa-add">
        <form ngNativeValidate data-testid="fa-create-form" (ngSubmit)="create()">
          <h2>Add an asset</h2>
          <div class="inline">
            <select name="type" aria-label="Asset type" data-testid="fa-create-type" required [value]="draftType()"
                    (change)="draftType.set($any($event.target).value)">
              <option value="" [selected]="draftType() === ''">Choose a type</option>
              @for (t of numberedTypes(); track t.id) { <option [value]="t.id" [selected]="t.id === draftType()">{{ t.code }}</option> }
            </select>
            <select name="unit" aria-label="Organisational unit" data-testid="fa-create-org-unit" required [value]="unitChoice()"
                    (change)="unitChoice.set($any($event.target).value)">
              @for (u of unitOptions(); track u.id) { <option [value]="u.id" [selected]="u.id === unitChoice()">{{ u.name }}</option> }
            </select>
            <input name="no" placeholder="Asset number" aria-label="Asset number" data-testid="fa-create-no" required
                   [value]="draftNo()" (input)="draftNo.set($any($event.target).value)" />
            <input name="serial" placeholder="Serial number" aria-label="Serial number" data-testid="fa-create-serial"
                   [value]="draftSerial()" (input)="draftSerial.set($any($event.target).value)" />
            <input name="make" placeholder="Make" aria-label="Make" data-testid="fa-create-make" [value]="draftMake()"
                   (input)="draftMake.set($any($event.target).value)" />
            <input name="model" placeholder="Model" aria-label="Model" data-testid="fa-create-model" [value]="draftModel()"
                   (input)="draftModel.set($any($event.target).value)" />
            <select name="modelId" aria-label="Catalogue model" data-testid="fa-create-model-id" [value]="draftModelId()"
                    (change)="draftModelId.set($any($event.target).value)">
              <option value="" [selected]="draftModelId() === ''">No catalogue model</option>
              @for (m of modelsOfDraft(); track m.id) { <option [value]="m.id" [selected]="m.id === draftModelId()">{{ m.code }}</option> }
            </select>
            <input name="purchase" type="date" aria-label="Purchase date" data-testid="fa-create-purchase-date"
                   [value]="draftDate()" (input)="draftDate.set($any($event.target).value)" />
          </div>
          <p class="actions"><button type="submit" data-testid="fa-create">Add asset</button></p>
        </form>
        @if (createError(); as r) {
          <app-error-banner [message]="r.message" [code]="r.code" testId="fa-create-error" codeTestId="fa-create-refusal" />
        }

        <h3>Quick add</h3>
        <form ngNativeValidate class="inline" data-testid="fa-container-form" (ngSubmit)="addContainer()">
          <input name="container" placeholder="Container number (ISO 6346)" aria-label="Container number"
                 data-testid="fa-container-no" required [value]="containerNo()" (input)="containerNo.set($any($event.target).value)" />
          <button type="submit" data-testid="fa-container-add">Add container</button>
        </form>
        <form ngNativeValidate class="inline" data-testid="fa-wagon-form" (ngSubmit)="addWagon()">
          <input name="wagon" placeholder="Wagon number" aria-label="Wagon number" data-testid="fa-wagon-no" required
                 [value]="wagonNo()" (input)="wagonNo.set($any($event.target).value)" />
          <button type="submit" data-testid="fa-wagon-add">Add wagon</button>
        </form>
        @if (quickError(); as r) {
          <app-error-banner [message]="r.message" [code]="r.code" testId="fa-quick-error" codeTestId="fa-quick-refusal" />
        }
      </section>
    }

    @if (selected(); as a) {
      <app-fleet-asset-panel [asset]="a" [types]="types()" [models]="models()" [canManage]="can()" (done)="say($event)"
                             (refused)="refuse($event)" (changed)="reload()" (confirm)="pending.set($event)" />
    }
    }
  `,
})
export class FleetAssetsDesk implements OnInit {
  /** The action waiting for its confirmation, shown by the confirm host in the template. */
  protected readonly pending = signal<PendingConfirm | null>(null);
  private readonly gateway = inject(LmsGateway);
  protected readonly session = inject(Session);

  protected readonly statuses = ASSET_STATUSES;
  protected readonly kinds = HOLDER_KINDS;
  protected readonly holderLabels = HOLDER_LABELS;
  protected readonly maxPicked = MAX_BULK_ASSETS;
  protected readonly label = labelFor;
  protected readonly pickKind = (k: HolderKind) => HOLDER_PICK_KIND[k];
  protected readonly askFit = (k: HolderKind): boolean => asksFitReading(true, k);
  protected readonly can = computed(() => this.session.can(FLEET_MANAGE_PERMISSION));

  protected readonly tabs = [
    { id: 'assets', label: 'Assets' }, { id: 'stock', label: 'Stock' }, { id: 'fuel', label: 'Fuel rates' },
    { id: 'models', label: 'Models and groups' },
  ] as const;
  readonly tab = signal<'assets' | 'stock' | 'fuel' | 'models'>('assets');

  readonly types = signal<FleetTypeRow[]>([]);
  readonly models = signal<ModelRow[]>([]);
  /** The models that may be chosen for an item of the type being added. */
  readonly modelsOfDraft = computed(() => this.models().filter((m) => m.active && m.typeId === this.draftType()));
  readonly numberedTypes = computed(() => this.types().filter((t) => t.active && t.category === 'NUMBERED'));
  readonly orgUnits = signal<OrgUnitView[]>([]);
  readonly unitChoice = signal<string>(this.session.orgUnitId() ?? '');
  readonly unitOptions = computed<Array<{ id: string; name: string }>>(() => {
    const own = this.session.orgUnitId() ?? '';
    const units = this.orgUnits().filter((u) => u.active).map((u) => ({ id: u.id, name: u.name }));
    return !own || units.some((u) => u.id === own) ? units : [{ id: own, name: 'My organisational unit' }, ...units];
  });

  readonly filter = signal({ typeId: '', status: '', holderKind: '', q: '' });
  readonly rows = signal<FleetAssetRow[]>([]);
  readonly next = signal('');
  readonly listError = signal('');
  readonly selectedId = signal('');
  readonly selected = computed(() => this.rows().find((a) => a.id === this.selectedId()) ?? null);
  readonly picked = signal<string[]>([]);
  readonly pickLimit = signal(false);
  readonly allPicked = computed(() => this.rows().length > 0 && this.rows().every((a) => this.picked().includes(a.id)));

  readonly done = signal('');
  readonly refusal = signal<FleetRefusal | null>(null);

  readonly draftType = signal('');
  readonly draftNo = signal('');
  readonly draftSerial = signal('');
  readonly draftMake = signal('');
  readonly draftModel = signal('');
  readonly draftDate = signal('');
  readonly draftModelId = signal('');
  readonly createError = signal<FleetRefusal | null>(null);
  readonly containerNo = signal('');
  readonly wagonNo = signal('');
  readonly quickError = signal<FleetRefusal | null>(null);

  readonly bulkKind = signal<HolderKind>('BRANCH');
  readonly bulkHolder = signal('');
  readonly bulkOdometer = signal('');
  readonly bulkReason = signal('');
  readonly bulkDone = signal('');
  readonly bulkResults = signal<FleetBulkOutcome[]>([]);

  ngOnInit(): void {
    void this.loadTypes();
    void this.loadModels();
    void this.loadUnits();
    void this.search();
  }

  private problem(e: unknown): FleetRefusal {
    return { code: e instanceof ApiProblem ? e.code : '', message: (e as Error).message };
  }

  setFilter(key: 'typeId' | 'status' | 'holderKind' | 'q', value: string): void {
    this.filter.update((f) => ({ ...f, [key]: value }));
  }

  say(text: string): void {
    this.refusal.set(null);
    this.done.set(text);
  }

  refuse(f: FleetRefusal): void {
    this.done.set('');
    this.refusal.set(f);
  }

  async loadTypes(): Promise<void> {
    try {
      this.types.set(await this.gateway.fleetTypes('', 'ALL', ''));
    } catch {
      this.types.set([]);
    }
  }

  async loadModels(): Promise<void> {
    try {
      this.models.set(await this.gateway.fleetModels('', '', 'ALL', ''));
    } catch {
      this.models.set([]);
    }
  }

  private async loadUnits(): Promise<void> {
    try {
      this.orgUnits.set(await this.gateway.orgUnits());
    } catch {
      this.orgUnits.set([]);
    }
  }

  async search(): Promise<void> {
    this.listError.set('');
    try {
      const page = await this.gateway.fleetAssets(this.filter());
      this.rows.set(page.rows);
      this.next.set(page.nextCursor);
    } catch (e) {
      this.listError.set((e as Error).message);
    }
  }

  async loadMore(): Promise<void> {
    try {
      const page = await this.gateway.fleetAssets(this.filter(), this.next());
      this.rows.update((rows) => [...rows, ...page.rows]);
      this.next.set(page.nextCursor);
    } catch (e) {
      this.listError.set((e as Error).message);
    }
  }

  /** Reads the register again after a change, keeping every row that was loaded so the person's place is not lost. */
  async reload(): Promise<void> {
    const loaded = Math.max(this.rows().length, 1);
    this.listError.set('');
    try {
      let page = await this.gateway.fleetAssets(this.filter());
      let rows = page.rows;
      while (rows.length < loaded && page.nextCursor) {
        page = await this.gateway.fleetAssets(this.filter(), page.nextCursor);
        rows = [...rows, ...page.rows];
      }
      this.rows.set(rows);
      this.next.set(page.nextCursor);
    } catch (e) {
      this.listError.set((e as Error).message);
    }
  }

  select(id: string): void {
    if (id !== this.selectedId()) {
      this.done.set('');
      this.refusal.set(null);
    }
    this.selectedId.set(id);
  }

  pick(id: string, on: boolean): void {
    this.pickLimit.set(false);
    if (!on) {
      this.picked.update((p) => p.filter((x) => x !== id));
    } else if (this.picked().length >= MAX_BULK_ASSETS) {
      this.pickLimit.set(true);
    } else {
      this.picked.update((p) => [...p.filter((x) => x !== id), id]);
    }
  }

  pickAll(on: boolean): void {
    this.pickLimit.set(false);
    const ids = this.rows().map((a) => a.id);
    if (!on) {
      this.picked.update((p) => p.filter((x) => !ids.includes(x)));
      return;
    }
    const merged = [...this.picked(), ...ids.filter((id) => !this.picked().includes(id))];
    this.pickLimit.set(merged.length > MAX_BULK_ASSETS);
    this.picked.set(merged.slice(0, MAX_BULK_ASSETS));
  }

  protected numberOf(id: string): string {
    return this.rows().find((a) => a.id === id)?.assetNo ?? id;
  }

  async create(): Promise<void> {
    this.createError.set(null);
    try {
      const id = await this.gateway.createFleetAsset({
        typeId: this.draftType(), orgUnitId: this.unitChoice(), assetNo: this.draftNo(), serialNo: this.draftSerial(),
        make: this.draftMake(), model: this.draftModel(), purchaseDate: this.draftDate(),
        modelId: this.draftModelId(),
      });
      for (const s of [this.draftNo, this.draftSerial, this.draftMake, this.draftModel, this.draftDate, this.draftModelId]) {
        s.set('');
      }
      await this.shown(id, 'The asset is added.');
    } catch (e) {
      this.createError.set(this.problem(e));
    }
  }

  addContainer(): Promise<void> {
    return this.quick(() => this.gateway.addFleetContainer(this.unitChoice(), this.containerNo()), this.containerNo, 'The container is added.');
  }

  addWagon(): Promise<void> {
    return this.quick(() => this.gateway.addFleetWagon(this.unitChoice(), this.wagonNo()), this.wagonNo, 'The wagon is added.');
  }

  private async quick(add: () => Promise<string>, box: { set(v: string): void }, ok: string): Promise<void> {
    this.quickError.set(null);
    try {
      const id = await add();
      box.set('');
      await this.loadTypes();
      await this.shown(id, ok);
    } catch (e) {
      this.quickError.set(this.problem(e));
    }
  }

  /** Reads the register so the new asset is in it, selects it, and says what was done. */
  private async shown(id: string, ok: string): Promise<void> {
    this.filter.set({ typeId: '', status: '', holderKind: '', q: '' });
    await this.search();
    this.selectedId.set(id);
    this.say(ok);
  }

  async bulkAssign(): Promise<void> {
    this.bulkDone.set('');
    const odometer = kilometres(this.bulkOdometer());
    const ids = this.picked();
    try {
      const results = await this.gateway.bulkAssignFleetAssets(
        ids.map((assetId) => ({ assetId, holder: { kind: this.bulkKind(), id: this.bulkHolder() }, odometerKm: odometer })),
        this.bulkReason());
      this.bulkResults.set(results);
      this.bulkDone.set(bulkAssignSummary(results));
      this.picked.set(stillPicked(ids, results));
      await this.reload();
    } catch (e) {
      this.refuse(this.problem(e));
    }
  }
}
