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
import { StatusBadge } from './StatusBadge';
import { confirmWording, type PendingConfirm } from '../../../shared/confirm';
import {
  FLEET_CATEGORIES, FLEET_MANAGE_PERMISSION, HOLDER_KINDS, HOLDER_LABELS, type FleetCategory, type FleetTypeRow, type HolderKind,
} from '../../../shared/fleet-assets';
import { COSTING_METHODS, type CostingMethod } from '../../../shared/fleet-stock';
import { labelFor } from '../../../shared/format';

interface Refusal {
  code: string;
  message: string;
}

function withKind(kinds: HolderKind[], kind: HolderKind, on: boolean): HolderKind[] {
  return on ? [...kinds.filter((k) => k !== kind), kind] : kinds.filter((k) => k !== kind);
}

function problem(e: unknown): Refusal {
  return { code: e instanceof ApiProblem ? e.code : '', message: (e as Error).message };
}

/**
 * Asset types: list and filter by category and active, define a type, edit its name, unit and allowed holders under the version
 * read, and switch it off and on with a reason. The code and category never change, and the unit freezes once the type has items;
 * the server says so, and each refusal is shown by its code. Messages live above the panel so they outlast it.
 */
export function FleetTypeAdmin({ onChanged, ask }: { onChanged: () => void; ask: (pending: PendingConfirm) => void }) {
  const { gateway, can } = useSession();
  const manage = can(FLEET_MANAGE_PERMISSION);
  const [q, setQ] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('ACTIVE');
  const [list, setList] = useState<FleetTypeRow[]>([]);
  const [listError, setListError] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<FleetCategory>('NUMBERED');
  const [uom, setUom] = useState('');
  const [holders, setHolders] = useState<HolderKind[]>(['BRANCH', 'VEHICLE']);
  const [odometer, setOdometer] = useState(false);
  const [costing, setCosting] = useState<CostingMethod>('FIFO');
  const [fuelGrade, setFuelGrade] = useState('');
  const [createError, setCreateError] = useState<Refusal | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [editName, setEditName] = useState('');
  const [editUom, setEditUom] = useState('');
  const [editHolders, setEditHolders] = useState<HolderKind[]>([]);
  const [editOdometer, setEditOdometer] = useState(false);
  const [done, setDone] = useState('');
  const [refusal, setRefusal] = useState<Refusal | null>(null);

  const selected = list.find((t) => t.id === selectedId) ?? null;

  function fill(t: FleetTypeRow | undefined) {
    if (t) {
      setEditName(t.name);
      setEditUom(t.uom);
      setEditHolders([...t.allowedHolderKinds]);
      setEditOdometer(t.odometerTracked);
    }
  }

  async function load(status = statusFilter, keep = selectedId): Promise<FleetTypeRow[]> {
    setListError('');
    try {
      const found = await gateway.fleetTypes(categoryFilter, status, q);
      setList(found);
      fill(found.find((t) => t.id === keep));
      return found;
    } catch (e) {
      setListError((e as Error).message);
      return list;
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function create(event: FormEvent) {
    event.preventDefault();
    setCreateError(null);
    try {
      const id = await gateway.createFleetType({
        code, name, category, uom, allowedHolderKinds: holders, odometerTracked: odometer, costingMethod: costing, fuelGrade,
      });
      setCode('');
      setName('');
      setUom('');
      setOdometer(false);
      setFuelGrade('');
      setStatusFilter('ACTIVE');
      setSelectedId(id);
      await load('ACTIVE', id);
      setDone('The asset type is created.');
      setRefusal(null);
      onChanged();
    } catch (e) {
      setCreateError(problem(e));
    }
  }

  function select(id: string) {
    if (id !== selectedId) {
      setDone('');
      setRefusal(null);
    }
    setSelectedId(id);
    fill(list.find((t) => t.id === id));
  }

  /** Runs one change on the type, then reads the list again so the next change carries the fresh version. */
  async function act(change: () => Promise<void>, ok: string) {
    setDone('');
    setRefusal(null);
    let message = '';
    let failure: Refusal | null = null;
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

  function askSwitch(t: FleetTypeRow) {
    const off = t.active;
    ask({
      wording: confirmWording(off ? 'Deactivate type' : 'Reactivate type', t.code,
        off ? 'It takes no new items until it is switched on again; its existing items stay.' : 'It takes new items again.'),
      reason: { label: 'Reason', testId: 'fa-type-reason', placeholder: 'Reason', required: true },
      tone: off ? 'danger' : 'neutral',
      run: (why) => act(() => gateway.setFleetTypeActive(t.id, t.version, !off, why),
        off ? 'The asset type is switched off.' : 'The asset type is switched on.'),
    });
  }

  return (
    <section data-testid="fa-types">
      <h2>Asset types</h2>
      <p className="muted">What the fleet keeps: how each kind is counted, its unit, and who may hold it.</p>

      {manage && (
        <>
          <form data-testid="fa-type-create-form" onSubmit={(ev) => void create(ev)}>
            <h3>Define an asset type</h3>
            <div className="inline">
              <input name="code" placeholder="Type code" aria-label="Type code" data-testid="fa-type-code" required
                value={code} onChange={(ev) => setCode(ev.target.value)} />
              <input name="name" placeholder="Type name" aria-label="Type name" data-testid="fa-type-name" required
                value={name} onChange={(ev) => setName(ev.target.value)} />
              <select name="category" aria-label="Type category" data-testid="fa-type-category" value={category}
                onChange={(ev) => setCategory(ev.target.value as FleetCategory)}>
                {FLEET_CATEGORIES.map((c) => <option key={c} value={c}>{labelFor(c)}</option>)}
              </select>
              <input name="uom" placeholder="Unit (EA)" aria-label="Type unit" data-testid="fa-type-uom" value={uom}
                onChange={(ev) => setUom(ev.target.value)} />
              {category !== 'NUMBERED' && (
                <select name="costing" aria-label="Type costing method" data-testid="fa-type-costing" value={costing}
                  onChange={(ev) => setCosting(ev.target.value as CostingMethod)}>
                  {COSTING_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
              )}
              {category === 'STOCKED_CONSUMABLE' && (
                <input name="fuelGrade" placeholder="Fuel grade (for a fuel)" aria-label="Type fuel grade" data-testid="fa-type-fuel-grade"
                  value={fuelGrade} onChange={(ev) => setFuelGrade(ev.target.value)} />
              )}
            </div>
            <fieldset data-testid="fa-type-holders">
              <legend>Who may hold it</legend>
              {HOLDER_KINDS.map((k) => (
                <label key={k}>
                  <input type="checkbox" data-testid={`fa-type-holder-${k}`} checked={holders.includes(k)}
                    onChange={(ev) => setHolders((h) => withKind(h, k, ev.target.checked))} />
                  {' '}{HOLDER_LABELS[k]}
                </label>
              ))}
            </fieldset>
            <label>
              <input type="checkbox" data-testid="fa-type-odometer" checked={odometer}
                onChange={(ev) => setOdometer(ev.target.checked)} />
              {' '}Records the odometer when fitted to a vehicle
            </label>
            <p className="actions"><button type="submit" data-testid="fa-type-create">Create type</button></p>
          </form>
          {createError && (
            <ErrorBanner message={createError.message} code={createError.code} testId="fa-type-create-error"
              codeTestId="fa-type-create-refusal" />
          )}
        </>
      )}

      <form className="inline" data-testid="fa-type-search-form" onSubmit={(ev) => { ev.preventDefault(); void load(); }}>
        <input name="q" placeholder="Search types" aria-label="Search asset types" data-testid="fa-type-search" value={q}
          onChange={(ev) => setQ(ev.target.value)} />
        <select aria-label="Type category filter" data-testid="fa-type-category-filter" value={categoryFilter}
          onChange={(ev) => setCategoryFilter(ev.target.value)}>
          <option value="">Any category</option>
          {FLEET_CATEGORIES.map((c) => <option key={c} value={c}>{labelFor(c)}</option>)}
        </select>
        <select aria-label="Type status filter" data-testid="fa-type-status-filter" value={statusFilter}
          onChange={(ev) => setStatusFilter(ev.target.value)}>
          <option value="ACTIVE">Active</option>
          <option value="INACTIVE">Inactive</option>
          <option value="ALL">All</option>
        </select>
        <button type="submit" data-testid="fa-type-search-go">Find types</button>
      </form>

      {done && <p className="ok" role="status" data-testid="fa-type-done">{done}</p>}
      {refusal && <ErrorBanner message={refusal.message} code={refusal.code} testId="fa-type-error" codeTestId="fa-type-refusal" />}
      {listError && <ErrorBanner message={listError} testId="fa-type-list-error" />}
      {list.length === 0 ? (
        <p className="muted" data-testid="fa-type-list-empty">No asset types match.</p>
      ) : (
        <div className="table-wrap"><table data-testid="fa-type-list">
          <thead><tr><th>Code</th><th>Name</th><th>Category</th><th>Unit</th><th>Holders</th><th>Items</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {list.map((t) => (
              <tr key={t.id} data-testid="fa-type-item" data-id={t.id} data-code={t.code}>
                <td>{t.code}</td><td>{t.name}</td><td>{labelFor(t.category)}</td><td>{t.uom}</td>
                <td>{t.allowedHolderKinds.map((k) => HOLDER_LABELS[k] ?? k).join(', ')}</td><td>{t.itemCount}</td>
                <td><StatusBadge value={t.active ? 'ACTIVE' : 'INACTIVE'} /></td>
                <td><button type="button" className="link" data-testid="fa-type-select" aria-label={`Select type ${t.code}`}
                  onClick={() => select(t.id)}>Select</button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}

      {selected && (
        <section data-testid="fa-type-panel" data-id={selected.id}>
          <h3>{selected.name}</h3>
          <dl className="facts">
            <div><dt>Category</dt><dd data-testid="fa-type-shown-category">{labelFor(selected.category)}</dd></div>
            <div><dt>Unit</dt><dd data-testid="fa-type-shown-uom">{selected.uom}</dd></div>
            <div><dt>Items</dt><dd data-testid="fa-type-shown-items">{selected.itemCount}</dd></div>
            {selected.category !== 'NUMBERED' && <div><dt>Costing</dt><dd data-testid="fa-type-shown-costing">{selected.costingMethod}</dd></div>}
            {selected.fuelGrade && <div><dt>Fuel grade</dt><dd data-testid="fa-type-shown-fuel">{selected.fuelGrade}</dd></div>}
            <div><dt>Status</dt><dd><StatusBadge data-testid="fa-type-shown-status" value={selected.active ? 'ACTIVE' : 'INACTIVE'} /></dd></div>
          </dl>
          {manage && (
            <form data-testid="fa-type-edit-form" onSubmit={(ev) => {
              ev.preventDefault();
              void act(() => gateway.updateFleetType(selected.id, selected.version, {
                name: editName, uom: editUom, allowedHolderKinds: editHolders, odometerTracked: editOdometer,
              }), 'The asset type is saved.');
            }}>
              <div className="inline">
                <input name="editName" aria-label="Edit type name" data-testid="fa-type-edit-name" required value={editName}
                  onChange={(ev) => setEditName(ev.target.value)} />
                <input name="editUom" aria-label="Edit type unit" data-testid="fa-type-edit-uom" required value={editUom}
                  onChange={(ev) => setEditUom(ev.target.value)} />
              </div>
              <fieldset data-testid="fa-type-edit-holders">
                <legend>Who may hold it</legend>
                {HOLDER_KINDS.map((k) => (
                  <label key={k}>
                    <input type="checkbox" data-testid={`fa-type-edit-holder-${k}`} checked={editHolders.includes(k)}
                      onChange={(ev) => setEditHolders((h) => withKind(h, k, ev.target.checked))} />
                    {' '}{HOLDER_LABELS[k]}
                  </label>
                ))}
              </fieldset>
              <label>
                <input type="checkbox" data-testid="fa-type-edit-odometer" checked={editOdometer}
                  onChange={(ev) => setEditOdometer(ev.target.checked)} />
                {' '}Records the odometer when fitted to a vehicle
              </label>
              <p className="actions">
                <button type="submit" data-testid="fa-type-save">Save type</button>
                <button type="button" data-testid={selected.active ? 'fa-type-deactivate' : 'fa-type-reactivate'}
                  onClick={() => askSwitch(selected)}>{selected.active ? 'Deactivate type' : 'Reactivate type'}</button>
              </p>
            </form>
          )}
        </section>
      )}
    </section>
  );
}
