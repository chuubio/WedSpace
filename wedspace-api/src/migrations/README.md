# WedSpace Database Migrations

This directory contains the ordered MySQL schema migrations for `wedspace-api` and the migration runner (`run-migration.js`).

## How Migrations Work

- **Runner:** `run-migration.js` (invoked via `npm run migrate` / `npm run migrate:undo` from `wedspace-api/`).
- **Discovery:** Migrations are registered **explicitly** in the `migrations` array inside `run-migration.js` (no automatic folder scanning). Keep all migration files flat in this directory.
- **History table:** Applied migrations are recorded in `sequelize_meta` (`name`, `executed_at`), where `name` is the filename without `.js`.
- **Base schema note:** Migrations `001`–`015` assume the core base tables (`users`, `venue_projects`, `venue_designs`, `decorations`, `design_items`, `subscriptions`, `recommendation_usages`) already exist. On a brand-new empty database, initialize the base schema before running `npm run migrate`.
- **Rollback warning:** `npm run migrate:undo` (`run-migration.js --down`) rolls back **all** applied migrations in reverse order, not just the latest one. Never run `--down` against a shared or production database without a verified backup.

## Migration Inventory

Status verified against `sequelize_meta` on the local `wedspace` database (read-only check):

| No. | Filename | Purpose | Status (`sequelize_meta`) |
|---|---|---|---|
| 001 | `001_add_owner_and_visibility_to_decorations.js` | Add `created_by_user_id`, `visibility`, indexes, and public backfill on `decorations` | Applied (`2026-11-19`) |
| 002 | `002_add_harga_satuan_snapshot_to_design_items.js` | Add `harga_satuan_snapshot` on `design_items` and backfill from `decorations.harga` | Applied (`2026-11-22`) |
| 003 | `003_create_model_3d_library_and_update_decorations.js` | Create `model_3d_library` (with initial seed) and add `model_3d_source`, `library_model_id` on `decorations` | Applied (`2026-11-22`) |
| 004 | `004_add_workspace_structures_and_notes.js` | Create `design_structures` and `design_notes`; seed 6 platform default decorations | Applied (`2026-11-26`) |
| 005 | `005_add_workspace_3d_scene_elements.js` | Create `design_3d_elements`; add `scene_3d_settings` (`venue_designs`) and `transform_3d` (`design_items`) | Applied (`2026-11-26`) |
| 006 | `006_add_real_auth_google_verification_mfa.js` | Make `users.password` nullable; add Google OAuth, MFA, `is_active`, `token_version` columns; create `email_verification_tokens` | Applied (`2026-12-01`) |
| 007 | `007_create_password_reset_tokens.js` | Create `password_reset_tokens` table with indexes for SHA-256 reset tokens | Applied (`2026-12-02`) |
| 008 | `008_add_mfa_last_used_step_to_users.js` | Add `mfa_last_used_step` on `users` to prevent TOTP replay attacks | Applied (`2026-12-03`) |
| 009 | `009_add_billing_cycle_and_subscription_indexes.js` | Add `billing_cycle` and unique `user_id` index on `subscriptions`; add quota indexes on `recommendation_usages` | Applied (`2026-12-03`) |
| 010 | `010_create_subscription_orders.js` | Create `subscription_orders` table and indexes for Premium orders and invoice snapshots | Applied (`2026-12-03`) |
| 011 | `011_create_payment_transactions.js` | Create `payment_transactions` table and indexes for Midtrans payment attempts | Applied (`2026-12-03`) |
| 012 | `012_add_core_api_payment_instructions.js` | Add Midtrans Core API instruction columns (QRIS, VA, payment code/URL, expiry) on `payment_transactions` | Applied (`2026-12-03`) |
| 013 | `013_add_stage14_activation_and_reconciliation.js` | Add entitlement activation/reversal columns on `subscription_orders` and settlement/notification timestamps on `payment_transactions` | Applied (`2026-12-04`) |
| 014 | `014_create_ai_asset_generation_jobs.js` | Create `ai_asset_generation_jobs` table and indexes for background 3D asset generation | Applied (`2026-12-09`) |
| 015 | `015_add_admin_decoration_authorship_and_subscription_audit.js` | Add `created_by_admin_id` (`decorations`), `source` (`subscriptions`), and create `subscription_audit_logs` | Applied (`2026-12-09`) |

## Rules for Applied Migrations

**Do not edit, rename, reorder, merge, or delete any migration that has already been applied (`001`–`015`).**

- `sequelize_meta` stores exact migration names; renaming or deleting an applied file breaks history tracking and causes drift between environments.
- To fix or extend a schema change from an earlier migration, always add a **new** forward migration.

## Naming Convention for Future Migrations

Use a flat, lowercase `snake_case` English filename with a zero-padded 3-digit sequence number:

```text
NNN_<verb>_<subject>.js
```

- **Examples:** `016_add_archived_at_to_decorations.js`, `017_create_webhook_event_logs.js`
- Prefer clear verbs (`create_`, `add_`, `alter_`, `drop_`, `backfill_`) and actual table/domain names.
- Avoid internal milestone labels (e.g., `stage14`) or mixed languages in filenames.

## Creating a New Migration

1. Create `016_<verb>_<subject>.js` directly inside `wedspace-api/src/migrations/`.
2. Export `{ async up(queryInterface, Sequelize), async down(queryInterface, Sequelize) }`.
3. Make `up` and `down` idempotent using `queryInterface.describeTable`, `queryInterface.showAllTables`, and `queryInterface.showIndex` before mutating schema.
4. For MySQL columns with foreign keys, drop the foreign key constraint in `down()` before removing its index or column.
5. Register the new module at the end of the `migrations` array in `run-migration.js` (using the filename without `.js` as `name`).
6. Test both `up` and `down` against a dedicated test/disposable database before applying to staging or production.
7. Commit both the new migration file and the updated `run-migration.js` together.
