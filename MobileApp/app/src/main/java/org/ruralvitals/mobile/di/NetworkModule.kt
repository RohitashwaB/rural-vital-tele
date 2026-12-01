package org.ruralvitals.mobile.di

import android.content.Context
import androidx.hilt.HiltAndroidApp
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import okhttp3.OkHttpClient
import okhttp3.logging.HttpLoggingInterceptor
import org.ruralvitals.mobile.data.remote.RuralVitalsApi
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory
import kotlinx.serialization.json.Json
import java.util.concurrent.TimeUnit

@Module
@InstallIn(SingletonComponent::class)
object NetworkModule {

    private const val BASE_URL = "http://10.0.2.2:4000/api/v1"

    @Provides
    @ApplicationContext
    fun provideContext(app: org.ruralvitals.mobile.RuralVitalsApp): Context = app

    @Provides
    @SingletonComponentScoped
    fun provideOkHttp(): OkHttpClient {
        val logging = HttpLoggingInterceptor().setLevel(HttpLoggingInterceptor.Level.BODY)
        return OkHttpClient.Builder()
            .addInterceptor(logging)
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .build()
    }

    @Provides
    @SingletonComponentScoped
    fun provideJson(): Json = Json { ignoreUnknownKeys = true; allowStructuralMapKeys = true }

    @Provides
    @SingletonComponentScoped
    fun provideRetrofit(
        client: OkHttpClient,
        json: Json
    ): Retrofit {
        return Retrofit.Builder()
            .baseUrl(BASE_URL)
            .client(client)
            .addConverterFactory(json.asConverterFactory())
            .build()
    }

    @Provides
    @SingletonComponentScoped
    fun provideApi(retrofit: Retrofit): RuralVitalsApi =
        retrofit.create(RuralVitalsApi::class.java)
}

annotation class SingletonComponentScoped
