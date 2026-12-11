package org.ruralvitals.mobile.di
import android.content.Context
import androidx.room.Room
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton
import org.ruralvitals.mobile.data.local.AppDatabase
@Module @InstallIn(SingletonComponent::class)
object DatabaseModule {
 @Provides @Singleton fun database(@ApplicationContext context:Context):AppDatabase = Room.databaseBuilder(context,AppDatabase::class.java,"rural-vitals.db").build()
}
