package org.ruralvitals.mobile.data.local
import javax.inject.Inject
class DummyDataSeeder @Inject constructor(private val db:AppDatabase) {
 suspend fun seed() {
  if(db.patientDao().all().isNotEmpty()) return
  val names=listOf("Abdul Karim","Ayesha Begum","Rahim Uddin","Fatema Khatun","Jamal Hossain","Nasima Akter","Mohammad Ali","Rokeya Begum","Kamal Mia","Shirin Akter","Salam Miah","Momena Khatun","Babul Sheikh","Laila Begum","Rafiq Islam","Sufia Begum","Habib Rahman","Parvin Akter","Sohel Rana","Jahanara Begum")
  names.forEachIndexed { i,n -> db.patientDao().upsert(PatientEntity("RVT-${1001+i}",n,22+i%48,if(i%2==0)"Male" else "Female",listOf("A+","B+","O+","AB+")[i%4],"0171000${100+i}","Shantipur","Sadar",listOf("GREEN","YELLOW","RED")[i%3],listOf(1,4,7)[i%3])) }
 }
}
