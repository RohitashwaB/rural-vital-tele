package org.ruralvitals.mobile.domain.model
enum class UserRole { CAREGIVER, DOCTOR, PATIENT }
enum class Urgency { RED, YELLOW, GREEN }
data class DemoUser(val name:String,val role:UserRole,val facility:String)
data class Patient(val id:String,val name:String,val age:Int,val sex:String,val blood:String,val phone:String,val village:String,val upazila:String,val urgency:Urgency,val score:Int)
data class Vital(val patientId:String,val date:String,val spo2:Int,val pulse:Int,val temperature:Double,val systolic:Int,val diastolic:Int,val rr:Int,val score:Int)
data class Medicine(val generic:String,val brand:String,val strength:String,val form:String)
data class Prescription(val id:String,val patient:String,val clinician:String,val facility:String,val date:String,val items:List<String>)
data class Referral(val id:String,val patient:Patient,val facility:String,val score:Int,val urgency:Urgency,val status:String)
