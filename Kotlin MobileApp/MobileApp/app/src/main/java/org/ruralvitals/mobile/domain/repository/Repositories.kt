package org.ruralvitals.mobile.domain.repository
import org.ruralvitals.mobile.domain.model.*
interface PatientRepository { suspend fun all():List<Patient>; suspend fun add(patient:Patient) }
interface SyncRepository { suspend fun sync():Int }
