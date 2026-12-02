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

-- Issue #283: the fleet consumables ledger, fuel rates, material groups and models.
--
-- Wave 8a kept numbered items. The consumable and non-consumable types are counted in
-- quantity instead, per branch, and the quantity ledger is built on the same invariants:
--
--   * every change of quantity is a row of fleet_stock_movement, which cannot be updated
--     or deleted;
--   * the balance per (branch, type) is derived from those rows by a trigger and can never
--     go negative, by a CHECK that holds whatever path a row took;
--   * what a unit cost is worked out from receipt layers, FIFO or LIFO per type;
--   * a fuel price is a dated row that is never edited: a change closes the old range and
--     adds a new one, and two ranges for one key cannot overlap, by an exclusion constraint.

-- Equality on ids and text next to a range overlap, in one exclusion constraint.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ---------------------------------------------------------------------------
-- Asset type: how a consumable is valued and whether it is a fuel
-- ---------------------------------------------------------------------------

ALTER TABLE fleet_asset_type
    ADD COLUMN costing_method TEXT NOT NULL DEFAULT 'FIFO',
    -- Set on a fuel type (DIESEL, PETROL, CNG...): an issue of it to a vehicle is valued at the fuel rate.
    ADD COLUMN fuel_grade TEXT,
    ADD CONSTRAINT fleet_asset_type_costing_valid CHECK (costing_method IN ('FIFO', 'LIFO')),
    ADD CONSTRAINT fleet_asset_type_fuel_valid CHECK (fuel_grade IS NULL OR category = 'STOCKED_CONSUMABLE');

-- ---------------------------------------------------------------------------
-- Material groups and models
-- ---------------------------------------------------------------------------

CREATE TABLE fleet_material_group
(
    id         UUID PRIMARY KEY,
    tenant_id  UUID        NOT NULL REFERENCES tenant (id) ON DELETE CASCADE,
    code       TEXT        NOT NULL,
    name       TEXT        NOT NULL,
    active     BOOLEAN     NOT NULL DEFAULT TRUE,
    version    BIGINT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT fleet_material_group_code_unique UNIQUE (tenant_id, code)
);

-- A model of one asset type: a tyre size and ply, a battery capacity. The attributes are a small typed
-- set, one profile per category of thing, and the CHECKs hold that a profile carries what it needs.
CREATE TABLE fleet_asset_model
(
    id                UUID PRIMARY KEY,
    tenant_id         UUID        NOT NULL REFERENCES tenant (id) ON DELETE CASCADE,
    type_id           UUID        NOT NULL REFERENCES fleet_asset_type (id) ON DELETE RESTRICT,
    group_id          UUID REFERENCES fleet_material_group (id) ON DELETE RESTRICT,
    code              TEXT        NOT NULL,
    name              TEXT        NOT NULL,
    attribute_profile TEXT        NOT NULL DEFAULT 'NONE',
    tyre_size         TEXT,
    ply_rating        INTEGER,
    tubeless          BOOLEAN,
    capacity_ah       NUMERIC(10, 2),
    voltage           NUMERIC(6, 2),
    active            BOOLEAN     NOT NULL DEFAULT TRUE,
    version           BIGINT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT fleet_asset_model_code_unique UNIQUE (tenant_id, type_id, code),
    -- The target of an item's composite foreign key, which is how an item can only carry a model of its own type.
    CONSTRAINT fleet_asset_model_of_type UNIQUE (id, type_id),
    CONSTRAINT fleet_asset_model_profile_valid CHECK (attribute_profile IN ('NONE', 'TYRE', 'BATTERY')),
    CONSTRAINT fleet_asset_model_attributes_valid CHECK (
        (attribute_profile = 'NONE' AND num_nonnulls(tyre_size, ply_rating, tubeless, capacity_ah, voltage) = 0)
            OR (attribute_profile = 'TYRE' AND tyre_size IS NOT NULL AND ply_rating BETWEEN 1 AND 40
                AND num_nonnulls(capacity_ah, voltage) = 0)
            OR (attribute_profile = 'BATTERY' AND capacity_ah > 0 AND voltage > 0
                AND num_nonnulls(tyre_size, ply_rating, tubeless) = 0))
);

CREATE INDEX fleet_asset_model_type_idx ON fleet_asset_model (tenant_id, type_id, code);

-- MATCH SIMPLE: an item without a model is not checked; one with a model must match its own type.
ALTER TABLE fleet_asset_item
    ADD COLUMN model_id UUID,
    ADD CONSTRAINT fleet_asset_item_model_of_type
        FOREIGN KEY (model_id, type_id) REFERENCES fleet_asset_model (id, type_id) ON DELETE RESTRICT;

-- ---------------------------------------------------------------------------
-- Fuel rates
-- ---------------------------------------------------------------------------

-- A price per unit for a fuel grade at a branch, and optionally at one storage location of it (a tank,
-- a pump: free text; the empty string means the whole branch), for an inclusive range of dates. A rate
-- is never edited. Its end date is the one thing that may change, once, from open to closed; the next
-- rate begins the day after.
CREATE TABLE fleet_fuel_rate
(
    id               UUID PRIMARY KEY,
    tenant_id        UUID           NOT NULL REFERENCES tenant (id) ON DELETE RESTRICT,
    org_unit_id      UUID           NOT NULL REFERENCES org_unit (id) ON DELETE RESTRICT,
    storage_location TEXT           NOT NULL DEFAULT '',
    fuel_grade       TEXT           NOT NULL,
    price_per_unit   NUMERIC(18, 4) NOT NULL,
    effective_from   DATE           NOT NULL,
    effective_to     DATE,
    -- Inclusive at both ends; an absent end is open.
    during           DATERANGE GENERATED ALWAYS AS (daterange(effective_from, effective_to, '[]')) STORED,
    note             TEXT,
    actor            TEXT           NOT NULL,
    created_at       TIMESTAMPTZ    NOT NULL DEFAULT now(),
    CONSTRAINT fleet_fuel_rate_price_valid CHECK (price_per_unit > 0),
    CONSTRAINT fleet_fuel_rate_range_valid CHECK (effective_to IS NULL OR effective_to >= effective_from),
    -- The no-overlap rule, held by the database: two people adding a rate for one key at once cannot both succeed.
    CONSTRAINT fleet_fuel_rate_no_overlap EXCLUDE USING gist (
        tenant_id WITH =, org_unit_id WITH =, storage_location WITH =, fuel_grade WITH =, during WITH &&)
);

CREATE INDEX fleet_fuel_rate_lookup_idx
    ON fleet_fuel_rate (tenant_id, org_unit_id, fuel_grade, effective_from DESC);

CREATE OR REPLACE FUNCTION fleet_fuel_rate_guard() RETURNS TRIGGER AS
$$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Fuel rates are never deleted; a change closes the old rate and adds a new one'
            USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD.effective_to IS NULL AND NEW.effective_to IS NOT NULL
        AND NEW.id = OLD.id AND NEW.tenant_id = OLD.tenant_id AND NEW.org_unit_id = OLD.org_unit_id
        AND NEW.storage_location = OLD.storage_location AND NEW.fuel_grade = OLD.fuel_grade
        AND NEW.price_per_unit = OLD.price_per_unit AND NEW.effective_from = OLD.effective_from
        AND NEW.note IS NOT DISTINCT FROM OLD.note AND NEW.actor = OLD.actor THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Fuel rates are never edited; close the old rate and add a new one'
        USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER fleet_fuel_rate_guard_update
    BEFORE UPDATE
    ON fleet_fuel_rate
    FOR EACH ROW
EXECUTE FUNCTION fleet_fuel_rate_guard();

CREATE TRIGGER fleet_fuel_rate_guard_delete
    BEFORE DELETE
    ON fleet_fuel_rate
    FOR EACH ROW
    WHEN (NOT demo_reset_active(OLD.tenant_id))
EXECUTE FUNCTION fleet_fuel_rate_guard();

-- ---------------------------------------------------------------------------
-- The quantity ledger
-- ---------------------------------------------------------------------------

-- One row is one change of the quantity held at one branch. A transfer is two rows sharing
-- transfer_ref, one out of the source and one into the destination. The quantity is signed:
-- what the movement did to the balance.
CREATE TABLE fleet_stock_movement
(
    id                   UUID PRIMARY KEY,
    tenant_id            UUID           NOT NULL REFERENCES tenant (id) ON DELETE RESTRICT,
    type_id              UUID           NOT NULL REFERENCES fleet_asset_type (id) ON DELETE RESTRICT,
    branch_id            UUID           NOT NULL REFERENCES org_unit (id) ON DELETE RESTRICT,
    movement_type        TEXT           NOT NULL,
    quantity             NUMERIC(18, 3) NOT NULL,
    unit_cost            NUMERIC(18, 4),
    total_cost           NUMERIC(18, 4),
    -- INPUT: the cost was stated (receipt, positive adjustment); LAYERS: worked out from the receipt layers;
    -- RATE: a fuel issue, valued at the applicable fuel rate.
    cost_basis           TEXT,
    holder_vehicle_id    UUID REFERENCES vehicle (id) ON DELETE RESTRICT,
    holder_driver_id     UUID REFERENCES driver (id) ON DELETE RESTRICT,
    counterpart_branch_id UUID REFERENCES org_unit (id) ON DELETE RESTRICT,
    transfer_ref         UUID,
    fuel_rate_id         UUID REFERENCES fleet_fuel_rate (id) ON DELETE RESTRICT,
    storage_location     TEXT,
    reason_code          TEXT,
    reason               TEXT,
    -- The business date: the receipt date, the date fuel was drawn.
    occurred_on          DATE           NOT NULL,
    actor                TEXT           NOT NULL,
    occurred_at          TIMESTAMPTZ    NOT NULL,
    CONSTRAINT fleet_stock_movement_type_valid CHECK (movement_type IN
        ('RECEIPT', 'ISSUE', 'RETURN', 'TRANSFER', 'ADJUST', 'WRITE_OFF')),
    CONSTRAINT fleet_stock_movement_quantity_valid CHECK (quantity <> 0),
    CONSTRAINT fleet_stock_movement_cost_valid CHECK (
        (unit_cost IS NULL OR unit_cost >= 0) AND (total_cost IS NULL OR total_cost >= 0)
            AND (cost_basis IS NULL OR cost_basis IN ('INPUT', 'LAYERS', 'RATE'))),
    CONSTRAINT fleet_stock_movement_holder_valid CHECK (
        (movement_type IN ('ISSUE', 'RETURN') AND num_nonnulls(holder_vehicle_id, holder_driver_id) = 1)
            OR (movement_type NOT IN ('ISSUE', 'RETURN') AND num_nonnulls(holder_vehicle_id, holder_driver_id) = 0)),
    CONSTRAINT fleet_stock_movement_sign_valid CHECK (
        (movement_type IN ('RECEIPT', 'RETURN') AND quantity > 0)
            OR (movement_type IN ('ISSUE', 'WRITE_OFF') AND quantity < 0)
            OR movement_type IN ('TRANSFER', 'ADJUST')),
    CONSTRAINT fleet_stock_movement_transfer_valid CHECK (
        (movement_type = 'TRANSFER' AND counterpart_branch_id IS NOT NULL AND transfer_ref IS NOT NULL
            AND counterpart_branch_id <> branch_id)
            OR (movement_type <> 'TRANSFER' AND counterpart_branch_id IS NULL AND transfer_ref IS NULL)),
    CONSTRAINT fleet_stock_movement_reason_valid CHECK (
        movement_type NOT IN ('ADJUST', 'WRITE_OFF') OR (reason IS NOT NULL AND length(btrim(reason)) > 0)),
    CONSTRAINT fleet_stock_movement_receipt_cost_valid CHECK (movement_type <> 'RECEIPT' OR unit_cost IS NOT NULL)
);

CREATE INDEX fleet_stock_movement_list_idx ON fleet_stock_movement (tenant_id, occurred_at DESC, id DESC);
CREATE INDEX fleet_stock_movement_branch_idx ON fleet_stock_movement (tenant_id, branch_id, type_id, occurred_on);
CREATE INDEX fleet_stock_movement_vehicle_idx ON fleet_stock_movement (tenant_id, holder_vehicle_id, occurred_on)
    WHERE holder_vehicle_id IS NOT NULL;

-- What is held at a branch of a type: derived from the ledger, never written by hand.
CREATE TABLE fleet_stock_balance
(
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  UUID           NOT NULL REFERENCES tenant (id) ON DELETE RESTRICT,
    branch_id  UUID           NOT NULL REFERENCES org_unit (id) ON DELETE RESTRICT,
    type_id    UUID           NOT NULL REFERENCES fleet_asset_type (id) ON DELETE RESTRICT,
    on_hand    NUMERIC(18, 3) NOT NULL,
    updated_at TIMESTAMPTZ    NOT NULL DEFAULT now(),
    -- The invariant the ledger exists for, as in the warehouse (V20).
    CONSTRAINT fleet_stock_balance_never_negative CHECK (on_hand >= 0),
    CONSTRAINT fleet_stock_balance_key UNIQUE (tenant_id, branch_id, type_id)
);

CREATE INDEX fleet_stock_balance_list_idx ON fleet_stock_balance (tenant_id, id);

-- The receipt layers valuation draws from. A receipt, a return, a transfer in and a positive
-- adjustment each open a layer at their cost; issues, transfers out and write-offs use layers up,
-- oldest first (FIFO) or newest first (LIFO) as the type says. The service moves quantity_remaining
-- in the transaction that appends the movement.
CREATE TABLE fleet_stock_layer
(
    id                 UUID PRIMARY KEY,
    tenant_id          UUID           NOT NULL REFERENCES tenant (id) ON DELETE RESTRICT,
    branch_id          UUID           NOT NULL REFERENCES org_unit (id) ON DELETE RESTRICT,
    type_id            UUID           NOT NULL REFERENCES fleet_asset_type (id) ON DELETE RESTRICT,
    source_movement_id UUID           NOT NULL REFERENCES fleet_stock_movement (id) ON DELETE RESTRICT,
    seq                BIGINT GENERATED ALWAYS AS IDENTITY,
    received_on        DATE           NOT NULL,
    quantity_received  NUMERIC(18, 3) NOT NULL,
    quantity_remaining NUMERIC(18, 3) NOT NULL,
    unit_cost          NUMERIC(18, 4) NOT NULL,
    CONSTRAINT fleet_stock_layer_quantity_valid CHECK (
        quantity_received > 0 AND quantity_remaining >= 0 AND quantity_remaining <= quantity_received),
    CONSTRAINT fleet_stock_layer_cost_valid CHECK (unit_cost >= 0)
);

CREATE INDEX fleet_stock_layer_open_idx
    ON fleet_stock_layer (tenant_id, branch_id, type_id, received_on, seq) WHERE quantity_remaining > 0;

-- Applies one movement to its balance. UPDATE first, INSERT only for a first holding, as the
-- warehouse does, so that a withdrawal is judged by the CHECK on the sum and not on the proposed row.
CREATE OR REPLACE FUNCTION fleet_stock_movement_apply() RETURNS TRIGGER AS
$$
DECLARE
    kind TEXT;
BEGIN
    SELECT category INTO kind FROM fleet_asset_type WHERE id = NEW.type_id;
    IF kind IS NULL OR kind = 'NUMBERED' THEN
        RAISE EXCEPTION 'Type % is not counted in quantity', NEW.type_id USING ERRCODE = 'check_violation';
    END IF;
    LOOP
        UPDATE fleet_stock_balance
           SET on_hand = on_hand + NEW.quantity, updated_at = NEW.occurred_at
         WHERE tenant_id = NEW.tenant_id AND branch_id = NEW.branch_id AND type_id = NEW.type_id;
        EXIT WHEN FOUND;
        BEGIN
            INSERT INTO fleet_stock_balance (tenant_id, branch_id, type_id, on_hand, updated_at)
            VALUES (NEW.tenant_id, NEW.branch_id, NEW.type_id, NEW.quantity, NEW.occurred_at);
            EXIT;
        EXCEPTION
            WHEN unique_violation THEN
                NULL;
        END;
    END LOOP;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER fleet_stock_movement_apply
    AFTER INSERT
    ON fleet_stock_movement
    FOR EACH ROW
EXECUTE FUNCTION fleet_stock_movement_apply();

CREATE OR REPLACE FUNCTION fleet_stock_movement_refuse_change() RETURNS TRIGGER AS
$$
BEGIN
    RAISE EXCEPTION 'Fleet stock movements are append-only; record an adjustment instead'
        USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER fleet_stock_movement_immutable
    BEFORE UPDATE
    ON fleet_stock_movement
    FOR EACH ROW
EXECUTE FUNCTION fleet_stock_movement_refuse_change();

CREATE TRIGGER fleet_stock_movement_immutable_delete
    BEFORE DELETE
    ON fleet_stock_movement
    FOR EACH ROW
    WHEN (NOT demo_reset_active(OLD.tenant_id))
EXECUTE FUNCTION fleet_stock_movement_refuse_change();

-- The balance is the ledger's to move: the UPDATE the apply trigger issues arrives here at depth 2.
CREATE OR REPLACE FUNCTION fleet_stock_balance_refuse_direct_write() RETURNS TRIGGER AS
$$
BEGIN
    IF TG_OP = 'DELETE' OR pg_trigger_depth() < 2 THEN
        RAISE EXCEPTION 'A fleet stock balance is derived from fleet_stock_movement and cannot be written directly'
            USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER fleet_stock_balance_derived_only
    BEFORE INSERT OR UPDATE
    ON fleet_stock_balance
    FOR EACH ROW
EXECUTE FUNCTION fleet_stock_balance_refuse_direct_write();

CREATE TRIGGER fleet_stock_balance_derived_only_delete
    BEFORE DELETE
    ON fleet_stock_balance
    FOR EACH ROW
    WHEN (NOT demo_reset_active(OLD.tenant_id))
EXECUTE FUNCTION fleet_stock_balance_refuse_direct_write();

-- ---------------------------------------------------------------------------
-- Permission vocabulary
-- ---------------------------------------------------------------------------

INSERT INTO permission (id, code, resource, action)
VALUES (gen_random_uuid(), 'FLEET_FUEL_RATE_MANAGE', 'FLEET_FUEL_RATE', 'UPDATE');

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

DO
$$
    DECLARE
        t TEXT;
    BEGIN
        FOREACH t IN ARRAY ARRAY ['fleet_material_group', 'fleet_asset_model', 'fleet_fuel_rate',
            'fleet_stock_movement', 'fleet_stock_balance', 'fleet_stock_layer']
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

-- V67's definition with the fuel-rate permission added for Finance; the Administrator has everything.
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
        'ORDER_READ', 'PARTNER_READ', 'FLEET_ASSET_READ', 'FLEET_FUEL_RATE_MANAGE'
        ], NULL);
    PERFORM seed_standard_role(p_tenant, 'VIEWER', 'Viewer', ARRAY []::TEXT[], '%\_READ');
END
$$;

-- The tenants that exist today: the Administrator and Finance roles gain the fuel-rate permission.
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
                  JOIN permission p ON p.code = 'FLEET_FUEL_RATE_MANAGE'
                 WHERE r.tenant_id = t AND r.code IN ('ADMIN', 'FINANCE')
                ON CONFLICT DO NOTHING;
            END LOOP;
        PERFORM set_config('app.tenant_id', '', true);
    END
$$;

-- Fleet stock is moved only inside the caller's own organisational unit or beneath it: the branch it
-- is taken from or put into, and the unit of the vehicle or driver it is issued to. The same subtree
-- rule as the asset policy (V67), under its own action so the two can be set apart.
CREATE OR REPLACE FUNCTION seed_fleet_stock_access_policies(p_tenant UUID) RETURNS void
    LANGUAGE sql
    AS $$
    INSERT INTO access_policy (id, tenant_id, code, action, effect, description, condition, version)
    VALUES (gen_random_uuid(), p_tenant, 'fleet-stock-write-org-subtree', 'FLEET_STOCK_MOVE', 'DENY',
            'Fleet stock may be received, issued, returned, transferred, adjusted or written off only at a branch in the caller''s own organisational unit or one beneath it, and only to a holder in such a unit.',
            '{"allOf": [{"attr": "resource.orgPath", "op": "present"},
                        {"attr": "subject.orgPath", "op": "present"},
                        {"not": {"attr": "resource.orgPath", "op": "startsWith", "ref": "subject.orgPath"}}]}'::jsonb,
            0)
    ON CONFLICT (tenant_id, code) DO NOTHING
$$;

CREATE OR REPLACE FUNCTION seed_fleet_stock_access_policies_for_new_tenant() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    PERFORM seed_fleet_stock_access_policies(NEW.id);
    RETURN NEW;
END
$$;

CREATE TRIGGER tenant_fleet_stock_access_policies
    AFTER INSERT ON tenant
    FOR EACH ROW
EXECUTE FUNCTION seed_fleet_stock_access_policies_for_new_tenant();

DO
$$
    DECLARE
        t UUID;
    BEGIN
        FOR t IN SELECT id FROM tenant
            LOOP
                PERFORM set_config('app.tenant_id', t::text, true);
                PERFORM seed_fleet_stock_access_policies(t);
            END LOOP;
        PERFORM set_config('app.tenant_id', '', true);
    END
$$;
