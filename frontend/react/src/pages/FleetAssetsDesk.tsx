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
import { ApiProblem, type OrgUnitView } from '../gateway/lmsGateway';
import { EntityPicker } from '../EntityPicker';
import { useSession } from '../session';
import { useConfirm } from './ConfirmDialog';
import { ErrorBanner } from './ErrorBanner';
import { FleetAssetPanel, type FleetRefusal } from './FleetAssetPanel';
import { FleetFuelRates } from './FleetFuelRates';
import { FleetModelsAdmin } from './FleetModelsAdmin';
import { FleetStockTab } from './FleetStockTab';
import { FleetTypeAdmin } from './FleetTypeAdmin';
import { PageHeader } from './PageHeader';
import { StatusBadge } from './StatusBadge';
import {
  ASSET_STATUSES, FLEET_MANAGE_PERMISSION, HOLDER_KINDS, HOLDER_LABELS, HOLDER_PICK_KIND, MAX_BULK_ASSETS, asksFitReading,
  bulkAssignSummary, kilometres, stillPicked, type FleetAssetRow, type FleetBulkOutcome, type FleetTypeRow, type HolderKind,
} from '../../../shared/fleet-assets';
import type { ModelRow } from '../../../shared/fleet-stock';
import { labelFor } from '../../../shared/format';

const NO_FILTER = { typeId: '', status: '', holderKind: '', q: '' };

const TABS = [
  { id: 'assets', label: 'Assets' }, { id: 'stock', label: 'Stock' }, { id: 'fuel', label: 'Fuel rates' },
  { id: 'models', label: 'Models and groups' },
] as const;
type Tab = (typeof TABS)[number]['id'];

function problem(e: unknown): FleetRefusal {
  return { code: e instanceof ApiProblem ? e.code : '', message: (e as Error).message };
}

/**
 * Fleet assets: the register of numbered items with filters, adding an item or a container or wagon, the selected item's actions and
 * history, and the assignment of many picked items at once, each judged on its own. The type admin sits above it. Every message is
 * shown here, outside the panels, so it survives a panel closing when the lists are read again.
 */
export function FleetAssetsDesk() {
  const { gateway, can, auth } = useSession();
  const manage = can(FLEET_MANAGE_PERMISSION);
  const confirm = useConfirm();
  const ownUnit = auth?.orgUnitId ?? '';
  const [tab, setTab] = useState<Tab>('assets');
  const [types, setTypes] = useState<FleetTypeRow[]>([]);
  const [models, setModels] = useState<ModelRow[]>([]);
  const [units, setUnits] = useState<OrgUnitView[]>([]);
  const [unitChoice, setUnitChoice] = useState(ownUnit);
  const [filter, setFilter] = useState(NO_FILTER);
  const [rows, setRows] = useState<FleetAssetRow[]>([]);
  const [next, setNext] = useState('');
  const [listError, setListError] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [pickLimit, setPickLimit] = useState(false);
  const [done, setDone] = useState('');
  const [refusal, setRefusal] = useState<FleetRefusal | null>(null);
  const [draftType, setDraftType] = useState('');
  const [draftNo, setDraftNo] = useState('');
  const [draftSerial, setDraftSerial] = useState('');
  const [draftMake, setDraftMake] = useState('');
  const [draftModel, setDraftModel] = useState('');
  const [draftDate, setDraftDate] = useState('');
  const [draftModelId, setDraftModelId] = useState('');
  const [createError, setCreateError] = useState<FleetRefusal | null>(null);
  const [containerNo, setContainerNo] = useState('');
  const [wagonNo, setWagonNo] = useState('');
  const [quickError, setQuickError] = useState<FleetRefusal | null>(null);
  const [bulkKind, setBulkKind] = useState<HolderKind>('BRANCH');
  const [bulkHolder, setBulkHolder] = useState('');
  const [bulkOdometer, setBulkOdometer] = useState('');
  const [bulkReason, setBulkReason] = useState('');
  const [bulkDone, setBulkDone] = useState('');
  const [bulkResults, setBulkResults] = useState<FleetBulkOutcome[]>([]);

  const numberedTypes = types.filter((t) => t.active && t.category === 'NUMBERED');
  /** The models that may be chosen for an item of the type being added. */
  const modelsOfDraft = models.filter((m) => m.active && m.typeId === draftType);
  const activeUnits = units.filter((u) => u.active).map((u) => ({ id: u.id, name: u.name }));
  // The caller's own unit is always offered, even if the list of units could not be read.
  const unitOptions = !ownUnit || activeUnits.some((u) => u.id === ownUnit)
    ? activeUnits : [{ id: ownUnit, name: 'My organisational unit' }, ...activeUnits];
  const selected = rows.find((a) => a.id === selectedId) ?? null;
  const allPicked = rows.length > 0 && rows.every((a) => picked.includes(a.id));

  async function loadTypes() {
    try {
      setTypes(await gateway.fleetTypes('', 'ALL', ''));
    } catch {
      setTypes([]);
    }
  }

  async function loadModels() {
    try {
      setModels(await gateway.fleetModels('', '', 'ALL', ''));
    } catch {
      setModels([]);
    }
  }

  async function search(using = filter): Promise<FleetAssetRow[]> {
    setListError('');
    try {
      const page = await gateway.fleetAssets(using);
      setRows(page.rows);
      setNext(page.nextCursor);
      return page.rows;
    } catch (e) {
      setListError((e as Error).message);
      return rows;
    }
  }

  useEffect(() => {
    void loadTypes();
    void loadModels();
    gateway.orgUnits().then(setUnits, () => setUnits([]));
    void search();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadMore() {
    try {
      const page = await gateway.fleetAssets(filter, next);
      setRows((r) => [...r, ...page.rows]);
      setNext(page.nextCursor);
    } catch (e) {
      setListError((e as Error).message);
    }
  }

  /** Reads the register again after a change, keeping every row that was loaded so the person's place is not lost. */
  async function reload() {
    const loaded = Math.max(rows.length, 1);
    setListError('');
    try {
      let page = await gateway.fleetAssets(filter);
      let all = page.rows;
      while (all.length < loaded && page.nextCursor) {
        page = await gateway.fleetAssets(filter, page.nextCursor);
        all = [...all, ...page.rows];
      }
      setRows(all);
      setNext(page.nextCursor);
    } catch (e) {
      setListError((e as Error).message);
    }
  }

  function say(text: string) {
    setRefusal(null);
    setDone(text);
  }

  function refuse(f: FleetRefusal) {
    setDone('');
    setRefusal(f);
  }

  function select(id: string) {
    if (id !== selectedId) {
      setDone('');
      setRefusal(null);
    }
    setSelectedId(id);
  }

  function pick(id: string, on: boolean) {
    setPickLimit(false);
    if (!on) {
      setPicked((p) => p.filter((x) => x !== id));
    } else if (picked.length >= MAX_BULK_ASSETS) {
      setPickLimit(true);
    } else {
      setPicked((p) => [...p.filter((x) => x !== id), id]);
    }
  }

  function pickAll(on: boolean) {
    setPickLimit(false);
    const ids = rows.map((a) => a.id);
    if (!on) {
      setPicked((p) => p.filter((x) => !ids.includes(x)));
      return;
    }
    const merged = [...picked, ...ids.filter((id) => !picked.includes(id))];
    setPickLimit(merged.length > MAX_BULK_ASSETS);
    setPicked(merged.slice(0, MAX_BULK_ASSETS));
  }

  /** Reads the register so the new asset is in it, selects it, and says what was done. */
  async function shown(id: string, ok: string) {
    setFilter(NO_FILTER);
    await search(NO_FILTER);
    setSelectedId(id);
    say(ok);
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    setCreateError(null);
    try {
      const id = await gateway.createFleetAsset({
        typeId: draftType, orgUnitId: unitChoice, assetNo: draftNo, serialNo: draftSerial, make: draftMake, model: draftModel,
        purchaseDate: draftDate, modelId: draftModelId,
      });
      setDraftNo('');
      setDraftSerial('');
      setDraftMake('');
      setDraftModel('');
      setDraftDate('');
      setDraftModelId('');
      await shown(id, 'The asset is added.');
    } catch (e) {
      setCreateError(problem(e));
    }
  }

  async function quick(add: () => Promise<string>, clear: () => void, ok: string) {
    setQuickError(null);
    try {
      const id = await add();
      clear();
      await loadTypes();
      await shown(id, ok);
    } catch (e) {
      setQuickError(problem(e));
    }
  }

  async function bulkAssign(event: FormEvent) {
    event.preventDefault();
    setBulkDone('');
    const odometer = kilometres(bulkOdometer);
    try {
      const results = await gateway.bulkAssignFleetAssets(
        picked.map((assetId) => ({ assetId, holder: { kind: bulkKind, id: bulkHolder }, odometerKm: odometer })), bulkReason);
      setBulkResults(results);
      setBulkDone(bulkAssignSummary(results));
      setPicked(stillPicked(picked, results));
      await reload();
    } catch (e) {
      refuse(problem(e));
    }
  }

  const numberOf = (id: string) => rows.find((a) => a.id === id)?.assetNo ?? id;

  return (
    <>
      <PageHeader title="Fleet assets" />
      <p className="muted">The carrier's own tyres, batteries, devices, containers and wagons: who holds each one, what state it is in, and
        everything that happened to it.</p>

      {done && <p className="ok" role="status" data-testid="fa-done">{done}</p>}
      {refusal && <ErrorBanner message={refusal.message} code={refusal.code} testId="fa-error" codeTestId="fa-refusal" />}

      <p className="actions" role="tablist" aria-label="Fleet desk sections" data-testid="fa-tabs">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" className={tab === t.id ? '' : 'link'} data-testid={`fa-tab-${t.id}`}
            aria-selected={tab === t.id} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </p>

      {tab === 'stock' && (
        <FleetStockTab types={types} units={unitOptions} canManage={manage} onDone={say} onRefused={refuse} ask={confirm.ask} />
      )}
      {tab === 'fuel' && <FleetFuelRates units={unitOptions} onDone={say} onRefused={refuse} />}
      {tab === 'models' && (
        <FleetModelsAdmin types={types} canManage={manage} onChanged={() => void loadModels()} ask={confirm.ask} />
      )}

      {tab === 'assets' && (
      <>
      <FleetTypeAdmin onChanged={() => void loadTypes()} ask={confirm.ask} />

      <section data-testid="fa-register">
        <h2>Register</h2>
        <form className="inline" data-testid="fa-search-form" onSubmit={(ev) => { ev.preventDefault(); void search(); }}>
          <select aria-label="Filter by type" data-testid="fa-filter-type" value={filter.typeId}
            onChange={(ev) => setFilter((f) => ({ ...f, typeId: ev.target.value }))}>
            <option value="">Any type</option>
            {types.map((t) => <option key={t.id} value={t.id}>{t.code}</option>)}
          </select>
          <select aria-label="Filter by status" data-testid="fa-filter-status" value={filter.status}
            onChange={(ev) => setFilter((f) => ({ ...f, status: ev.target.value }))}>
            <option value="">Any status</option>
            {ASSET_STATUSES.map((s) => <option key={s} value={s}>{labelFor(s)}</option>)}
          </select>
          <select aria-label="Filter by holder kind" data-testid="fa-filter-holder-kind" value={filter.holderKind}
            onChange={(ev) => setFilter((f) => ({ ...f, holderKind: ev.target.value }))}>
            <option value="">Any holder</option>
            {HOLDER_KINDS.map((k) => <option key={k} value={k}>{HOLDER_LABELS[k]}</option>)}
          </select>
          <input name="q" placeholder="Number, serial, make or model" aria-label="Search assets" data-testid="fa-search"
            value={filter.q} onChange={(ev) => setFilter((f) => ({ ...f, q: ev.target.value }))} />
          <button type="submit" data-testid="fa-search-go">Find assets</button>
        </form>

        {listError && <ErrorBanner message={listError} testId="fa-list-error" />}
        {rows.length === 0 ? (
          <p className="muted" data-testid="fa-list-empty">No assets match.</p>
        ) : (
          <>
            <p className="muted" data-testid="fa-picked-count">{picked.length} picked</p>
            <div className="table-wrap"><table data-testid="fa-list">
              <thead><tr>
                {manage && (
                  <th><input type="checkbox" aria-label="Pick all assets on the page" data-testid="fa-pick-all" checked={allPicked}
                    onChange={(ev) => pickAll(ev.target.checked)} /></th>
                )}
                <th>Number</th><th>Type</th><th>Serial</th><th>Status</th><th>Held by</th><th>Distance</th><th></th>
              </tr></thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id} data-testid="fa-item" data-id={a.id} data-no={a.assetNo}>
                    {manage && (
                      <td><input type="checkbox" aria-label={`Pick asset ${a.assetNo}`} data-testid="fa-pick"
                        checked={picked.includes(a.id)} onChange={(ev) => pick(a.id, ev.target.checked)} /></td>
                    )}
                    <td>{a.assetNo}</td><td>{a.typeCode}</td><td>{a.serialNo}</td>
                    <td><StatusBadge value={a.status} /></td>
                    <td>{a.holderKind ? `${HOLDER_LABELS[a.holderKind]} ${a.holderLabel || a.holderId}` : '—'}</td>
                    <td>{a.totalKm} km</td>
                    <td><button type="button" className="link" data-testid="fa-select" aria-label={`Select asset ${a.assetNo}`}
                      onClick={() => select(a.id)}>Select</button></td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            {next && <p className="actions"><button type="button" data-testid="fa-page-next" onClick={() => void loadMore()}>More assets</button></p>}
          </>
        )}
        {pickLimit && <p className="muted" role="status" data-testid="fa-pick-limit">At most {MAX_BULK_ASSETS} assets can be picked at once.</p>}

        {manage && picked.length > 0 && (
          <form data-testid="fa-bulk-form" onSubmit={(ev) => void bulkAssign(ev)}>
            <h3>Assign the picked assets</h3>
            <div className="inline">
              <select name="kind" aria-label="Assign picked to a" data-testid="fa-bulk-kind" value={bulkKind}
                onChange={(ev) => { setBulkKind(ev.target.value as HolderKind); setBulkHolder(''); }}>
                {HOLDER_KINDS.map((k) => <option key={k} value={k}>{HOLDER_LABELS[k]}</option>)}
              </select>
              <EntityPicker key={bulkKind} kind={HOLDER_PICK_KIND[bulkKind]} value={bulkHolder} onChange={setBulkHolder}
                placeholder={HOLDER_LABELS[bulkKind]} ariaLabel={`Assign picked to ${HOLDER_LABELS[bulkKind]}`}
                testId="fa-bulk-holder" required />
              {asksFitReading(true, bulkKind) && (
                <input name="odometer" inputMode="numeric" pattern="[0-9]+" placeholder="Odometer (km), for tracked types"
                  aria-label="Odometer for tracked types" data-testid="fa-bulk-odometer" value={bulkOdometer}
                  onChange={(ev) => setBulkOdometer(ev.target.value)} />
              )}
              <input name="reason" placeholder="Reason (optional)" aria-label="Bulk assign reason" data-testid="fa-bulk-reason"
                value={bulkReason} onChange={(ev) => setBulkReason(ev.target.value)} />
            </div>
            <p className="actions"><button type="submit" data-testid="fa-bulk-assign">Assign picked assets</button></p>
          </form>
        )}
        {bulkDone && <p className="ok" role="status" data-testid="fa-bulk-done">{bulkDone}</p>}
        {bulkResults.length > 0 && (
          <div className="table-wrap"><table data-testid="fa-bulk-results">
            <thead><tr><th>Asset</th><th>Result</th></tr></thead>
            <tbody>
              {bulkResults.map((r) => (
                <tr key={r.assetId} data-testid="fa-bulk-result" data-id={r.assetId} data-outcome={r.ok ? 'ok' : 'refused'}>
                  <td>{numberOf(r.assetId)}</td>
                  <td>{r.ok ? 'Assigned' : <><code data-testid="fa-bulk-result-code">{r.code}</code> {r.message}</>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>

      {manage && (
        <section data-testid="fa-add">
          <form data-testid="fa-create-form" onSubmit={(ev) => void create(ev)}>
            <h2>Add an asset</h2>
            <div className="inline">
              <select name="type" aria-label="Asset type" data-testid="fa-create-type" required value={draftType}
                onChange={(ev) => setDraftType(ev.target.value)}>
                <option value="">Choose a type</option>
                {numberedTypes.map((t) => <option key={t.id} value={t.id}>{t.code}</option>)}
              </select>
              <select name="unit" aria-label="Organisational unit" data-testid="fa-create-org-unit" required value={unitChoice}
                onChange={(ev) => setUnitChoice(ev.target.value)}>
                {unitOptions.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
              <input name="no" placeholder="Asset number" aria-label="Asset number" data-testid="fa-create-no" required
                value={draftNo} onChange={(ev) => setDraftNo(ev.target.value)} />
              <input name="serial" placeholder="Serial number" aria-label="Serial number" data-testid="fa-create-serial"
                value={draftSerial} onChange={(ev) => setDraftSerial(ev.target.value)} />
              <input name="make" placeholder="Make" aria-label="Make" data-testid="fa-create-make" value={draftMake}
                onChange={(ev) => setDraftMake(ev.target.value)} />
              <input name="model" placeholder="Model" aria-label="Model" data-testid="fa-create-model" value={draftModel}
                onChange={(ev) => setDraftModel(ev.target.value)} />
              <select name="modelId" aria-label="Catalogue model" data-testid="fa-create-model-id" value={draftModelId}
                onChange={(ev) => setDraftModelId(ev.target.value)}>
                <option value="">No catalogue model</option>
                {modelsOfDraft.map((m) => <option key={m.id} value={m.id}>{m.code}</option>)}
              </select>
              <input name="purchase" type="date" aria-label="Purchase date" data-testid="fa-create-purchase-date"
                value={draftDate} onChange={(ev) => setDraftDate(ev.target.value)} />
            </div>
            <p className="actions"><button type="submit" data-testid="fa-create">Add asset</button></p>
          </form>
          {createError && (
            <ErrorBanner message={createError.message} code={createError.code} testId="fa-create-error"
              codeTestId="fa-create-refusal" />
          )}

          <h3>Quick add</h3>
          <form className="inline" data-testid="fa-container-form" onSubmit={(ev) => {
            ev.preventDefault();
            void quick(() => gateway.addFleetContainer(unitChoice, containerNo), () => setContainerNo(''), 'The container is added.');
          }}>
            <input name="container" placeholder="Container number (ISO 6346)" aria-label="Container number"
              data-testid="fa-container-no" required value={containerNo} onChange={(ev) => setContainerNo(ev.target.value)} />
            <button type="submit" data-testid="fa-container-add">Add container</button>
          </form>
          <form className="inline" data-testid="fa-wagon-form" onSubmit={(ev) => {
            ev.preventDefault();
            void quick(() => gateway.addFleetWagon(unitChoice, wagonNo), () => setWagonNo(''), 'The wagon is added.');
          }}>
            <input name="wagon" placeholder="Wagon number" aria-label="Wagon number" data-testid="fa-wagon-no" required
              value={wagonNo} onChange={(ev) => setWagonNo(ev.target.value)} />
            <button type="submit" data-testid="fa-wagon-add">Add wagon</button>
          </form>
          {quickError && (
            <ErrorBanner message={quickError.message} code={quickError.code} testId="fa-quick-error"
              codeTestId="fa-quick-refusal" />
          )}
        </section>
      )}

      {selected && (
        <FleetAssetPanel asset={selected} types={types} models={models} canManage={manage} onDone={say} onRefused={refuse}
          onChanged={() => void reload()} ask={confirm.ask} />
      )}
      </>
      )}
      {confirm.dialog}
    </>
  );
}
