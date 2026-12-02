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
import { Component, OnInit, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiProblem, LmsGateway } from '../gateway/lms-gateway';
import { Session } from '../session';
import { ErrorBanner } from './error-banner';
import type { FleetRefusal } from './fleet-asset-panel';
import {
  FLEET_FUEL_RATE_PERMISSION, money, priceOf, rangeText, rateWhere, type FuelRateRow,
} from '../../../../shared/fleet-stock';

/**
 * The Fuel rates tab: the rates with what each covers and the dates it holds (inclusive), adding a rate (the one in force is
 * closed the day before, by the server, in the same transaction), and the rate that applies on a day. A rate is never edited.
 */
@Component({
  selector: 'app-fleet-fuel-rates',
  imports: [ErrorBanner, FormsModule],
  template: `
    <section data-testid="fa-rates">
      <h2>Fuel rates</h2>
      <p class="muted">The price of a fuel grade at a branch, and optionally at one tank or pump, for a range of dates. Fuel issued to
        a vehicle is valued at the rate that holds on the day.</p>

      @if (canAdd()) {
        <form ngNativeValidate data-testid="fa-rate-form" (ngSubmit)="add()">
          <h3>Add a fuel rate</h3>
          <div class="inline">
            <select name="branch" aria-label="Rate branch" data-testid="fa-rate-new-branch" required [value]="newBranch()"
                    (change)="newBranch.set($any($event.target).value)">
              @for (u of units(); track u.id) { <option [value]="u.id" [selected]="u.id === newBranch()">{{ u.name }}</option> }
            </select>
            <input name="location" placeholder="Tank or pump (blank for the branch)" aria-label="Rate storage location"
                   data-testid="fa-rate-new-location" [value]="newLocation()" (input)="newLocation.set($any($event.target).value)" />
            <input name="grade" placeholder="Fuel grade" aria-label="Rate fuel grade" data-testid="fa-rate-new-grade" required
                   [value]="newGrade()" (input)="newGrade.set($any($event.target).value)" />
            <input name="price" inputmode="decimal" placeholder="Price per unit" aria-label="Rate price per unit"
                   data-testid="fa-rate-new-price" required [value]="newPrice()" (input)="newPrice.set($any($event.target).value)" />
            <input name="from" type="date" aria-label="Rate effective from" data-testid="fa-rate-new-from" required [value]="newFrom()"
                   (input)="newFrom.set($any($event.target).value)" />
            <input name="to" type="date" aria-label="Rate effective to" data-testid="fa-rate-new-to" [value]="newTo()"
                   (input)="newTo.set($any($event.target).value)" />
          </div>
          <p class="actions"><button type="submit" data-testid="fa-rate-add">Add rate</button></p>
        </form>
      }

      <form ngNativeValidate class="inline" data-testid="fa-rate-filter-form" (ngSubmit)="load()">
        <select aria-label="Rates branch" data-testid="fa-rate-branch" [value]="branch()" (change)="branch.set($any($event.target).value)">
          <option value="" [selected]="branch() === ''">Any branch</option>
          @for (u of units(); track u.id) { <option [value]="u.id" [selected]="u.id === branch()">{{ u.name }}</option> }
        </select>
        <input placeholder="Fuel grade" aria-label="Rates fuel grade" data-testid="fa-rate-grade" [value]="grade()"
               (input)="grade.set($any($event.target).value)" />
        <button type="submit" data-testid="fa-rate-go">Show rates</button>
      </form>
      @if (listError()) { <app-error-banner [message]="listError()" testId="fa-rate-list-error" /> }
      @if (rows().length === 0) {
        <p class="muted" data-testid="fa-rate-empty">No fuel rates match.</p>
      } @else {
        <div class="table-wrap"><table data-testid="fa-rate-list">
          <thead><tr><th>Where</th><th>Grade</th><th>Price per unit</th><th>Holds</th></tr></thead>
          <tbody>
            @for (r of rows(); track r.id) {
              <tr data-testid="fa-rate-row" [attr.data-grade]="r.fuelGrade" [attr.data-from]="r.effectiveFrom"
                  [attr.data-open]="r.effectiveTo ? 'closed' : 'open'">
                <td>{{ where(r) }}</td><td>{{ r.fuelGrade }}</td><td data-testid="fa-rate-price">{{ money(r.pricePerUnit) }}</td>
                <td data-testid="fa-rate-range">{{ range(r) }}</td>
              </tr>
            }
          </tbody>
        </table></div>
        @if (next()) { <p class="actions"><button type="button" data-testid="fa-rate-more" (click)="more()">More rates</button></p> }
      }

      <form ngNativeValidate data-testid="fa-rate-look-form" (ngSubmit)="lookup()">
        <h3>Which rate applies</h3>
        <div class="inline">
          <select name="branch" aria-label="Lookup branch" data-testid="fa-rate-look-branch" required [value]="lookBranch()"
                  (change)="lookBranch.set($any($event.target).value)">
            @for (u of units(); track u.id) { <option [value]="u.id" [selected]="u.id === lookBranch()">{{ u.name }}</option> }
          </select>
          <input name="grade" placeholder="Fuel grade" aria-label="Lookup fuel grade" data-testid="fa-rate-look-grade" required
                 [value]="lookGrade()" (input)="lookGrade.set($any($event.target).value)" />
          <input name="location" placeholder="Tank or pump" aria-label="Lookup storage location" data-testid="fa-rate-look-location"
                 [value]="lookLocation()" (input)="lookLocation.set($any($event.target).value)" />
          <input name="on" type="date" aria-label="Lookup date" data-testid="fa-rate-look-on" [value]="lookOn()"
                 (input)="lookOn.set($any($event.target).value)" />
        </div>
        <p class="actions"><button type="submit" data-testid="fa-rate-look-go">Find the rate</button></p>
      </form>
      @if (found(); as r) {
        <p role="status" data-testid="fa-rate-look-result" [attr.data-id]="r.id">
          {{ r.fuelGrade }} at {{ where(r) }}: <strong data-testid="fa-rate-look-price">{{ money(r.pricePerUnit) }}</strong> per unit,
          {{ range(r) }}.
        </p>
      }
      @if (none()) { <p class="muted" role="status" data-testid="fa-rate-look-none">No rate holds for that branch and grade on that day.</p> }
    </section>
  `,
})
export class FleetFuelRates implements OnInit {
  private readonly gateway = inject(LmsGateway);
  private readonly session = inject(Session);

  readonly units = input<Array<{ id: string; name: string }>>([]);
  readonly done = output<string>();
  readonly refused = output<FleetRefusal>();

  protected readonly money = money;
  protected readonly where = rateWhere;
  protected readonly range = (r: FuelRateRow) => rangeText(r.effectiveFrom, r.effectiveTo);
  protected readonly canAdd = computed(() => this.session.can(FLEET_FUEL_RATE_PERMISSION));

  readonly branch = signal('');
  readonly grade = signal('');
  readonly rows = signal<FuelRateRow[]>([]);
  readonly next = signal('');
  readonly listError = signal('');

  readonly newBranch = signal(this.session.orgUnitId() ?? '');
  readonly newLocation = signal('');
  readonly newGrade = signal('');
  readonly newPrice = signal('');
  readonly newFrom = signal('');
  readonly newTo = signal('');

  readonly lookBranch = signal(this.session.orgUnitId() ?? '');
  readonly lookGrade = signal('');
  readonly lookLocation = signal('');
  readonly lookOn = signal('');
  readonly found = signal<FuelRateRow | null>(null);
  readonly none = signal(false);

  constructor() {
    effect(() => {
      const units = this.units();
      untracked(() => {
        for (const choice of [this.newBranch, this.lookBranch]) {
          if (!units.some((u) => u.id === choice()) && units.length > 0) {
            choice.set(units[0].id);
          }
        }
      });
    });
  }

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.listError.set('');
    try {
      const page = await this.gateway.fleetFuelRates({ orgUnitId: this.branch(), fuelGrade: this.grade(), on: '' });
      this.rows.set(page.rows);
      this.next.set(page.nextCursor);
    } catch (e) {
      this.listError.set((e as Error).message);
    }
  }

  async more(): Promise<void> {
    try {
      const page = await this.gateway.fleetFuelRates({ orgUnitId: this.branch(), fuelGrade: this.grade(), on: '' }, this.next());
      this.rows.update((rows) => [...rows, ...page.rows]);
      this.next.set(page.nextCursor);
    } catch (e) {
      this.listError.set((e as Error).message);
    }
  }

  async add(): Promise<void> {
    const price = priceOf(this.newPrice());
    if (price === null) {
      this.refused.emit({ code: '', message: 'Enter a price above zero, to four decimal places.' });
      return;
    }
    try {
      await this.gateway.createFleetFuelRate({
        orgUnitId: this.newBranch(), storageLocation: this.newLocation(), fuelGrade: this.newGrade(), pricePerUnit: price,
        effectiveFrom: this.newFrom(), effectiveTo: this.newTo(), note: '',
      });
      this.newPrice.set('');
      this.newTo.set('');
      this.done.emit('The fuel rate is added.');
      await this.load();
    } catch (e) {
      this.refused.emit({ code: e instanceof ApiProblem ? e.code : '', message: (e as Error).message });
    }
  }

  async lookup(): Promise<void> {
    this.found.set(null);
    this.none.set(false);
    try {
      const rate = await this.gateway.fleetApplicableRate(this.lookBranch(), this.lookGrade(), this.lookLocation(), this.lookOn());
      this.found.set(rate);
      this.none.set(rate === null);
    } catch (e) {
      this.refused.emit({ code: e instanceof ApiProblem ? e.code : '', message: (e as Error).message });
    }
  }
}
