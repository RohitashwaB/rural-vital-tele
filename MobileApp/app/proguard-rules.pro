# Keep kotlinx-serialization polymorphic/dynamic classes and R@Serializable DTOs
-keep class kotlinx.serialization.** { *; }
-keepnames class kotlinx.serialization.** { *; }

# Keep Retrofit interface methods and model DTOs
-keep interface org.ruralvitals.mobile.data.remote.RuralVitalsApi { *; }
-keepclassmembers class org.ruralvitals.mobile.data.remote.ApiDtos { *; }

# Keep CBOR models
-keep class org.ruralvitals.mobile.domain.crypto.** { *; }

# Keep Android Keystore / JCA security providers
-keep class org.ruralvitals.mobile.domain.crypto.OfflineCardVerifier { *; }
-keep class javax.crypto.** { *; }
-keep class java.security.** { *; }

# Keep R8 full mode reflection for serialization
-keepclassmembers,allowobfuscation interface org.ruralvitals.mobile.data.remote.** {
    *;
}

# Compile-only ErrorProne annotations referenced by Tink (security-crypto)
-dontwarn com.google.errorprone.annotations.CanIgnoreReturnValue
-dontwarn com.google.errorprone.annotations.CheckReturnValue
-dontwarn com.google.errorprone.annotations.Immutable
-dontwarn com.google.errorprone.annotations.RestrictedApi
