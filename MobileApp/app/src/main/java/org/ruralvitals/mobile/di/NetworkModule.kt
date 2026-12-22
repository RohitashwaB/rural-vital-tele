package org.ruralvitals.mobile.di

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import org.ruralvitals.mobile.BuildConfig
import org.ruralvitals.mobile.data.config.ServerConfigStore
import okhttp3.logging.HttpLoggingInterceptor
import org.ruralvitals.mobile.data.remote.AuthInterceptor
import org.ruralvitals.mobile.data.remote.RuralVitalsApi
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory
import java.util.concurrent.TimeUnit
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
object NetworkModule {

    private const val BASE_URL = "https://rural-vital-backend.vercel.app/api/v1/"

    @Provides
    @Singleton
    fun provideOkHttp(
        serverConfigStore: ServerConfigStore,authInterceptor: AuthInterceptor): OkHttpClient {
        val logging = HttpLoggingInterceptor().apply {
            redactHeader("Authorization")
            redactHeader("Cookie")
            redactHeader("Set-Cookie")
            level = if (BuildConfig.DEBUG) {
                HttpLoggingInterceptor.Level.BODY
            } else {
                HttpLoggingInterceptor.Level.NONE
            }
        }
        return OkHttpClient.Builder()
            .addInterceptor { chain ->
                val original = chain.request()
                val targetBase = serverConfigStore.baseUrl.value.toHttpUrlOrNull()
                val updated = if (targetBase != null) {
                    original.newBuilder()
                        .url(
                            original.url.newBuilder()
                                .scheme(targetBase.scheme)
                                .host(targetBase.host)
                                .port(targetBase.port)
                                .build()
                        )
                        .build()
                } else original
                chain.proceed(updated)
            }
            .addInterceptor(authInterceptor)
            .addInterceptor(logging)
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .build()
    }

    @OptIn(ExperimentalSerializationApi::class)
    @Provides
    @Singleton
    fun provideJson(): Json = Json {
        ignoreUnknownKeys = true
        allowStructuredMapKeys = true
        explicitNulls = false
    }

    @Provides
    @Singleton
    fun provideRetrofit(
        client: OkHttpClient,
        json: Json
    ): Retrofit {
        return Retrofit.Builder()
            .baseUrl(BASE_URL)
            .client(client)
            .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
            .build()
    }

    @Provides
    @Singleton
    fun provideApi(retrofit: Retrofit): RuralVitalsApi =
        retrofit.create(RuralVitalsApi::class.java)
}
