--
-- Copyright 2026 Aman Mittal
--
-- Licensed under the Apache License, Version 2.0 (the "License");
-- you may not use this file except in compliance with the License.
-- You may obtain a copy of the License at
--
--     http://www.apache.org/licenses/LICENSE-2.0
--
-- Unless required by applicable law or agreed to in writing, software
-- distributed under the License is distributed on an "AS IS" BASIS,
-- WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
-- See the License for the specific language governing permissions and
-- limitations under the License.
--

-- Issue #281: the fleet ledger -- asset types and numbered items.
--
-- The tenant's own equipment (tyres, batteries, GPS devices, containers, wagons)
-- is not the warehouse's client goods, so it has its own ledger, built on the
-- same invariants as stock_movement (V20):
--
--   * every change of holder or status is a row in fleet_asset_movement, which
--     cannot be updated or deleted;
--   * the item's current status, holder and accumulated kilometres are derived
--     from those rows by a trigger, and a guard refuses any other write to them;
--   * the rules the service checks first (a legal transition, a holder the type
--     allows, an odometer that does not run backwards) are repeated where the
--     database can hold them under concurrency.

-- ---------------------------------------------------------------------------
-- Asset types
-- ---------------------------------------------------------------------------

CREATE TABLE fleet_asset_type
(
    id                   UUID PRIMARY KEY,
    tenant_id            UUID        NOT NULL REFERENCES tenant (id) ON DELETE CASCADE,
    code                 TEXT        NOT NULL,
    name                 TEXT        NOT NULL,
    category             TEXT        NOT NULL,
    -- Frozen while the type has items: a count of tyres cannot become a count of litres.
    uom                  TEXT        NOT NULL,
    -- Where an item of this type may be held: any of BRANCH, VEHICLE, DRIVER, TRIP.
    allowed_holder_kinds TEXT[]      NOT NULL,
    -- A tyre-like type: fitting to a vehicle records the odometer, removal accumulates the distance run.
    odometer_tracked     BOOLEAN     NOT NULL DEFAULT FALSE,
    -- The types the quick add creates (CONTAINER, WAGON): their code and category stay.
    system_type          BOOLEAN     NOT NULL DEFAULT FALSE,
    active               BOOLEAN     NOT NULL DEFAULT TRUE,
    version              BIGINT,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT fleet_asset_type_code_unique UNIQUE (tenant_id, code),
    CONSTRAINT fleet_asset_type_category_valid CHECK (category IN
        ('NUMBERED', 'STOCKED_CONSUMABLE', 'NON_CONSUMABLE')),
    CONSTRAINT fleet_asset_type_holders_valid CHECK (
        cardinality(allowed_holder_kinds) > 0
            AND allowed_holder_kinds <@ ARRAY ['BRANCH', 'VEHICLE', 'DRIVER', 'TRIP']::TEXT[])
);

-- ---------------------------------------------------------------------------
-- Numbered items
-- ---------------------------------------------------------------------------

-- The holder is exactly one of a branch (org unit), a vehicle, a driver or a trip,
-- or none while the item is IN_STOCK or out of service. Four typed columns, each a
-- foreign key, and a CHECK that exactly one is set and that it is the one the kind names.
CREATE TABLE fleet_asset_item
(
    id                UUID PRIMARY KEY,
    tenant_id         UUID        NOT NULL REFERENCES tenant (id) ON DELETE CASCADE,
    type_id           UUID        NOT NULL REFERENCES fleet_asset_type (id) ON DELETE RESTRICT,
    -- Where the item belongs: the unit whose subtree may act on it.
    org_unit_id       UUID        NOT NULL REFERENCES org_unit (id) ON DELETE RESTRICT,
    asset_no          TEXT        NOT NULL,
    serial_no         TEXT,
    make              TEXT,
    model             TEXT,
    purchase_date     DATE,
    -- Derived from fleet_asset_movement; never written directly.
    status            TEXT        NOT NULL DEFAULT 'IN_STOCK',
    holder_kind       TEXT,
    holder_unit_id    UUID REFERENCES org_unit (id) ON DELETE RESTRICT,
    holder_vehicle_id UUID REFERENCES vehicle (id) ON DELETE RESTRICT,
    holder_driver_id  UUID REFERENCES driver (id) ON DELETE RESTRICT,
    holder_trip_id    UUID REFERENCES trip (id) ON DELETE RESTRICT,
    -- The odometer when fitted to the vehicle it is on, and the distance run on earlier vehicles.
    fit_odometer_km   BIGINT,
    total_km          BIGINT      NOT NULL DEFAULT 0,
    version           BIGINT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- The numbering rule, held by the database: two people adding the same number at once
    -- cannot both succeed, and the loser is told so, not left to a check-then-insert race.
    CONSTRAINT fleet_asset_item_no_unique UNIQUE (tenant_id, type_id, asset_no),
    CONSTRAINT fleet_asset_item_status_valid CHECK (status IN
        ('IN_STOCK', 'ASSIGNED', 'DAMAGED', 'LOST', 'UNDER_REPAIR', 'SCRAPPED', 'SOLD')),
    CONSTRAINT fleet_asset_item_one_holder CHECK (
        (holder_kind IS NULL
            AND num_nonnulls(holder_unit_id, holder_vehicle_id, holder_driver_id, holder_trip_id) = 0)
            OR (holder_kind = 'BRANCH' AND holder_unit_id IS NOT NULL
                AND num_nonnulls(holder_unit_id, holder_vehicle_id, holder_driver_id, holder_trip_id) = 1)
            OR (holder_kind = 'VEHICLE' AND holder_vehicle_id IS NOT NULL
                AND num_nonnulls(holder_unit_id, holder_vehicle_id, holder_driver_id, holder_trip_id) = 1)
            OR (holder_kind = 'DRIVER' AND holder_driver_id IS NOT NULL
                AND num_nonnulls(holder_unit_id, holder_vehicle_id, holder_driver_id, holder_trip_id) = 1)
            OR (holder_kind = 'TRIP' AND holder_trip_id IS NOT NULL
                AND num_nonnulls(holder_unit_id, holder_vehicle_id, holder_driver_id, holder_trip_id) = 1)),
    -- Held if and only if assigned.
    CONSTRAINT fleet_asset_item_held_when_assigned CHECK ((status = 'ASSIGNED') = (holder_kind IS NOT NULL)),
    CONSTRAINT fleet_asset_item_km_valid CHECK (total_km >= 0 AND (fit_odometer_km IS NULL OR fit_odometer_km >= 0))
);

CREATE INDEX fleet_asset_item_list_idx ON fleet_asset_item (tenant_id, asset_no, id);
CREATE INDEX fleet_asset_item_type_idx ON fleet_asset_item (tenant_id, type_id);
CREATE INDEX fleet_asset_item_status_idx ON fleet_asset_item (tenant_id, status);

-- ---------------------------------------------------------------------------
-- The ledger
-- ---------------------------------------------------------------------------

CREATE TABLE fleet_asset_movement
(
    id               UUID PRIMARY KEY,
    -- RESTRICT, as in the stock ledger: a refused cascade would fail with a message about the ledger.
    tenant_id        UUID        NOT NULL REFERENCES tenant (id) ON DELETE RESTRICT,
    item_id          UUID        NOT NULL REFERENCES fleet_asset_item (id) ON DELETE RESTRICT,
    movement_type    TEXT        NOT NULL,
    from_status      TEXT,
    to_status        TEXT        NOT NULL,
    from_holder_kind TEXT,
    from_holder_id   UUID,
    to_holder_kind   TEXT,
    to_holder_id     UUID,
    -- The reading when the item left a vehicle, and when it was fitted to one; the distance is their difference.
    odometer_km      BIGINT,
    fit_odometer_km  BIGINT,
    km_run           BIGINT,
    reason           TEXT,
    actor            TEXT        NOT NULL,
    occurred_at      TIMESTAMPTZ NOT NULL,
    version          BIGINT,
    CONSTRAINT fleet_asset_movement_type_valid CHECK (movement_type IN
        ('CREATE', 'ASSIGN', 'TRANSFER', 'RETURN', 'STATUS_CHANGE')),
    CONSTRAINT fleet_asset_movement_status_valid CHECK (
        to_status IN ('IN_STOCK', 'ASSIGNED', 'DAMAGED', 'LOST', 'UNDER_REPAIR', 'SCRAPPED', 'SOLD')
            AND (from_status IS NULL OR from_status IN
                ('IN_STOCK', 'ASSIGNED', 'DAMAGED', 'LOST', 'UNDER_REPAIR', 'SCRAPPED', 'SOLD'))),
    CONSTRAINT fleet_asset_movement_holders_valid CHECK (
        (from_holder_kind IS NULL) = (from_holder_id IS NULL)
            AND (to_holder_kind IS NULL) = (to_holder_id IS NULL)
            AND (from_holder_kind IS NULL OR from_holder_kind IN ('BRANCH', 'VEHICLE', 'DRIVER', 'TRIP'))
            AND (to_holder_kind IS NULL OR to_holder_kind IN ('BRANCH', 'VEHICLE', 'DRIVER', 'TRIP'))),
    CONSTRAINT fleet_asset_movement_km_valid CHECK (
        (odometer_km IS NULL OR odometer_km >= 0) AND (fit_odometer_km IS NULL OR fit_odometer_km >= 0)
            AND (km_run IS NULL OR km_run >= 0))
);

-- One item's history, newest first.
CREATE INDEX fleet_asset_movement_item_idx
    ON fleet_asset_movement (tenant_id, item_id, occurred_at DESC, id DESC);

-- Applies one movement to its item, under a lock on the item, and refuses a movement
-- that does not start where the item is: somebody else moved it in between.
CREATE OR REPLACE FUNCTION fleet_asset_movement_apply() RETURNS TRIGGER AS
$$
DECLARE
    item       fleet_asset_item%ROWTYPE;
    current_id UUID;
BEGIN
    SELECT * INTO item FROM fleet_asset_item WHERE id = NEW.item_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Asset % does not exist', NEW.item_id USING ERRCODE = 'foreign_key_violation';
    END IF;

    IF NEW.movement_type = 'CREATE' THEN
        IF item.status <> 'IN_STOCK' OR item.holder_kind IS NOT NULL OR NEW.to_status <> 'IN_STOCK' THEN
            RAISE EXCEPTION 'An asset is created in stock and unheld' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
    END IF;

    current_id := coalesce(item.holder_unit_id, item.holder_vehicle_id, item.holder_driver_id, item.holder_trip_id);
    IF item.status IS DISTINCT FROM NEW.from_status
        OR item.holder_kind IS DISTINCT FROM NEW.from_holder_kind
        OR current_id IS DISTINCT FROM NEW.from_holder_id THEN
        RAISE EXCEPTION 'Asset % is no longer where this movement says it was', NEW.item_id
            USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.odometer_km IS NOT NULL AND item.fit_odometer_km IS NOT NULL
        AND NEW.odometer_km < item.fit_odometer_km THEN
        RAISE EXCEPTION 'Odometer % is below the reading % it was fitted at', NEW.odometer_km, item.fit_odometer_km
            USING ERRCODE = 'check_violation';
    END IF;

    UPDATE fleet_asset_item
       SET status            = NEW.to_status,
           holder_kind       = NEW.to_holder_kind,
           holder_unit_id    = CASE WHEN NEW.to_holder_kind = 'BRANCH' THEN NEW.to_holder_id END,
           holder_vehicle_id = CASE WHEN NEW.to_holder_kind = 'VEHICLE' THEN NEW.to_holder_id END,
           holder_driver_id  = CASE WHEN NEW.to_holder_kind = 'DRIVER' THEN NEW.to_holder_id END,
           holder_trip_id    = CASE WHEN NEW.to_holder_kind = 'TRIP' THEN NEW.to_holder_id END,
           fit_odometer_km   = NEW.fit_odometer_km,
           total_km          = total_km + coalesce(NEW.km_run, 0),
           version           = coalesce(version, 0) + 1,
           updated_at        = NEW.occurred_at
     WHERE id = NEW.item_id;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER fleet_asset_movement_apply
    AFTER INSERT
    ON fleet_asset_movement
    FOR EACH ROW
EXECUTE FUNCTION fleet_asset_movement_apply();

-- Append-only. A correction is a new movement, never an edit. The delete case steps aside
-- for a demo reset, as the stock ledger's does (V41).
CREATE OR REPLACE FUNCTION fleet_asset_movement_refuse_change() RETURNS TRIGGER AS
$$
BEGIN
    RAISE EXCEPTION 'Fleet asset movements are append-only; record a new movement instead'
        USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER fleet_asset_movement_immutable
    BEFORE UPDATE
    ON fleet_asset_movement
    FOR EACH ROW
EXECUTE FUNCTION fleet_asset_movement_refuse_change();

CREATE TRIGGER fleet_asset_movement_immutable_delete
    BEFORE DELETE
    ON fleet_asset_movement
    FOR EACH ROW
    WHEN (NOT demo_reset_active(OLD.tenant_id))
EXECUTE FUNCTION fleet_asset_movement_refuse_change();

-- The item's status, holder and kilometres are the ledger's to move. pg_trigger_depth() is 1
-- inside fleet_asset_movement_apply, so the UPDATE it issues arrives here at depth 2. The
-- descriptive fields (serial, make, model, purchase date) stay editable.
CREATE OR REPLACE FUNCTION fleet_asset_item_guard() RETURNS TRIGGER AS
$$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Fleet assets are never deleted; scrap or sell them instead'
            USING ERRCODE = 'restrict_violation';
    END IF;
    IF pg_trigger_depth() < 2 AND (
        NEW.status IS DISTINCT FROM OLD.status
            OR NEW.holder_kind IS DISTINCT FROM OLD.holder_kind
            OR NEW.holder_unit_id IS DISTINCT FROM OLD.holder_unit_id
            OR NEW.holder_vehicle_id IS DISTINCT FROM OLD.holder_vehicle_id
            OR NEW.holder_driver_id IS DISTINCT FROM OLD.holder_driver_id
            OR NEW.holder_trip_id IS DISTINCT FROM OLD.holder_trip_id
            OR NEW.fit_odometer_km IS DISTINCT FROM OLD.fit_odometer_km
            OR NEW.total_km IS DISTINCT FROM OLD.total_km
            OR NEW.type_id IS DISTINCT FROM OLD.type_id) THEN
        RAISE EXCEPTION 'An asset''s status and holder are derived from fleet_asset_movement and cannot be written directly'
            USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER fleet_asset_item_guard_update
    BEFORE UPDATE
    ON fleet_asset_item
    FOR EACH ROW
EXECUTE FUNCTION fleet_asset_item_guard();

CREATE TRIGGER fleet_asset_item_guard_delete
    BEFORE DELETE
    ON fleet_asset_item
    FOR EACH ROW
    WHEN (NOT demo_reset_active(OLD.tenant_id))
EXECUTE FUNCTION fleet_asset_item_guard();

-- ---------------------------------------------------------------------------
-- Permission vocabulary
-- ---------------------------------------------------------------------------

INSERT INTO permission (id, code, resource, action)
VALUES (gen_random_uuid(), 'FLEET_ASSET_READ', 'FLEET_ASSET', 'READ'),
       (gen_random_uuid(), 'FLEET_ASSET_MANAGE', 'FLEET_ASSET', 'UPDATE');

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

DO
$$
    DECLARE
        t TEXT;
    BEGIN
        FOREACH t IN ARRAY ARRAY ['fleet_asset_type', 'fleet_asset_item', 'fleet_asset_movement']
            LOOP
                EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
                EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
                EXECUTE format(
                        'CREATE POLICY %I ON %I USING (tenant_id = app_current_tenant()) '
                            || 'WITH CHECK (tenant_id = app_current_tenant())',
                        t || '_isolation', t);
            END LOOP;
    END
$$;

-- ---------------------------------------------------------------------------
-- Standard roles and the default access policy
-- ---------------------------------------------------------------------------

-- V66's definition with the two fleet permissions added: the Administrator has everything in
-- the vocabulary, the Planner and the Dispatcher read and manage fleet assets, Finance reads
-- them, and the Viewer's pattern (every _READ) already covers the read.
CREATE OR REPLACE FUNCTION seed_standard_roles(p_tenant UUID) RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
    PERFORM seed_standard_role(p_tenant, 'ADMIN', 'Administrator', ARRAY(SELECT code FROM permission), NULL);
    PERFORM seed_standard_role(p_tenant, 'PLANNER', 'Planner', ARRAY [
        'ORDER_CREATE', 'ORDER_READ', 'ORDER_UPDATE',
        'LOAD_CREATE', 'LOAD_READ', 'LOAD_ALLOCATE',
        'TRIP_READ', 'TRIP_EXECUTE',
        'MILKRUN_PLAN', 'MILKRUN_READ', 'MULTIMODAL_PLAN', 'MULTIMODAL_READ',
        'PARTNER_READ', 'VEHICLE_READ', 'DRIVER_READ', 'TERMINAL_READ', 'ALLOCATION_RULE_READ',
        'FLEET_ASSET_READ', 'FLEET_ASSET_MANAGE'
        ], NULL);
    PERFORM seed_standard_role(p_tenant, 'DISPATCHER', 'Dispatcher', ARRAY [
        'TRIP_READ', 'TRIP_EXECUTE', 'MILKRUN_READ', 'MILKRUN_EXECUTE',
        'GATE_PASS_MANAGE', 'GATE_REGISTER', 'EWAY_BILL_MANAGE',
        'POD_READ', 'POD_RECORD', 'EXCEPTION_RAISE', 'EXCEPTION_READ',
        'ORDER_READ', 'LOAD_READ', 'PARTNER_READ', 'VEHICLE_READ', 'DRIVER_READ', 'TERMINAL_READ',
        'FLEET_ASSET_READ', 'FLEET_ASSET_MANAGE'
        ], NULL);
    PERFORM seed_standard_role(p_tenant, 'FINANCE', 'Finance', ARRAY [
        'INVOICE_READ', 'INVOICE_APPROVE',
        'CLIENT_BILLING_READ', 'CLIENT_BILLING_RUN', 'CLIENT_CREDIT_NOTE_ISSUE', 'CLIENT_MARGIN_READ',
        'PAYABLES_MANAGE', 'ADVANCE_REQUEST', 'ADVANCE_APPROVE',
        'MANUAL_CHARGE_RECORD', 'MANUAL_CHARGE_APPROVE', 'SETTLEMENT_HOLD_RELEASE',
        'CLAIM_READ', 'CLAIM_DECIDE', 'APPROVAL_READ',
        'ORDER_READ', 'PARTNER_READ', 'FLEET_ASSET_READ'
        ], NULL);
    PERFORM seed_standard_role(p_tenant, 'VIEWER', 'Viewer', ARRAY []::TEXT[], '%\_READ');
END
$$;

-- The tenants that exist today: the five standard roles gain the permissions above. A role
-- that has since been deleted is not brought back, and one a tenant edited keeps its edits
-- apart from this addition.
DO
$$
    DECLARE
        t UUID;
    BEGIN
        FOR t IN SELECT id FROM tenant
            LOOP
                PERFORM set_config('app.tenant_id', t::text, true);
                INSERT INTO role_permission (tenant_id, role_id, permission_id)
                SELECT t, r.id, p.id
                  FROM role r
                  JOIN permission p ON (p.code = 'FLEET_ASSET_READ' AND r.code IN ('ADMIN', 'PLANNER', 'DISPATCHER', 'FINANCE', 'VIEWER'))
                                    OR (p.code = 'FLEET_ASSET_MANAGE' AND r.code IN ('ADMIN', 'PLANNER', 'DISPATCHER'))
                 WHERE r.tenant_id = t
                ON CONFLICT DO NOTHING;
            END LOOP;
        PERFORM set_config('app.tenant_id', '', true);
    END
$$;

-- Fleet assets are acted on only inside the caller's own organisational unit or beneath it:
-- the item's unit, and the unit of the branch, vehicle, driver or trip it goes to. The same
-- subtree rule as the other write policies (V46); its own function so a later redefinition of
-- seed_default_access_policies does not have to carry it.
CREATE OR REPLACE FUNCTION seed_fleet_access_policies(p_tenant UUID) RETURNS void
    LANGUAGE sql
    AS $$
    INSERT INTO access_policy (id, tenant_id, code, action, effect, description, condition, version)
    VALUES (gen_random_uuid(), p_tenant, 'fleet-asset-write-org-subtree', 'FLEET_ASSET_MANAGE', 'DENY',
            'A fleet asset may be added, assigned, transferred or have its status changed only in the caller''s own organisational unit or one beneath it, and only to a holder in such a unit.',
            '{"allOf": [{"attr": "resource.orgPath", "op": "present"},
                        {"attr": "subject.orgPath", "op": "present"},
                        {"not": {"attr": "resource.orgPath", "op": "startsWith", "ref": "subject.orgPath"}}]}'::jsonb,
            0)
    ON CONFLICT (tenant_id, code) DO NOTHING
$$;

CREATE OR REPLACE FUNCTION seed_fleet_access_policies_for_new_tenant() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    PERFORM seed_fleet_access_policies(NEW.id);
    RETURN NEW;
END
$$;

CREATE TRIGGER tenant_fleet_access_policies
    AFTER INSERT ON tenant
    FOR EACH ROW
EXECUTE FUNCTION seed_fleet_access_policies_for_new_tenant();

DO
$$
    DECLARE
        t UUID;
    BEGIN
        FOR t IN SELECT id FROM tenant
            LOOP
                PERFORM set_config('app.tenant_id', t::text, true);
                PERFORM seed_fleet_access_policies(t);
            END LOOP;
        PERFORM set_config('app.tenant_id', '', true);
    END
$$;
