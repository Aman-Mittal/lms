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
import { useEffect, useState, type FormEvent } from 'react';
import { ApiProblem } from '../gateway/lmsGateway';
import { useSession } from '../session';
import { ErrorBanner } from './ErrorBanner';
import type { FleetRefusal } from './FleetAssetPanel';
import { StatusBadge } from './StatusBadge';
import { confirmWording, type PendingConfirm } from '../../../shared/confirm';
import type { FleetTypeRow } from '../../../shared/fleet-assets';
import {
  MODEL_PROFILES, NO_ATTRIBUTES, askedAttributes, attributesProblem, attributesText, draftOf, type MaterialGroupRow,
  type ModelAttributesDraft, type ModelProfile, type ModelRow,
} from '../../../shared/fleet-stock';
import { labelFor } from '../../../shared/format';

function problem(e: unknown): FleetRefusal {
  return { code: e instanceof ApiProblem ? e.code : '', message: (e as Error).message };
}

/**
 * Material groups and models: define a group, rename it, switch it off and on with a reason; define a model of an asset type (a tyre
 * size and ply, a battery capacity) in a group, edit it under the version read, switch it off and on. The attributes a model asks
 * for follow its kind. Items may carry a model of their own type; the server refuses any other.
 */
export function FleetModelsAdmin({ types, canManage, onChanged, ask }: {
  types: FleetTypeRow[];
  canManage: boolean;
  /** The model list changed, so the register's own model choices must be read again. */
  onChanged: () => void;
  ask: (pending: PendingConfirm) => void;
}) {
  const { gateway } = useSession();
  const activeTypes = types.filter((t) => t.active);
  const [groups, setGroups] = useState<MaterialGroupRow[]>([]);
  const [models, setModels] = useState<ModelRow[]>([]);
  const [done, setDone] = useState('');
  const [refusal, setRefusal] = useState<FleetRefusal | null>(null);

  const [groupCode, setGroupCode] = useState('');
  const [groupName, setGroupName] = useState('');
  const [groupError, setGroupError] = useState<FleetRefusal | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [groupEditName, setGroupEditName] = useState('');

  const [modelType, setModelType] = useState('');
  const [modelGroup, setModelGroup] = useState('');
  const [modelCode, setModelCode] = useState('');
  const [modelName, setModelName] = useState('');
  const [profile, setProfile] = useState<ModelProfile>('NONE');
  const [attrs, setAttrs] = useState<ModelAttributesDraft>({ ...NO_ATTRIBUTES });
  const [modelError, setModelError] = useState<FleetRefusal | null>(null);
  const [selectedModelId, setSelectedModelId] = useState('');
  const [editName, setEditName] = useState('');
  const [editGroup, setEditGroup] = useState('');
  const [editAttrs, setEditAttrs] = useState<ModelAttributesDraft>({ ...NO_ATTRIBUTES });

  const activeGroups = groups.filter((g) => g.active);
  const asked = askedAttributes(profile);
  const selectedGroup = groups.find((g) => g.id === selectedGroupId) ?? null;
  const selectedModel = models.find((m) => m.id === selectedModelId) ?? null;

  /** Reads both lists again; what is selected keeps its edit boxes in step with the fresh version. */
  async function load(groupId = selectedGroupId, modelId = selectedModelId) {
    try {
      const g = await gateway.fleetGroups('ALL', '');
      const m = await gateway.fleetModels('', '', 'ALL', '');
      setGroups(g);
      setModels(m);
      const group = g.find((x) => x.id === groupId);
      if (group) {
        setGroupEditName(group.name);
      }
      const model = m.find((x) => x.id === modelId);
      if (model) {
        setEditName(model.name);
        setEditGroup(model.groupId);
        setEditAttrs(draftOf(model));
      }
    } catch (e) {
      setRefusal(problem(e));
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Runs one change, then reads both lists again so the next change carries the fresh version. */
  async function act(change: () => Promise<void>, ok: string) {
    setDone('');
    setRefusal(null);
    let message = '';
    let failure: FleetRefusal | null = null;
    try {
      await change();
      message = ok;
    } catch (e) {
      failure = problem(e);
    }
    await load();
    setDone(message);
    setRefusal(failure);
    onChanged();
  }

  async function addGroup(event: FormEvent) {
    event.preventDefault();
    setGroupError(null);
    try {
      const id = await gateway.createFleetGroup(groupCode, groupName);
      setGroupCode('');
      setGroupName('');
      setSelectedGroupId(id);
      await load(id, selectedModelId);
      setDone('The material group is added.');
      onChanged();
    } catch (e) {
      setGroupError(problem(e));
    }
  }

  function askGroupSwitch(g: MaterialGroupRow) {
    const off = g.active;
    ask({
      wording: confirmWording(off ? 'Deactivate group' : 'Reactivate group', g.code,
        off ? 'It is no longer offered for new models; its models stay.' : 'It is offered for new models again.'),
      reason: { label: 'Reason', testId: 'fa-group-reason', placeholder: 'Reason', required: true },
      tone: off ? 'danger' : 'neutral',
      run: (why) => act(() => gateway.setFleetGroupActive(g.id, g.version, !off, why),
        off ? 'The material group is switched off.' : 'The material group is switched on.'),
    });
  }

  async function addModel(event: FormEvent) {
    event.preventDefault();
    setModelError(null);
    const why = attributesProblem(profile, attrs);
    if (why) {
      setModelError({ code: 'model-attributes-invalid', message: why });
      return;
    }
    try {
      const id = await gateway.createFleetModel({
        typeId: modelType, groupId: modelGroup, code: modelCode, name: modelName, profile, ...attrs,
      });
      setModelCode('');
      setModelName('');
      setAttrs({ ...NO_ATTRIBUTES });
      setSelectedModelId(id);
      await load(selectedGroupId, id);
      setDone('The model is added.');
      onChanged();
    } catch (e) {
      setModelError(problem(e));
    }
  }

  function saveModel(m: ModelRow) {
    const why = attributesProblem(m.profile, editAttrs);
    if (why) {
      setRefusal({ code: 'model-attributes-invalid', message: why });
      return;
    }
    void act(() => gateway.updateFleetModel(m.id, m.version, { groupId: editGroup, name: editName, ...editAttrs }),
      'The model is saved.');
  }

  function askModelSwitch(m: ModelRow) {
    const off = m.active;
    ask({
      wording: confirmWording(off ? 'Deactivate model' : 'Reactivate model', m.code,
        off ? 'It is no longer offered for new items; items that carry it keep it.' : 'It is offered for new items again.'),
      reason: { label: 'Reason', testId: 'fa-model-reason', placeholder: 'Reason', required: true },
      tone: off ? 'danger' : 'neutral',
      run: (why) => act(() => gateway.setFleetModelActive(m.id, m.version, !off, why),
        off ? 'The model is switched off.' : 'The model is switched on.'),
    });
  }

  const setAttr = (key: keyof ModelAttributesDraft, value: string | boolean) => setAttrs((a) => ({ ...a, [key]: value }));
  const setEdit = (key: keyof ModelAttributesDraft, value: string | boolean) => setEditAttrs((a) => ({ ...a, [key]: value }));

  return (
    <>
      <section data-testid="fa-groups">
        <h2>Material groups</h2>
        {done && <p className="ok" role="status" data-testid="fa-models-done">{done}</p>}
        {refusal && <ErrorBanner message={refusal.message} code={refusal.code} testId="fa-models-error" codeTestId="fa-models-refusal" />}

        {canManage && (
          <form className="inline" data-testid="fa-group-form" onSubmit={(ev) => void addGroup(ev)}>
            <input name="code" placeholder="Group code" aria-label="Group code" data-testid="fa-group-code" required value={groupCode}
              onChange={(ev) => setGroupCode(ev.target.value)} />
            <input name="name" placeholder="Group name" aria-label="Group name" data-testid="fa-group-name" required value={groupName}
              onChange={(ev) => setGroupName(ev.target.value)} />
            <button type="submit" data-testid="fa-group-add">Add group</button>
          </form>
        )}
        {canManage && groupError && (
          <ErrorBanner message={groupError.message} code={groupError.code} testId="fa-group-create-error" codeTestId="fa-group-create-refusal" />
        )}
        {groups.length === 0 ? (
          <p className="muted" data-testid="fa-group-empty">No material groups yet.</p>
        ) : (
          <div className="table-wrap"><table data-testid="fa-group-list">
            <thead><tr><th>Code</th><th>Name</th><th>Models</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {groups.map((g) => (
                <tr key={g.id} data-testid="fa-group-row" data-id={g.id} data-code={g.code}>
                  <td>{g.code}</td><td>{g.name}</td><td>{g.modelCount}</td>
                  <td><StatusBadge value={g.active ? 'ACTIVE' : 'INACTIVE'} /></td>
                  <td><button type="button" className="link" data-testid="fa-group-select" aria-label={`Select group ${g.code}`}
                    onClick={() => { setSelectedGroupId(g.id); setGroupEditName(g.name); }}>Select</button></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        {selectedGroup && (
          <section data-testid="fa-group-panel" data-id={selectedGroup.id}>
            <h3>{selectedGroup.name}</h3>
            {canManage && (
              <form className="inline" data-testid="fa-group-edit-form" onSubmit={(ev) => {
                ev.preventDefault();
                void act(() => gateway.updateFleetGroup(selectedGroup.id, selectedGroup.version, groupEditName), 'The material group is saved.');
              }}>
                <input name="editName" aria-label="Edit group name" data-testid="fa-group-edit-name" required value={groupEditName}
                  onChange={(ev) => setGroupEditName(ev.target.value)} />
                <button type="submit" data-testid="fa-group-save">Save group</button>
                <button type="button" data-testid={selectedGroup.active ? 'fa-group-deactivate' : 'fa-group-reactivate'}
                  onClick={() => askGroupSwitch(selectedGroup)}>{selectedGroup.active ? 'Deactivate group' : 'Reactivate group'}</button>
              </form>
            )}
          </section>
        )}
      </section>

      <section data-testid="fa-models">
        <h2>Models</h2>
        {canManage && (
          <form data-testid="fa-model-form" onSubmit={(ev) => void addModel(ev)}>
            <h3>Define a model</h3>
            <div className="inline">
              <select name="type" aria-label="Model asset type" data-testid="fa-model-type" required value={modelType}
                onChange={(ev) => setModelType(ev.target.value)}>
                <option value="">Choose a type</option>
                {activeTypes.map((t) => <option key={t.id} value={t.id}>{t.code}</option>)}
              </select>
              <select name="group" aria-label="Model group" data-testid="fa-model-group" value={modelGroup}
                onChange={(ev) => setModelGroup(ev.target.value)}>
                <option value="">No group</option>
                {activeGroups.map((g) => <option key={g.id} value={g.id}>{g.code}</option>)}
              </select>
              <input name="code" placeholder="Model code" aria-label="Model code" data-testid="fa-model-code" required value={modelCode}
                onChange={(ev) => setModelCode(ev.target.value)} />
              <input name="name" placeholder="Model name" aria-label="Model name" data-testid="fa-model-name" required value={modelName}
                onChange={(ev) => setModelName(ev.target.value)} />
              <select name="profile" aria-label="Model attributes" data-testid="fa-model-profile" value={profile}
                onChange={(ev) => setProfile(ev.target.value as ModelProfile)}>
                {MODEL_PROFILES.map((p) => <option key={p} value={p}>{labelFor(p)}</option>)}
              </select>
              {asked.tyre && (
                <>
                  <input name="size" placeholder="Tyre size" aria-label="Model tyre size" data-testid="fa-model-size" value={attrs.tyreSize}
                    onChange={(ev) => setAttr('tyreSize', ev.target.value)} />
                  <input name="ply" inputMode="numeric" placeholder="Ply rating" aria-label="Model ply rating" data-testid="fa-model-ply"
                    value={attrs.plyRating} onChange={(ev) => setAttr('plyRating', ev.target.value)} />
                  <label><input type="checkbox" data-testid="fa-model-tubeless" checked={attrs.tubeless}
                    onChange={(ev) => setAttr('tubeless', ev.target.checked)} /> Tubeless</label>
                </>
              )}
              {asked.battery && (
                <>
                  <input name="capacity" inputMode="decimal" placeholder="Capacity (Ah)" aria-label="Model capacity"
                    data-testid="fa-model-capacity" value={attrs.capacityAh} onChange={(ev) => setAttr('capacityAh', ev.target.value)} />
                  <input name="voltage" inputMode="decimal" placeholder="Voltage (V)" aria-label="Model voltage"
                    data-testid="fa-model-voltage" value={attrs.voltage} onChange={(ev) => setAttr('voltage', ev.target.value)} />
                </>
              )}
            </div>
            <p className="actions"><button type="submit" data-testid="fa-model-add">Add model</button></p>
          </form>
        )}
        {canManage && modelError && (
          <ErrorBanner message={modelError.message} code={modelError.code} testId="fa-model-create-error" codeTestId="fa-model-create-refusal" />
        )}
        {models.length === 0 ? (
          <p className="muted" data-testid="fa-model-empty">No models yet.</p>
        ) : (
          <div className="table-wrap"><table data-testid="fa-model-list">
            <thead><tr><th>Type</th><th>Code</th><th>Name</th><th>Group</th><th>Attributes</th><th>Items</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {models.map((m) => (
                <tr key={m.id} data-testid="fa-model-row" data-id={m.id} data-code={m.code} data-type={m.typeCode}>
                  <td>{m.typeCode}</td><td>{m.code}</td><td>{m.name}</td><td>{m.groupName}</td>
                  <td data-testid="fa-model-attributes">{attributesText(m)}</td><td>{m.itemCount}</td>
                  <td><StatusBadge value={m.active ? 'ACTIVE' : 'INACTIVE'} /></td>
                  <td><button type="button" className="link" data-testid="fa-model-select" aria-label={`Select model ${m.code}`}
                    onClick={() => { setSelectedModelId(m.id); setEditName(m.name); setEditGroup(m.groupId); setEditAttrs(draftOf(m)); }}>Select</button></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        {selectedModel && (
          <section data-testid="fa-model-panel" data-id={selectedModel.id}>
            <h3>{selectedModel.name}</h3>
            {canManage && (
              <form data-testid="fa-model-edit-form" onSubmit={(ev) => { ev.preventDefault(); saveModel(selectedModel); }}>
                <div className="inline">
                  <input name="editName" aria-label="Edit model name" data-testid="fa-model-edit-name" required value={editName}
                    onChange={(ev) => setEditName(ev.target.value)} />
                  <select name="editGroup" aria-label="Edit model group" data-testid="fa-model-edit-group" value={editGroup}
                    onChange={(ev) => setEditGroup(ev.target.value)}>
                    <option value="">No group</option>
                    {activeGroups.map((g) => <option key={g.id} value={g.id}>{g.code}</option>)}
                  </select>
                  {selectedModel.profile === 'TYRE' && (
                    <>
                      <input name="editSize" aria-label="Edit tyre size" data-testid="fa-model-edit-size" value={editAttrs.tyreSize}
                        onChange={(ev) => setEdit('tyreSize', ev.target.value)} />
                      <input name="editPly" inputMode="numeric" aria-label="Edit ply rating" data-testid="fa-model-edit-ply"
                        value={editAttrs.plyRating} onChange={(ev) => setEdit('plyRating', ev.target.value)} />
                      <label><input type="checkbox" data-testid="fa-model-edit-tubeless" checked={editAttrs.tubeless}
                        onChange={(ev) => setEdit('tubeless', ev.target.checked)} /> Tubeless</label>
                    </>
                  )}
                  {selectedModel.profile === 'BATTERY' && (
                    <>
                      <input name="editCapacity" inputMode="decimal" aria-label="Edit capacity" data-testid="fa-model-edit-capacity"
                        value={editAttrs.capacityAh} onChange={(ev) => setEdit('capacityAh', ev.target.value)} />
                      <input name="editVoltage" inputMode="decimal" aria-label="Edit voltage" data-testid="fa-model-edit-voltage"
                        value={editAttrs.voltage} onChange={(ev) => setEdit('voltage', ev.target.value)} />
                    </>
                  )}
                </div>
                <p className="actions">
                  <button type="submit" data-testid="fa-model-save">Save model</button>
                  <button type="button" data-testid={selectedModel.active ? 'fa-model-deactivate' : 'fa-model-reactivate'}
                    onClick={() => askModelSwitch(selectedModel)}>{selectedModel.active ? 'Deactivate model' : 'Reactivate model'}</button>
                </p>
              </form>
            )}
          </section>
        )}
      </section>
    </>
  );
}
