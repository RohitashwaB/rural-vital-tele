package org.ruralvitals.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import org.ruralvitals.mobile.domain.model.*

private val Teal=Color(0xFF087F8C)
private val Red=Color(0xFFDC2626)
private val Yellow=Color(0xFFEAB308)
private val Green=Color(0xFF16A34A)
private val demoUsers=listOf(
 DemoUser("Rahima Akter",UserRole.CAREGIVER,"Village Community Clinic"),
 DemoUser("Dr. Tanvir Ahmed",UserRole.DOCTOR,"Upazila Health Complex"),
 DemoUser("Abdul Karim",UserRole.PATIENT,"Shantipur Village")
)
private fun samplePatients()=listOf(
 Patient("RVT-1001","Abdul Karim",54,"Male","A+","0171000101","Shantipur","Sadar",Urgency.RED,7),
 Patient("RVT-1002","Ayesha Begum",38,"Female","B+","0171000102","North Para","Sadar",Urgency.YELLOW,4),
 Patient("RVT-1003","Rahim Uddin",29,"Male","O+","0171000103","Madhabpur","Sadar",Urgency.GREEN,1),
 Patient("RVT-1004","Fatema Khatun",62,"Female","AB+","0171000104","Shantipur","Sadar",Urgency.YELLOW,5),
 Patient("RVT-1005","Jamal Hossain",45,"Male","A+","0171000105","East Para","Sadar",Urgency.GREEN,2),
 Patient("RVT-1006","Nasima Akter",31,"Female","O+","0171000106","Madhabpur","Sadar",Urgency.GREEN,0),
 Patient("RVT-1007","Mohammad Ali",71,"Male","B+","0171000107","West Para","Sadar",Urgency.RED,9),
 Patient("RVT-1008","Rokeya Begum",48,"Female","A+","0171000108","Shantipur","Sadar",Urgency.YELLOW,3)
)
@OptIn(ExperimentalMaterial3Api::class)
@Composable fun RVTApp(){
 var user by remember { mutableStateOf<DemoUser?>(null) }
 var language by remember { mutableStateOf(false) }
 var dark by remember { mutableStateOf(false) }
 var page by remember { mutableStateOf("Home") }
 var patients by remember { mutableStateOf(samplePatients()) }
 var selected by remember { mutableStateOf<Patient?>(null) }
 var syncCount by remember { mutableIntStateOf(4) }
 var syncMessage by remember { mutableStateOf("Offline • Changes saved on this device") }
 var showRegister by remember { mutableStateOf(false) }
 var showVitals by remember { mutableStateOf(false) }
 var showPrescription by remember { mutableStateOf(false) }
 var search by remember { mutableStateOf("") }
 val isBn=language
 val labels=if(isBn) mapOf("Home" to "হোম","Patients" to "রোগী","Vitals" to "ভাইটাল","Prescriptions" to "প্রেসক্রিপশন","Sync" to "সিঙ্ক","Triage Queue" to "ট্রায়াজ তালিকা","Diagnosis" to "রোগ নির্ণয়","QR Card" to "QR কার্ড") else emptyMap()
 fun label(s:String)=labels[s]?:s
 MaterialTheme(colorScheme=if(dark) darkColorScheme(primary=Color(0xFF4DB6AC)) else lightColorScheme(primary=Teal,secondary=Color(0xFF2563EB),background=Color(0xFFF5F7FA),surface=Color.White)){
  if(user==null){ LoginScreen(language, {language=!language}) { user=it; page="Home" } }
  else {
   val role=user!!.role
   val tabs=when(role){
    UserRole.CAREGIVER->listOf("Home","Patients","Vitals","Prescriptions","Sync")
    UserRole.DOCTOR->listOf("Dashboard","Triage Queue","Patients","Prescriptions","Sync")
    UserRole.PATIENT->listOf("Home","Prescriptions","Diagnosis","QR Card")
   }
   Scaffold(
    topBar={ TopAppBar(title={Column { Text("Rural Vitals",fontWeight=FontWeight.Bold); Text(user!!.facility,style=MaterialTheme.typography.labelSmall) }},actions={
      Text(if(syncCount>0)"OFFLINE" else "SYNCED",color=if(syncCount>0)Red else Green,style=MaterialTheme.typography.labelSmall)
      IconButton(onClick={language=!language}){Text(if(language)"EN" else "বাং")}
      IconButton(onClick={dark=!dark}){Icon(Icons.Default.DarkMode,null)}
      IconButton(onClick={user=null}){Icon(Icons.Default.Logout,"Logout")}
    }) },
    bottomBar={ NavigationBar { tabs.forEach { t-> NavigationBarItem(selected=page==t,onClick={page=t;selected=null},icon={Icon(when(t){"Home","Dashboard"->Icons.Default.Home;"Patients"->Icons.Default.People;"Vitals"->Icons.Default.Favorite;"Prescriptions"->Icons.Default.Medication;"Sync"->Icons.Default.Sync;"Triage Queue"->Icons.Default.Warning;"Diagnosis"->Icons.Default.MonitorHeart;else->Icons.Default.QrCode},null)},label={Text(label(t),maxLines=1)}) } } }
   ){ padding->
    Box(Modifier.padding(padding).fillMaxSize().background(MaterialTheme.colorScheme.background)){
     when {
      showRegister->RegisterPatient(onCancel={showRegister=false},onSave={p->patients=listOf(p)+patients;showRegister=false;page="Patients"})
      showVitals->VitalsScreen(onBack={showVitals=false},onSave={patientId,score->patients=patients.map{if(it.id==patientId)it.copy(score=score,urgency=when{score>=7->Urgency.RED;score>=5->Urgency.YELLOW;else->Urgency.GREEN}) else it};syncCount++;showVitals=false;page="Patients"})
      showPrescription->PrescriptionScreen(onBack={showPrescription=false})
      selected!=null->PatientDetail(selected!!,onBack={selected=null},onVitals={showVitals=true},onPrescription={showPrescription=true})
      else->when(page){
       "Home","Dashboard"->Dashboard(user!!,patients,syncCount,{showRegister=true},{showVitals=true},{page="Patients"},{page="Triage Queue"})
       "Patients"->PatientsScreen(patients,search,{search=it},{selected=it},{showRegister=true})
       "Vitals"->VitalsScreen(onBack={},onSave={id,score->syncCount++})
       "Prescriptions"->PrescriptionListScreen(role)
       "Sync"->SyncScreen(syncCount,syncMessage,{syncMessage="Syncing demo records…";syncCount=0;syncMessage="Demo sync complete • No network request made"})
       "Triage Queue"->TriageScreen(patients,{selected=it})
       "Diagnosis"->DiagnosisScreen()
       "QR Card"->QrCardScreen(patients.first())
       else->Dashboard(user!!,patients,syncCount,{showRegister=true},{showVitals=true},{page="Patients"},{page="Triage Queue"})
      }
     }
    }
   }
  }
 }
}

@Composable private fun LoginScreen(bangla:Boolean,onLanguage:()->Unit,onLogin:(DemoUser)->Unit){
 var role by remember { mutableStateOf(UserRole.CAREGIVER) }
 Column(Modifier.fillMaxSize().background(Color(0xFFF5F7FA)).padding(24.dp),verticalArrangement=Arrangement.Center){
  Icon(Icons.Default.HealthAndSafety,null,tint=Teal,modifier=Modifier.size(54.dp))
  Spacer(Modifier.height(12.dp));Text("Rural Vitals",style=MaterialTheme.typography.headlineLarge,fontWeight=FontWeight.Bold,color=Teal)
  Text(if(bangla)"গ্রামীণ স্বাস্থ্য ও ট্রায়াজ সিস্টেম" else "Rural Vitals & Cryptographic Triage",color=Color.Gray)
  Spacer(Modifier.height(28.dp));Text(if(bangla)"ডেমো অ্যাকাউন্ট নির্বাচন করুন" else "Choose a demo account",style=MaterialTheme.typography.titleMedium,fontWeight=FontWeight.SemiBold)
  demoUsers.forEach { u->
   Card(Modifier.fillMaxWidth().padding(vertical=6.dp).clickable{role=u.role;onLogin(u)},colors=CardDefaults.cardColors(containerColor=Color.White)){
    Row(Modifier.padding(16.dp),verticalAlignment=Alignment.CenterVertically){Icon(when(u.role){UserRole.CAREGIVER->Icons.Default.MedicalServices;UserRole.DOCTOR->Icons.Default.LocalHospital;else->Icons.Default.Person},null,tint=Teal,modifier=Modifier.size(32.dp));Spacer(Modifier.width(14.dp));Column(Modifier.weight(1f)){Text(u.name,fontWeight=FontWeight.Bold);Text("${u.role} • ${u.facility}",style=MaterialTheme.typography.bodySmall,color=Color.Gray)};Icon(Icons.Default.ArrowForward,null,tint=Teal)}
   }
  }
  Spacer(Modifier.height(14.dp));Text("DEMO MODE • No backend or real patient data",style=MaterialTheme.typography.labelSmall,color=Color.Gray)
  TextButton(onClick=onLanguage){Text(if(bangla)"Switch to English" else "বাংলা")}
 }
}

@Composable private fun Dashboard(user:DemoUser,patients:List<Patient>,pending:Int,onRegister:()->Unit,onVitals:()->Unit,onPatients:()->Unit,onQueue:()->Unit){
 val red=patients.count{it.urgency==Urgency.RED};val yellow=patients.count{it.urgency==Urgency.YELLOW};val green=patients.count{it.urgency==Urgency.GREEN}
 LazyColumn(Modifier.fillMaxSize().padding(16.dp),verticalArrangement=Arrangement.spacedBy(12.dp)){
  item { Text("Good day, ${user.name.substringBefore(" ")}",style=MaterialTheme.typography.headlineSmall,fontWeight=FontWeight.Bold);Text(user.facility,color=Color.Gray) }
  item { Card(colors=CardDefaults.cardColors(containerColor=Color(0xFFE5F3F4))){Row(Modifier.padding(14.dp),verticalAlignment=Alignment.CenterVertically){Icon(Icons.Default.CloudOff,null,tint=Teal);Spacer(Modifier.width(8.dp));Column{Text("Offline-ready workspace",fontWeight=FontWeight.SemiBold);Text("Local demo data • $pending records pending sync",style=MaterialTheme.typography.bodySmall)}}} }
  item { Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){Metric("Patients",patients.size.toString(),Teal,Modifier.weight(1f));Metric("Today", "12",Color(0xFF2563EB),Modifier.weight(1f));Metric("Pending",pending.toString(),Yellow,Modifier.weight(1f))} }
  item { Text("Triage overview",style=MaterialTheme.typography.titleMedium,fontWeight=FontWeight.Bold) }
  item { Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){Metric("RED",red.toString(),Red,Modifier.weight(1f));Metric("YELLOW",yellow.toString(),Yellow,Modifier.weight(1f));Metric("GREEN",green.toString(),Green,Modifier.weight(1f))} }
  item { Text("Quick actions",style=MaterialTheme.typography.titleMedium,fontWeight=FontWeight.Bold) }
  item { Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){ActionCard("Register patient",Icons.Default.PersonAdd,onRegister,Modifier.weight(1f));ActionCard("Measure vitals",Icons.Default.Favorite,onVitals,Modifier.weight(1f))} }
  item { Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){ActionCard("Patient directory",Icons.Default.People,onPatients,Modifier.weight(1f));ActionCard("Triage queue",Icons.Default.Warning,onQueue,Modifier.weight(1f))} }
  item { Text("Recent encounters",style=MaterialTheme.typography.titleMedium,fontWeight=FontWeight.Bold) }
  items(patients.take(4)){PatientRow(it,{})}
 }
}
@Composable private fun Metric(title:String,value:String,color:Color,modifier:Modifier=Modifier){Card(modifier,colors=CardDefaults.cardColors(containerColor=Color.White)){Column(Modifier.padding(12.dp)){Text(title,style=MaterialTheme.typography.labelMedium,color=Color.Gray);Text(value,style=MaterialTheme.typography.headlineMedium,fontWeight=FontWeight.Bold,color=color)}}}
@Composable private fun ActionCard(title:String,icon:androidx.compose.ui.graphics.vector.ImageVector,onClick:()->Unit,modifier:Modifier=Modifier){Card(modifier.clickable(onClick=onClick),colors=CardDefaults.cardColors(containerColor=Color.White)){Column(Modifier.padding(14.dp)){Icon(icon,null,tint=Teal);Spacer(Modifier.height(8.dp));Text(title,fontWeight=FontWeight.SemiBold)}}}

@Composable private fun PatientsScreen(patients:List<Patient>,search:String,onSearch:(String)->Unit,onSelect:(Patient)->Unit,onAdd:()->Unit){
 Column(Modifier.fillMaxSize().padding(16.dp)){
  Row(verticalAlignment=Alignment.CenterVertically){Text("Patient directory",style=MaterialTheme.typography.headlineSmall,fontWeight=FontWeight.Bold,modifier=Modifier.weight(1f));Button(onClick=onAdd){Icon(Icons.Default.Add,null);Text("Register")}}
  OutlinedTextField(search,onSearch,Modifier.fillMaxWidth(),placeholder={Text("Search name, phone, ID or village")},leadingIcon={Icon(Icons.Default.Search,null)},singleLine=true)
  Spacer(Modifier.height(10.dp))
  LazyColumn(verticalArrangement=Arrangement.spacedBy(8.dp)){items(patients.filter{listOf(it.name,it.id,it.phone,it.village).any{s->s.contains(search,true)}}){PatientRow(it,{onSelect(it)})}}
 }
}
@Composable private fun PatientRow(p:Patient,onClick:()->Unit){
 Card(Modifier.fillMaxWidth().clickable(onClick=onClick),colors=CardDefaults.cardColors(containerColor=Color.White)){
  Row(Modifier.padding(14.dp),verticalAlignment=Alignment.CenterVertically){Surface(shape=RoundedCornerShape(12.dp),color=Color(0xFFE5F3F4)){Icon(Icons.Default.Person,null,tint=Teal,modifier=Modifier.padding(10.dp))};Spacer(Modifier.width(12.dp));Column(Modifier.weight(1f)){Text(p.name,fontWeight=FontWeight.Bold);Text("${p.id} • ${p.village}",style=MaterialTheme.typography.bodySmall,color=Color.Gray)};StatusBadge(p.urgency)}
 }
}
@Composable private fun StatusBadge(u:Urgency){val c=when(u){Urgency.RED->Red;Urgency.YELLOW->Yellow;Urgency.GREEN->Green};Surface(color=c.copy(alpha=.12f),shape=RoundedCornerShape(30.dp)){Text(u.name,color=c,fontWeight=FontWeight.Bold,style=MaterialTheme.typography.labelSmall,modifier=Modifier.padding(horizontal=10.dp,vertical=6.dp))}}

@Composable private fun RegisterPatient(onCancel:()->Unit,onSave:(Patient)->Unit){
 var name by remember{mutableStateOf("")};var age by remember{mutableStateOf("30")};var phone by remember{mutableStateOf("")};var village by remember{mutableStateOf("")};var sex by remember{mutableStateOf("Female")};var blood by remember{mutableStateOf("O+")}
 Column(Modifier.fillMaxSize().padding(16.dp)){Row(verticalAlignment=Alignment.CenterVertically){Text("Register patient",style=MaterialTheme.typography.headlineSmall,modifier=Modifier.weight(1f));TextButton(onClick=onCancel){Text("Cancel")}}
 LazyColumn(verticalArrangement=Arrangement.spacedBy(10.dp)){item{OutlinedTextField(name,{name=it},Modifier.fillMaxWidth(),label={Text("Full name *")})};item{OutlinedTextField(age,{age=it},Modifier.fillMaxWidth(),label={Text("Age")},keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Number))};item{OutlinedTextField(phone,{phone=it},Modifier.fillMaxWidth(),label={Text("Phone number")})};item{OutlinedTextField(village,{village=it},Modifier.fillMaxWidth(),label={Text("Village")})};item{Text("Sex")};item{Row{listOf("Female","Male","Other").forEach{FilterChip(selected=sex==it,onClick={sex=it},label={Text(it)},modifier=Modifier.padding(end=5.dp))}}};item{Text("Blood group")};item{Row{listOf("A+","B+","O+","AB+").forEach{FilterChip(selected=blood==it,onClick={blood=it},label={Text(it)},modifier=Modifier.padding(end=5.dp))}}};item{Button(onClick={if(name.isNotBlank())onSave(Patient("RVT-${System.currentTimeMillis().toString().takeLast(6)}",name,age.toIntOrNull()?:30,sex,blood,phone,village.ifBlank{"Not specified"},"Sadar",Urgency.GREEN,0))},Modifier.fillMaxWidth(),enabled=name.isNotBlank()){Text("Save patient locally")}}}
 }
}

@Composable private fun PatientDetail(p:Patient,onBack:()->Unit,onVitals:()->Unit,onPrescription:()->Unit){
 Column(Modifier.fillMaxSize().padding(16.dp)){TextButton(onClick=onBack){Text("← Back to patients")};Text(p.name,style=MaterialTheme.typography.headlineMedium,fontWeight=FontWeight.Bold);Text("${p.id} • ${p.age} years • ${p.sex}");Spacer(Modifier.height(12.dp));StatusBadge(p.urgency);InfoCard("Patient information","Blood group: ${p.blood}\nPhone: ${p.phone}\nVillage: ${p.village}\nUpazila: ${p.upazila}");InfoCard("Latest triage","NEWS2 demo score: ${p.score}\nStatus: ${p.urgency}\nThis is demonstration data, not a clinical assessment.");Button(onClick=onVitals,Modifier.fillMaxWidth()){Text("Record vitals")};OutlinedButton(onClick=onPrescription,Modifier.fillMaxWidth()){Text("Create prescription")}}
}
@Composable private fun InfoCard(title:String,body:String){Card(Modifier.fillMaxWidth().padding(vertical=6.dp),colors=CardDefaults.cardColors(containerColor=Color.White)){Column(Modifier.padding(14.dp)){Text(title,fontWeight=FontWeight.Bold);Spacer(Modifier.height(6.dp));Text(body)}}}

@Composable private fun VitalsScreen(onBack:()->Unit,onSave:(String,Int)->Unit){
 var patientId by remember{mutableStateOf("RVT-1001")};var rr by remember{mutableStateOf("16")};var spo2 by remember{mutableStateOf("97")};var systolic by remember{mutableStateOf("118")};var pulse by remember{mutableStateOf("82")};var temp by remember{mutableStateOf("36.8")};var oxygen by remember{mutableStateOf(false)};var conscious by remember{mutableStateOf("Alert")};var connected by remember{mutableStateOf(false)};var saved by remember{mutableStateOf(false)}
 val score=remember(rr,spo2,systolic,pulse,temp,oxygen,conscious){news2(rr.toIntOrNull()?:0,spo2.toIntOrNull()?:0,systolic.toIntOrNull()?:0,pulse.toIntOrNull()?:0,temp.toDoubleOrNull()?:0.0,oxygen,conscious)}
 LazyColumn(Modifier.fillMaxSize().padding(16.dp),verticalArrangement=Arrangement.spacedBy(9.dp)){
  item{Row(verticalAlignment=Alignment.CenterVertically){Text("Vitals & NEWS2",style=MaterialTheme.typography.headlineSmall,fontWeight=FontWeight.Bold,modifier=Modifier.weight(1f));TextButton(onClick=onBack){Text("Back")}}}
  item{Card(colors=CardDefaults.cardColors(containerColor=Color.White)){Column(Modifier.padding(14.dp)){Text(if(connected)"Device connected (simulation)" else "BLE devices disconnected",fontWeight=FontWeight.Bold);Text("ESP32 vitals + blood pressure monitor • demo only");Button(onClick={connected=!connected},Modifier.fillMaxWidth()){Text(if(connected)"Disconnect devices" else "Connect demo devices")}}}}
  item{OutlinedTextField(patientId,{patientId=it},Modifier.fillMaxWidth(),label={Text("Patient ID")})}
  item{NumberField("Respiratory rate /min",rr){rr=it}}
  item{NumberField("SpO₂ %",spo2){spo2=it}}
  item{NumberField("Systolic BP mmHg",systolic){systolic=it}}
  item{NumberField("Pulse /min",pulse){pulse=it}}
  item{NumberField("Temperature °C",temp){temp=it}}
  item{Row(verticalAlignment=Alignment.CenterVertically){Checkbox(oxygen,{oxygen=it});Text("Supplemental oxygen")}}
  item{Text("Consciousness")};item{Row{listOf("Alert","Confusion","Voice","Pain","Unresponsive").forEach{FilterChip(selected=conscious==it,onClick={conscious=it},label={Text(it)},modifier=Modifier.padding(end=3.dp))}}}
  item{Card(colors=CardDefaults.cardColors(containerColor=Color(0xFFE5F3F4))){Column(Modifier.padding(16.dp)){Text("NEWS2 demo result",fontWeight=FontWeight.Bold);Text(score.toString(),style=MaterialTheme.typography.displaySmall,color=Teal,fontWeight=FontWeight.Bold);Text("Illustrative score only. Clinical validation required before use.");Text("Escalation band: ${when{score>=7->"RED • urgent clinical review";score>=5->"YELLOW • prompt review";else->"GREEN • continue observation"}}")}}}
  item{Button(onClick={onSave(patientId,score);saved=true},Modifier.fillMaxWidth()){Text("Save measurement locally")};if(saved)Text("Saved to this demo session",color=Green)}
 }
}
@Composable private fun NumberField(title:String,value:String,onValue:(String)->Unit){OutlinedTextField(value,onValue,Modifier.fillMaxWidth(),label={Text(title)},keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Decimal),singleLine=true)}
private fun news2(rr:Int,spo2:Int,sbp:Int,pulse:Int,temp:Double,oxygen:Boolean,conscious:String):Int{
 fun band(v:Int,limits:List<Pair<Int,Int>>):Int=limits.indexOfFirst{v>=it.first&&v<=it.second}.let{if(it<0)0 else it}
 var s=when{rr<=8||rr>=25->3;rr in 21..24->2;rr in 9..11->1;else->0}
 s+=when{spo2<=91->3;spo2<=93->2;spo2<=95->1;else->0}
 s+=when{sbp<=90||sbp>=220->3;sbp in 91..100->2;sbp in 101..110->1;else->0}
 s+=when{pulse<=40||pulse>=131->3;pulse in 111..130->2;pulse in 41..50||pulse in 91..110->1;else->0}
 s+=when{temp<=35.0->3;temp>=39.1->2;temp in 38.1..39.0->1;temp in 36.1..38.0->0;else->2}
 if(oxygen)s+=2
 if(conscious!="Alert")s+=3
 return s
}

@Composable private fun PrescriptionScreen(onBack:()->Unit){
 var diagnosis by remember{mutableStateOf("Acute febrile illness")};var medicine by remember{mutableStateOf("")};var dosage by remember{mutableStateOf("1+0+1")};var duration by remember{mutableStateOf("5d")};var items by remember{mutableStateOf(listOf<String>())};var preview by remember{mutableStateOf(false)}
 val drugs=listOf("Paracetamol • 500 mg","ORS • Sachet","Amoxicillin • 500 mg","Omeprazole • 20 mg","Cetirizine • 10 mg","Azithromycin • 500 mg","Salbutamol • 2 mg","Zinc sulfate • 20 mg","Metformin • 500 mg","Amlodipine • 5 mg","Losartan • 50 mg","Atorvastatin • 10 mg","Ibuprofen • 400 mg","Cefixime • 200 mg","Doxycycline • 100 mg","Folic acid • 5 mg","Ferrous sulfate • 200 mg","Calcium • 500 mg","Vitamin D3 • 1000 IU","Domperidone • 10 mg","Loratadine • 10 mg","Montelukast • 10 mg","Ciprofloxacin • 500 mg","Metronidazole • 400 mg","Clotrimazole • 1%","Hydrocortisone • 1%","Aspirin • 75 mg","Clopidogrel • 75 mg","Gliclazide • 80 mg","ORS • Ready mix")
 LazyColumn(Modifier.fillMaxSize().padding(16.dp),verticalArrangement=Arrangement.spacedBy(9.dp)){
  item{Row(verticalAlignment=Alignment.CenterVertically){Text("Prescription composer",style=MaterialTheme.typography.headlineSmall,modifier=Modifier.weight(1f));TextButton(onClick=onBack){Text("Back")}}}
  item{OutlinedTextField(diagnosis,{diagnosis=it},Modifier.fillMaxWidth(),label={Text("Diagnosis / ICD-10")})}
  item{Text("Medicine formulary • 30 demo entries",fontWeight=FontWeight.Bold)}
  item{OutlinedTextField(medicine,{medicine=it},Modifier.fillMaxWidth(),label={Text("Search medicine")})}
  item{Column{drugs.filter{it.contains(medicine,true)}.take(6).forEach{TextButton(onClick={medicine=it}){Text(it)}}}}
  item{Text("Dosage schedule")};item{Row{listOf("1+0+1","1+1+1","0+0+1").forEach{FilterChip(selected=dosage==it,onClick={dosage=it},label={Text(it)},modifier=Modifier.padding(end=6.dp))}}}
  item{Text("Duration")};item{Row{listOf("3d","5d","7d","14d").forEach{FilterChip(selected=duration==it,onClick={duration=it},label={Text(it)},modifier=Modifier.padding(end=6.dp))}}}
  item{Button(onClick={if(medicine.isNotBlank())items=items+("$medicine • $dosage • $duration")},Modifier.fillMaxWidth()){Text("Add medicine")}}
  items.forEachIndexed{index,medLine->item{Card(colors=CardDefaults.cardColors(containerColor=Color.White)){Row(Modifier.padding(12.dp),verticalAlignment=Alignment.CenterVertically){Text(medLine,Modifier.weight(1f));IconButton(onClick={items=items.filterIndexed{i,_->i!=index}}){Icon(Icons.Default.Delete,null)}}}}}
  item{OutlinedButton(onClick={preview=!preview},Modifier.fillMaxWidth()){Text(if(preview)"Hide preview" else "Preview prescription")}}
  if(preview)item{InfoCard("Prescription preview","Patient: Abdul Karim\nDiagnosis: $diagnosis\n${items.joinToString("\n")}\n\nDEMO ONLY — not a valid prescription.")}
 }
}

@Composable private fun PrescriptionListScreen(role:UserRole){LazyColumn(Modifier.fillMaxSize().padding(16.dp),verticalArrangement=Arrangement.spacedBy(10.dp)){item{Text("Prescriptions",style=MaterialTheme.typography.headlineSmall,fontWeight=FontWeight.Bold)};items(listOf("RXP-2401 • Dr. Tanvir Ahmed • 09 Dec 2026","RXP-2398 • Rahima Akter • 07 Dec 2026","RXP-2391 • Dr. Tanvir Ahmed • 03 Dec 2026")){InfoCard(it,"Paracetamol 500 mg • 1+0+1 • 5 days\nORS • As directed\nStatus: Demo record")}}}
@Composable private fun TriageScreen(patients:List<Patient>,onSelect:(Patient)->Unit){
 var filter by remember{mutableStateOf("ALL")}
 Column(Modifier.fillMaxSize().padding(16.dp)){Text("Triage queue",style=MaterialTheme.typography.headlineSmall,fontWeight=FontWeight.Bold);Row{listOf("ALL","RED","YELLOW","GREEN").forEach{FilterChip(selected=filter==it,onClick={filter=it},label={Text(it)},modifier=Modifier.padding(end=4.dp))}};LazyColumn(verticalArrangement=Arrangement.spacedBy(8.dp)){items(patients.filter{filter=="ALL"||it.urgency.name==filter}.sortedBy{when(it.urgency){Urgency.RED->0;Urgency.YELLOW->1;Urgency.GREEN->2}}){PatientRow(it,{onSelect(it)})}}}
}
@Composable private fun DiagnosisScreen(){LazyColumn(Modifier.fillMaxSize().padding(16.dp),verticalArrangement=Arrangement.spacedBy(10.dp)){item{Text("Diagnosis & health history",style=MaterialTheme.typography.headlineSmall,fontWeight=FontWeight.Bold)};item{InfoCard("09 Dec 2026 • Acute febrile illness","ICD-10: R50.9\nClinician: Dr. Tanvir Ahmed\nFollow-up: 14 Dec 2026")};item{Text("Vitals timeline",style=MaterialTheme.typography.titleMedium,fontWeight=FontWeight.Bold)};items(listOf("SpO₂ 97% • Pulse 82 bpm","Temperature 36.8 °C","Blood pressure 118/76 mmHg","Respiratory rate 16/min","NEWS2 demo score 1")){InfoCard("Recent measurement",it)}}}
@Composable private fun QrCardScreen(p:Patient){Column(Modifier.fillMaxSize().padding(20.dp),horizontalAlignment=Alignment.CenterHorizontally,verticalArrangement=Arrangement.Center){Icon(Icons.Default.QrCode2,null,tint=Teal,modifier=Modifier.size(150.dp));Text("RVT DIGITAL PATIENT CARD",style=MaterialTheme.typography.labelLarge,color=Teal);Text(p.name,style=MaterialTheme.typography.headlineSmall,fontWeight=FontWeight.Bold);Text(p.id);Text("Serial: RVT-CARD-001");StatusBadge(Urgency.GREEN);Spacer(Modifier.height(12.dp));Text("QR placeholder • demo payload only",color=Color.Gray);Text("No cryptographic verification performed.",style=MaterialTheme.typography.bodySmall,color=Red)}}
@Composable private fun SyncScreen(pending:Int,message:String,onSync:()->Unit){Column(Modifier.fillMaxSize().padding(16.dp),verticalArrangement=Arrangement.spacedBy(12.dp)){Text("Synchronization",style=MaterialTheme.typography.headlineSmall,fontWeight=FontWeight.Bold);InfoCard("Connection status","Offline-first local mode\nBackend requests are disabled.");Metric("Pending records",pending.toString(),Yellow);Text(message);Button(onClick=onSync,Modifier.fillMaxWidth()){Icon(Icons.Default.Sync,null);Text(" Sync now (simulate)")};Text("This demo changes local sync status only. No network request is made.",style=MaterialTheme.typography.bodySmall,color=Color.Gray)}}
