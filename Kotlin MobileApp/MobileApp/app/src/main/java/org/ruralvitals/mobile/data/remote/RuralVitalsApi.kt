package org.ruralvitals.mobile.data.remote
import retrofit2.http.*
import kotlinx.serialization.Serializable
@Serializable data class ApiMessage(val message:String="")
interface RuralVitalsApi {
 @POST("auth/login") suspend fun login(@Body body:ApiMessage):ApiMessage
 @GET("patients") suspend fun patients():List<ApiMessage>
 @POST("sync/push") suspend fun push(@Body body:ApiMessage):ApiMessage
 @GET("referrals") suspend fun referrals():List<ApiMessage>
 @POST("prescriptions") suspend fun prescriptions(@Body body:ApiMessage):ApiMessage
}
