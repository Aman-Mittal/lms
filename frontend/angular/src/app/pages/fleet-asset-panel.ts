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

import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiProblem, LmsGateway } from '../gateway/lms-gateway';
import { EntityPicker } from './entity-picker';
import { StatusBadge } from './status-badge';
import { confirmWording, type PendingConfirm } from '../../../../shared/confirm';
import {
  HOLDER_LABELS, HOLDER_PICK_KIND, asksFitReading, asksRemovalReading, holderKindsFor, holderText, isFinalStatus, kilometres,
  needsConfirmation, statusActionLabel, statusConsequence, statusTargets, type AssetStatus, type FleetAssetRow, type FleetMovementRow,
  type FleetTypeRow, type HolderKind,
} from '../../../../shared/fleet-assets';
import type { ModelRow } from '../../../../shared/fleet-stock';
import { formatDateTime, labelFor } from '../../../../shared/format';

/** What the desk is told when an action did not go through. */
export interface FleetRefusal {
  code: string;
  message: string;
}

/**
 * The selected asset: its facts, its descriptive fields, assign, transfer, return, the status actions, and its history. It reports
 * what happened to the desk (`done`, `refused`, `changed`) rather than showing it, so a message outlives this panel when the
 * register reloads. Losing, scrapping or selling asks for confirmation through the desk's confirm host.
 */
@Component({
  selector: 'app-fleet-asset-panel',
  imports: [EntityPicker, FormsModule, StatusBadge],
  template: `
    @let a = asset();
    <section data-testid="fa-panel" [attr.data-id]="a.id">
      <h2>{{ a.assetNo }}</h2>
      <dl class="facts">
        <div><dt>Type</dt><dd data-testid="fa-shown-type">{{ a.typeCode }} — {{ a.typeName }}</dd></div>
        <div><dt>Status</dt><dd><app-status-badge data-testid="fa-shown-status" [value]="a.status" /></dd></div>
        <div><dt>Held by</dt><dd data-testid="fa-shown-holder">{{ a.holderKind ? holderLabels[a.holderKind] + ' ' + (a.holderLabel || a.holderId) : 'Nobody' }}</dd></div>
        <div><dt>Distance run</dt><dd data-testid="fa-shown-km">{{ a.totalKm }} km</dd></div>
        @if (a.fitOdometerKm !== null) {
          <div><dt>Fitted at</dt><dd data-testid="fa-shown-fit">{{ a.fitOdometerKm }} km</dd></div>
        }
      </dl>

      @if (canManage()) {
        <form ngNativeValidate data-testid="fa-edit-form" (ngSubmit)="saveDetails()">
          <h3>Details</h3>
          <div class="inline">
            <input name="serial" placeholder="Serial number" aria-label="Edit serial number" data-testid="fa-edit-serial"
                   [value]="serial()" (input)="serial.set($any($event.target).value)" />
            <input name="make" placeholder="Make" aria-label="Edit make" data-testid="fa-edit-make" [value]="make()"
                   (input)="make.set($any($event.target).value)" />
            <input name="model" placeholder="Model" aria-label="Edit model" data-testid="fa-edit-model" [value]="model()"
                   (input)="model.set($any($event.target).value)" />
            <select name="modelId" aria-label="Edit catalogue model" data-testid="fa-edit-model-id" [value]="modelId()"
                    (change)="modelId.set($any($event.target).value)">
              <option value="" [selected]="modelId() === ''">No catalogue model</option>
              @for (m of modelChoices(); track m.id) { <option [value]="m.id" [selected]="m.id === modelId()">{{ m.code }}</option> }
            </select>
            <input name="purchase" type="date" aria-label="Edit purchase date" data-testid="fa-edit-purchase-date"
                   [value]="purchased()" (input)="purchased.set($any($event.target).value)" />
          </div>
          <p class="actions"><button type="submit" data-testid="fa-save">Save details</button></p>
        </form>

        @if (a.status === 'IN_STOCK') {
          <form ngNativeValidate data-testid="fa-assign-form" (ngSubmit)="assign()">
            <h3>Assign</h3>
            <div class="inline">
              <select name="kind" aria-label="Assign to a" data-testid="fa-assign-kind" [value]="assignKind()"
                      (change)="assignKind.set($any($event.target).value); assignHolder.set('')">
                @for (k of kinds(); track k) { <option [value]="k" [selected]="k === assignKind()">{{ holderLabels[k] }}</option> }
              </select>
              @for (k of [assignKind()]; track k) {
                <app-entity-picker [kind]="pickKind(k)" [(value)]="assignHolder" [placeholder]="holderLabels[k]"
                                   [ariaLabel]="'Assign to ' + holderLabels[k]" testId="fa-assign-holder" [required]="true" />
              }
              @if (askFit(a, assignKind())) {
                <input name="fit" inputmode="numeric" pattern="[0-9]+" placeholder="Odometer (km)" aria-label="Odometer at fitting"
                       data-testid="fa-assign-odometer" required [value]="assignOdometer()"
                       (input)="assignOdometer.set($any($event.target).value)" />
              }
              <input name="reason" placeholder="Reason (optional)" aria-label="Assign reason" data-testid="fa-assign-reason"
                     [value]="assignReason()" (input)="assignReason.set($any($event.target).value)" />
            </div>
            <p class="actions"><button type="submit" data-testid="fa-assign">Assign asset</button></p>
          </form>
        }

        @if (a.status === 'ASSIGNED') {
          <form ngNativeValidate data-testid="fa-transfer-form" (ngSubmit)="transfer()">
            <h3>Transfer</h3>
            <div class="inline">
              <select name="kind" aria-label="Transfer to a" data-testid="fa-transfer-kind" [value]="transferKind()"
                      (change)="transferKind.set($any($event.target).value); transferHolder.set('')">
                @for (k of kinds(); track k) { <option [value]="k" [selected]="k === transferKind()">{{ holderLabels[k] }}</option> }
              </select>
              @for (k of [transferKind()]; track k) {
                <app-entity-picker [kind]="pickKind(k)" [(value)]="transferHolder" [placeholder]="holderLabels[k]"
                                   [ariaLabel]="'Transfer to ' + holderLabels[k]" testId="fa-transfer-holder" [required]="true" />
              }
              @if (askRemoval(a)) {
                <input name="removal" inputmode="numeric" pattern="[0-9]+" placeholder="Odometer taken off (km)"
                       aria-label="Odometer at removal" data-testid="fa-transfer-removal" required [value]="transferRemoval()"
                       (input)="transferRemoval.set($any($event.target).value)" />
              }
              @if (askFit(a, transferKind())) {
                <input name="fit" inputmode="numeric" pattern="[0-9]+" placeholder="Odometer fitted at (km)"
                       aria-label="Odometer at new fitting" data-testid="fa-transfer-fit" required [value]="transferFit()"
                       (input)="transferFit.set($any($event.target).value)" />
              }
              <input name="reason" placeholder="Reason (optional)" aria-label="Transfer reason" data-testid="fa-transfer-reason"
                     [value]="transferReason()" (input)="transferReason.set($any($event.target).value)" />
            </div>
            <p class="actions"><button type="submit" data-testid="fa-transfer">Transfer asset</button></p>
          </form>

          <form ngNativeValidate data-testid="fa-return-form" (ngSubmit)="giveBack()">
            <h3>Return to stock</h3>
            <div class="inline">
              @if (askRemoval(a)) {
                <input name="odometer" inputmode="numeric" pattern="[0-9]+" placeholder="Odometer taken off (km)"
                       aria-label="Odometer on return" data-testid="fa-return-odometer" required [value]="returnOdometer()"
                       (input)="returnOdometer.set($any($event.target).value)" />
              }
              <input name="reason" placeholder="Reason (optional)" aria-label="Return reason" data-testid="fa-return-reason"
                     [value]="returnReason()" (input)="returnReason.set($any($event.target).value)" />
            </div>
            <p class="actions"><button type="submit" data-testid="fa-return">Return to stock</button></p>
          </form>
        }

        @if (final(a)) {
          <p class="muted" data-testid="fa-final">This asset is {{ label(a.status) }} and its status can no longer change.</p>
        } @else {
          <form ngNativeValidate data-testid="fa-status-form" (ngSubmit)="applyStatus()">
            <h3>Change status</h3>
            <div class="inline">
              <select name="target" aria-label="New status" data-testid="fa-status-target" [value]="target()"
                      (change)="target.set($any($event.target).value)">
                @for (s of targets(); track s) { <option [value]="s" [selected]="s === target()">{{ label(s) }}</option> }
              </select>
              <input name="reason" placeholder="Reason" aria-label="Status reason" data-testid="fa-status-reason" required
                     [value]="statusReason()" (input)="statusReason.set($any($event.target).value)" />
              @if (a.status === 'ASSIGNED' && askRemoval(a)) {
                <input name="odometer" inputmode="numeric" pattern="[0-9]+" placeholder="Odometer taken off (km)"
                       aria-label="Odometer at removal for status" data-testid="fa-status-odometer" required
                       [value]="statusOdometer()" (input)="statusOdometer.set($any($event.target).value)" />
              }
            </div>
            <p class="actions"><button type="submit" data-testid="fa-status-apply">{{ actionLabel(a) }}</button></p>
          </form>
        }
      }

      <h3>History</h3>
      @if (history().length === 0) {
        <p class="muted" data-testid="fa-history-empty">No history yet.</p>
      } @else {
        <div class="table-wrap"><table data-testid="fa-history">
          <thead><tr><th>When</th><th>What</th><th>Status</th><th>Holder</th><th>Odometer</th><th>By</th><th>Reason</th></tr></thead>
          <tbody>
            @for (m of history(); track m.id) {
              <tr data-testid="fa-history-row" [attr.data-type]="m.movementType">
                <td>{{ when(m) }}</td><td>{{ label(m.movementType) }}</td>
                <td>{{ m.fromStatus ? label(m.fromStatus) + ' → ' : '' }}{{ label(m.toStatus) }}</td>
                <td>{{ holderMove(m) }}</td><td>{{ odometer(m) }}</td><td>{{ m.actor }}</td><td>{{ m.reason }}</td>
              </tr>
            }
          </tbody>
        </table></div>
        @if (more()) {
          <p class="actions"><button type="button" data-testid="fa-history-more" (click)="loadMore()">Older movements</button></p>
        }
      }
    </section>
  `,
})
export class FleetAssetPanel {
  private readonly gateway = inject(LmsGateway);

  readonly asset = input.required<FleetAssetRow>();
  readonly types = input<FleetTypeRow[]>([]);
  /** The models known to the desk; the ones of the asset's own type are offered. */
  readonly models = input<ModelRow[]>([]);
  readonly canManage = input(false);

  readonly done = output<string>();
  readonly refused = output<FleetRefusal>();
  /** The register must be read again: the asset moved, so its version did. */
  readonly changed = output<void>();
  readonly confirm = output<PendingConfirm>();

  protected readonly holderLabels = HOLDER_LABELS;
  protected readonly label = labelFor;
  protected readonly askFit = (a: FleetAssetRow, kind: HolderKind | ''): boolean => asksFitReading(a.odometerTracked, kind);
  protected readonly askRemoval = asksRemovalReading;
  protected readonly pickKind = (k: HolderKind) => HOLDER_PICK_KIND[k];
  protected readonly final = (a: FleetAssetRow): boolean => isFinalStatus(a.status);

  protected readonly kinds = computed<HolderKind[]>(() =>
    holderKindsFor(this.types().find((t) => t.id === this.asset().typeId)?.allowedHolderKinds));
  protected readonly targets = computed<readonly AssetStatus[]>(() => statusTargets(this.asset().status));

  readonly serial = signal('');
  readonly make = signal('');
  readonly model = signal('');
  readonly purchased = signal('');
  readonly modelId = signal('');
  /** The models of the asset's own type: the active ones, and the one it carries even if it is off now. */
  protected readonly modelChoices = computed(() => this.models().filter((m) => m.typeId === this.asset().typeId && (m.active || m.id === this.asset().modelId)));
  readonly assignKind = signal<HolderKind>('BRANCH');
  readonly assignHolder = signal('');
  readonly assignOdometer = signal('');
  readonly assignReason = signal('');
  readonly transferKind = signal<HolderKind>('BRANCH');
  readonly transferHolder = signal('');
  readonly transferRemoval = signal('');
  readonly transferFit = signal('');
  readonly transferReason = signal('');
  readonly returnOdometer = signal('');
  readonly returnReason = signal('');
  readonly target = signal<AssetStatus>('DAMAGED');
  readonly statusReason = signal('');
  readonly statusOdometer = signal('');
  readonly history = signal<FleetMovementRow[]>([]);
  readonly more = signal('');

  private shownId = '';

  constructor() {
    // A different asset starts with clean forms; the same asset, read again after a change, keeps what was typed.
    effect(() => {
      const a = this.asset();
      const kinds = this.kinds();
      untracked(() => {
        if (a.id !== this.shownId) {
          this.shownId = a.id;
          this.resetForms(a, kinds);
        }
        this.serial.set(a.serialNo);
        this.make.set(a.make);
        this.model.set(a.model);
        this.purchased.set(a.purchaseDate);
        this.modelId.set(a.modelId);
        const targets = statusTargets(a.status);
        if (!targets.includes(this.target())) {
          this.target.set(targets[0] ?? 'DAMAGED');
        }
        if (!kinds.includes(this.assignKind())) {
          this.assignKind.set(kinds[0] ?? 'BRANCH');
        }
        if (!kinds.includes(this.transferKind())) {
          this.transferKind.set(kinds[0] ?? 'BRANCH');
        }
        void this.loadHistory(a.id);
      });
    });
  }

  private resetForms(a: FleetAssetRow, kinds: HolderKind[]): void {
    this.assignKind.set(kinds[0] ?? 'BRANCH');
    this.transferKind.set(kinds[0] ?? 'BRANCH');
    for (const s of [this.assignHolder, this.assignOdometer, this.assignReason, this.transferHolder, this.transferRemoval,
      this.transferFit, this.transferReason, this.returnOdometer, this.returnReason, this.statusReason, this.statusOdometer]) {
      s.set('');
    }
    this.target.set(statusTargets(a.status)[0] ?? 'DAMAGED');
  }

  protected actionLabel(a: FleetAssetRow): string {
    return statusActionLabel(a.status, this.target());
  }

  protected when(m: FleetMovementRow): string {
    return formatDateTime(m.occurredAt);
  }

  protected holderMove(m: FleetMovementRow): string {
    const from = holderText(m.fromHolderKind, m.fromHolderId);
    const to = holderText(m.toHolderKind, m.toHolderId);
    return from || to ? `${from || 'Nobody'} → ${to || 'Nobody'}` : '';
  }

  protected odometer(m: FleetMovementRow): string {
    const parts = [
      m.odometerKm !== null ? `off at ${m.odometerKm}` : '',
      m.fitOdometerKm !== null ? `fitted at ${m.fitOdometerKm}` : '',
      m.kmRun !== null ? `ran ${m.kmRun} km` : '',
    ].filter(Boolean);
    return parts.join(', ');
  }

  async loadHistory(id: string): Promise<void> {
    try {
      const page = await this.gateway.fleetAssetHistory(id);
      this.history.set(page.rows);
      this.more.set(page.nextCursor);
    } catch {
      this.history.set([]);
      this.more.set('');
    }
  }

  async loadMore(): Promise<void> {
    try {
      const page = await this.gateway.fleetAssetHistory(this.asset().id, this.more());
      this.history.update((rows) => [...rows, ...page.rows]);
      this.more.set(page.nextCursor);
    } catch (e) {
      this.refuse(e);
    }
  }

  private refuse(e: unknown): void {
    this.refused.emit({ code: e instanceof ApiProblem ? e.code : '', message: (e as Error).message });
  }

  /** Runs one change on the asset and tells the desk how it went, so the register reads the new version. */
  private async act(change: () => Promise<void>, ok: string, clear: () => void): Promise<void> {
    try {
      await change();
      clear();
      this.done.emit(ok);
    } catch (e) {
      this.refuse(e);
    }
    this.changed.emit();
  }

  saveDetails(): Promise<void> {
    const a = this.asset();
    return this.act(() => this.gateway.updateFleetAsset(a.id, a.version, {
      serialNo: this.serial(), make: this.make(), model: this.model(), purchaseDate: this.purchased(),
      modelId: this.modelId(),
    }), 'The details are saved.', () => undefined);
  }

  assign(): Promise<void> {
    const a = this.asset();
    return this.act(() => this.gateway.assignFleetAsset(a.id, a.version, { kind: this.assignKind(), id: this.assignHolder() },
      kilometres(this.assignOdometer()), this.assignReason()), 'The asset is assigned.', () => {
      this.assignHolder.set('');
      this.assignOdometer.set('');
      this.assignReason.set('');
    });
  }

  transfer(): Promise<void> {
    const a = this.asset();
    return this.act(() => this.gateway.transferFleetAsset(a.id, a.version, { kind: this.transferKind(), id: this.transferHolder() },
      kilometres(this.transferRemoval()), kilometres(this.transferFit()), this.transferReason()), 'The asset is transferred.', () => {
      this.transferHolder.set('');
      this.transferRemoval.set('');
      this.transferFit.set('');
      this.transferReason.set('');
    });
  }

  giveBack(): Promise<void> {
    const a = this.asset();
    return this.act(() => this.gateway.returnFleetAsset(a.id, a.version, kilometres(this.returnOdometer()), this.returnReason()),
      'The asset is back in stock.', () => {
        this.returnOdometer.set('');
        this.returnReason.set('');
      });
  }

  applyStatus(): void {
    const a = this.asset();
    const target = this.target();
    const run = (): Promise<void> => this.act(() => this.gateway.changeFleetAssetStatus(a.id, a.version, target,
      this.statusReason(), kilometres(this.statusOdometer())), `The asset is now ${labelFor(target)}.`, () => {
      this.statusReason.set('');
      this.statusOdometer.set('');
    });
    if (needsConfirmation(target)) {
      this.confirm.emit({
        wording: confirmWording(statusActionLabel(a.status, target), a.assetNo, statusConsequence(target)),
        tone: 'danger',
        run,
      });
      return;
    }
    void run();
  }
}
