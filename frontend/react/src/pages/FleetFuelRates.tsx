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
import { useEffect, useState } from 'react';
import { ApiProblem } from '../gateway/lmsGateway';
import { useSession } from '../session';
import { ErrorBanner } from './ErrorBanner';
import type { FleetRefusal } from './FleetAssetPanel';
import { FLEET_FUEL_RATE_PERMISSION, money, priceOf, rangeText, rateWhere, type FuelRateRow } from '../../../shared/fleet-stock';

const range = (r: FuelRateRow) => rangeText(r.effectiveFrom, r.effectiveTo);

/**
 * The Fuel rates tab: the rates with what each covers and the dates it holds (inclusive), adding a rate (the one in force is
 * closed the day before, by the server, in the same transaction), and the rate that applies on a day. A rate is never edited.
 */
export function FleetFuelRates({ units, onDone, onRefused }: {
  units: Array<{ id: string; name: string }>;
  onDone: (message: string) => void;
  onRefused: (refusal: FleetRefusal) => void;
}) {
  const { gateway, can, auth } = useSession();
  const canAdd = can(FLEET_FUEL_RATE_PERMISSION);
  const own = auth?.orgUnitId ?? '';
  const [branch, setBranch] = useState('');
  const [grade, setGrade] = useState('');
  const [rows, setRows] = useState<FuelRateRow[]>([]);
  const [next, setNext] = useState('');
  const [listError, setListError] = useState('');
  const [newBranch, setNewBranch] = useState(own);
  const [newLocation, setNewLocation] = useState('');
  const [newGrade, setNewGrade] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [newFrom, setNewFrom] = useState('');
  const [newTo, setNewTo] = useState('');
  const [lookBranch, setLookBranch] = useState(own);
  const [lookGrade, setLookGrade] = useState('');
  const [lookLocation, setLookLocation] = useState('');
  const [lookOn, setLookOn] = useState('');
  const [found, setFound] = useState<FuelRateRow | null>(null);
  const [none, setNone] = useState(false);

  // The branch the person works in, once the desk has read the units.
  useEffect(() => {
    if (units.length > 0) {
      setNewBranch((b) => (units.some((u) => u.id === b) ? b : units[0].id));
      setLookBranch((b) => (units.some((u) => u.id === b) ? b : units[0].id));
    }
  }, [units]);

  async function load() {
    setListError('');
    try {
      const page = await gateway.fleetFuelRates({ orgUnitId: branch, fuelGrade: grade, on: '' });
      setRows(page.rows);
      setNext(page.nextCursor);
    } catch (e) {
      setListError((e as Error).message);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function more() {
    try {
      const page = await gateway.fleetFuelRates({ orgUnitId: branch, fuelGrade: grade, on: '' }, next);
      setRows((r) => [...r, ...page.rows]);
      setNext(page.nextCursor);
    } catch (e) {
      setListError((e as Error).message);
    }
  }

  async function add() {
    const price = priceOf(newPrice);
    if (price === null) {
      onRefused({ code: '', message: 'Enter a price above zero, to four decimal places.' });
      return;
    }
    try {
      await gateway.createFleetFuelRate({
        orgUnitId: newBranch, storageLocation: newLocation, fuelGrade: newGrade, pricePerUnit: price, effectiveFrom: newFrom,
        effectiveTo: newTo, note: '',
      });
      setNewPrice('');
      setNewTo('');
      onDone('The fuel rate is added.');
      await load();
    } catch (e) {
      onRefused({ code: e instanceof ApiProblem ? e.code : '', message: (e as Error).message });
    }
  }

  async function lookup() {
    setFound(null);
    setNone(false);
    try {
      const rate = await gateway.fleetApplicableRate(lookBranch, lookGrade, lookLocation, lookOn);
      setFound(rate);
      setNone(rate === null);
    } catch (e) {
      onRefused({ code: e instanceof ApiProblem ? e.code : '', message: (e as Error).message });
    }
  }

  return (
    <section data-testid="fa-rates">
      <h2>Fuel rates</h2>
      <p className="muted">The price of a fuel grade at a branch, and optionally at one tank or pump, for a range of dates. Fuel issued to
        a vehicle is valued at the rate that holds on the day.</p>

      {canAdd && (
        <form data-testid="fa-rate-form" onSubmit={(ev) => { ev.preventDefault(); void add(); }}>
          <h3>Add a fuel rate</h3>
          <div className="inline">
            <select name="branch" aria-label="Rate branch" data-testid="fa-rate-new-branch" required value={newBranch}
              onChange={(ev) => setNewBranch(ev.target.value)}>
              {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
            <input name="location" placeholder="Tank or pump (blank for the branch)" aria-label="Rate storage location"
              data-testid="fa-rate-new-location" value={newLocation} onChange={(ev) => setNewLocation(ev.target.value)} />
            <input name="grade" placeholder="Fuel grade" aria-label="Rate fuel grade" data-testid="fa-rate-new-grade" required
              value={newGrade} onChange={(ev) => setNewGrade(ev.target.value)} />
            <input name="price" inputMode="decimal" placeholder="Price per unit" aria-label="Rate price per unit"
              data-testid="fa-rate-new-price" required value={newPrice} onChange={(ev) => setNewPrice(ev.target.value)} />
            <input name="from" type="date" aria-label="Rate effective from" data-testid="fa-rate-new-from" required value={newFrom}
              onChange={(ev) => setNewFrom(ev.target.value)} />
            <input name="to" type="date" aria-label="Rate effective to" data-testid="fa-rate-new-to" value={newTo}
              onChange={(ev) => setNewTo(ev.target.value)} />
          </div>
          <p className="actions"><button type="submit" data-testid="fa-rate-add">Add rate</button></p>
        </form>
      )}

      <form className="inline" data-testid="fa-rate-filter-form" onSubmit={(ev) => { ev.preventDefault(); void load(); }}>
        <select aria-label="Rates branch" data-testid="fa-rate-branch" value={branch} onChange={(ev) => setBranch(ev.target.value)}>
          <option value="">Any branch</option>
          {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        <input placeholder="Fuel grade" aria-label="Rates fuel grade" data-testid="fa-rate-grade" value={grade}
          onChange={(ev) => setGrade(ev.target.value)} />
        <button type="submit" data-testid="fa-rate-go">Show rates</button>
      </form>
      {listError && <ErrorBanner message={listError} testId="fa-rate-list-error" />}
      {rows.length === 0 ? (
        <p className="muted" data-testid="fa-rate-empty">No fuel rates match.</p>
      ) : (
        <>
          <div className="table-wrap"><table data-testid="fa-rate-list">
            <thead><tr><th>Where</th><th>Grade</th><th>Price per unit</th><th>Holds</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} data-testid="fa-rate-row" data-grade={r.fuelGrade} data-from={r.effectiveFrom}
                  data-open={r.effectiveTo ? 'closed' : 'open'}>
                  <td>{rateWhere(r)}</td><td>{r.fuelGrade}</td><td data-testid="fa-rate-price">{money(r.pricePerUnit)}</td>
                  <td data-testid="fa-rate-range">{range(r)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          {next && <p className="actions"><button type="button" data-testid="fa-rate-more" onClick={() => void more()}>More rates</button></p>}
        </>
      )}

      <form data-testid="fa-rate-look-form" onSubmit={(ev) => { ev.preventDefault(); void lookup(); }}>
        <h3>Which rate applies</h3>
        <div className="inline">
          <select name="branch" aria-label="Lookup branch" data-testid="fa-rate-look-branch" required value={lookBranch}
            onChange={(ev) => setLookBranch(ev.target.value)}>
            {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          <input name="grade" placeholder="Fuel grade" aria-label="Lookup fuel grade" data-testid="fa-rate-look-grade" required
            value={lookGrade} onChange={(ev) => setLookGrade(ev.target.value)} />
          <input name="location" placeholder="Tank or pump" aria-label="Lookup storage location" data-testid="fa-rate-look-location"
            value={lookLocation} onChange={(ev) => setLookLocation(ev.target.value)} />
          <input name="on" type="date" aria-label="Lookup date" data-testid="fa-rate-look-on" value={lookOn}
            onChange={(ev) => setLookOn(ev.target.value)} />
        </div>
        <p className="actions"><button type="submit" data-testid="fa-rate-look-go">Find the rate</button></p>
      </form>
      {found && (
        <p role="status" data-testid="fa-rate-look-result" data-id={found.id}>
          {found.fuelGrade} at {rateWhere(found)}: <strong data-testid="fa-rate-look-price">{money(found.pricePerUnit)}</strong> per unit,{' '}
          {range(found)}.
        </p>
      )}
      {none && <p className="muted" role="status" data-testid="fa-rate-look-none">No rate holds for that branch and grade on that day.</p>}
    </section>
  );
}
