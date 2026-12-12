package org.ruralvitals.mobile.data.remote

import kotlinx.coroutines.runBlocking
import okhttp3.Interceptor
import okhttp3.Response
import org.ruralvitals.mobile.data.security.SessionTokenStore
import javax.inject.Inject
import javax.inject.Provider
import javax.inject.Singleton

@Singleton
class AuthInterceptor @Inject constructor(
    private val tokenStore: SessionTokenStore,
    private val apiProvider: Provider<RuralVitalsApi>
) : Interceptor {

    private val unauthenticatedPaths = setOf(
        "auth/login",
        "auth/refresh",
        ".well-known/jwks.json",
        "healthz"
    )

    override fun intercept(chain: Interceptor.Chain): Response {
        val original = chain.request()
        val encodedPath = original.url.encodedPath
        if (unauthenticatedPaths.any { encodedPath.endsWith(it) }) {
            return chain.proceed(original)
        }

        val accessToken = tokenStore.getAccessToken()
        val authedRequest = if (!accessToken.isNullOrBlank()) {
            original.newBuilder()
                .header("Authorization", "Bearer $accessToken")
                .build()
        } else {
            original
        }

        val response = chain.proceed(authedRequest)
        if (response.code != 401) return response

        val refreshToken = tokenStore.getRefreshToken() ?: return response
        synchronized(this) {
            val latestToken = tokenStore.getAccessToken()
            if (!latestToken.isNullOrBlank() && latestToken != accessToken) {
                response.close()
                return chain.proceed(
                    original.newBuilder()
                        .header("Authorization", "Bearer $latestToken")
                        .build()
                )
            }

            val refreshResult = runBlocking {
                runCatching {
                    apiProvider.get().refresh(RefreshRequest(refreshToken = refreshToken))
                }.getOrNull()
            }

            val body = refreshResult?.body()?.data
            val newAccess = body?.accessToken ?: body?.access_token
            val newRefresh = body?.refreshToken ?: body?.refresh_token
            if (refreshResult?.isSuccessful == true && !newAccess.isNullOrBlank()) {
                tokenStore.updateTokens(newAccess, newRefresh ?: refreshToken)
                response.close()
                return chain.proceed(
                    original.newBuilder()
                        .header("Authorization", "Bearer $newAccess")
                        .build()
                )
            }
        }
        return response
    }
}
