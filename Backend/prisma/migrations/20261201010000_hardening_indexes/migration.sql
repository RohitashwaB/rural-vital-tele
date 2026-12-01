-- CreateIndex
CREATE INDEX "users_role_is_active_facility_id_idx" ON "auth_sec"."users"("role", "is_active", "facility_id");

-- CreateIndex
CREATE INDEX "encounters_facility_id_sync_seq_idx" ON "clinical_core"."encounters"("facility_id", "sync_seq");

-- CreateIndex
CREATE INDEX "patient_cards_patient_id_sync_seq_idx" ON "clinical_core"."patient_cards"("patient_id", "sync_seq");

-- CreateIndex
CREATE INDEX "patients_registered_facility_id_sync_seq_idx" ON "clinical_core"."patients"("registered_facility_id", "sync_seq");

-- CreateIndex
CREATE INDEX "referrals_to_facility_id_sync_seq_idx" ON "clinical_core"."referrals"("to_facility_id", "sync_seq");

-- CreateIndex
CREATE INDEX "referrals_from_facility_id_sync_seq_idx" ON "clinical_core"."referrals"("from_facility_id", "sync_seq");

-- CreateIndex
CREATE INDEX "referrals_assigned_doctor_id_status_idx" ON "clinical_core"."referrals"("assigned_doctor_id", "status");

-- CreateIndex
CREATE INDEX "prescriptions_facility_id_sync_seq_idx" ON "rx_ops"."prescriptions"("facility_id", "sync_seq");

-- CreateIndex
CREATE INDEX "prescriptions_facility_id_issued_at_idx" ON "rx_ops"."prescriptions"("facility_id", "issued_at");

