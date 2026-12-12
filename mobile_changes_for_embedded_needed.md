# Mobile App Changes Required for Embedded & Ecosystem Integration

## 1. Overview & Purpose
The Kinetix Mobile Companion App (Expo / React Native) serves as the primary **field telemetry bridge** between the ESP32 wearable hardware and the cloud/web platform, as well as the standalone workout tracker for athletes. Because mobile browsers lack native Web Serial API support, the mobile app must handle **BLE (Bluetooth Low Energy)** hardware communication, local offline caching, and real-time UI feedback.

---

## 2. BLE Hardware Communication Layer (`react-native-ble-plx`)
Unlike the web dashboard (which uses Web Serial / WebSocket), the mobile app must connect directly to the ESP32 wearable over BLE.

### Required BLE Service & Characteristics
* **Service UUID:** `4fafc201-1fb5-459e-8fcc-c5c9c331914b` (Kinetix Telemetry Service)
* **Telemetry Notify Characteristic (`TX`):** `beb5483e-36e1-4688-b7f5-ea07361b26a8`
  * Subscribe via `monitorCharacteristicForDevice`.
  * Parse incoming UTF-8 or binary-packed packets at $50\text{ Hz}$.
  * Implement a rolling buffer to handle packet fragmentation when MTU size is negotiated below payload length (request MTU $\ge 247$ bytes on Android/iOS connection).
* **Command Write Characteristic (`RX`):** `1c95d5e3-d8f7-413a-bc3d-7a2e5d7be87e`
  * Send calibration triggers (`CALIBRATE_ZERO`) and form-correction haptic pulses (`HAPTIC_ALERT`) from the mobile workout screen to the wearable.

---

## 3. Shared Kinematic Engine & Rep Detection Parity
To ensure an athlete gets identical rep counts, ROM angles, and form scores whether they use the Web Dashboard or the Mobile App, the kinematic math must match the web implementation (`src/utils/kinematics.ts` & `src/hooks/useRepCounter.ts`).

### Required Mobile Implementations
1. **Quaternion-to-Euler & Joint Angle Solver:**
   * Convert incoming ESP32 quaternions (`[w, x, y, z]`) into elbow flexion/extension ($0^\circ\text{–}150^\circ$), shoulder abduction, and wrist pronation/supination angles.
   * Apply the user's saved calibration baseline offset before feeding angles into the state machine.
2. **4-Phase Rep State Machine (`IDLE` $\rightarrow$ `CONCENTRIC` $\rightarrow$ `PEAK_HOLD` $\rightarrow$ `ECCENTRIC`):**
   * Mirror the exact hysteresis thresholds used on the web (`MIN_ROM_THRESHOLD`, concentric velocity threshold, and eccentric tempo tracking) so partial reps are flagged consistently.
3. **60 FPS Animation Bridge (`react-native-reanimated`):**
   * **CRITICAL:** Never push $50\text{ Hz}$ BLE telemetry directly into React `useState`, as it will cause JS thread bridge saturation and UI frame drops.
   * Write incoming joint angles and EMG intensities into Reanimated `SharedValue` containers (`useSharedValue`) to drive the live SVG Muscle Heatmap and joint gauge animations smoothly on the UI thread.

---

## 4. Offline-First Sync & Cloud Relay
* **Local Persistence (`expo-sqlite` or `MMKV`):**
  * Store active workout sets, rep metrics, and raw kinematic summaries locally on the device immediately upon set completion so zero data is lost in gyms with poor cellular/Wi-Fi reception.
* **Background Sync Queue:**
  * Automatically flush cached sessions and updated calibration profiles to `POST /api/v1/sessions` and `POST /api/v1/users/{id}/calibration` once network connectivity is restored.
* **Live Coach Relay (Optional WebSocket Uplink):**
  * When "Live Broadcast" is toggled on mobile, forward throttled ($20\text{ Hz}$) BLE packets to `WS /ws/telemetry/{session_id}` so a trainer viewing the web dashboard can monitor the athlete's 3D Digital Twin in real time.

---

## 5. Mobile UX & Hardware Safety Requirements
* **Auto-Reconnect Watchdog:** If the ESP32 disconnects mid-set, pause the active set timer, display a non-blocking reconnecting banner, and automatically re-subscribe to BLE notifications within 3 seconds of signal recovery.
* **Haptic & Audio Cues (`expo-haptics` + `expo-speech`):**
  * Trigger distinct phone haptics on rep completion (`ImpactFeedbackStyle.Medium`) and form breakdown (`NotificationFeedbackType.Warning`), paired with optional voice cues (e.g., *"Slow down eccentric phase"*).
* **Keep-Awake Enforcement (`expo-keep-awake`):** Activate screen wake-lock during active live-sensor workout sessions so iOS/Android do not suspend BLE background notifications mid-set.