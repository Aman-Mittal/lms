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

import { Component, OnInit, computed, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiProblem, LmsGateway } from '../gateway/lms-gateway';
import { Session } from '../session';
import { ErrorBanner } from './error-banner';
import { StatusBadge } from './status-badge';
import { confirmWording, type PendingConfirm } from '../../../../shared/confirm';
import {
  FLEET_CATEGORIES, FLEET_MANAGE_PERMISSION, HOLDER_KINDS, HOLDER_LABELS, type FleetCategory, type FleetTypeRow, type HolderKind,
} from '../../../../shared/fleet-assets';
import { COSTING_METHODS, type CostingMethod } from '../../../../shared/fleet-stock';
import { labelFor } from '../../../../shared/format';

interface Refusal {
  code: string;
  message: string;
}

function withKind(kinds: HolderKind[], kind: HolderKind, on: boolean): HolderKind[] {
  return on ? [...kinds.filter((k) => k !== kind), kind] : kinds.filter((k) => k !== kind);
}

/**
 * Asset types: list and filter by category and active, define a type, edit its name, unit and allowed holders under the version
 * read, and switch it off and on with a reason. The code and category never change, and the unit freezes once the type has items;
 * the server says so, and each refusal is shown by its code. Messages live above the panel so they outlast it.
 */
@Component({
  selector: 'app-fleet-type-admin',
  imports: [ErrorBanner, FormsModule, StatusBadge],
  template: `
    <section data-testid="fa-types">
      <h2>Asset types</h2>
      <p class="muted">What the fleet keeps: how each kind is counted, its unit, and who may hold it.</p>

      @if (can()) {
        <form ngNativeValidate data-testid="fa-type-create-form" (ngSubmit)="create()">
          <h3>Define an asset type</h3>
          <div class="inline">
            <input name="code" placeholder="Type code" aria-label="Type code" data-testid="fa-type-code" required
                   [value]="code()" (input)="code.set($any($event.target).value)" />
            <input name="name" placeholder="Type name" aria-label="Type name" data-testid="fa-type-name" required
                   [value]="name()" (input)="name.set($any($event.target).value)" />
            <select name="category" aria-label="Type category" data-testid="fa-type-category" [value]="category()"
                    (change)="category.set($any($event.target).value)">
              @for (c of categories; track c) { <option [value]="c" [selected]="c === category()">{{ label(c) }}</option> }
            </select>
            <input name="uom" placeholder="Unit (EA)" aria-label="Type unit" data-testid="fa-type-uom"
                   [value]="uom()" (input)="uom.set($any($event.target).value)" />
            @if (category() !== 'NUMBERED') {
              <select name="costing" aria-label="Type costing method" data-testid="fa-type-costing" [value]="costing()"
                      (change)="costing.set($any($event.target).value)">
                @for (m of costings; track m) { <option [value]="m" [selected]="m === costing()">{{ m }}</option> }
              </select>
            }
            @if (category() === 'STOCKED_CONSUMABLE') {
              <input name="fuelGrade" placeholder="Fuel grade (for a fuel)" aria-label="Type fuel grade" data-testid="fa-type-fuel-grade"
                     [value]="fuelGrade()" (input)="fuelGrade.set($any($event.target).value)" />
            }
          </div>
          <fieldset data-testid="fa-type-holders">
            <legend>Who may hold it</legend>
            @for (k of kinds; track k) {
              <label>
                <input type="checkbox" [attr.data-testid]="'fa-type-holder-' + k" [checked]="holders().includes(k)"
                       (change)="holders.set(withKind(holders(), k, $any($event.target).checked))" />
                {{ holderLabels[k] }}
              </label>
            }
          </fieldset>
          <label>
            <input type="checkbox" data-testid="fa-type-odometer" [checked]="odometer()"
                   (change)="odometer.set($any($event.target).checked)" />
            Records the odometer when fitted to a vehicle
          </label>
          <p class="actions"><button type="submit" data-testid="fa-type-create">Create type</button></p>
        </form>
        @if (createError(); as r) {
          <app-error-banner [message]="r.message" [code]="r.code" testId="fa-type-create-error" codeTestId="fa-type-create-refusal" />
        }
      }

      <form ngNativeValidate class="inline" data-testid="fa-type-search-form" (ngSubmit)="load()">
        <input name="q" placeholder="Search types" aria-label="Search asset types" data-testid="fa-type-search" [value]="q()"
               (input)="q.set($any($event.target).value)" />
        <select aria-label="Type category filter" data-testid="fa-type-category-filter" [value]="categoryFilter()"
                (change)="categoryFilter.set($any($event.target).value)">
          <option value="" [selected]="categoryFilter() === ''">Any category</option>
          @for (c of categories; track c) { <option [value]="c" [selected]="c === categoryFilter()">{{ label(c) }}</option> }
        </select>
        <select aria-label="Type status filter" data-testid="fa-type-status-filter" [value]="statusFilter()"
                (change)="statusFilter.set($any($event.target).value)">
          <option value="ACTIVE" [selected]="statusFilter() === 'ACTIVE'">Active</option>
          <option value="INACTIVE" [selected]="statusFilter() === 'INACTIVE'">Inactive</option>
          <option value="ALL" [selected]="statusFilter() === 'ALL'">All</option>
        </select>
        <button type="submit" data-testid="fa-type-search-go">Find types</button>
      </form>

      @if (done()) { <p class="ok" role="status" data-testid="fa-type-done">{{ done() }}</p> }
      @if (refusal(); as f) {
        <app-error-banner [message]="f.message" [code]="f.code" testId="fa-type-error" codeTestId="fa-type-refusal" />
      }
      @if (listError()) { <app-error-banner [message]="listError()" testId="fa-type-list-error" /> }
      @if (list().length === 0) {
        <p class="muted" data-testid="fa-type-list-empty">No asset types match.</p>
      } @else {
        <div class="table-wrap"><table data-testid="fa-type-list">
          <thead><tr><th>Code</th><th>Name</th><th>Category</th><th>Unit</th><th>Holders</th><th>Items</th><th>Status</th><th></th></tr></thead>
          <tbody>
            @for (t of list(); track t.id) {
              <tr data-testid="fa-type-item" [attr.data-id]="t.id" [attr.data-code]="t.code">
                <td>{{ t.code }}</td><td>{{ t.name }}</td><td>{{ label(t.category) }}</td><td>{{ t.uom }}</td>
                <td>{{ holderList(t) }}</td><td>{{ t.itemCount }}</td>
                <td><app-status-badge [value]="t.active ? 'ACTIVE' : 'INACTIVE'" /></td>
                <td><button type="button" class="link" data-testid="fa-type-select" [attr.aria-label]="'Select type ' + t.code"
                            (click)="select(t.id)">Select</button></td>
              </tr>
            }
          </tbody>
        </table></div>
      }

      @if (selected(); as t) {
        <section data-testid="fa-type-panel" [attr.data-id]="t.id">
          <h3>{{ t.name }}</h3>
          <dl class="facts">
            <div><dt>Category</dt><dd data-testid="fa-type-shown-category">{{ label(t.category) }}</dd></div>
            <div><dt>Unit</dt><dd data-testid="fa-type-shown-uom">{{ t.uom }}</dd></div>
            <div><dt>Items</dt><dd data-testid="fa-type-shown-items">{{ t.itemCount }}</dd></div>
            @if (t.category !== 'NUMBERED') {
              <div><dt>Costing</dt><dd data-testid="fa-type-shown-costing">{{ t.costingMethod }}</dd></div>
            }
            @if (t.fuelGrade) { <div><dt>Fuel grade</dt><dd data-testid="fa-type-shown-fuel">{{ t.fuelGrade }}</dd></div> }
            <div><dt>Status</dt><dd><app-status-badge data-testid="fa-type-shown-status" [value]="t.active ? 'ACTIVE' : 'INACTIVE'" /></dd></div>
          </dl>
          @if (can()) {
            <form ngNativeValidate data-testid="fa-type-edit-form" (ngSubmit)="save(t)">
              <div class="inline">
                <input name="editName" aria-label="Edit type name" data-testid="fa-type-edit-name" required [value]="editName()"
                       (input)="editName.set($any($event.target).value)" />
                <input name="editUom" aria-label="Edit type unit" data-testid="fa-type-edit-uom" required [value]="editUom()"
                       (input)="editUom.set($any($event.target).value)" />
              </div>
              <fieldset data-testid="fa-type-edit-holders">
                <legend>Who may hold it</legend>
                @for (k of kinds; track k) {
                  <label>
                    <input type="checkbox" [attr.data-testid]="'fa-type-edit-holder-' + k" [checked]="editHolders().includes(k)"
                           (change)="editHolders.set(withKind(editHolders(), k, $any($event.target).checked))" />
                    {{ holderLabels[k] }}
                  </label>
                }
              </fieldset>
              <label>
                <input type="checkbox" data-testid="fa-type-edit-odometer" [checked]="editOdometer()"
                       (change)="editOdometer.set($any($event.target).checked)" />
                Records the odometer when fitted to a vehicle
              </label>
              <p class="actions">
                <button type="submit" data-testid="fa-type-save">Save type</button>
                <button type="button" [attr.data-testid]="t.active ? 'fa-type-deactivate' : 'fa-type-reactivate'"
                        (click)="askSwitch(t)">{{ t.active ? 'Deactivate type' : 'Reactivate type' }}</button>
              </p>
            </form>
          }
        </section>
      }
    </section>
  `,
})
export class FleetTypeAdmin implements OnInit {
  private readonly gateway = inject(LmsGateway);
  private readonly session = inject(Session);

  /** The type list changed, so the register's own type choices must be read again. */
  readonly changed = output<void>();
  /** A destructive or reasoned action waiting for its confirmation, shown by the desk's confirm host. */
  readonly confirm = output<PendingConfirm>();

  protected readonly categories = FLEET_CATEGORIES;
  protected readonly costings = COSTING_METHODS;
  protected readonly kinds = HOLDER_KINDS;
  protected readonly holderLabels = HOLDER_LABELS;
  protected readonly withKind = withKind;
  protected readonly label = labelFor;
  protected readonly can = computed(() => this.session.can(FLEET_MANAGE_PERMISSION));

  readonly q = signal('');
  readonly categoryFilter = signal('');
  readonly statusFilter = signal('ACTIVE');
  readonly list = signal<FleetTypeRow[]>([]);
  readonly listError = signal('');

  readonly code = signal('');
  readonly name = signal('');
  readonly category = signal<FleetCategory>('NUMBERED');
  readonly uom = signal('');
  readonly holders = signal<HolderKind[]>(['BRANCH', 'VEHICLE']);
  readonly odometer = signal(false);
  readonly costing = signal<CostingMethod>('FIFO');
  readonly fuelGrade = signal('');
  readonly createError = signal<Refusal | null>(null);

  readonly selectedId = signal('');
  readonly selected = computed(() => this.list().find((t) => t.id === this.selectedId()) ?? null);
  readonly editName = signal('');
  readonly editUom = signal('');
  readonly editHolders = signal<HolderKind[]>([]);
  readonly editOdometer = signal(false);
  readonly done = signal('');
  readonly refusal = signal<Refusal | null>(null);

  ngOnInit(): void {
    void this.load();
  }

  protected holderList(t: FleetTypeRow): string {
    return t.allowedHolderKinds.map((k) => HOLDER_LABELS[k] ?? k).join(', ');
  }

  private problem(e: unknown): Refusal {
    return { code: e instanceof ApiProblem ? e.code : '', message: (e as Error).message };
  }

  async load(): Promise<void> {
    this.listError.set('');
    try {
      this.list.set(await this.gateway.fleetTypes(this.categoryFilter(), this.statusFilter(), this.q()));
      this.reselect();
    } catch (e) {
      this.listError.set((e as Error).message);
    }
  }

  async create(): Promise<void> {
    this.createError.set(null);
    try {
      const id = await this.gateway.createFleetType({
        code: this.code(), name: this.name(), category: this.category(), uom: this.uom(), allowedHolderKinds: this.holders(),
        odometerTracked: this.odometer(), costingMethod: this.costing(), fuelGrade: this.fuelGrade(),
      });
      this.code.set('');
      this.name.set('');
      this.uom.set('');
      this.odometer.set(false);
      this.fuelGrade.set('');
      this.statusFilter.set('ACTIVE');
      await this.load();
      this.select(id);
      this.done.set('The asset type is created.');
      this.changed.emit();
    } catch (e) {
      this.createError.set(this.problem(e));
    }
  }

  select(id: string): void {
    if (id !== this.selectedId()) {
      this.done.set('');
      this.refusal.set(null);
    }
    this.selectedId.set(id);
    this.reselect();
  }

  private reselect(): void {
    const t = this.selected();
    if (t) {
      this.editName.set(t.name);
      this.editUom.set(t.uom);
      this.editHolders.set([...t.allowedHolderKinds]);
      this.editOdometer.set(t.odometerTracked);
    }
  }

  /** Runs one change on the type, then reads the list again so the next change carries the fresh version. */
  private async act(change: () => Promise<void>, ok: string): Promise<void> {
    this.done.set('');
    this.refusal.set(null);
    let message = '';
    let failure: Refusal | null = null;
    try {
      await change();
      message = ok;
    } catch (e) {
      failure = this.problem(e);
    }
    await this.load();
    this.done.set(message);
    this.refusal.set(failure);
    this.changed.emit();
  }

  save(t: FleetTypeRow): Promise<void> {
    return this.act(() => this.gateway.updateFleetType(t.id, t.version, {
      name: this.editName(), uom: this.editUom(), allowedHolderKinds: this.editHolders(), odometerTracked: this.editOdometer(),
    }), 'The asset type is saved.');
  }

  askSwitch(t: FleetTypeRow): void {
    const off = t.active;
    this.confirm.emit({
      wording: confirmWording(off ? 'Deactivate type' : 'Reactivate type', t.code,
        off ? 'It takes no new items until it is switched on again; its existing items stay.' : 'It takes new items again.'),
      reason: { label: 'Reason', testId: 'fa-type-reason', placeholder: 'Reason', required: true },
      tone: off ? 'danger' : 'neutral',
      run: (why) => this.act(() => this.gateway.setFleetTypeActive(t.id, t.version, !off, why),
        off ? 'The asset type is switched off.' : 'The asset type is switched on.'),
    });
  }
}
