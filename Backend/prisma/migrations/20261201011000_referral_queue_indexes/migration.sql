-- CreateIndex
CREATE INDEX "referrals_to_facility_id_status_referred_at_idx" ON "clinical_core"."referrals"("to_facility_id", "status", "referred_at");

-- CreateIndex
CREATE INDEX "referrals_status_effective_tier_referred_at_idx" ON "clinical_core"."referrals"("status", "effective_tier", "referred_at");

