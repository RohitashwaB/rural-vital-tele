# Kinetix Platform: What We Did, How We Did It & Why (Wire-Testing Handoff Guide)

## 1. Executive Summary: What We Did
We transformed the **Kinetix Web Platform** from a static prototype into a fully interactive, telemetry-driven biomechanical analysis and workout tracking suite, and established the complete architectural blueprint for the **Expo/React Native Mobile Companion App**.

Specifically, we completed:
1. **Live Telemetry & Serial/Simulator Pipeline:** Replaced hardcoded dashboard metrics with a real-time data ingestion pipeline supporting both physical Web Serial hardware and a built-in deterministic Biomechanical Simulator.
2. **Interactive 3D Bio-Digital Twin & 21-Point Muscle Heatmap:** Built a real-time skeletal visualization and SVG neuromuscular activation map driven by live joint angles and angular velocity.
3. **Automated 4-Phase Rep Counter & Form Analyzer:** Implemented real-time rep segmentation, concentric/eccentric tempo timing, ROM (Range of Motion) validation, and real-time form scoring.
4. **Anatomical Calibration Wizard & Profile Persistence:** Built a guided multi-step calibration flow (`Neutral Hang` $\rightarrow$ `Max Flexion` $\rightarrow$ `Threshold Lock`) saved locally and ready for backend sync.
5. **AI Biomechanics Coach & Analytics Suite:** Integrated contextual workout diagnostics, historical progression charts, and session replay tools.
6. **Mobile Handoff Architecture:** Specified the complete Expo/React Native port, design system tokens, navigation structure, and native BLE/Reanimated performance architecture.

---

## 2. How We Did It (Technical Architecture)

### A. Unified Telemetry State & Hook Architecture
* **How:** We centralized hardware connection, packet parsing, and simulation fallback inside dedicated hooks/providers (`useSerialTelemetry` / `TelemetryContext`). Incoming packets are normalized into a strict TypeScript interface (`TelemetryFrame`) containing timestamps, accelerometer/gyroscope vectors, derived joint angles, and angular velocity.
* **Why:** Decoupling raw transport (Web Serial vs. Simulator vs. future WebSocket/BLE) from UI components ensures that every chart, 3D model, and rep counter works identically regardless of whether physical hardware is plugged in.

### B. 4-Phase Kinematic Rep State Machine (`useRepCounter`)
* **How:** Using angular position ($\theta$) and angular velocity ($\omega = d\theta/dt$) with low-pass smoothing, the state machine transitions cleanly across `IDLE` $\rightarrow$ `CONCENTRIC` $\rightarrow$ `PEAK_HOLD` $\rightarrow$ `ECCENTRIC`. It measures phase durations in milliseconds, checks peak flexion against the user's calibrated target, and flags momentum cheating (excessive spike in $\omega$ at the start of concentric lift).
* **Why:** Simple peak-detection algorithms miscount half-reps and jitter noise. A velocity-gated state machine accurately isolates true muscular work and quantifies tempo control.

### C. 3D Bio-Digital Twin & Neuromuscular Heatmap
* **How:**
  * **3D Twin:** Uses Three.js / React Three Fiber to bind calibrated joint angles to hierarchical arm bone transforms (`Shoulder` $\rightarrow$ `UpperArm` $\rightarrow$ `Forearm` $\rightarrow$ `Hand`), rendering real-time form-deviation color cues (Cyan = optimal plane, Amber/Rose = drift/cheating).
  * **Muscle Heatmap:** Custom multi-layer SVG anatomical paths mapped to dynamic HSL/opacity intensity shaders driven by joint angle + load torque distribution across 21 muscle groups.
* **Why:** Athletes and physical therapists need immediate visual feedback on *which* muscle heads are taking the load and *where* joint alignment breaks down during fatigue.

### D. Calibration Engine
* **How:** Captures baseline neutral angle ($\theta_0$) and maximum flexion angle ($\theta_{\max}$) over a 2-second sampling window to eliminate sensor mounting tilt, saving the calibration matrix to versioned storage (`kinetix_calibration_v1`).
* **Why:** No two users strap an IMU wearable onto their forearm at the exact same angle. Relative delta calibration guarantees accurate anatomical angles without requiring millimeter-precise strap placement.

---

## 3. Teammate Wire-Testing Guide (Step-by-Step)

Use this checklist to verify the entire system end-to-end across **Simulator Mode**, **Hardware Serial/BLE**, and **Mobile Integration**.

### Test 1: Web Dashboard in Simulator Mode (Zero Hardware Required)
1. **Launch Web App:** Start the dev server (`npm run dev`) and open the dashboard.
2. **Start Simulator:** Click **"Connect Hardware"** $\rightarrow$ select **"Virtual Biomechanical Simulator"** (or toggle Demo Stream).
3. **Verify Live Telemetry:**
   * Confirm the 3D Bio-Digital Twin arm smoothly performs bicep curls at ~30–45 RPM.
   * Confirm the **21-Point Muscle Heatmap** dynamically illuminates the *Biceps Brachii* and *Brachioradialis* during flexion and dims during extension.
   * Confirm the **Live Telemetry Chart** plots smooth angle and velocity curves at 60 FPS without UI lag.
4. **Verify Rep Counter:**
   * Watch the Rep Counter transition through `CONCENTRIC` $\rightarrow$ `PEAK` $\rightarrow$ `ECCENTRIC` and increment the rep total upon full extension.
   * Verify concentric/eccentric tempo timers (e.g., `1.2s / 2.4s`) and Form Score (`0–100%`) update after each rep.

### Test 2: Calibration Wizard & Persistence
1. Navigate to the **Calibration** view/modal.
2. Follow the prompts: hold neutral position (`0°` baseline) and capture max flexion (`~140°`).
3. Save calibration and **refresh the browser page**.
4. **Pass Criteria:** Reloaded dashboard retains your custom baseline offsets and applies them immediately to the 3D Twin and Rep Counter thresholds.

### Test 3: Physical ESP32 Hardware Wire-Test (Web Serial)
1. Flash the ESP32 with newline-delimited JSON output at `115200` baud matching the schema in `backend_changes_for_embedded_needed.md`.
2. Connect ESP32 via USB to Chrome/Edge desktop browser.
3. Click **"Connect Hardware"** $\rightarrow$ **"Web Serial (USB)"** $\rightarrow$ select the `CP210x` / `CH340` / `USB JTAG` serial port.
4. **Pass Criteria:**
   * Connection badge turns **Emerald Green (`CONNECTED`)** with live Hz rate displayed (`50–60 Hz`).
   * Moving the physical sensor board rotates the 3D Twin arm in real time with $< 50\text{ ms}$ perceived latency.
   * Unplugging the USB cable gracefully triggers the `DISCONNECTED` state without crashing the React tree.

### Test 4: Mobile App & Backend API Wire-Test (Once Implemented)
1. **BLE MTU & Stream Check:** Pair the Expo Dev Client app with the ESP32 over BLE. Verify MTU negotiates $\ge 247$ bytes and incoming telemetry drives Reanimated `SharedValue` gauges at 60 FPS without JS thread drops.
2. **End-to-End Cloud Sync:** Complete a 5-rep set on Mobile $\rightarrow$ verify `POST /api/v1/sessions` returns `201 Created` $\rightarrow$ open Web Dashboard Analytics and confirm the newly completed mobile workout set appears in historical charts.
3. **Haptic Command Loop:** Trigger excessive swing/momentum during a curl $\rightarrow$ verify the backend/app sends `{"cmd": "HAPTIC_ALERT"}` and the wearable vibration motor pulses within $150\text{ ms}$.