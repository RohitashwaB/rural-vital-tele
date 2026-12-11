package org.ruralvitals.mobile.data.local
import androidx.room.*
import kotlinx.coroutines.flow.Flow
@Entity(tableName="patients")
data class PatientEntity(@PrimaryKey val id:String,val name:String,val age:Int,val sex:String,val blood:String,val phone:String,val village:String,val upazila:String,val urgency:String,val score:Int)
@Dao interface PatientDao {
 @Query("SELECT * FROM patients ORDER BY name") fun observeAll():Flow<List<PatientEntity>>
 @Query("SELECT * FROM patients") suspend fun all():List<PatientEntity>
 @Insert(onConflict=OnConflictStrategy.REPLACE) suspend fun upsert(item:PatientEntity)
 @Query("DELETE FROM patients") suspend fun clear()
}
@Database(entities=[PatientEntity::class],version=1,exportSchema=false)
abstract class AppDatabase:RoomDatabase(){ abstract fun patientDao():PatientDao }
