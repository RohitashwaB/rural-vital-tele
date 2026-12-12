# Plan: Fix `/admin/audit` "Immutable Clinical Audit Ledger" Empty State

**Plan file:** `.kilo/plans/1796715897421-admin-audit-ledger-fix.md`
**Branch:** `main` (up to date with `origin/main`)
**Working tree:** 1 unstaged modification — `Backend/src/app/module/sync/sync.validation.ts` (already contains `listAuditLogsValidation` + `ListAuditLogsQueryInput`, but no route/controller/service consumes them — a half-done change)

---

## Root Cause

`GET /api/v1/audit/logs` **does not exist on the backend.** `sync.route.ts` registers only 3 routes (`POST /encounters`, `POST /sync/push`, `GET /sync/pull`). No `auditRouter` is mounted in `app.ts`. The frontend `syncApi.getAuditLogs` calls `GET /audit/logs` (resolved to `http://localhost:4000/api/v1/audit/logs` via `API_BASE`), which returns **404**. The `apiClient` throws on non-ok responses, so `useAuditLogsQuery` yields `undefined`, `auditData?.data || []` evaluates to `[]`, and the page renders `"No audit logs found matching your criteria."`

The database table `sync_audit.clinical_audit_logs` exists (migration `20261201000000_init`) and the smoke seed (`seedAuditLogs`) inserts 6 rows. Prior debug-agent work confirmed 72 rows are present locally.

## Secondary (likely) Bug

`ClinicalAuditLog.audit_id` is `BigInt @id @default(autoincrement())`. Prisma returns PostgreSQL `bigint` as a JavaScript `BigInt`. `sendResponse` → `res.json()` → `JSON.stringify` throws on `BigInt`, which would produce a **500** even after the route is added. The frontend `AuditLog.auditId` is typed `string`, so the backend must convert `audit_id` → `String(audit_id)` in the response.

## Frontend Status (No Changes Strictly Required)

- `useAuditLogsQuery()` is called with **no params** → no `role` query string is sent (no literal `"ALL"` bug).
- `apiClient` unwraps the `{ success, data }` envelope → returns `envelope.data` typed as `PaginatedResponse<AuditLog>` = `{ data: AuditLog[], meta }`.
- Page does `logs = auditData?.data || []` → `AuditLog[]` ✓; then client-side role filtering ✓.
- `AuditLog` type fields match DB columns in camelCase (`auditId`, `actorUserId`, `actorRole`, `actionType`, `targetSchema`, `targetTable`, `targetRecordId`, `metadataJsonb`, `occurredAt`); Prisma returns camelCase (`occurred_at` → `occurredAt`) ✓.
- Optional enhancement (not required to fix the empty state): pass `role` to the backend when `roleFilter !== 'ALL'` for server-side filtering instead of client-side.

---

## Implementation Tasks

### 1. Backend — Add `listAuditLogs` service (`sync/service.ts`)
Add an exported async function `listAuditLogs(query, actor)`:
- Build Prisma `where`:
  - `actor_role` → `where.actor_role = query.actor_role` (only when present)
  - `action_type` → `where.action_type = query.action_type` (only when present)
  - `target_table` → `where.target_table = query.target_table` (only when present)
- `orderBy: { occurred_at: 'desc' }`
- Pagination: `skip = (page - 1) * limit`, `take = limit`
- Run `prisma.clinicalAuditLog.findMany` + `prisma.clinicalAuditLog.count({ where })` in `$transaction`
- Map each row: convert `audit_id` (BigInt) → `String(row.audit_id)`, keep all other fields camelCase
- Return `{ logs: [...], meta: { total, page, limit } }`

### 2. Backend — Add `listAuditLogs` controller (`sync/controller.ts`)
- `catchAsync` wrapper
- `requireUser(req)` for the actor (enforce `ADMIN` role via route guard, not in controller)
- Read validated query from `req.query` (Zod already parsed by `validateRequest`)
- Call `syncService.listAuditLogs(query, actor)`
- `sendResponse(res, { statusCode: 200, message: 'Audit logs retrieved', data: result })` where `result` = `{ logs, meta }` → this becomes the `PaginatedResponse<AuditLog>` the frontend expects

### 3. Backend — Register route (`sync/route.ts`)
Add:
```ts
router.get(
  '/audit/logs',
  checkAuth('ADMIN'),
  validateRequest(listAuditLogsValidation),
  syncController.listAuditLogs,
);
```
- Import `listAuditLogsValidation` from `./sync.validation`
- Import `listAuditLogs` from `./sync.controller`
- `syncRouter` is already mounted under `/api/v1` in `app.ts` (line 92) → no `app.ts` change needed

### 4. Backend — Confirm BigInt safety
Ensure the service maps `audit_id` to `String(...)` before the response reaches `res.json()`. Add a comment noting why (PostgreSQL `bigint` → JS `BigInt` is not JSON-serializable).

### 5. Frontend — Optional server-side role filter (`admin/audit/page.tsx`)
Pass `role` to `useAuditLogsQuery` when `roleFilter !== 'ALL'`:
```ts
const { data: auditData } = useAuditLogsQuery({
  role: roleFilter === 'ALL' ? undefined : roleFilter,
});
```
This removes the need for client-side filtering (or keeps it as a safety net). No type changes needed.

### 6. Verification
- Backend: `npx tsc --noEmit -p tsconfig.json` → 0 errors
- Frontend: `npx tsc --noEmit` → 0 errors; `npm run build` → 0 errors
- Live: `curl -s -H "Authorization: Bearer <admin JWT>" http://localhost:4000/api/v1/audit/logs` → HTTP 200, `data.data` contains ≥1 audit log rows with correct field names (`auditId`, `actorRole`, `actionType`, `occurredAt`, …)
- Live: confirm page renders rows instead of "No audit logs found matching your criteria."

---

## Rollback / Risk

- The validation schema `listAuditLogsValidation` already exists in `sync.validation.ts` (unstaged). Adding route/controller/service consumes it — no conflict.
- Route is `checkAuth('ADMIN')`-guarded; non-admin callers get 403, matching the "immutable ledger" intent.
- If BigInt serialization is not actually thrown by this Prisma/Postgres combination, the `String()` conversion is harmless (frontend expects `string`).

---

## Deliverable for Implementation Agent

Apply the four backend changes (service, controller, route registration, BigInt mapping), optionally the frontend role-param pass-through, then run typecheck + build + live curl verification. Commit to `main` and push to `origin/main`.
