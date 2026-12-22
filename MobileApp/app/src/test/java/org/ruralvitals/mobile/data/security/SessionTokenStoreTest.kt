package org.ruralvitals.mobile.data.security

import android.content.SharedPreferences
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.KeyStoreException

class SessionTokenStoreTest {

    private class InMemorySharedPreferences : SharedPreferences {
        private val data = mutableMapOf<String, Any?>()
        val rawKeys: Set<String> get() = data.keys.toSet()

        override fun getAll(): MutableMap<String, *> = data.toMutableMap()
        override fun getString(key: String?, defValue: String?): String? =
            (data[key] as? String) ?: defValue
        @Suppress("UNCHECKED_CAST")
        override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? =
            (data[key] as? Set<String>)?.toMutableSet() ?: defValues
        override fun getInt(key: String?, defValue: Int): Int = (data[key] as? Int) ?: defValue
        override fun getLong(key: String?, defValue: Long): Long = (data[key] as? Long) ?: defValue
        override fun getFloat(key: String?, defValue: Float): Float = (data[key] as? Float) ?: defValue
        override fun getBoolean(key: String?, defValue: Boolean): Boolean = (data[key] as? Boolean) ?: defValue
        override fun contains(key: String?): Boolean = data.containsKey(key)
        override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}
        override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}

        override fun edit(): SharedPreferences.Editor = object : SharedPreferences.Editor {
            private val pending = mutableListOf<() -> Unit>()
            override fun putString(key: String?, value: String?) = apply { pending += { if (key != null) data[key] = value } }
            override fun putStringSet(key: String?, values: MutableSet<String>?) = apply { pending += { if (key != null) data[key] = values?.toSet() } }
            override fun putInt(key: String?, value: Int) = apply { pending += { if (key != null) data[key] = value } }
            override fun putLong(key: String?, value: Long) = apply { pending += { if (key != null) data[key] = value } }
            override fun putFloat(key: String?, value: Float) = apply { pending += { if (key != null) data[key] = value } }
            override fun putBoolean(key: String?, value: Boolean) = apply { pending += { if (key != null) data[key] = value } }
            override fun remove(key: String?) = apply { pending += { data.remove(key) } }
            override fun clear() = apply { pending += { data.clear() } }
            override fun commit(): Boolean {
                pending.forEach { it() }
                pending.clear()
                return true
            }
            override fun apply() { commit() }
        }
    }

    @Test
    fun purgesLegacyPasswordAndStoresIdentifierOnly() {
        val prefs = InMemorySharedPreferences()
        prefs.edit().putString(SessionTokenStore.KEY_SAVED_PASSWORD, "plaintext-secret").apply()

        val store = SessionTokenStore(prefs)
        assertFalse(prefs.contains(SessionTokenStore.KEY_SAVED_PASSWORD))

        store.saveSavedIdentifier("  chw.hasina  ")
        assertEquals("chw.hasina", store.getSavedIdentifier())
        assertFalse(prefs.contains(SessionTokenStore.KEY_SAVED_PASSWORD))

        store.clearSession()
        assertEquals("chw.hasina", store.getSavedIdentifier())
        assertFalse(prefs.contains(SessionTokenStore.KEY_SAVED_PASSWORD))

        store.clearSavedIdentifier()
        assertNull(store.getSavedIdentifier())
        assertFalse(prefs.contains(SessionTokenStore.KEY_SAVED_PASSWORD))
    }

    @Test
    fun openOrRecreateEncryptedPrefsWipesAndRetriesOnce() {
        val recovered = InMemorySharedPreferences()
        var attempts = 0
        var wiped = 0

        val result = SessionTokenStore.openOrRecreateEncryptedPrefs(
            createEncrypted = {
                attempts++
                if (attempts == 1) throw KeyStoreException("corrupted key")
                recovered
            },
            wipeCorrupted = { wiped++ }
        )

        assertSame(recovered, result)
        assertEquals(2, attempts)
        assertEquals(1, wiped)
    }

    @Test(expected = IllegalStateException::class)
    fun openOrRecreateEncryptedPrefsThrowsInsteadOfPlaintextFallback() {
        SessionTokenStore.openOrRecreateEncryptedPrefs(
            createEncrypted = { throw KeyStoreException("keystore unavailable") },
            wipeCorrupted = {}
        )
    }
}
