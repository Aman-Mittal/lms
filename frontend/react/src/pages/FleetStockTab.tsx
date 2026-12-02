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
import { ErrorBanner } from './ErrorBanner';
import type { FleetRefusal } from './FleetAssetPanel';
import { confirmWording, type PendingConfirm } from '../../../shared/confirm';
import type { FleetTypeRow } from '../../../shared/fleet-assets';
import {
  STOCK_ACTIONS, STOCK_ACTION_LABELS, STOCK_HOLDER_KINDS, STOCK_KINDS, STOCK_SUBMIT_LABELS, costOf, isStocked, money, quantityOf,
  reasonCodesFor, shown, stockDone, stockFields, stockNeedsConfirmation, stockProblem, writeOffConsequence, type StockAction,
  type StockBalanceRow, type StockDraft, type StockHolderKind, type StockMovementRow, type VehicleIssueRow,
} from '../../../shared/fleet-stock';
import { labelFor } from '../../../shared/format';

interface StockTabProps {
  types: FleetTypeRow[];
  units: Array<{ id: string; name: string }>;
  canManage: boolean;
  onDone: (message: string) => void;
  onRefused: (refusal: FleetRefusal) => void;
  ask: (pending: PendingConfirm) => void;
}

const pickKind = (k: string) => (k === 'VEHICLE' ? 'vehicle' : 'driver') as 'vehicle' | 'driver';

/**
 * The Stock tab: what each branch holds of each consumable, one form for receiving, issuing, returning, transferring, adjusting
 * and writing off (a write-off asks first), the ledger with its filters, and what each vehicle drew over a range. Messages go to the
 * desk, outside this tab. The server judges every quantity and cost; the form only refuses what cannot be read.
 */
export function FleetStockTab({ types, units, canManage, onDone, onRefused, ask }: StockTabProps) {
  const { gateway, auth } = useSession();
  const stocked = types.filter((t) => t.active && isStocked(t));

  const [branch, setBranch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [balances, setBalances] = useState<StockBalanceRow[]>([]);
  const [balanceNext, setBalanceNext] = useState('');
  const [balanceError, setBalanceError] = useState('');

  const [action, setAction] = useState<StockAction>('RECEIVE');
  const [typeId, setTypeId] = useState('');
  const [actBranch, setActBranch] = useState(auth?.orgUnitId ?? '');
  const [toBranch, setToBranch] = useState('');
  const [holderKind, setHolderKind] = useState<StockHolderKind>('VEHICLE');
  const [holderId, setHolderId] = useState('');
  const [qty, setQty] = useState('');
  const [cost, setCost] = useState('');
  const [date, setDate] = useState('');
  const [location, setLocation] = useState('');
  const [code, setCode] = useState('OTHER');
  const [reason, setReason] = useState('');
  const fields = stockFields(action, qty);
  const codes = reasonCodesFor(action);

  const [lType, setLType] = useState('');
  const [lBranch, setLBranch] = useState('');
  const [lKind, setLKind] = useState('');
  const [lHolderKind, setLHolderKind] = useState('');
  const [lHolder, setLHolder] = useState('');
  const [lFrom, setLFrom] = useState('');
  const [lTo, setLTo] = useState('');
  const [ledger, setLedger] = useState<StockMovementRow[]>([]);
  const [ledgerNext, setLedgerNext] = useState('');
  const [ledgerError, setLedgerError] = useState('');

  const [viFrom, setViFrom] = useState('');
  const [viTo, setViTo] = useState('');
  const [issues, setIssues] = useState<VehicleIssueRow[]>([]);
  const [issueError, setIssueError] = useState('');

  // The branch the person works in, once the desk has read the units.
  useEffect(() => {
    if (units.length > 0 && !units.some((u) => u.id === actBranch)) {
      setActBranch(units[0].id);
    }
  }, [units, actBranch]);

  const ledgerFilter = () => ({ typeId: lType, branchId: lBranch, kind: lKind, holderKind: lHolderKind, holderId: lHolder, from: lFrom, to: lTo });

  async function loadBalances() {
    setBalanceError('');
    try {
      const page = await gateway.fleetStockBalances(branch, typeFilter);
      setBalances(page.rows);
      setBalanceNext(page.nextCursor);
    } catch (e) {
      setBalanceError((e as Error).message);
    }
  }

  async function moreBalances() {
    try {
      const page = await gateway.fleetStockBalances(branch, typeFilter, balanceNext);
      setBalances((rows) => [...rows, ...page.rows]);
      setBalanceNext(page.nextCursor);
    } catch (e) {
      setBalanceError((e as Error).message);
    }
  }

  async function loadLedger() {
    setLedgerError('');
    try {
      const page = await gateway.fleetStockMovements(ledgerFilter());
      setLedger(page.rows);
      setLedgerNext(page.nextCursor);
    } catch (e) {
      setLedgerError((e as Error).message);
    }
  }

  async function moreLedger() {
    try {
      const page = await gateway.fleetStockMovements(ledgerFilter(), ledgerNext);
      setLedger((rows) => [...rows, ...page.rows]);
      setLedgerNext(page.nextCursor);
    } catch (e) {
      setLedgerError((e as Error).message);
    }
  }

  async function loadIssues() {
    setIssueError('');
    try {
      setIssues((await gateway.fleetVehicleIssues(viFrom, viTo)).rows);
    } catch (e) {
      setIssueError((e as Error).message);
    }
  }

  useEffect(() => {
    void loadBalances();
    void loadLedger();
    void loadIssues();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function chooseAction(next: StockAction) {
    setAction(next);
    setCode('OTHER');
    setCost('');
  }

  async function run(draft: StockDraft, uom: string) {
    try {
      const result = await gateway.fleetStockAct(draft);
      setQty('');
      setCost('');
      setReason('');
      setLocation('');
      setHolderId('');
      onDone(stockDone(draft.action, draft.quantity, uom, result));
      await Promise.all([loadBalances(), loadLedger(), loadIssues()]);
    } catch (e) {
      onRefused({ code: e instanceof ApiProblem ? e.code : '', message: (e as Error).message });
    }
  }

  /** Reads what is typed, says why it cannot be sent, or sends it (a write-off asks first). */
  function submit(event: FormEvent) {
    event.preventDefault();
    const why = stockProblem(action, { typeId, branchId: actBranch, toBranchId: toBranch, holderId, quantity: qty, cost, reason });
    if (why) {
      onRefused({ code: '', message: why });
      return;
    }
    const type = stocked.find((t) => t.id === typeId);
    const quantity = quantityOf(qty, fields.signed) ?? 0;
    const draft: StockDraft = {
      action, typeId, branchId: actBranch, toBranchId: toBranch, holderKind, holderId, quantity,
      unitCost: fields.cost ? costOf(cost) : null, date, location, reasonCode: code, reason,
    };
    const uom = type?.uom ?? '';
    if (stockNeedsConfirmation(action)) {
      ask({
        wording: confirmWording('Write off stock', `${shown(quantity)} ${uom} of ${type?.code ?? ''}`, writeOffConsequence(quantity, uom)),
        tone: 'danger',
        run: () => run(draft, uom),
      });
      return;
    }
    void run(draft, uom);
  }

  return (
    <>
      <section data-testid="fa-stock">
        <h2>Stock on hand</h2>
        <p className="muted">What each branch holds of each consumable, and what it is worth by the receipts still in it.</p>
        <form className="inline" data-testid="fa-stock-form-filter" onSubmit={(ev) => { ev.preventDefault(); void loadBalances(); }}>
          <select aria-label="Stock branch" data-testid="fa-stock-branch" value={branch} onChange={(ev) => setBranch(ev.target.value)}>
            <option value="">Any branch</option>
            {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          <select aria-label="Stock type" data-testid="fa-stock-type" value={typeFilter} onChange={(ev) => setTypeFilter(ev.target.value)}>
            <option value="">Any type</option>
            {stocked.map((t) => <option key={t.id} value={t.id}>{t.code}</option>)}
          </select>
          <button type="submit" data-testid="fa-stock-go">Show stock</button>
        </form>
        {balanceError && <ErrorBanner message={balanceError} testId="fa-stock-list-error" />}
        {balances.length === 0 ? (
          <p className="muted" data-testid="fa-stock-empty">No stock is held.</p>
        ) : (
          <>
            <div className="table-wrap"><table data-testid="fa-stock-list">
              <thead><tr><th>Type</th><th>Branch</th><th>On hand</th><th>Value</th><th>Costing</th></tr></thead>
              <tbody>
                {balances.map((b) => (
                  <tr key={b.id} data-testid="fa-stock-row" data-type={b.typeCode} data-branch={b.branchName}>
                    <td>{b.typeCode}</td><td>{b.branchName}</td>
                    <td data-testid="fa-stock-on-hand">{shown(b.onHand)} {b.uom}</td>
                    <td data-testid="fa-stock-value">{money(b.value)}</td><td>{b.costingMethod}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            {balanceNext && <p className="actions"><button type="button" data-testid="fa-stock-more" onClick={() => void moreBalances()}>More stock</button></p>}
          </>
        )}

        {canManage && (
          <form data-testid="fa-stock-act-form" onSubmit={submit}>
            <h3>Record a stock movement</h3>
            <div className="inline">
              <select name="action" aria-label="Stock action" data-testid="fa-stock-action" value={action}
                onChange={(ev) => chooseAction(ev.target.value as StockAction)}>
                {STOCK_ACTIONS.map((a) => <option key={a} value={a}>{STOCK_ACTION_LABELS[a]}</option>)}
              </select>
              <select name="type" aria-label="Stock movement type" data-testid="fa-stock-act-type" required value={typeId}
                onChange={(ev) => setTypeId(ev.target.value)}>
                <option value="">Choose a type</option>
                {stocked.map((t) => <option key={t.id} value={t.id}>{t.code}</option>)}
              </select>
              <select name="branch" aria-label="Stock movement branch" data-testid="fa-stock-act-branch" required value={actBranch}
                onChange={(ev) => setActBranch(ev.target.value)}>
                {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
              {fields.toBranch && (
                <select name="toBranch" aria-label="Transfer to branch" data-testid="fa-stock-act-to-branch" required value={toBranch}
                  onChange={(ev) => setToBranch(ev.target.value)}>
                  <option value="">Choose the branch it goes to</option>
                  {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              )}
              {fields.holder && (
                <>
                  <select name="holderKind" aria-label="Stock holder kind" data-testid="fa-stock-act-holder-kind" value={holderKind}
                    onChange={(ev) => { setHolderKind(ev.target.value as StockHolderKind); setHolderId(''); }}>
                    {STOCK_HOLDER_KINDS.map((k) => <option key={k} value={k}>{labelFor(k)}</option>)}
                  </select>
                  <EntityPicker key={holderKind} kind={pickKind(holderKind)} value={holderId} onChange={setHolderId}
                    placeholder={labelFor(holderKind)} ariaLabel={`Stock holder ${labelFor(holderKind)}`} testId="fa-stock-act-holder" required />
                </>
              )}
              <input name="qty" inputMode="decimal" placeholder={fields.signed ? 'Quantity (minus takes away)' : 'Quantity'}
                aria-label="Stock quantity" data-testid="fa-stock-act-qty" required value={qty} onChange={(ev) => setQty(ev.target.value)} />
              {fields.cost && (
                <input name="cost" inputMode="decimal" placeholder="Cost per unit" aria-label="Stock cost per unit"
                  data-testid="fa-stock-act-cost" required={fields.costRequired} value={cost} onChange={(ev) => setCost(ev.target.value)} />
              )}
              <input name="date" type="date" aria-label="Stock movement date" data-testid="fa-stock-act-date" value={date}
                onChange={(ev) => setDate(ev.target.value)} />
              {fields.location && (
                <input name="location" placeholder="Tank or pump (fuel)" aria-label="Stock storage location"
                  data-testid="fa-stock-act-location" value={location} onChange={(ev) => setLocation(ev.target.value)} />
              )}
              {fields.code && (
                <select name="code" aria-label="Stock reason code" data-testid="fa-stock-act-code" value={code}
                  onChange={(ev) => setCode(ev.target.value)}>
                  {codes.map((c) => <option key={c} value={c}>{labelFor(c)}</option>)}
                </select>
              )}
              <input name="reason" placeholder="Reason" aria-label="Stock reason" data-testid="fa-stock-act-reason"
                required={fields.reasonRequired} value={reason} onChange={(ev) => setReason(ev.target.value)} />
            </div>
            <p className="actions"><button type="submit" data-testid="fa-stock-act-submit">{STOCK_SUBMIT_LABELS[action]}</button></p>
          </form>
        )}
      </section>

      <section data-testid="fa-ledger">
        <h2>Stock ledger</h2>
        <form className="inline" data-testid="fa-ledger-form" onSubmit={(ev) => { ev.preventDefault(); void loadLedger(); }}>
          <select aria-label="Ledger type" data-testid="fa-ledger-type" value={lType} onChange={(ev) => setLType(ev.target.value)}>
            <option value="">Any type</option>
            {stocked.map((t) => <option key={t.id} value={t.id}>{t.code}</option>)}
          </select>
          <select aria-label="Ledger branch" data-testid="fa-ledger-branch" value={lBranch} onChange={(ev) => setLBranch(ev.target.value)}>
            <option value="">Any branch</option>
            {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          <select aria-label="Ledger kind" data-testid="fa-ledger-kind" value={lKind} onChange={(ev) => setLKind(ev.target.value)}>
            <option value="">Any kind</option>
            {STOCK_KINDS.map((k) => <option key={k} value={k}>{labelFor(k)}</option>)}
          </select>
          <select aria-label="Ledger holder kind" data-testid="fa-ledger-holder-kind" value={lHolderKind}
            onChange={(ev) => { setLHolderKind(ev.target.value); setLHolder(''); }}>
            <option value="">Any holder</option>
            {STOCK_HOLDER_KINDS.map((k) => <option key={k} value={k}>{labelFor(k)}</option>)}
          </select>
          {lHolderKind && (
            <EntityPicker key={lHolderKind} kind={pickKind(lHolderKind)} value={lHolder} onChange={setLHolder}
              placeholder={labelFor(lHolderKind)} ariaLabel={`Ledger holder ${labelFor(lHolderKind)}`} testId="fa-ledger-holder" />
          )}
          <input type="date" aria-label="Ledger from" data-testid="fa-ledger-from" value={lFrom} onChange={(ev) => setLFrom(ev.target.value)} />
          <input type="date" aria-label="Ledger to" data-testid="fa-ledger-to" value={lTo} onChange={(ev) => setLTo(ev.target.value)} />
          <button type="submit" data-testid="fa-ledger-go">Show ledger</button>
        </form>
        {ledgerError && <ErrorBanner message={ledgerError} testId="fa-ledger-error" />}
        {ledger.length === 0 ? (
          <p className="muted" data-testid="fa-ledger-empty">No movements match.</p>
        ) : (
          <>
            <div className="table-wrap"><table data-testid="fa-ledger-list">
              <thead><tr><th>Date</th><th>Kind</th><th>Type</th><th>Branch</th><th>Quantity</th><th>Cost</th><th>Holder</th><th>Reason</th></tr></thead>
              <tbody>
                {ledger.map((m) => (
                  <tr key={m.id} data-testid="fa-ledger-row" data-kind={m.movementType} data-type={m.typeCode}>
                    <td>{m.occurredOn}</td><td>{labelFor(m.movementType)}</td><td>{m.typeCode}</td><td>{m.branchName}</td>
                    <td>{shown(m.quantity)} {m.uom}</td><td>{money(m.totalCost)}</td>
                    <td>{m.holderLabel || m.counterpartBranchName}</td><td>{m.reasonCode ? `${labelFor(m.reasonCode)}: ` : ''}{m.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            {ledgerNext && <p className="actions"><button type="button" data-testid="fa-ledger-more" onClick={() => void moreLedger()}>More movements</button></p>}
          </>
        )}
      </section>

      <section data-testid="fa-vi">
        <h2>Issues per vehicle</h2>
        <p className="muted">What each vehicle drew from stock over a range of dates, net of what it handed back.</p>
        <form className="inline" data-testid="fa-vi-form" onSubmit={(ev) => { ev.preventDefault(); void loadIssues(); }}>
          <input type="date" aria-label="Issues from" data-testid="fa-vi-from" value={viFrom} onChange={(ev) => setViFrom(ev.target.value)} />
          <input type="date" aria-label="Issues to" data-testid="fa-vi-to" value={viTo} onChange={(ev) => setViTo(ev.target.value)} />
          <button type="submit" data-testid="fa-vi-go">Show issues</button>
        </form>
        {issueError && <ErrorBanner message={issueError} testId="fa-vi-error" />}
        {issues.length === 0 ? (
          <p className="muted" data-testid="fa-vi-empty">No vehicle drew stock in that range.</p>
        ) : (
          <div className="table-wrap"><table data-testid="fa-vi-list">
            <thead><tr><th>Vehicle</th><th>Issues</th><th>Fuel</th><th>Fuel cost</th><th>Other cost</th><th>Total cost</th></tr></thead>
            <tbody>
              {issues.map((v) => (
                <tr key={v.vehicleId} data-testid="fa-vi-row" data-vehicle={v.registrationNo}>
                  <td>{v.registrationNo}</td><td>{v.issueCount}</td><td data-testid="fa-vi-fuel">{shown(v.fuelQuantity)}</td>
                  <td data-testid="fa-vi-fuel-cost">{money(v.fuelCost)}</td><td>{money(v.otherCost)}</td>
                  <td data-testid="fa-vi-total">{money(v.totalCost)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
