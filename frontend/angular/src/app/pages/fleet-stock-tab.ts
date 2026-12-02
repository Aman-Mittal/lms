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
import { EntityPicker } from './entity-picker';
import { ErrorBanner } from './error-banner';
import type { FleetRefusal } from './fleet-asset-panel';
import { confirmWording, type PendingConfirm } from '../../../../shared/confirm';
import type { FleetTypeRow } from '../../../../shared/fleet-assets';
import {
  STOCK_ACTIONS, STOCK_ACTION_LABELS, STOCK_HOLDER_KINDS, STOCK_KINDS, STOCK_SUBMIT_LABELS, costOf, isStocked, money, quantityOf,
  reasonCodesFor, shown, stockDone, stockFields, stockNeedsConfirmation, stockProblem, writeOffConsequence, type StockAction,
  type StockBalanceRow, type StockDraft, type StockHolderKind, type StockMovementRow, type VehicleIssueRow,
} from '../../../../shared/fleet-stock';
import { labelFor } from '../../../../shared/format';

/**
 * The Stock tab: what each branch holds of each consumable, one form for receiving, issuing, returning, transferring, adjusting
 * and writing off (a write-off asks first), the ledger with its filters, and what each vehicle drew over a range. Messages go to the
 * desk, outside this tab. The server judges every quantity and cost; the form only refuses what cannot be read.
 */
@Component({
  selector: 'app-fleet-stock-tab',
  imports: [EntityPicker, ErrorBanner, FormsModule],
  template: `
    <section data-testid="fa-stock">
      <h2>Stock on hand</h2>
      <p class="muted">What each branch holds of each consumable, and what it is worth by the receipts still in it.</p>
      <form ngNativeValidate class="inline" data-testid="fa-stock-form-filter" (ngSubmit)="loadBalances()">
        <select aria-label="Stock branch" data-testid="fa-stock-branch" [value]="branch()" (change)="branch.set($any($event.target).value)">
          <option value="" [selected]="branch() === ''">Any branch</option>
          @for (u of units(); track u.id) { <option [value]="u.id" [selected]="u.id === branch()">{{ u.name }}</option> }
        </select>
        <select aria-label="Stock type" data-testid="fa-stock-type" [value]="typeFilter()" (change)="typeFilter.set($any($event.target).value)">
          <option value="" [selected]="typeFilter() === ''">Any type</option>
          @for (t of stocked(); track t.id) { <option [value]="t.id" [selected]="t.id === typeFilter()">{{ t.code }}</option> }
        </select>
        <button type="submit" data-testid="fa-stock-go">Show stock</button>
      </form>
      @if (balanceError()) { <app-error-banner [message]="balanceError()" testId="fa-stock-list-error" /> }
      @if (balances().length === 0) {
        <p class="muted" data-testid="fa-stock-empty">No stock is held.</p>
      } @else {
        <div class="table-wrap"><table data-testid="fa-stock-list">
          <thead><tr><th>Type</th><th>Branch</th><th>On hand</th><th>Value</th><th>Costing</th></tr></thead>
          <tbody>
            @for (b of balances(); track b.id) {
              <tr data-testid="fa-stock-row" [attr.data-type]="b.typeCode" [attr.data-branch]="b.branchName">
                <td>{{ b.typeCode }}</td><td>{{ b.branchName }}</td>
                <td data-testid="fa-stock-on-hand">{{ shown(b.onHand) }} {{ b.uom }}</td>
                <td data-testid="fa-stock-value">{{ money(b.value) }}</td><td>{{ b.costingMethod }}</td>
              </tr>
            }
          </tbody>
        </table></div>
        @if (balanceNext()) {
          <p class="actions"><button type="button" data-testid="fa-stock-more" (click)="moreBalances()">More stock</button></p>
        }
      }

      @if (canManage()) {
        <form ngNativeValidate data-testid="fa-stock-act-form" (ngSubmit)="submit()">
          <h3>Record a stock movement</h3>
          <div class="inline">
            <select name="action" aria-label="Stock action" data-testid="fa-stock-action" [value]="action()"
                    (change)="setAction($any($event.target).value)">
              @for (a of actions; track a) { <option [value]="a" [selected]="a === action()">{{ actionLabels[a] }}</option> }
            </select>
            <select name="type" aria-label="Stock movement type" data-testid="fa-stock-act-type" required [value]="typeId()"
                    (change)="typeId.set($any($event.target).value)">
              <option value="" [selected]="typeId() === ''">Choose a type</option>
              @for (t of stocked(); track t.id) { <option [value]="t.id" [selected]="t.id === typeId()">{{ t.code }}</option> }
            </select>
            <select name="branch" aria-label="Stock movement branch" data-testid="fa-stock-act-branch" required [value]="actBranch()"
                    (change)="actBranch.set($any($event.target).value)">
              @for (u of units(); track u.id) { <option [value]="u.id" [selected]="u.id === actBranch()">{{ u.name }}</option> }
            </select>
            @if (fields().toBranch) {
              <select name="toBranch" aria-label="Transfer to branch" data-testid="fa-stock-act-to-branch" required [value]="toBranch()"
                      (change)="toBranch.set($any($event.target).value)">
                <option value="" [selected]="toBranch() === ''">Choose the branch it goes to</option>
                @for (u of units(); track u.id) { <option [value]="u.id" [selected]="u.id === toBranch()">{{ u.name }}</option> }
              </select>
            }
            @if (fields().holder) {
              <select name="holderKind" aria-label="Stock holder kind" data-testid="fa-stock-act-holder-kind" [value]="holderKind()"
                      (change)="holderKind.set($any($event.target).value); holderId.set('')">
                @for (k of holderKinds; track k) { <option [value]="k" [selected]="k === holderKind()">{{ label(k) }}</option> }
              </select>
              @for (k of [holderKind()]; track k) {
                <app-entity-picker [kind]="pickKind(k)" [(value)]="holderId" [placeholder]="label(k)"
                                   [ariaLabel]="'Stock holder ' + label(k)" testId="fa-stock-act-holder" [required]="true" />
              }
            }
            <input name="qty" inputmode="decimal" [placeholder]="fields().signed ? 'Quantity (minus takes away)' : 'Quantity'"
                   aria-label="Stock quantity" data-testid="fa-stock-act-qty" required [value]="qty()"
                   (input)="qty.set($any($event.target).value)" />
            @if (fields().cost) {
              <input name="cost" inputmode="decimal" placeholder="Cost per unit" aria-label="Stock cost per unit"
                     data-testid="fa-stock-act-cost" [required]="fields().costRequired" [value]="cost()"
                     (input)="cost.set($any($event.target).value)" />
            }
            <input name="date" type="date" aria-label="Stock movement date" data-testid="fa-stock-act-date" [value]="date()"
                   (input)="date.set($any($event.target).value)" />
            @if (fields().location) {
              <input name="location" placeholder="Tank or pump (fuel)" aria-label="Stock storage location"
                     data-testid="fa-stock-act-location" [value]="location()" (input)="location.set($any($event.target).value)" />
            }
            @if (fields().code) {
              <select name="code" aria-label="Stock reason code" data-testid="fa-stock-act-code" [value]="code()"
                      (change)="code.set($any($event.target).value)">
                @for (c of codes(); track c) { <option [value]="c" [selected]="c === code()">{{ label(c) }}</option> }
              </select>
            }
            <input name="reason" placeholder="Reason" aria-label="Stock reason" data-testid="fa-stock-act-reason"
                   [required]="fields().reasonRequired" [value]="reason()" (input)="reason.set($any($event.target).value)" />
          </div>
          <p class="actions"><button type="submit" data-testid="fa-stock-act-submit">{{ submitLabels[action()] }}</button></p>
        </form>
      }
    </section>

    <section data-testid="fa-ledger">
      <h2>Stock ledger</h2>
      <form ngNativeValidate class="inline" data-testid="fa-ledger-form" (ngSubmit)="loadLedger()">
        <select aria-label="Ledger type" data-testid="fa-ledger-type" [value]="lType()" (change)="lType.set($any($event.target).value)">
          <option value="" [selected]="lType() === ''">Any type</option>
          @for (t of stocked(); track t.id) { <option [value]="t.id" [selected]="t.id === lType()">{{ t.code }}</option> }
        </select>
        <select aria-label="Ledger branch" data-testid="fa-ledger-branch" [value]="lBranch()" (change)="lBranch.set($any($event.target).value)">
          <option value="" [selected]="lBranch() === ''">Any branch</option>
          @for (u of units(); track u.id) { <option [value]="u.id" [selected]="u.id === lBranch()">{{ u.name }}</option> }
        </select>
        <select aria-label="Ledger kind" data-testid="fa-ledger-kind" [value]="lKind()" (change)="lKind.set($any($event.target).value)">
          <option value="" [selected]="lKind() === ''">Any kind</option>
          @for (k of kinds; track k) { <option [value]="k" [selected]="k === lKind()">{{ label(k) }}</option> }
        </select>
        <select aria-label="Ledger holder kind" data-testid="fa-ledger-holder-kind" [value]="lHolderKind()"
                (change)="lHolderKind.set($any($event.target).value); lHolder.set('')">
          <option value="" [selected]="lHolderKind() === ''">Any holder</option>
          @for (k of holderKinds; track k) { <option [value]="k" [selected]="k === lHolderKind()">{{ label(k) }}</option> }
        </select>
        @if (lHolderKind()) {
          @for (k of [lHolderKind()]; track k) {
            <app-entity-picker [kind]="pickKind(k)" [(value)]="lHolder" [placeholder]="label(k)"
                               [ariaLabel]="'Ledger holder ' + label(k)" testId="fa-ledger-holder" />
          }
        }
        <input type="date" aria-label="Ledger from" data-testid="fa-ledger-from" [value]="lFrom()" (input)="lFrom.set($any($event.target).value)" />
        <input type="date" aria-label="Ledger to" data-testid="fa-ledger-to" [value]="lTo()" (input)="lTo.set($any($event.target).value)" />
        <button type="submit" data-testid="fa-ledger-go">Show ledger</button>
      </form>
      @if (ledgerError()) { <app-error-banner [message]="ledgerError()" testId="fa-ledger-error" /> }
      @if (ledger().length === 0) {
        <p class="muted" data-testid="fa-ledger-empty">No movements match.</p>
      } @else {
        <div class="table-wrap"><table data-testid="fa-ledger-list">
          <thead><tr><th>Date</th><th>Kind</th><th>Type</th><th>Branch</th><th>Quantity</th><th>Cost</th><th>Holder</th><th>Reason</th></tr></thead>
          <tbody>
            @for (m of ledger(); track m.id) {
              <tr data-testid="fa-ledger-row" [attr.data-kind]="m.movementType" [attr.data-type]="m.typeCode">
                <td>{{ m.occurredOn }}</td><td>{{ label(m.movementType) }}</td><td>{{ m.typeCode }}</td><td>{{ m.branchName }}</td>
                <td>{{ shown(m.quantity) }} {{ m.uom }}</td><td>{{ money(m.totalCost) }}</td>
                <td>{{ m.holderLabel || m.counterpartBranchName }}</td><td>{{ m.reasonCode ? label(m.reasonCode) + ': ' : '' }}{{ m.reason }}</td>
              </tr>
            }
          </tbody>
        </table></div>
        @if (ledgerNext()) {
          <p class="actions"><button type="button" data-testid="fa-ledger-more" (click)="moreLedger()">More movements</button></p>
        }
      }
    </section>

    <section data-testid="fa-vi">
      <h2>Issues per vehicle</h2>
      <p class="muted">What each vehicle drew from stock over a range of dates, net of what it handed back.</p>
      <form ngNativeValidate class="inline" data-testid="fa-vi-form" (ngSubmit)="loadIssues()">
        <input type="date" aria-label="Issues from" data-testid="fa-vi-from" [value]="viFrom()" (input)="viFrom.set($any($event.target).value)" />
        <input type="date" aria-label="Issues to" data-testid="fa-vi-to" [value]="viTo()" (input)="viTo.set($any($event.target).value)" />
        <button type="submit" data-testid="fa-vi-go">Show issues</button>
      </form>
      @if (issueError()) { <app-error-banner [message]="issueError()" testId="fa-vi-error" /> }
      @if (issues().length === 0) {
        <p class="muted" data-testid="fa-vi-empty">No vehicle drew stock in that range.</p>
      } @else {
        <div class="table-wrap"><table data-testid="fa-vi-list">
          <thead><tr><th>Vehicle</th><th>Issues</th><th>Fuel</th><th>Fuel cost</th><th>Other cost</th><th>Total cost</th></tr></thead>
          <tbody>
            @for (v of issues(); track v.vehicleId) {
              <tr data-testid="fa-vi-row" [attr.data-vehicle]="v.registrationNo">
                <td>{{ v.registrationNo }}</td><td>{{ v.issueCount }}</td><td data-testid="fa-vi-fuel">{{ shown(v.fuelQuantity) }}</td>
                <td data-testid="fa-vi-fuel-cost">{{ money(v.fuelCost) }}</td><td>{{ money(v.otherCost) }}</td>
                <td data-testid="fa-vi-total">{{ money(v.totalCost) }}</td>
              </tr>
            }
          </tbody>
        </table></div>
      }
    </section>
  `,
})
export class FleetStockTab implements OnInit {
  private readonly gateway = inject(LmsGateway);
  private readonly session = inject(Session);

  readonly types = input<FleetTypeRow[]>([]);
  readonly units = input<Array<{ id: string; name: string }>>([]);
  readonly canManage = input(false);
  readonly done = output<string>();
  readonly refused = output<FleetRefusal>();
  readonly confirm = output<PendingConfirm>();

  protected readonly actions = STOCK_ACTIONS;
  protected readonly actionLabels = STOCK_ACTION_LABELS;
  protected readonly submitLabels = STOCK_SUBMIT_LABELS;
  protected readonly kinds = STOCK_KINDS;
  protected readonly holderKinds = STOCK_HOLDER_KINDS;
  protected readonly label = labelFor;
  protected readonly shown = shown;
  protected readonly money = money;
  protected readonly pickKind = (k: string) => (k === 'VEHICLE' ? 'vehicle' : 'driver') as 'vehicle' | 'driver';

  readonly stocked = computed(() => this.types().filter((t) => t.active && isStocked(t)));

  readonly branch = signal('');
  readonly typeFilter = signal('');
  readonly balances = signal<StockBalanceRow[]>([]);
  readonly balanceNext = signal('');
  readonly balanceError = signal('');

  readonly action = signal<StockAction>('RECEIVE');
  readonly typeId = signal('');
  readonly actBranch = signal(this.session.orgUnitId() ?? '');
  readonly toBranch = signal('');
  readonly holderKind = signal<StockHolderKind>('VEHICLE');
  readonly holderId = signal('');
  readonly qty = signal('');
  readonly cost = signal('');
  readonly date = signal('');
  readonly location = signal('');
  readonly code = signal('OTHER');
  readonly reason = signal('');
  readonly fields = computed(() => stockFields(this.action(), this.qty()));
  readonly codes = computed(() => reasonCodesFor(this.action()));

  readonly lType = signal('');
  readonly lBranch = signal('');
  readonly lKind = signal('');
  readonly lHolderKind = signal('');
  readonly lHolder = signal('');
  readonly lFrom = signal('');
  readonly lTo = signal('');
  readonly ledger = signal<StockMovementRow[]>([]);
  readonly ledgerNext = signal('');
  readonly ledgerError = signal('');

  readonly viFrom = signal('');
  readonly viTo = signal('');
  readonly issues = signal<VehicleIssueRow[]>([]);
  readonly issueError = signal('');

  constructor() {
    // The branch the person works in, once the desk has read the units.
    effect(() => {
      const units = this.units();
      untracked(() => {
        if (!units.some((u) => u.id === this.actBranch()) && units.length > 0) {
          this.actBranch.set(units[0].id);
        }
      });
    });
  }

  ngOnInit(): void {
    void this.loadBalances();
    void this.loadLedger();
    void this.loadIssues();
  }

  setAction(action: StockAction): void {
    this.action.set(action);
    this.code.set('OTHER');
    this.cost.set('');
  }

  private problem(e: unknown): FleetRefusal {
    return { code: e instanceof ApiProblem ? e.code : '', message: (e as Error).message };
  }

  async loadBalances(): Promise<void> {
    this.balanceError.set('');
    try {
      const page = await this.gateway.fleetStockBalances(this.branch(), this.typeFilter());
      this.balances.set(page.rows);
      this.balanceNext.set(page.nextCursor);
    } catch (e) {
      this.balanceError.set((e as Error).message);
    }
  }

  async moreBalances(): Promise<void> {
    try {
      const page = await this.gateway.fleetStockBalances(this.branch(), this.typeFilter(), this.balanceNext());
      this.balances.update((rows) => [...rows, ...page.rows]);
      this.balanceNext.set(page.nextCursor);
    } catch (e) {
      this.balanceError.set((e as Error).message);
    }
  }

  private filter() {
    return { typeId: this.lType(), branchId: this.lBranch(), kind: this.lKind(), holderKind: this.lHolderKind(),
      holderId: this.lHolder(), from: this.lFrom(), to: this.lTo() };
  }

  async loadLedger(): Promise<void> {
    this.ledgerError.set('');
    try {
      const page = await this.gateway.fleetStockMovements(this.filter());
      this.ledger.set(page.rows);
      this.ledgerNext.set(page.nextCursor);
    } catch (e) {
      this.ledgerError.set((e as Error).message);
    }
  }

  async moreLedger(): Promise<void> {
    try {
      const page = await this.gateway.fleetStockMovements(this.filter(), this.ledgerNext());
      this.ledger.update((rows) => [...rows, ...page.rows]);
      this.ledgerNext.set(page.nextCursor);
    } catch (e) {
      this.ledgerError.set((e as Error).message);
    }
  }

  async loadIssues(): Promise<void> {
    this.issueError.set('');
    try {
      this.issues.set((await this.gateway.fleetVehicleIssues(this.viFrom(), this.viTo())).rows);
    } catch (e) {
      this.issueError.set((e as Error).message);
    }
  }

  /** Reads what is typed, says why it cannot be sent, or sends it (a write-off asks first). */
  submit(): void {
    const action = this.action();
    const f = this.fields();
    const why = stockProblem(action, {
      typeId: this.typeId(), branchId: this.actBranch(), toBranchId: this.toBranch(), holderId: this.holderId(),
      quantity: this.qty(), cost: this.cost(), reason: this.reason(),
    });
    if (why) {
      this.refused.emit({ code: '', message: why });
      return;
    }
    const type = this.stocked().find((t) => t.id === this.typeId());
    const quantity = quantityOf(this.qty(), f.signed) ?? 0;
    const draft: StockDraft = {
      action, typeId: this.typeId(), branchId: this.actBranch(), toBranchId: this.toBranch(), holderKind: this.holderKind(),
      holderId: this.holderId(), quantity, unitCost: f.cost ? costOf(this.cost()) : null, date: this.date(),
      location: this.location(), reasonCode: this.code(), reason: this.reason(),
    };
    const uom = type?.uom ?? '';
    const run = (): Promise<void> => this.run(draft, uom);
    if (stockNeedsConfirmation(action)) {
      this.confirm.emit({
        wording: confirmWording('Write off stock', `${shown(quantity)} ${uom} of ${type?.code ?? ''}`, writeOffConsequence(quantity, uom)),
        tone: 'danger',
        run,
      });
      return;
    }
    void run();
  }

  private async run(draft: StockDraft, uom: string): Promise<void> {
    try {
      const result = await this.gateway.fleetStockAct(draft);
      this.qty.set('');
      this.cost.set('');
      this.reason.set('');
      this.location.set('');
      this.holderId.set('');
      this.done.emit(stockDone(draft.action, draft.quantity, uom, result));
      await Promise.all([this.loadBalances(), this.loadLedger(), this.loadIssues()]);
    } catch (e) {
      this.refused.emit(this.problem(e));
    }
  }
}
