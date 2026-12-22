package org.ruralvitals.mobile.data.remote

import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

/** Retrofit interface strictly matching BACKEND_INTEGRATION_REPORT.md. */
interface RuralVitalsApi {

    // Module 1: Auth
    @POST("auth/login")
    suspend fun login(@Body body: LoginRequest): Response<ApiEnvelope<LoginResponse>>

    @POST("auth/refresh")
    suspend fun refresh(@Body body: RefreshRequest): Response<ApiEnvelope<LoginResponse>>

    @POST("auth/logout")
    suspend fun logout(@Body body: LogoutRequest): Response<ApiEnvelope<LogoutResponse>>

    // Module 3: Device
    @POST("devices")
    suspend fun enrollDevice(@Body body: EnrollDeviceRequest): Response<ApiEnvelope<DeviceView>>

    @GET(".well-known/jwks.json")
    suspend fun getJwks(): Response<JwksResponse>

    // Module 4: Rulesets
    @GET("triage/ruleset")
    suspend fun getRuleset(): Response<ApiEnvelope<RulesetView>>

    // Module 5: Patients
    @POST("patients")
    suspend fun registerPatient(@Body body: RegisterPatientRequest): Response<ApiEnvelope<PatientView>>

    @GET("patients")
    suspend fun listPatients(
        @Query("cardUid") cardUid: String? = null,
        @Query("phone") phone: String? = null,
        @Query("search") search: String? = null
    ): Response<ApiEnvelope<List<PatientView>>>

    @PATCH("patients/{id}")
    suspend fun updatePatient(
        @Path("id") id: String,
        @Body body: UpdatePatientRequest
    ): Response<ApiEnvelope<PatientView>>

    // Module 6: Sync
    @POST("sync/push")
    suspend fun syncPush(@Body body: SyncPushRequest): Response<ApiEnvelope<SyncPushResponse>>

    @GET("sync/pull")
    suspend fun syncPull(
        @Query("since") since: String?,
        @Query("limit") limit: Int?,
        @Query("since_patients") sincePatients: String?,
        @Query("since_cards") sinceCards: String?,
        @Query("since_encounters") sinceEncounters: String?,
        @Query("since_referrals") sinceReferrals: String?,
        @Query("since_prescriptions") sincePrescriptions: String?
    ): Response<ApiEnvelope<SyncPullResponse>>

    // Module 7: Referrals
    @POST("referrals")
    suspend fun createReferral(@Body body: CreateReferralRequest): Response<ApiEnvelope<ReferralView>>

    @GET("referrals")
    suspend fun listReferrals(@Query("status") status: String?): Response<ApiEnvelope<List<ReferralView>>>

    // Module 8: Prescriptions
    @POST("prescriptions")
    suspend fun createPrescription(@Body body: CreatePrescriptionRequest): Response<ApiEnvelope<PrescriptionView>>

    @GET("prescriptions")
    suspend fun listPrescriptions(
        @Query("patientId") patientId: String? = null,
        @Query("page") page: Int? = 1,
        @Query("limit") limit: Int? = 50
    ): Response<ApiEnvelope<List<PrescriptionView>>>

    // Module 9: Formulary
    @GET("formulary")
    suspend fun listFormulary(@Query("search") search: String?, @Query("essentialOnly") essentialOnly: Boolean?): Response<ApiEnvelope<List<DrugFormularyView>>>

    // Module 10: Facilities
    @GET("facilities")
    suspend fun listFacilities(): Response<ApiEnvelope<List<FacilityView>>>

    // Module 10: Health
    @GET("healthz")
    suspend fun healthz(): Response<HealthResponse>
}
