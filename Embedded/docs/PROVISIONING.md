# PROVISIONING.md — device identity, enrollment, and NVS provisioning (F1)

How the backend matches an encounter to an enrolled device, and exactly
what must be written to device NVS so signed encounters are accepted.
Sources: `Backend/src/app/module/sync/sync.service.ts`,
`Backend/src/app/module/device/device.service.ts`,
`Backend/src/app/module/device/device.validation.ts`.

## 1. How the backend matches `device_id` (normative)

`POST /api/v1/sync/push` (`sync.service.ts`):

1. `normalizeSyncItem` (sync.service.ts:497-498): envelope `device_id` =
   body `device_id` if present, else the CBOR `device_id`.
2. `verifyAndPersist` (sync.service.ts:211):
   `edgeDevice.findUnique({ where: { device_id: item.device_id } })`.
   No row → `INVALID_PAYLOAD` ("Unknown edge device"). Status
   `REVOKED`/`SUSPENDED` → `REVOKED_DEVICE` (sync.service.ts:216-221).
3. Signature is verified against the **enrolled** key only:
   `verifyEcdsaP256Signature({ publicKeyPem: device.public_key_pem, ... })`
   (sync.service.ts:245-249). The PEM stored at enrollment must be this
   device's real public key.
4. `ensureConsistency` (sync.service.ts:118-126): CBOR `device_id` must
   equal the envelope `device_id`; CBOR `facility_id` must equal the
   device's `assigned_facility_id`; if the device has an
   `assigned_chw_id`, CBOR `chw_user_id` must equal it.
5. Submitter checks (sync.service.ts:275-282, non-ADMIN): the pushing
   user's `facilityId` must equal CBOR `facility_id` and the pushing
   user's `userId` must equal CBOR `chw_user_id`.
6. CBOR `ruleset_id` must be the currently active ruleset
   (sync.service.ts:294-300), and CBOR `patient_id` must exist
   (sync.service.ts:302-305).

Enrollment (`device.service.ts:62`) **assigns `device_id` on the
server**: `crypto.randomUUID()`. The client cannot choose it. The
client supplies (device.validation.ts:4-15): `hardware_serial`
(4–96 chars), `assigned_facility_id` (UUID of an active facility),
`assigned_chw_id` (optional; must be a CAREGIVER/DOCTOR at that same
facility, device.service.ts:51-60), `public_key_pem` (50–4000 chars),
`firmware_version` (1–48 chars). The response `DeviceView.deviceId` is
the value that must be provisioned onto the device.

Consequence: `device_id` in every signed CBOR payload is the
server-assigned UUID below, never a locally invented one. Encounters
signed before provisioning (all-zero `device_id`) are rejected as
"Unknown edge device".

## 2. NVS keys (complete list)

| Namespace | Key | Type | Value | Written by |
|---|---|---|---|---|
| `rvt_keys` | `priv_key` | blob, 32 B | P-256 private scalar | Firmware, once at first boot (`ecdsa_signer.c`); never by hand |
| `rvt_prov` | `device_id` | blob, 16 B | Enrolled `device_id` (UUID bytes, dashes removed) | CLI `provision` |
| `rvt_prov` | `hw_serial` | string | Same `hardware_serial` used at enrollment | CLI `provision` |
| `rvt_prov` | `patient_id` | blob, 16 B | Patient UUID | CLI `ctx` (F2: phone) |
| `rvt_prov` | `chw_user_id` | blob, 16 B | CHW UUID | CLI `ctx` (F2: phone) |
| `rvt_prov` | `facility_id` | blob, 16 B | Facility UUID | CLI `ctx` (F2: phone) |
| `rvt_prov` | `ruleset_id` | blob, 16 B | Active ruleset UUID | CLI `ctx` (F2: phone) |

At boot, `app_main.c` (`rvt_prov_load`) reads `rvt_prov/*` into RAM;
`rvt_fill_ids` copies them into each encounter and generates a fresh
UUIDv4 `encounter_id` per encounter. The CLI commands below persist to
the same NVS keys, so values survive reboot. Inspect with bare
`provision` / `ctx` (no arguments prints current values).

## 3. Provisioning procedure

1. **First boot generates the key.** Flash, boot once. The firmware
   generates a random P-256 scalar (`esp_fill_random`, validated by PSA
   import, retried if rejected), stores it once in `rvt_keys/priv_key`,
   and reuses it on every boot. Run `pubkey` on the CLI and save the
   PEM — this is the key to enroll. It never changes unless NVS is wiped.
2. **Enroll (ADMIN).** Either directly:

   ```http
   POST /api/v1/devices        Authorization: Bearer <admin token>
   {
     "hardware_serial": "RVT-<serial, 4-96 chars, unique per device>",
     "assigned_facility_id": "<facility UUID>",
     "assigned_chw_id": "<CHW UUID at that facility>",
     "public_key_pem": "<output of the pubkey CLI command>",
     "firmware_version": "F1-0.0.1"
   }
   ```

   …or with the tool (enrolls, prints the assigned `device_id`, exits):

   ```bash
   python3 tools/verify_dump.py <any-dump.txt> --pem pubkey.pem \
       --enroll-only --hardware-serial RVT-<serial>
   ```

   Record `deviceId` from the response (409 on duplicate serial →
   look the device up by `hardwareSerial` in `GET /api/v1/devices`).
3. **Provision the device.** On the device CLI:

   ```
   provision <deviceId-from-step-2> <hardware_serial-from-step-2>
   ```

   This writes `rvt_prov/device_id` + `rvt_prov/hw_serial`. From now on
   every CBOR payload carries the enrolled `device_id`.
4. **Set the encounter context.** On the device CLI (F2: the phone
   writes the same NVS keys):

   ```
   ctx <patient_uuid> <chw_uuid> <facility_uuid> <ruleset_uuid>
   ```

   Constraints from §1: `chw_uuid` must equal the device's
   `assigned_chw_id` (if enrollment set one) **and** the `userId` of
   the CHW account that will submit the encounter; `facility_uuid`
   must equal the device's `assigned_facility_id` and that account's
   facility; `ruleset_uuid` must be the active ruleset; the patient
   must exist in the backend.
5. **Measure, then verify.** Generate an encounter (sensor loop, or
   `manual <sbp> <dbp> <hr> <spo2> <temp_x10> <rr> <acvpu> <o2> <glucose>`),
   then on the CLI: `dump` (prints `encounter_id=`, `cbor=`, `sig=`,
   one line each) and `pubkey`. On the host:

   ```bash
   python3 tools/verify_dump.py dump.txt --pem pubkey.pem
   # signature: VALID  + decoded CBOR JSON
   ```

6. **Push (normally the F2 phone).** With the same serial, enrollment
   is idempotent (409 → lookup by serial), and the signed bytes are
   posted unchanged:

   ```bash
   python3 tools/verify_dump.py dump.txt --pem pubkey.pem --push \
       --hardware-serial RVT-<serial>
   ```

   If the enrolled `device_id` differs from the CBOR `device_id` (step
   3 skipped or stale), the tool refuses to push and prints the
   `provision` command to run. `--force-push` overrides.

## 4. Re-provisioning / key change

Wiping NVS generates a **new** private scalar at next boot → new
public key → the old enrollment no longer matches. Re-enroll (step 2,
new `device_id`), re-run `provision` (step 3), and revoke the old
device (`POST /api/v1/devices/:id/revoke`) if it was compromised.
Never copy `priv_key` between devices: two devices sharing a key make
the enrolled PEM ambiguous and break revocation.

## 5. Known pre-existing gap (not F1)

Device CBOR encodes UUID fields as 16-byte bstr (`cbor_encoder.c`,
`cbor_put_uuid`), while the backend `encounterPayloadSchema`
(`sync.validation.ts:91-97`) expects UUID **strings** (`z.string().uuid()`),
and `cborg` decodes bstr to `Uint8Array`. A `--push` of a real device
dump therefore posts the signed bytes unchanged but is expected to be
rejected `INVALID_PAYLOAD` at schema validation until the encoder
emits text UUIDs. Signature verification (backend step 3 and
`verify_dump.py`) is unaffected. The tool must **not** re-encode the
CBOR to work around this: changing any byte invalidates the signature.
