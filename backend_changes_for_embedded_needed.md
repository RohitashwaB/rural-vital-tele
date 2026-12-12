# Backend Changes Required for Embedded & Mobile Integration

## 1. Overview & Purpose
The frontend web dashboard (`kinetix-web-app`) has been fully migrated from static mock data to live telemetry processing, and all core UI modules are prepared for dynamic multi-sensor data. However, the **Embedded Hardware Firmware (ESP32)** and **Backend API/Database layer** require updates to unlock full real-time data pipelines, dual-arm kinematics, and live calibration persistence.

---

## 2. Telemetry Ingestion & Serial/BLE Packet Schema
Currently, the web serial parser expects a standard 3-axis accelerometer/gyroscope payload (`ax`, `ay`, `az`, `gx`, `gy`, `gz`). To support the upgraded **3D Bio-Digital Twin** and **21-Point Muscle Activation Heatmap**, the backend/firmware ingest pipeline must expand its telemetry payload.

### Required Payload Expansion
* **Dual-Arm IMU Support:** Separate sensor streams for Left and Right arms (or multi-node BLE/WebSocket multiplexing) to eliminate mirrored assumptions on the frontend.
* **sEMG (Surface Electromyography) Channels:** Add normalized muscle activation channels (`emg_bicep`, `emg_tricep`, `emg_delt_ant`, `emg_forearm`, etc., scaled `0.0` to `1.0`) so the SVG muscle heatmap reflects actual neuromuscular firing rather than kinematic estimation.
* **Grip & Load Telemetry:** Integrate load-cell or strain-gauge force values (`grip_force_kg` or `load_n`) to validate progressive overload calculations on the backend.
* **Timestamp Synchronization:** Enforce hardware monotonic timestamps (`timestamp_ms`) on every packet to allow accurate frame interpolation and latency jitter calculation.

### Target JSON / WebSocket Payload Format
```json
{
  "device_id": "KX-ESP32-001",
  "timestamp_ms": 1733980320150,
  "arm": "right",
  "imu": {
    "ax": 0.12, "ay": 9.78, "az": 0.45,
    "gx": 0.01, "gy": -0.04, "gz": 0.02,
    "quat": [0.998, 0.012, -0.034, 0.045]
  },
  "emg": {
    "bicep_brachii": 0.78,
    "tricep_brachii": 0.14,
    "anterior_deltoid": 0.42,
    "brachioradialis": 0.55
  },
  "force_n": 145.2,
  "battery_pct": 88
}
```

---

## 3. On-Device Sensor Fusion (Madgwick / Mahony Filter)
* **Issue:** Raw accelerometer + gyroscope integration over browser serial/BLE suffers from drift and gimbal lock during rapid concentric/eccentric phases.
* **Required Backend/Firmware Change:** Compute unit quaternions (`[w, x, y, z]`) directly on the ESP32 using a Madgwick or Mahony AHRS filter at $\ge 100\text{ Hz}$, downsampling transmission to $50\text{–}60\text{ Hz}$ for the client apps.
* **Impact:** Allows the Three.js skeletal rig (Web) and React Native 3D/2D arm canvas (Mobile) to render smooth, drift-free 3D joint rotations without heavy client-side matrix math.

---

## 4. REST & WebSocket API Endpoints Needed

### A. Real-Time Streaming (`WS /ws/telemetry/{session_id}`)
* **Purpose:** Bi-directional WebSocket channel for streaming live sensor packets from mobile/edge gateways to the web dashboard (enabling coach/remote monitoring) and sending haptic/LED feedback commands back to the ESP32.
* **Downlink Commands (Backend $\rightarrow$ ESP32):**
  * `{"cmd": "CALIBRATE_ZERO"}` — Triggers hardware tare/zero-offset calibration.
  * `{"cmd": "HAPTIC_ALERT", "pattern": "FORM_DRIFT"}` — Triggers vibration motor on the wearable when form deviation exceeds threshold.

### B. Calibration Profile Persistence (`POST` & `GET /api/v1/users/{user_id}/calibration`)
* **Issue:** Currently, anatomical calibration offsets (resting neutral angles, max ROM bounds, user limb segment lengths) are stored only in browser `localStorage` (`kinetix_calibration_v1`).
* **Required Endpoint:**
  * `POST /api/v1/users/{user_id}/calibration`: Saves baseline quaternion offsets, min/max elbow flexion angles, and MVC (Maximum Voluntary Contraction) EMG baselines.
  * `GET /api/v1/users/{user_id}/calibration`: Fetches user calibration upon login across both Web and Mobile clients.

### C. Workout Session & Rep Telemetry Storage (`POST /api/v1/sessions`)
* **Purpose:** Persist completed sets, rep-by-rep concentric/eccentric tempo (`tempo_concentric_ms`, `tempo_eccentric_ms`), peak velocity, form score (`0–100`), and time-series kinematic arrays for the AI Coach and Analytics views.

---

## 5. Edge Cases & Hardware Reliability Requirements
1. **Packet Framing & Checksums:** If streaming over UART/Serial or BLE NUS (Nordic UART Service), append a CRC-8 or newline-delimited JSON (`\n`) framing guard so partial buffer reads do not crash the JSON parser.
2. **Reconnection & Ring Buffer:** Implement a 5-second circular buffer on the ESP32 so brief BLE dropouts during high-velocity movements do not lose rep completion peaks.
3. **Battery & Thermal Telemetry:** Broadcast battery voltage/percentage and MCU temperature every 10 seconds (`status` packet) so the frontend hardware badge can warn users before low-voltage sensor drift occurs.