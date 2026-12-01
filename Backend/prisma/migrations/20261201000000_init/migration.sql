-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "auth_sec";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "clinical_core";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "rx_ops";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "sync_audit";

-- CreateEnum
CREATE TYPE "auth_sec"."FacilityTier" AS ENUM ('VILLAGE_CC', 'UNION_SUBCENTRE', 'UPAZILA_UHC', 'DISTRICT_HOSPITAL');

-- CreateEnum
CREATE TYPE "auth_sec"."Role" AS ENUM ('ADMIN', 'DOCTOR', 'CAREGIVER', 'PATIENT');

-- CreateEnum
CREATE TYPE "auth_sec"."DeviceStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'REVOKED');

-- CreateEnum
CREATE TYPE "auth_sec"."SmsLanguage" AS ENUM ('BN', 'EN');

-- CreateEnum
CREATE TYPE "auth_sec"."SmsEncoding" AS ENUM ('UCS2_BN', 'GSM7_EN');

-- CreateEnum
CREATE TYPE "clinical_core"."Sex" AS ENUM ('MALE', 'FEMALE', 'OTHER', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "clinical_core"."BloodGroup" AS ENUM ('A_POS', 'A_NEG', 'B_POS', 'B_NEG', 'AB_POS', 'AB_NEG', 'O_POS', 'O_NEG', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "clinical_core"."PhoneOwnership" AS ENUM ('PERSONAL', 'SHARED_HOUSEHOLD', 'NONE');

-- CreateEnum
CREATE TYPE "clinical_core"."CardStatus" AS ENUM ('ACTIVE', 'LOST', 'REVOKED', 'REPLACED');

-- CreateEnum
CREATE TYPE "clinical_core"."TriageTier" AS ENUM ('GREEN', 'YELLOW', 'RED');

-- CreateEnum
CREATE TYPE "clinical_core"."BpSource" AS ENUM ('BLE_GATT_0x1810', 'MANUAL_CUFF_ENTRY');

-- CreateEnum
CREATE TYPE "clinical_core"."ConsciousnessAcvpu" AS ENUM ('ALERT', 'CONFUSION', 'VOICE', 'PAIN', 'UNRESPONSIVE');

-- CreateEnum
CREATE TYPE "clinical_core"."ReferralStatus" AS ENUM ('OPEN', 'IN_CONSULTATION', 'COMPLETED', 'REASSIGNED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "sync_audit"."RejectionReason" AS ENUM ('INVALID_ECDSA_SIG', 'REVOKED_DEVICE', 'STALE_RULESET', 'CLOCK_SKEW', 'SCORE_MISMATCH', 'INVALID_PAYLOAD');

-- CreateEnum
CREATE TYPE "sync_audit"."SmsDeliveryStatus" AS ENUM ('QUEUED', 'SENT_TO_GATEWAY', 'DELIVERED', 'FAILED', 'BLOCKED_NO_CONSENT');

-- CreateTable
CREATE TABLE "auth_sec"."facilities" (
    "facility_id" UUID NOT NULL,
    "facility_code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "tier_level" "auth_sec"."FacilityTier" NOT NULL,
    "upazila" VARCHAR(96) NOT NULL,
    "district" VARCHAR(96) NOT NULL,
    "division" VARCHAR(96) NOT NULL,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sync_seq" BIGSERIAL NOT NULL,

    CONSTRAINT "facilities_pkey" PRIMARY KEY ("facility_id")
);

-- CreateTable
CREATE TABLE "auth_sec"."users" (
    "user_id" UUID NOT NULL,
    "username" VARCHAR(64) NOT NULL,
    "email" VARCHAR(160),
    "phone_e164" VARCHAR(20) NOT NULL,
    "password_hash" VARCHAR(255) NOT NULL,
    "role" "auth_sec"."Role" NOT NULL,
    "facility_id" UUID,
    "bmdc_reg_no" VARCHAR(64),
    "full_name" VARCHAR(160) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_login_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "sync_seq" BIGSERIAL NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "auth_sec"."refresh_tokens" (
    "token_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" VARCHAR(128) NOT NULL,
    "device_fingerprint" VARCHAR(160),
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("token_id")
);

-- CreateTable
CREATE TABLE "auth_sec"."edge_devices" (
    "device_id" UUID NOT NULL,
    "hardware_serial" VARCHAR(96) NOT NULL,
    "assigned_facility_id" UUID NOT NULL,
    "assigned_chw_id" UUID,
    "public_key_pem" TEXT NOT NULL,
    "public_key_jwk" JSONB NOT NULL,
    "firmware_version" VARCHAR(48) NOT NULL,
    "status" "auth_sec"."DeviceStatus" NOT NULL DEFAULT 'ACTIVE',
    "enrolled_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(6),
    "revocation_reason" TEXT,
    "sync_seq" BIGSERIAL NOT NULL,

    CONSTRAINT "edge_devices_pkey" PRIMARY KEY ("device_id")
);

-- CreateTable
CREATE TABLE "auth_sec"."triage_rulesets" (
    "ruleset_id" UUID NOT NULL,
    "version_tag" VARCHAR(64) NOT NULL,
    "thresholds_jsonb" JSONB NOT NULL,
    "sha256_digest" VARCHAR(64) NOT NULL,
    "admin_signature_b64" TEXT NOT NULL,
    "signed_by_user_id" UUID NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "published_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sync_seq" BIGSERIAL NOT NULL,

    CONSTRAINT "triage_rulesets_pkey" PRIMARY KEY ("ruleset_id")
);

-- CreateTable
CREATE TABLE "auth_sec"."sms_templates" (
    "template_id" UUID NOT NULL,
    "template_code" VARCHAR(48) NOT NULL,
    "language" "auth_sec"."SmsLanguage" NOT NULL,
    "body_template" TEXT NOT NULL,
    "encoding_type" "auth_sec"."SmsEncoding" NOT NULL,
    "char_count" INTEGER NOT NULL,
    "segment_count" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "approved_by_user_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sms_templates_pkey" PRIMARY KEY ("template_id")
);

-- CreateTable
CREATE TABLE "clinical_core"."patients" (
    "patient_id" UUID NOT NULL,
    "nid_or_brn_hash" VARCHAR(64),
    "full_name" VARCHAR(160) NOT NULL,
    "date_of_birth" DATE NOT NULL,
    "sex" "clinical_core"."Sex" NOT NULL,
    "blood_group" "clinical_core"."BloodGroup" NOT NULL DEFAULT 'UNKNOWN',
    "phone_e164" VARCHAR(20) NOT NULL,
    "village_name" VARCHAR(120) NOT NULL,
    "upazila" VARCHAR(96) NOT NULL,
    "emergency_contact_phone" VARCHAR(20),
    "sms_consent" BOOLEAN NOT NULL DEFAULT false,
    "phone_ownership" "clinical_core"."PhoneOwnership" NOT NULL DEFAULT 'PERSONAL',
    "sms_language" "auth_sec"."SmsLanguage" NOT NULL DEFAULT 'BN',
    "sms_pin_hash" VARCHAR(255),
    "user_id" UUID,
    "registered_by_user_id" UUID NOT NULL,
    "registered_facility_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "sync_seq" BIGSERIAL NOT NULL,

    CONSTRAINT "patients_pkey" PRIMARY KEY ("patient_id")
);

-- CreateTable
CREATE TABLE "clinical_core"."patient_cards" (
    "card_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "nfc_uid_hex" VARCHAR(32) NOT NULL,
    "qr_serial_code" VARCHAR(64) NOT NULL,
    "card_status" "clinical_core"."CardStatus" NOT NULL DEFAULT 'ACTIVE',
    "issued_by_user_id" UUID NOT NULL,
    "issued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(6),
    "sync_seq" BIGSERIAL NOT NULL,

    CONSTRAINT "patient_cards_pkey" PRIMARY KEY ("card_id")
);

-- CreateTable
CREATE TABLE "clinical_core"."encounters" (
    "encounter_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "card_id" UUID,
    "device_id" UUID NOT NULL,
    "chw_user_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "ruleset_id" UUID NOT NULL,
    "recorded_at_rtc" TIMESTAMPTZ(6) NOT NULL,
    "received_at_server" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "news2_total_score" INTEGER NOT NULL,
    "triage_tier" "clinical_core"."TriageTier" NOT NULL,
    "triggered_params" JSONB NOT NULL,
    "cbor_payload_b64" TEXT NOT NULL,
    "payload_sha256_hex" VARCHAR(64) NOT NULL,
    "ecdsa_sig_raw_hex" VARCHAR(128) NOT NULL,
    "signature_verified" BOOLEAN NOT NULL,
    "sync_seq" BIGSERIAL NOT NULL,

    CONSTRAINT "encounters_pkey" PRIMARY KEY ("encounter_id")
);

-- CreateTable
CREATE TABLE "clinical_core"."encounter_vitals" (
    "vital_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "spo2_pct" DECIMAL(5,2) NOT NULL,
    "heart_rate_bpm" INTEGER NOT NULL,
    "body_temp_c" DECIMAL(4,1) NOT NULL,
    "systolic_bp_mmhg" INTEGER NOT NULL,
    "diastolic_bp_mmhg" INTEGER NOT NULL,
    "bp_source" "clinical_core"."BpSource" NOT NULL,
    "signal_quality_idx" INTEGER NOT NULL,
    "measured_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "encounter_vitals_pkey" PRIMARY KEY ("vital_id")
);

-- CreateTable
CREATE TABLE "clinical_core"."encounter_news2_inputs" (
    "news2_input_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "respiratory_rate_bpm" INTEGER NOT NULL,
    "supplemental_oxygen" BOOLEAN NOT NULL,
    "consciousness_acvpu" "clinical_core"."ConsciousnessAcvpu" NOT NULL,
    "resp_subscore" INTEGER NOT NULL,
    "spo2_subscore" INTEGER NOT NULL,
    "o2_subscore" INTEGER NOT NULL,
    "temp_subscore" INTEGER NOT NULL,
    "sbp_subscore" INTEGER NOT NULL,
    "hr_subscore" INTEGER NOT NULL,
    "acvpu_subscore" INTEGER NOT NULL,

    CONSTRAINT "encounter_news2_inputs_pkey" PRIMARY KEY ("news2_input_id")
);

-- CreateTable
CREATE TABLE "clinical_core"."referrals" (
    "referral_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "from_facility_id" UUID NOT NULL,
    "to_facility_id" UUID NOT NULL,
    "assigned_doctor_id" UUID,
    "initial_tier" "clinical_core"."TriageTier" NOT NULL,
    "effective_tier" "clinical_core"."TriageTier" NOT NULL,
    "override_reason" TEXT,
    "status" "clinical_core"."ReferralStatus" NOT NULL DEFAULT 'OPEN',
    "referred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seen_at" TIMESTAMPTZ(6),
    "resolved_at" TIMESTAMPTZ(6),
    "sync_seq" BIGSERIAL NOT NULL,

    CONSTRAINT "referrals_pkey" PRIMARY KEY ("referral_id")
);

-- CreateTable
CREATE TABLE "rx_ops"."diagnoses" (
    "diagnosis_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "referral_id" UUID,
    "patient_id" UUID NOT NULL,
    "doctor_user_id" UUID NOT NULL,
    "icd10_code" VARCHAR(16) NOT NULL,
    "diagnosis_title" VARCHAR(200) NOT NULL,
    "clinical_notes" TEXT,
    "follow_up_date" DATE,
    "diagnosed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sync_seq" BIGSERIAL NOT NULL,

    CONSTRAINT "diagnoses_pkey" PRIMARY KEY ("diagnosis_id")
);

-- CreateTable
CREATE TABLE "rx_ops"."drug_formulary" (
    "drug_id" UUID NOT NULL,
    "generic_name" VARCHAR(160) NOT NULL,
    "brand_example" VARCHAR(160),
    "dosage_form" VARCHAR(64) NOT NULL,
    "strength_label" VARCHAR(64) NOT NULL,
    "default_sig_code" VARCHAR(32) NOT NULL,
    "is_essential_list" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sync_seq" BIGSERIAL NOT NULL,

    CONSTRAINT "drug_formulary_pkey" PRIMARY KEY ("drug_id")
);

-- CreateTable
CREATE TABLE "rx_ops"."prescriptions" (
    "prescription_id" UUID NOT NULL,
    "diagnosis_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "doctor_user_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "prescription_code" VARCHAR(32) NOT NULL,
    "doctor_notes" TEXT,
    "doctor_sig_hex" VARCHAR(256),
    "issued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "valid_until" DATE NOT NULL,
    "sync_seq" BIGSERIAL NOT NULL,

    CONSTRAINT "prescriptions_pkey" PRIMARY KEY ("prescription_id")
);

-- CreateTable
CREATE TABLE "rx_ops"."prescription_items" (
    "item_id" UUID NOT NULL,
    "prescription_id" UUID NOT NULL,
    "drug_id" UUID NOT NULL,
    "dosage_schedule" VARCHAR(64) NOT NULL,
    "duration_days" INTEGER NOT NULL,
    "route" VARCHAR(32) NOT NULL,
    "meal_instruction" VARCHAR(64) NOT NULL,
    "quantity_dispensed" INTEGER NOT NULL,

    CONSTRAINT "prescription_items_pkey" PRIMARY KEY ("item_id")
);

-- CreateTable
CREATE TABLE "sync_audit"."sync_batches" (
    "batch_id" UUID NOT NULL,
    "client_device_uuid" VARCHAR(96) NOT NULL,
    "user_id" UUID NOT NULL,
    "records_submitted" INTEGER NOT NULL DEFAULT 0,
    "records_accepted" INTEGER NOT NULL DEFAULT 0,
    "records_duplicate" INTEGER NOT NULL DEFAULT 0,
    "records_rejected" INTEGER NOT NULL DEFAULT 0,
    "synced_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_batches_pkey" PRIMARY KEY ("batch_id")
);

-- CreateTable
CREATE TABLE "sync_audit"."gateway_rejections" (
    "rejection_id" UUID NOT NULL,
    "device_id" UUID,
    "encounter_uuid" VARCHAR(64) NOT NULL,
    "rejection_reason" "sync_audit"."RejectionReason" NOT NULL,
    "raw_payload_hash" VARCHAR(64) NOT NULL,
    "client_ip" VARCHAR(64),
    "rejected_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gateway_rejections_pkey" PRIMARY KEY ("rejection_id")
);

-- CreateTable
CREATE TABLE "sync_audit"."clinical_audit_logs" (
    "audit_id" BIGSERIAL NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "actor_role" VARCHAR(16) NOT NULL,
    "action_type" VARCHAR(64) NOT NULL,
    "target_schema" VARCHAR(32) NOT NULL,
    "target_table" VARCHAR(64) NOT NULL,
    "target_record_id" VARCHAR(64) NOT NULL,
    "metadata_jsonb" JSONB,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clinical_audit_logs_pkey" PRIMARY KEY ("audit_id")
);

-- CreateTable
CREATE TABLE "sync_audit"."sms_dispatch_logs" (
    "sms_log_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "encounter_id" UUID,
    "prescription_id" UUID,
    "triggered_by_user_id" UUID NOT NULL,
    "template_code" VARCHAR(48) NOT NULL,
    "recipient_phone_hash" VARCHAR(64) NOT NULL,
    "masked_phone_preview" VARCHAR(20) NOT NULL,
    "opaque_ref_code" VARCHAR(32) NOT NULL,
    "gateway_provider" VARCHAR(48) NOT NULL,
    "gateway_message_id" VARCHAR(128),
    "segment_count" INTEGER NOT NULL DEFAULT 1,
    "delivery_status" "sync_audit"."SmsDeliveryStatus" NOT NULL DEFAULT 'QUEUED',
    "failure_reason" TEXT,
    "queued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "delivered_at" TIMESTAMPTZ(6),

    CONSTRAINT "sms_dispatch_logs_pkey" PRIMARY KEY ("sms_log_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "facilities_facility_code_key" ON "auth_sec"."facilities"("facility_code");

-- CreateIndex
CREATE UNIQUE INDEX "facilities_sync_seq_key" ON "auth_sec"."facilities"("sync_seq");

-- CreateIndex
CREATE INDEX "facilities_tier_level_idx" ON "auth_sec"."facilities"("tier_level");

-- CreateIndex
CREATE INDEX "facilities_upazila_district_idx" ON "auth_sec"."facilities"("upazila", "district");

-- CreateIndex
CREATE UNIQUE INDEX "users_username_key" ON "auth_sec"."users"("username");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "auth_sec"."users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_phone_e164_key" ON "auth_sec"."users"("phone_e164");

-- CreateIndex
CREATE UNIQUE INDEX "users_bmdc_reg_no_key" ON "auth_sec"."users"("bmdc_reg_no");

-- CreateIndex
CREATE UNIQUE INDEX "users_sync_seq_key" ON "auth_sec"."users"("sync_seq");

-- CreateIndex
CREATE INDEX "users_facility_id_idx" ON "auth_sec"."users"("facility_id");

-- CreateIndex
CREATE INDEX "users_role_idx" ON "auth_sec"."users"("role");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "auth_sec"."refresh_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "refresh_tokens_user_id_idx" ON "auth_sec"."refresh_tokens"("user_id");

-- CreateIndex
CREATE INDEX "refresh_tokens_expires_at_idx" ON "auth_sec"."refresh_tokens"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "edge_devices_hardware_serial_key" ON "auth_sec"."edge_devices"("hardware_serial");

-- CreateIndex
CREATE UNIQUE INDEX "edge_devices_sync_seq_key" ON "auth_sec"."edge_devices"("sync_seq");

-- CreateIndex
CREATE INDEX "edge_devices_assigned_facility_id_idx" ON "auth_sec"."edge_devices"("assigned_facility_id");

-- CreateIndex
CREATE INDEX "edge_devices_status_idx" ON "auth_sec"."edge_devices"("status");

-- CreateIndex
CREATE UNIQUE INDEX "triage_rulesets_version_tag_key" ON "auth_sec"."triage_rulesets"("version_tag");

-- CreateIndex
CREATE UNIQUE INDEX "triage_rulesets_sync_seq_key" ON "auth_sec"."triage_rulesets"("sync_seq");

-- CreateIndex
CREATE INDEX "triage_rulesets_is_active_idx" ON "auth_sec"."triage_rulesets"("is_active");

-- CreateIndex
CREATE INDEX "sms_templates_is_active_idx" ON "auth_sec"."sms_templates"("is_active");

-- CreateIndex
CREATE UNIQUE INDEX "sms_templates_template_code_language_key" ON "auth_sec"."sms_templates"("template_code", "language");

-- CreateIndex
CREATE UNIQUE INDEX "patients_nid_or_brn_hash_key" ON "clinical_core"."patients"("nid_or_brn_hash");

-- CreateIndex
CREATE UNIQUE INDEX "patients_user_id_key" ON "clinical_core"."patients"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "patients_sync_seq_key" ON "clinical_core"."patients"("sync_seq");

-- CreateIndex
CREATE INDEX "patients_phone_e164_idx" ON "clinical_core"."patients"("phone_e164");

-- CreateIndex
CREATE INDEX "patients_registered_facility_id_idx" ON "clinical_core"."patients"("registered_facility_id");

-- CreateIndex
CREATE UNIQUE INDEX "patient_cards_nfc_uid_hex_key" ON "clinical_core"."patient_cards"("nfc_uid_hex");

-- CreateIndex
CREATE UNIQUE INDEX "patient_cards_qr_serial_code_key" ON "clinical_core"."patient_cards"("qr_serial_code");

-- CreateIndex
CREATE UNIQUE INDEX "patient_cards_sync_seq_key" ON "clinical_core"."patient_cards"("sync_seq");

-- CreateIndex
CREATE INDEX "patient_cards_patient_id_idx" ON "clinical_core"."patient_cards"("patient_id");

-- CreateIndex
CREATE INDEX "patient_cards_card_status_idx" ON "clinical_core"."patient_cards"("card_status");

-- CreateIndex
CREATE UNIQUE INDEX "encounters_sync_seq_key" ON "clinical_core"."encounters"("sync_seq");

-- CreateIndex
CREATE INDEX "encounters_patient_id_recorded_at_rtc_idx" ON "clinical_core"."encounters"("patient_id", "recorded_at_rtc");

-- CreateIndex
CREATE INDEX "encounters_facility_id_triage_tier_idx" ON "clinical_core"."encounters"("facility_id", "triage_tier");

-- CreateIndex
CREATE INDEX "encounters_received_at_server_idx" ON "clinical_core"."encounters"("received_at_server");

-- CreateIndex
CREATE UNIQUE INDEX "encounter_vitals_encounter_id_key" ON "clinical_core"."encounter_vitals"("encounter_id");

-- CreateIndex
CREATE UNIQUE INDEX "encounter_news2_inputs_encounter_id_key" ON "clinical_core"."encounter_news2_inputs"("encounter_id");

-- CreateIndex
CREATE UNIQUE INDEX "referrals_encounter_id_key" ON "clinical_core"."referrals"("encounter_id");

-- CreateIndex
CREATE UNIQUE INDEX "referrals_sync_seq_key" ON "clinical_core"."referrals"("sync_seq");

-- CreateIndex
CREATE INDEX "referrals_status_effective_tier_idx" ON "clinical_core"."referrals"("status", "effective_tier");

-- CreateIndex
CREATE INDEX "referrals_to_facility_id_status_idx" ON "clinical_core"."referrals"("to_facility_id", "status");

-- CreateIndex
CREATE INDEX "referrals_patient_id_idx" ON "clinical_core"."referrals"("patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "diagnoses_sync_seq_key" ON "rx_ops"."diagnoses"("sync_seq");

-- CreateIndex
CREATE INDEX "diagnoses_encounter_id_idx" ON "rx_ops"."diagnoses"("encounter_id");

-- CreateIndex
CREATE INDEX "diagnoses_patient_id_diagnosed_at_idx" ON "rx_ops"."diagnoses"("patient_id", "diagnosed_at");

-- CreateIndex
CREATE UNIQUE INDEX "drug_formulary_sync_seq_key" ON "rx_ops"."drug_formulary"("sync_seq");

-- CreateIndex
CREATE INDEX "drug_formulary_is_active_idx" ON "rx_ops"."drug_formulary"("is_active");

-- CreateIndex
CREATE UNIQUE INDEX "drug_formulary_generic_name_strength_label_key" ON "rx_ops"."drug_formulary"("generic_name", "strength_label");

-- CreateIndex
CREATE UNIQUE INDEX "prescriptions_prescription_code_key" ON "rx_ops"."prescriptions"("prescription_code");

-- CreateIndex
CREATE UNIQUE INDEX "prescriptions_sync_seq_key" ON "rx_ops"."prescriptions"("sync_seq");

-- CreateIndex
CREATE INDEX "prescriptions_patient_id_issued_at_idx" ON "rx_ops"."prescriptions"("patient_id", "issued_at");

-- CreateIndex
CREATE INDEX "prescriptions_doctor_user_id_idx" ON "rx_ops"."prescriptions"("doctor_user_id");

-- CreateIndex
CREATE INDEX "prescription_items_prescription_id_idx" ON "rx_ops"."prescription_items"("prescription_id");

-- CreateIndex
CREATE INDEX "sync_batches_user_id_synced_at_idx" ON "sync_audit"."sync_batches"("user_id", "synced_at");

-- CreateIndex
CREATE INDEX "sync_batches_client_device_uuid_idx" ON "sync_audit"."sync_batches"("client_device_uuid");

-- CreateIndex
CREATE INDEX "gateway_rejections_device_id_rejected_at_idx" ON "sync_audit"."gateway_rejections"("device_id", "rejected_at");

-- CreateIndex
CREATE INDEX "gateway_rejections_rejection_reason_idx" ON "sync_audit"."gateway_rejections"("rejection_reason");

-- CreateIndex
CREATE INDEX "gateway_rejections_encounter_uuid_idx" ON "sync_audit"."gateway_rejections"("encounter_uuid");

-- CreateIndex
CREATE INDEX "clinical_audit_logs_actor_user_id_occurred_at_idx" ON "sync_audit"."clinical_audit_logs"("actor_user_id", "occurred_at");

-- CreateIndex
CREATE INDEX "clinical_audit_logs_target_schema_target_table_target_recor_idx" ON "sync_audit"."clinical_audit_logs"("target_schema", "target_table", "target_record_id");

-- CreateIndex
CREATE INDEX "clinical_audit_logs_action_type_idx" ON "sync_audit"."clinical_audit_logs"("action_type");

-- CreateIndex
CREATE UNIQUE INDEX "sms_dispatch_logs_gateway_message_id_key" ON "sync_audit"."sms_dispatch_logs"("gateway_message_id");

-- CreateIndex
CREATE INDEX "sms_dispatch_logs_patient_id_queued_at_idx" ON "sync_audit"."sms_dispatch_logs"("patient_id", "queued_at");

-- CreateIndex
CREATE INDEX "sms_dispatch_logs_delivery_status_idx" ON "sync_audit"."sms_dispatch_logs"("delivery_status");

-- CreateIndex
CREATE INDEX "sms_dispatch_logs_template_code_idx" ON "sync_audit"."sms_dispatch_logs"("template_code");

-- AddForeignKey
ALTER TABLE "auth_sec"."users" ADD CONSTRAINT "users_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "auth_sec"."facilities"("facility_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_sec"."refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_sec"."users"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_sec"."edge_devices" ADD CONSTRAINT "edge_devices_assigned_facility_id_fkey" FOREIGN KEY ("assigned_facility_id") REFERENCES "auth_sec"."facilities"("facility_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_sec"."edge_devices" ADD CONSTRAINT "edge_devices_assigned_chw_id_fkey" FOREIGN KEY ("assigned_chw_id") REFERENCES "auth_sec"."users"("user_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_sec"."triage_rulesets" ADD CONSTRAINT "triage_rulesets_signed_by_user_id_fkey" FOREIGN KEY ("signed_by_user_id") REFERENCES "auth_sec"."users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_sec"."sms_templates" ADD CONSTRAINT "sms_templates_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "auth_sec"."users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_core"."patients" ADD CONSTRAINT "patients_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_sec"."users"("user_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_core"."patients" ADD CONSTRAINT "patients_registered_by_user_id_fkey" FOREIGN KEY ("registered_by_user_id") REFERENCES "auth_sec"."users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_core"."patients" ADD CONSTRAINT "patients_registered_facility_id_fkey" FOREIGN KEY ("registered_facility_id") REFERENCES "auth_sec"."facilities"("facility_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_core"."patient_cards" ADD CONSTRAINT "patient_cards_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "clinical_core"."patients"("patient_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_core"."patient_cards" ADD CONSTRAINT "patient_cards_issued_by_user_id_fkey" FOREIGN KEY ("issued_by_user_id") REFERENCES "auth_sec"."users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_core"."encounters" ADD CONSTRAINT "encounters_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "clinical_core"."patients"("patient_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_core"."encounters" ADD CONSTRAINT "encounters_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "clinical_core"."patient_cards"("card_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_core"."encounters" ADD CONSTRAINT "encounters_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "auth_sec"."edge_devices"("device_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_core"."encounters" ADD CONSTRAINT "encounters_chw_user_id_fkey" FOREIGN KEY ("chw_user_id") REFERENCES "auth_sec"."users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_core"."encounters" ADD CONSTRAINT "encounters_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "auth_sec"."facilities"("facility_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_core"."encounters" ADD CONSTRAINT "encounters_ruleset_id_fkey" FOREIGN KEY ("ruleset_id") REFERENCES "auth_sec"."triage_rulesets"("ruleset_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_core"."encounter_vitals" ADD CONSTRAINT "encounter_vitals_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "clinical_core"."encounters"("encounter_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_core"."encounter_news2_inputs" ADD CONSTRAINT "encounter_news2_inputs_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "clinical_core"."encounters"("encounter_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_core"."referrals" ADD CONSTRAINT "referrals_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "clinical_core"."encounters"("encounter_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_core"."referrals" ADD CONSTRAINT "referrals_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "clinical_core"."patients"("patient_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_core"."referrals" ADD CONSTRAINT "referrals_from_facility_id_fkey" FOREIGN KEY ("from_facility_id") REFERENCES "auth_sec"."facilities"("facility_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_core"."referrals" ADD CONSTRAINT "referrals_to_facility_id_fkey" FOREIGN KEY ("to_facility_id") REFERENCES "auth_sec"."facilities"("facility_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_core"."referrals" ADD CONSTRAINT "referrals_assigned_doctor_id_fkey" FOREIGN KEY ("assigned_doctor_id") REFERENCES "auth_sec"."users"("user_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rx_ops"."diagnoses" ADD CONSTRAINT "diagnoses_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "clinical_core"."encounters"("encounter_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rx_ops"."diagnoses" ADD CONSTRAINT "diagnoses_referral_id_fkey" FOREIGN KEY ("referral_id") REFERENCES "clinical_core"."referrals"("referral_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rx_ops"."diagnoses" ADD CONSTRAINT "diagnoses_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "clinical_core"."patients"("patient_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rx_ops"."diagnoses" ADD CONSTRAINT "diagnoses_doctor_user_id_fkey" FOREIGN KEY ("doctor_user_id") REFERENCES "auth_sec"."users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rx_ops"."prescriptions" ADD CONSTRAINT "prescriptions_diagnosis_id_fkey" FOREIGN KEY ("diagnosis_id") REFERENCES "rx_ops"."diagnoses"("diagnosis_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rx_ops"."prescriptions" ADD CONSTRAINT "prescriptions_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "clinical_core"."patients"("patient_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rx_ops"."prescriptions" ADD CONSTRAINT "prescriptions_doctor_user_id_fkey" FOREIGN KEY ("doctor_user_id") REFERENCES "auth_sec"."users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rx_ops"."prescriptions" ADD CONSTRAINT "prescriptions_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "auth_sec"."facilities"("facility_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rx_ops"."prescription_items" ADD CONSTRAINT "prescription_items_prescription_id_fkey" FOREIGN KEY ("prescription_id") REFERENCES "rx_ops"."prescriptions"("prescription_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rx_ops"."prescription_items" ADD CONSTRAINT "prescription_items_drug_id_fkey" FOREIGN KEY ("drug_id") REFERENCES "rx_ops"."drug_formulary"("drug_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_audit"."sync_batches" ADD CONSTRAINT "sync_batches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_sec"."users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_audit"."gateway_rejections" ADD CONSTRAINT "gateway_rejections_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "auth_sec"."edge_devices"("device_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_audit"."clinical_audit_logs" ADD CONSTRAINT "clinical_audit_logs_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "auth_sec"."users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_audit"."sms_dispatch_logs" ADD CONSTRAINT "sms_dispatch_logs_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "clinical_core"."patients"("patient_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_audit"."sms_dispatch_logs" ADD CONSTRAINT "sms_dispatch_logs_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "clinical_core"."encounters"("encounter_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_audit"."sms_dispatch_logs" ADD CONSTRAINT "sms_dispatch_logs_prescription_id_fkey" FOREIGN KEY ("prescription_id") REFERENCES "rx_ops"."prescriptions"("prescription_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_audit"."sms_dispatch_logs" ADD CONSTRAINT "sms_dispatch_logs_triggered_by_user_id_fkey" FOREIGN KEY ("triggered_by_user_id") REFERENCES "auth_sec"."users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

