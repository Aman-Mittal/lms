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
import { EntityPicker } from '../EntityPicker';
import { useSession } from '../session';
import { StatusBadge } from './StatusBadge';
import { confirmWording, type PendingConfirm } from '../../../shared/confirm';
import {
  HOLDER_LABELS, HOLDER_PICK_KIND, asksFitReading, asksRemovalReading, holderKindsFor, holderText, isFinalStatus, kilometres,
  needsConfirmation, statusActionLabel, statusConsequence, statusTargets, type AssetStatus, type FleetAssetRow, type FleetMovementRow,
  type FleetTypeRow, type HolderKind,
} from '../../../shared/fleet-assets';
import type { ModelRow } from '../../../shared/fleet-stock';
import { formatDateTime, labelFor } from '../../../shared/format';

/** What the desk is told when an action did not go through. */
export interface FleetRefusal {
  code: string;
  message: string;
}

function holderMove(m: FleetMovementRow): string {
  const from = holderText(m.fromHolderKind, m.fromHolderId);
  const to = holderText(m.toHolderKind, m.toHolderId);
  return from || to ? `${from || 'Nobody'} → ${to || 'Nobody'}` : '';
}

function odometerText(m: FleetMovementRow): string {
  return [
    m.odometerKm !== null ? `off at ${m.odometerKm}` : '',
    m.fitOdometerKm !== null ? `fitted at ${m.fitOdometerKm}` : '',
    m.kmRun !== null ? `ran ${m.kmRun} km` : '',
  ].filter(Boolean).join(', ');
}

interface PanelProps {
  asset: FleetAssetRow;
  types: FleetTypeRow[];
  /** The models known to the desk; the ones of the asset's own type are offered. */
  models: ModelRow[];
  canManage: boolean;
  onDone: (message: string) => void;
  onRefused: (refusal: FleetRefusal) => void;
  /** The register must be read again: the asset moved, so its version did. */
  onChanged: () => void;
  ask: (pending: PendingConfirm) => void;
}

/**
 * The selected asset: its facts, its descriptive fields, assign, transfer, return, the status actions, and its history. It reports
 * what happened to the desk (onDone, onRefused, onChanged) rather than showing it, so a message outlives this panel when the
 * register reloads. Losing, scrapping or selling asks for confirmation through the desk's confirm dialog.
 */
export function FleetAssetPanel({ asset: a, types, models, canManage, onDone, onRefused, onChanged, ask }: PanelProps) {
  const { gateway } = useSession();
  const kinds: HolderKind[] = holderKindsFor(types.find((t) => t.id === a.typeId)?.allowedHolderKinds);
  const targets = statusTargets(a.status);
  const firstKind: HolderKind = kinds[0] ?? 'BRANCH';

  const [serial, setSerial] = useState(a.serialNo);
  const [make, setMake] = useState(a.make);
  const [model, setModel] = useState(a.model);
  const [purchased, setPurchased] = useState(a.purchaseDate);
  const [modelId, setModelId] = useState(a.modelId);
  const [assignKind, setAssignKind] = useState<HolderKind>(firstKind);
  const [assignHolder, setAssignHolder] = useState('');
  const [assignOdometer, setAssignOdometer] = useState('');
  const [assignReason, setAssignReason] = useState('');
  const [transferKind, setTransferKind] = useState<HolderKind>(firstKind);
  const [transferHolder, setTransferHolder] = useState('');
  const [transferRemoval, setTransferRemoval] = useState('');
  const [transferFit, setTransferFit] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [returnOdometer, setReturnOdometer] = useState('');
  const [returnReason, setReturnReason] = useState('');
  const [target, setTarget] = useState<AssetStatus>(targets[0] ?? 'DAMAGED');
  const [statusReason, setStatusReason] = useState('');
  const [statusOdometer, setStatusOdometer] = useState('');
  const [history, setHistory] = useState<FleetMovementRow[]>([]);
  const [more, setMore] = useState('');

  // The descriptive fields follow the asset as the register reads it again; a different asset starts with clean action forms.
  useEffect(() => {
    setSerial(a.serialNo);
    setMake(a.make);
    setModel(a.model);
    setPurchased(a.purchaseDate);
    setModelId(a.modelId);
    setTarget((t) => (statusTargets(a.status).includes(t) ? t : statusTargets(a.status)[0] ?? 'DAMAGED'));
    setAssignKind((k) => (kinds.includes(k) ? k : firstKind));
    setTransferKind((k) => (kinds.includes(k) ? k : firstKind));
    gateway.fleetAssetHistory(a.id).then((page) => { setHistory(page.rows); setMore(page.nextCursor); },
      () => { setHistory([]); setMore(''); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a.id, a.version, kinds.join(',')]);

  const asset = a.id;
  useEffect(() => {
    for (const set of [setAssignHolder, setAssignOdometer, setAssignReason, setTransferHolder, setTransferRemoval, setTransferFit,
      setTransferReason, setReturnOdometer, setReturnReason, setStatusReason, setStatusOdometer]) {
      set('');
    }
    setAssignKind(firstKind);
    setTransferKind(firstKind);
    setTarget(statusTargets(a.status)[0] ?? 'DAMAGED');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset]);

  function refuse(e: unknown) {
    onRefused({ code: e instanceof ApiProblem ? e.code : '', message: (e as Error).message });
  }

  /** Runs one change on the asset and tells the desk how it went, so the register reads the new version. */
  async function act(change: () => Promise<void>, ok: string, clear: () => void) {
    try {
      await change();
      clear();
      onDone(ok);
    } catch (e) {
      refuse(e);
    }
    onChanged();
  }

  async function loadMore() {
    try {
      const page = await gateway.fleetAssetHistory(a.id, more);
      setHistory((rows) => [...rows, ...page.rows]);
      setMore(page.nextCursor);
    } catch (e) {
      refuse(e);
    }
  }

  function applyStatus(event: FormEvent) {
    event.preventDefault();
    const run = () => act(() => gateway.changeFleetAssetStatus(a.id, a.version, target, statusReason, kilometres(statusOdometer)),
      `The asset is now ${labelFor(target)}.`, () => { setStatusReason(''); setStatusOdometer(''); });
    if (needsConfirmation(target)) {
      ask({ wording: confirmWording(statusActionLabel(a.status, target), a.assetNo, statusConsequence(target)), tone: 'danger', run });
      return;
    }
    void run();
  }

  const removal = asksRemovalReading(a);

  return (
    <section data-testid="fa-panel" data-id={a.id}>
      <h2>{a.assetNo}</h2>
      <dl className="facts">
        <div><dt>Type</dt><dd data-testid="fa-shown-type">{a.typeCode} — {a.typeName}</dd></div>
        <div><dt>Status</dt><dd><StatusBadge data-testid="fa-shown-status" value={a.status} /></dd></div>
        <div><dt>Held by</dt><dd data-testid="fa-shown-holder">{a.holderKind ? `${HOLDER_LABELS[a.holderKind]} ${a.holderLabel || a.holderId}` : 'Nobody'}</dd></div>
        <div><dt>Distance run</dt><dd data-testid="fa-shown-km">{a.totalKm} km</dd></div>
        {a.fitOdometerKm !== null && <div><dt>Fitted at</dt><dd data-testid="fa-shown-fit">{a.fitOdometerKm} km</dd></div>}
      </dl>

      {canManage && (
        <>
          <form data-testid="fa-edit-form" onSubmit={(ev) => {
            ev.preventDefault();
            void act(() => gateway.updateFleetAsset(a.id, a.version, { serialNo: serial, make, model, purchaseDate: purchased, modelId }),
              'The details are saved.', () => undefined);
          }}>
            <h3>Details</h3>
            <div className="inline">
              <input name="serial" placeholder="Serial number" aria-label="Edit serial number" data-testid="fa-edit-serial"
                value={serial} onChange={(ev) => setSerial(ev.target.value)} />
              <input name="make" placeholder="Make" aria-label="Edit make" data-testid="fa-edit-make" value={make}
                onChange={(ev) => setMake(ev.target.value)} />
              <input name="model" placeholder="Model" aria-label="Edit model" data-testid="fa-edit-model" value={model}
                onChange={(ev) => setModel(ev.target.value)} />
              <select name="modelId" aria-label="Edit catalogue model" data-testid="fa-edit-model-id" value={modelId}
                onChange={(ev) => setModelId(ev.target.value)}>
                <option value="">No catalogue model</option>
                {models.filter((m) => m.typeId === a.typeId && (m.active || m.id === a.modelId))
                  .map((m) => <option key={m.id} value={m.id}>{m.code}</option>)}
              </select>
              <input name="purchase" type="date" aria-label="Edit purchase date" data-testid="fa-edit-purchase-date"
                value={purchased} onChange={(ev) => setPurchased(ev.target.value)} />
            </div>
            <p className="actions"><button type="submit" data-testid="fa-save">Save details</button></p>
          </form>

          {a.status === 'IN_STOCK' && (
            <form data-testid="fa-assign-form" onSubmit={(ev) => {
              ev.preventDefault();
              void act(() => gateway.assignFleetAsset(a.id, a.version, { kind: assignKind, id: assignHolder },
                kilometres(assignOdometer), assignReason), 'The asset is assigned.',
              () => { setAssignHolder(''); setAssignOdometer(''); setAssignReason(''); });
            }}>
              <h3>Assign</h3>
              <div className="inline">
                <select name="kind" aria-label="Assign to a" data-testid="fa-assign-kind" value={assignKind}
                  onChange={(ev) => { setAssignKind(ev.target.value as HolderKind); setAssignHolder(''); }}>
                  {kinds.map((k) => <option key={k} value={k}>{HOLDER_LABELS[k]}</option>)}
                </select>
                <EntityPicker key={assignKind} kind={HOLDER_PICK_KIND[assignKind]} value={assignHolder} onChange={setAssignHolder}
                  placeholder={HOLDER_LABELS[assignKind]} ariaLabel={`Assign to ${HOLDER_LABELS[assignKind]}`}
                  testId="fa-assign-holder" required />
                {asksFitReading(a.odometerTracked, assignKind) && (
                  <input name="fit" inputMode="numeric" pattern="[0-9]+" placeholder="Odometer (km)" aria-label="Odometer at fitting"
                    data-testid="fa-assign-odometer" required value={assignOdometer}
                    onChange={(ev) => setAssignOdometer(ev.target.value)} />
                )}
                <input name="reason" placeholder="Reason (optional)" aria-label="Assign reason" data-testid="fa-assign-reason"
                  value={assignReason} onChange={(ev) => setAssignReason(ev.target.value)} />
              </div>
              <p className="actions"><button type="submit" data-testid="fa-assign">Assign asset</button></p>
            </form>
          )}

          {a.status === 'ASSIGNED' && (
            <>
              <form data-testid="fa-transfer-form" onSubmit={(ev) => {
                ev.preventDefault();
                void act(() => gateway.transferFleetAsset(a.id, a.version, { kind: transferKind, id: transferHolder },
                  kilometres(transferRemoval), kilometres(transferFit), transferReason), 'The asset is transferred.',
                () => { setTransferHolder(''); setTransferRemoval(''); setTransferFit(''); setTransferReason(''); });
              }}>
                <h3>Transfer</h3>
                <div className="inline">
                  <select name="kind" aria-label="Transfer to a" data-testid="fa-transfer-kind" value={transferKind}
                    onChange={(ev) => { setTransferKind(ev.target.value as HolderKind); setTransferHolder(''); }}>
                    {kinds.map((k) => <option key={k} value={k}>{HOLDER_LABELS[k]}</option>)}
                  </select>
                  <EntityPicker key={transferKind} kind={HOLDER_PICK_KIND[transferKind]} value={transferHolder}
                    onChange={setTransferHolder} placeholder={HOLDER_LABELS[transferKind]}
                    ariaLabel={`Transfer to ${HOLDER_LABELS[transferKind]}`} testId="fa-transfer-holder" required />
                  {removal && (
                    <input name="removal" inputMode="numeric" pattern="[0-9]+" placeholder="Odometer taken off (km)"
                      aria-label="Odometer at removal" data-testid="fa-transfer-removal" required value={transferRemoval}
                      onChange={(ev) => setTransferRemoval(ev.target.value)} />
                  )}
                  {asksFitReading(a.odometerTracked, transferKind) && (
                    <input name="fit" inputMode="numeric" pattern="[0-9]+" placeholder="Odometer fitted at (km)"
                      aria-label="Odometer at new fitting" data-testid="fa-transfer-fit" required value={transferFit}
                      onChange={(ev) => setTransferFit(ev.target.value)} />
                  )}
                  <input name="reason" placeholder="Reason (optional)" aria-label="Transfer reason" data-testid="fa-transfer-reason"
                    value={transferReason} onChange={(ev) => setTransferReason(ev.target.value)} />
                </div>
                <p className="actions"><button type="submit" data-testid="fa-transfer">Transfer asset</button></p>
              </form>

              <form data-testid="fa-return-form" onSubmit={(ev) => {
                ev.preventDefault();
                void act(() => gateway.returnFleetAsset(a.id, a.version, kilometres(returnOdometer), returnReason),
                  'The asset is back in stock.', () => { setReturnOdometer(''); setReturnReason(''); });
              }}>
                <h3>Return to stock</h3>
                <div className="inline">
                  {removal && (
                    <input name="odometer" inputMode="numeric" pattern="[0-9]+" placeholder="Odometer taken off (km)"
                      aria-label="Odometer on return" data-testid="fa-return-odometer" required value={returnOdometer}
                      onChange={(ev) => setReturnOdometer(ev.target.value)} />
                  )}
                  <input name="reason" placeholder="Reason (optional)" aria-label="Return reason" data-testid="fa-return-reason"
                    value={returnReason} onChange={(ev) => setReturnReason(ev.target.value)} />
                </div>
                <p className="actions"><button type="submit" data-testid="fa-return">Return to stock</button></p>
              </form>
            </>
          )}

          {isFinalStatus(a.status) ? (
            <p className="muted" data-testid="fa-final">This asset is {labelFor(a.status)} and its status can no longer change.</p>
          ) : (
            <form data-testid="fa-status-form" onSubmit={applyStatus}>
              <h3>Change status</h3>
              <div className="inline">
                <select name="target" aria-label="New status" data-testid="fa-status-target" value={target}
                  onChange={(ev) => setTarget(ev.target.value as AssetStatus)}>
                  {targets.map((s) => <option key={s} value={s}>{labelFor(s)}</option>)}
                </select>
                <input name="reason" placeholder="Reason" aria-label="Status reason" data-testid="fa-status-reason" required
                  value={statusReason} onChange={(ev) => setStatusReason(ev.target.value)} />
                {a.status === 'ASSIGNED' && removal && (
                  <input name="odometer" inputMode="numeric" pattern="[0-9]+" placeholder="Odometer taken off (km)"
                    aria-label="Odometer at removal for status" data-testid="fa-status-odometer" required value={statusOdometer}
                    onChange={(ev) => setStatusOdometer(ev.target.value)} />
                )}
              </div>
              <p className="actions"><button type="submit" data-testid="fa-status-apply">{statusActionLabel(a.status, target)}</button></p>
            </form>
          )}
        </>
      )}

      <h3>History</h3>
      {history.length === 0 ? (
        <p className="muted" data-testid="fa-history-empty">No history yet.</p>
      ) : (
        <>
          <div className="table-wrap"><table data-testid="fa-history">
            <thead><tr><th>When</th><th>What</th><th>Status</th><th>Holder</th><th>Odometer</th><th>By</th><th>Reason</th></tr></thead>
            <tbody>
              {history.map((m) => (
                <tr key={m.id} data-testid="fa-history-row" data-type={m.movementType}>
                  <td>{formatDateTime(m.occurredAt)}</td><td>{labelFor(m.movementType)}</td>
                  <td>{m.fromStatus ? `${labelFor(m.fromStatus)} → ` : ''}{labelFor(m.toStatus)}</td>
                  <td>{holderMove(m)}</td><td>{odometerText(m)}</td><td>{m.actor}</td><td>{m.reason}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          {more && <p className="actions"><button type="button" data-testid="fa-history-more" onClick={() => void loadMore()}>Older movements</button></p>}
        </>
      )}
    </section>
  );
}
