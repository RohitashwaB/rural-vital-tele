package org.ruralvitals.mobile.di

import android.content.Context
import androidx.hilt.hiltModules
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import androidx.room.Room
import org.ruralvitals.mobile.data.local.AppDatabase
import org.ruralvitals.mobile.data.local.EncounterDaoRoom

@Module
@InstallIn(SingletonComponent::class)
object DatabaseModule {

    @Provides
    @SingletonComponentScoped
    fun provideAppDatabase(@ApplicationContext context: Context): AppDatabase {
        return Room.databaseBuilder(
            context.applicationContext,
            AppDatabase::class.java,
            "rural_vitals.db"
        )
        .fallbackToDestructiveMigration()
        .build()
    }

    @Provides
    @SingletonComponentScoped
    fun provideEncounterDao(db: AppDatabase): EncounterDaoRoom = db.encounterDao()
}
