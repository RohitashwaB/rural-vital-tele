# RVT SystemSmoke Route & Contract Map

## Backend Express Routes

| Module | Method | Path | Declaration |
|---|---|---|---|
| auth | POST | /auth/login | `router.post('/auth/login', validateRequest(loginValidation), authController.login)` |
| auth | POST | /auth/refresh | `router.post('/auth/refresh', validateRequest(refreshValidation), authController.refresh)` |
| auth | POST | /auth/logout | `router.post('/auth/logout', validateRequest(logoutValidation), authController.logout)` |
| device | GET | /devices | `router.get('/devices', checkAuth('ADMIN'), validateRequest(listDevicesValidation), deviceC` |
| device | POST | /verify | `router.post(
  '/verify',` |
| device | POST | /devices | `router.post(
  '/devices',` |
| device | POST | /devices/:id/revoke | `router.post(
  '/devices/:id/revoke',` |
| patient | POST | /patients | `router.post(
  '/patients',` |
| patient | GET | /patients | `router.get(
  '/patients',` |
| patient | GET | /patients/:id | `router.get(
  '/patients/:id',` |
| patient | PATCH | /patients/:id/sms-prefs | `router.patch(
  '/patients/:id/sms-prefs',` |
| prescription | GET | /formulary | `router.get(
  '/formulary',` |
| prescription | POST | /prescriptions | `router.post(
  '/prescriptions',` |
| prescription | GET | /prescriptions | `router.get(
  '/prescriptions',` |
| prescription | GET | /prescriptions/:id | `router.get(
  '/prescriptions/:id',` |
| referral | POST | /referrals | `router.post(
  '/referrals',` |
| referral | GET | /referrals | `router.get(
  '/referrals',` |
| referral | GET | /referrals/:id | `router.get(
  '/referrals/:id',` |
| referral | PATCH | /referrals/:id | `router.patch(
  '/referrals/:id',` |
| ruleset | GET | /triage/ruleset | `router.get('/triage/ruleset', checkAuth(), rulesetController.getActiveRuleset)` |
| ruleset | GET | /triage/rulesets | `router.get('/triage/rulesets', checkAuth('ADMIN'), rulesetController.listRulesets)` |
| ruleset | POST | /triage/ruleset | `router.post(
  '/triage/ruleset',` |
| sms | POST | /sms/dispatch | `router.post(
  '/sms/dispatch',` |
| sms | GET | /sms/logs | `router.get(
  '/sms/logs',` |
| sms | GET | /sms/templates | `router.get('/sms/templates', checkAuth('ADMIN', 'DOCTOR'), smsController.listTemplates)` |
| sms | POST | /sms/gateway-callback | `router.post(
  '/sms/gateway-callback',` |
| sync | POST | /encounters | `router.post(
  '/encounters',` |
| sync | POST | /sync/push | `router.post(
  '/sync/push',` |
| sync | GET | /sync/pull | `router.get(
  '/sync/pull',` |
| sync | GET | /audit/logs | `router.get(
  '/audit/logs',` |
| user | GET | /users/me | `router.get('/users/me', checkAuth(), userController.me)` |
| user | POST | /users | `router.post(
  '/users',` |
| user | GET | /users | `router.get(
  '/users',` |
| user | PATCH | /users/:id/status | `router.patch(
  '/users/:id/status',` |
| user | GET | /facilities | `router.get('/facilities', checkAuth(), userController.listFacilities)` |

## App-level Routes (`app.ts`)

- `GET /.well-known/jwks.json`
- `GET /api/v1/healthz`
- `USE /api/v1`
- `GET /`

## MobileApp Retrofit Endpoints

- `POST auth/login` (RuralVitalsApi.kt)
- `POST auth/refresh` (RuralVitalsApi.kt)
- `POST auth/logout` (RuralVitalsApi.kt)
- `POST devices` (RuralVitalsApi.kt)
- `GET .well-known/jwks.json` (RuralVitalsApi.kt)
- `GET triage/ruleset` (RuralVitalsApi.kt)
- `POST patients` (RuralVitalsApi.kt)
- `GET patients` (RuralVitalsApi.kt)
- `POST sync/push` (RuralVitalsApi.kt)
- `GET sync/pull` (RuralVitalsApi.kt)
- `POST referrals` (RuralVitalsApi.kt)
- `GET referrals` (RuralVitalsApi.kt)
- `GET healthz` (RuralVitalsApi.kt)
