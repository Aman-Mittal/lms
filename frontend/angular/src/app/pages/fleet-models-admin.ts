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
import { Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiProblem, LmsGateway } from '../gateway/lms-gateway';
import { ErrorBanner } from './error-banner';
import type { FleetRefusal } from './fleet-asset-panel';
import { StatusBadge } from './status-badge';
import { confirmWording, type PendingConfirm } from '../../../../shared/confirm';
import type { FleetTypeRow } from '../../../../shared/fleet-assets';
import {
  MODEL_PROFILES, NO_ATTRIBUTES, askedAttributes, attributesProblem, attributesText, draftOf, type MaterialGroupRow,
  type ModelAttributesDraft, type ModelProfile, type ModelRow,
} from '../../../../shared/fleet-stock';
import { labelFor } from '../../../../shared/format';

/**
 * Material groups and models: define a group, rename it, switch it off and on with a reason; define a model of an asset type (a tyre
 * size and ply, a battery capacity) in a group, edit it under the version read, switch it off and on. The attributes a model asks
 * for follow its kind. Items may carry a model of their own type; the server refuses any other.
 */
@Component({
  selector: 'app-fleet-models-admin',
  imports: [ErrorBanner, FormsModule, StatusBadge],
  template: `
    <section data-testid="fa-groups">
      <h2>Material groups</h2>
      @if (done()) { <p class="ok" role="status" data-testid="fa-models-done">{{ done() }}</p> }
      @if (refusal(); as f) { <app-error-banner [message]="f.message" [code]="f.code" testId="fa-models-error" codeTestId="fa-models-refusal" /> }

      @if (canManage()) {
        <form ngNativeValidate class="inline" data-testid="fa-group-form" (ngSubmit)="addGroup()">
          <input name="code" placeholder="Group code" aria-label="Group code" data-testid="fa-group-code" required [value]="groupCode()"
                 (input)="groupCode.set($any($event.target).value)" />
          <input name="name" placeholder="Group name" aria-label="Group name" data-testid="fa-group-name" required [value]="groupName()"
                 (input)="groupName.set($any($event.target).value)" />
          <button type="submit" data-testid="fa-group-add">Add group</button>
        </form>
        @if (groupError(); as r) {
          <app-error-banner [message]="r.message" [code]="r.code" testId="fa-group-create-error" codeTestId="fa-group-create-refusal" />
        }
      }
      @if (groups().length === 0) {
        <p class="muted" data-testid="fa-group-empty">No material groups yet.</p>
      } @else {
        <div class="table-wrap"><table data-testid="fa-group-list">
          <thead><tr><th>Code</th><th>Name</th><th>Models</th><th>Status</th><th></th></tr></thead>
          <tbody>
            @for (g of groups(); track g.id) {
              <tr data-testid="fa-group-row" [attr.data-id]="g.id" [attr.data-code]="g.code">
                <td>{{ g.code }}</td><td>{{ g.name }}</td><td>{{ g.modelCount }}</td>
                <td><app-status-badge [value]="g.active ? 'ACTIVE' : 'INACTIVE'" /></td>
                <td><button type="button" class="link" data-testid="fa-group-select" [attr.aria-label]="'Select group ' + g.code"
                            (click)="selectGroup(g.id)">Select</button></td>
              </tr>
            }
          </tbody>
        </table></div>
      }
      @if (selectedGroup(); as g) {
        <section data-testid="fa-group-panel" [attr.data-id]="g.id">
          <h3>{{ g.name }}</h3>
          @if (canManage()) {
            <form ngNativeValidate class="inline" data-testid="fa-group-edit-form" (ngSubmit)="saveGroup(g)">
              <input name="editName" aria-label="Edit group name" data-testid="fa-group-edit-name" required [value]="groupEditName()"
                     (input)="groupEditName.set($any($event.target).value)" />
              <button type="submit" data-testid="fa-group-save">Save group</button>
              <button type="button" [attr.data-testid]="g.active ? 'fa-group-deactivate' : 'fa-group-reactivate'"
                      (click)="askGroupSwitch(g)">{{ g.active ? 'Deactivate group' : 'Reactivate group' }}</button>
            </form>
          }
        </section>
      }
    </section>

    <section data-testid="fa-models">
      <h2>Models</h2>
      @if (canManage()) {
        <form ngNativeValidate data-testid="fa-model-form" (ngSubmit)="addModel()">
          <h3>Define a model</h3>
          <div class="inline">
            <select name="type" aria-label="Model asset type" data-testid="fa-model-type" required [value]="modelType()"
                    (change)="modelType.set($any($event.target).value)">
              <option value="" [selected]="modelType() === ''">Choose a type</option>
              @for (t of activeTypes(); track t.id) { <option [value]="t.id" [selected]="t.id === modelType()">{{ t.code }}</option> }
            </select>
            <select name="group" aria-label="Model group" data-testid="fa-model-group" [value]="modelGroup()"
                    (change)="modelGroup.set($any($event.target).value)">
              <option value="" [selected]="modelGroup() === ''">No group</option>
              @for (g of activeGroups(); track g.id) { <option [value]="g.id" [selected]="g.id === modelGroup()">{{ g.code }}</option> }
            </select>
            <input name="code" placeholder="Model code" aria-label="Model code" data-testid="fa-model-code" required [value]="modelCode()"
                   (input)="modelCode.set($any($event.target).value)" />
            <input name="name" placeholder="Model name" aria-label="Model name" data-testid="fa-model-name" required [value]="modelName()"
                   (input)="modelName.set($any($event.target).value)" />
            <select name="profile" aria-label="Model attributes" data-testid="fa-model-profile" [value]="profile()"
                    (change)="profile.set($any($event.target).value)">
              @for (p of profiles; track p) { <option [value]="p" [selected]="p === profile()">{{ label(p) }}</option> }
            </select>
            @if (asked().tyre) {
              <input name="size" placeholder="Tyre size" aria-label="Model tyre size" data-testid="fa-model-size" [value]="attrs().tyreSize"
                     (input)="setAttr('tyreSize', $any($event.target).value)" />
              <input name="ply" inputmode="numeric" placeholder="Ply rating" aria-label="Model ply rating" data-testid="fa-model-ply"
                     [value]="attrs().plyRating" (input)="setAttr('plyRating', $any($event.target).value)" />
              <label><input type="checkbox" data-testid="fa-model-tubeless" [checked]="attrs().tubeless"
                            (change)="setAttr('tubeless', $any($event.target).checked)" /> Tubeless</label>
            }
            @if (asked().battery) {
              <input name="capacity" inputmode="decimal" placeholder="Capacity (Ah)" aria-label="Model capacity" data-testid="fa-model-capacity"
                     [value]="attrs().capacityAh" (input)="setAttr('capacityAh', $any($event.target).value)" />
              <input name="voltage" inputmode="decimal" placeholder="Voltage (V)" aria-label="Model voltage" data-testid="fa-model-voltage"
                     [value]="attrs().voltage" (input)="setAttr('voltage', $any($event.target).value)" />
            }
          </div>
          <p class="actions"><button type="submit" data-testid="fa-model-add">Add model</button></p>
        </form>
        @if (modelError(); as r) {
          <app-error-banner [message]="r.message" [code]="r.code" testId="fa-model-create-error" codeTestId="fa-model-create-refusal" />
        }
      }
      @if (models().length === 0) {
        <p class="muted" data-testid="fa-model-empty">No models yet.</p>
      } @else {
        <div class="table-wrap"><table data-testid="fa-model-list">
          <thead><tr><th>Type</th><th>Code</th><th>Name</th><th>Group</th><th>Attributes</th><th>Items</th><th>Status</th><th></th></tr></thead>
          <tbody>
            @for (m of models(); track m.id) {
              <tr data-testid="fa-model-row" [attr.data-id]="m.id" [attr.data-code]="m.code" [attr.data-type]="m.typeCode">
                <td>{{ m.typeCode }}</td><td>{{ m.code }}</td><td>{{ m.name }}</td><td>{{ m.groupName }}</td>
                <td data-testid="fa-model-attributes">{{ attrText(m) }}</td><td>{{ m.itemCount }}</td>
                <td><app-status-badge [value]="m.active ? 'ACTIVE' : 'INACTIVE'" /></td>
                <td><button type="button" class="link" data-testid="fa-model-select" [attr.aria-label]="'Select model ' + m.code"
                            (click)="selectModel(m.id)">Select</button></td>
              </tr>
            }
          </tbody>
        </table></div>
      }
      @if (selectedModel(); as m) {
        <section data-testid="fa-model-panel" [attr.data-id]="m.id">
          <h3>{{ m.name }}</h3>
          @if (canManage()) {
            <form ngNativeValidate data-testid="fa-model-edit-form" (ngSubmit)="saveModel(m)">
              <div class="inline">
                <input name="editName" aria-label="Edit model name" data-testid="fa-model-edit-name" required [value]="editName()"
                       (input)="editName.set($any($event.target).value)" />
                <select name="editGroup" aria-label="Edit model group" data-testid="fa-model-edit-group" [value]="editGroup()"
                        (change)="editGroup.set($any($event.target).value)">
                  <option value="" [selected]="editGroup() === ''">No group</option>
                  @for (g of activeGroups(); track g.id) { <option [value]="g.id" [selected]="g.id === editGroup()">{{ g.code }}</option> }
                </select>
                @if (m.profile === 'TYRE') {
                  <input name="editSize" aria-label="Edit tyre size" data-testid="fa-model-edit-size" [value]="editAttrs().tyreSize"
                         (input)="setEdit('tyreSize', $any($event.target).value)" />
                  <input name="editPly" inputmode="numeric" aria-label="Edit ply rating" data-testid="fa-model-edit-ply"
                         [value]="editAttrs().plyRating" (input)="setEdit('plyRating', $any($event.target).value)" />
                  <label><input type="checkbox" data-testid="fa-model-edit-tubeless" [checked]="editAttrs().tubeless"
                                (change)="setEdit('tubeless', $any($event.target).checked)" /> Tubeless</label>
                }
                @if (m.profile === 'BATTERY') {
                  <input name="editCapacity" inputmode="decimal" aria-label="Edit capacity" data-testid="fa-model-edit-capacity"
                         [value]="editAttrs().capacityAh" (input)="setEdit('capacityAh', $any($event.target).value)" />
                  <input name="editVoltage" inputmode="decimal" aria-label="Edit voltage" data-testid="fa-model-edit-voltage"
                         [value]="editAttrs().voltage" (input)="setEdit('voltage', $any($event.target).value)" />
                }
              </div>
              <p class="actions">
                <button type="submit" data-testid="fa-model-save">Save model</button>
                <button type="button" [attr.data-testid]="m.active ? 'fa-model-deactivate' : 'fa-model-reactivate'"
                        (click)="askModelSwitch(m)">{{ m.active ? 'Deactivate model' : 'Reactivate model' }}</button>
              </p>
            </form>
          }
        </section>
      }
    </section>
  `,
})
export class FleetModelsAdmin implements OnInit {
  private readonly gateway = inject(LmsGateway);

  readonly types = input<FleetTypeRow[]>([]);
  readonly canManage = input(false);
  /** The model list changed, so the register's own model choices must be read again. */
  readonly changed = output<void>();
  readonly confirm = output<PendingConfirm>();

  protected readonly profiles = MODEL_PROFILES;
  protected readonly label = labelFor;
  protected readonly attrText = attributesText;
  readonly activeTypes = computed(() => this.types().filter((t) => t.active));

  readonly groups = signal<MaterialGroupRow[]>([]);
  readonly activeGroups = computed(() => this.groups().filter((g) => g.active));
  readonly models = signal<ModelRow[]>([]);
  readonly done = signal('');
  readonly refusal = signal<FleetRefusal | null>(null);

  readonly groupCode = signal('');
  readonly groupName = signal('');
  readonly groupError = signal<FleetRefusal | null>(null);
  readonly selectedGroupId = signal('');
  readonly selectedGroup = computed(() => this.groups().find((g) => g.id === this.selectedGroupId()) ?? null);
  readonly groupEditName = signal('');

  readonly modelType = signal('');
  readonly modelGroup = signal('');
  readonly modelCode = signal('');
  readonly modelName = signal('');
  readonly profile = signal<ModelProfile>('NONE');
  readonly asked = computed(() => askedAttributes(this.profile()));
  readonly attrs = signal<ModelAttributesDraft>({ ...NO_ATTRIBUTES });
  readonly modelError = signal<FleetRefusal | null>(null);
  readonly selectedModelId = signal('');
  readonly selectedModel = computed(() => this.models().find((m) => m.id === this.selectedModelId()) ?? null);
  readonly editName = signal('');
  readonly editGroup = signal('');
  readonly editAttrs = signal<ModelAttributesDraft>({ ...NO_ATTRIBUTES });

  ngOnInit(): void {
    void this.load();
  }

  private problem(e: unknown): FleetRefusal {
    return { code: e instanceof ApiProblem ? e.code : '', message: (e as Error).message };
  }

  setAttr(key: keyof ModelAttributesDraft, value: string | boolean): void {
    this.attrs.update((a) => ({ ...a, [key]: value }));
  }

  setEdit(key: keyof ModelAttributesDraft, value: string | boolean): void {
    this.editAttrs.update((a) => ({ ...a, [key]: value }));
  }

  async load(): Promise<void> {
    try {
      this.groups.set(await this.gateway.fleetGroups('ALL', ''));
      this.models.set(await this.gateway.fleetModels('', '', 'ALL', ''));
      this.reselect();
    } catch (e) {
      this.refusal.set(this.problem(e));
    }
  }

  private reselect(): void {
    const g = this.selectedGroup();
    if (g) {
      this.groupEditName.set(g.name);
    }
    const m = this.selectedModel();
    if (m) {
      this.editName.set(m.name);
      this.editGroup.set(m.groupId);
      this.editAttrs.set(draftOf(m));
    }
  }

  selectGroup(id: string): void {
    this.selectedGroupId.set(id);
    this.reselect();
  }

  selectModel(id: string): void {
    this.selectedModelId.set(id);
    this.reselect();
  }

  /** Runs one change, then reads both lists again so the next change carries the fresh version. */
  private async act(change: () => Promise<void>, ok: string): Promise<void> {
    this.done.set('');
    this.refusal.set(null);
    let message = '';
    let failure: FleetRefusal | null = null;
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

  async addGroup(): Promise<void> {
    this.groupError.set(null);
    try {
      const id = await this.gateway.createFleetGroup(this.groupCode(), this.groupName());
      this.groupCode.set('');
      this.groupName.set('');
      await this.load();
      this.selectGroup(id);
      this.done.set('The material group is added.');
      this.changed.emit();
    } catch (e) {
      this.groupError.set(this.problem(e));
    }
  }

  saveGroup(g: MaterialGroupRow): Promise<void> {
    return this.act(() => this.gateway.updateFleetGroup(g.id, g.version, this.groupEditName()), 'The material group is saved.');
  }

  askGroupSwitch(g: MaterialGroupRow): void {
    const off = g.active;
    this.confirm.emit({
      wording: confirmWording(off ? 'Deactivate group' : 'Reactivate group', g.code,
        off ? 'It is no longer offered for new models; its models stay.' : 'It is offered for new models again.'),
      reason: { label: 'Reason', testId: 'fa-group-reason', placeholder: 'Reason', required: true },
      tone: off ? 'danger' : 'neutral',
      run: (why) => this.act(() => this.gateway.setFleetGroupActive(g.id, g.version, !off, why),
        off ? 'The material group is switched off.' : 'The material group is switched on.'),
    });
  }

  async addModel(): Promise<void> {
    this.modelError.set(null);
    const why = attributesProblem(this.profile(), this.attrs());
    if (why) {
      this.modelError.set({ code: 'model-attributes-invalid', message: why });
      return;
    }
    try {
      const id = await this.gateway.createFleetModel({
        typeId: this.modelType(), groupId: this.modelGroup(), code: this.modelCode(), name: this.modelName(), profile: this.profile(),
        ...this.attrs(),
      });
      this.modelCode.set('');
      this.modelName.set('');
      this.attrs.set({ ...NO_ATTRIBUTES });
      await this.load();
      this.selectModel(id);
      this.done.set('The model is added.');
      this.changed.emit();
    } catch (e) {
      this.modelError.set(this.problem(e));
    }
  }

  saveModel(m: ModelRow): Promise<void> {
    const why = attributesProblem(m.profile, this.editAttrs());
    if (why) {
      this.refusal.set({ code: 'model-attributes-invalid', message: why });
      return Promise.resolve();
    }
    return this.act(() => this.gateway.updateFleetModel(m.id, m.version, {
      groupId: this.editGroup(), name: this.editName(), ...this.editAttrs(),
    }), 'The model is saved.');
  }

  askModelSwitch(m: ModelRow): void {
    const off = m.active;
    this.confirm.emit({
      wording: confirmWording(off ? 'Deactivate model' : 'Reactivate model', m.code,
        off ? 'It is no longer offered for new items; items that carry it keep it.' : 'It is offered for new items again.'),
      reason: { label: 'Reason', testId: 'fa-model-reason', placeholder: 'Reason', required: true },
      tone: off ? 'danger' : 'neutral',
      run: (why) => this.act(() => this.gateway.setFleetModelActive(m.id, m.version, !off, why),
        off ? 'The model is switched off.' : 'The model is switched on.'),
    });
  }
}
