# Progress

## SJF native tests
```
T1 PASS: a_start=2005000 starve_promotions=1
ALL OK
T2 PASS: a_start=395000
ALL OK
```

## esp32_sim build (ESP-IDF 6.1.1)
```
Processing esp32_sim (platform: espressif32; board: esp32dev; framework: espidf)
--------------------------------------------------------------------------------
Verbose mode can be enabled via `-v, --verbose` option
CONFIGURATION: https://docs.platformio.org/page/boards/espressif32/esp32dev.html
PLATFORM: Espressif 32 (9.0.0) > Espressif ESP32 Dev Module
HARDWARE: ESP32 240MHz, 320KB RAM, 4MB Flash
DEBUG: Current (cmsis-dap) External (cmsis-dap, esp-bridge, esp-prog, iot-bus-jtag, jlink, minimodule, olimex-arm-usb-ocd, olimex-arm-usb-ocd-h, olimex-arm-usb-tiny-h, olimex-jtag-tiny, tumpa)
PACKAGES: 
 - framework-espidf @ 4.60101.0 (6.1.1) 
 - tool-cmake @ 3.30.2 
 - tool-esp-rom-elfs @ 0.0.1+20241011 
 - tool-esptool @ 2.50400.0 (5.4.0) 
 - tool-ninja @ 1.7.1 
 - tool-riscv32-esp-elf-gdb @ 12.1.0+20221024 
 - tool-xtensa-esp-elf-gdb @ 12.1.0+20221024 
 - toolchain-esp32ulp @ 1.23800.240113 (2.38.0) 
 - toolchain-xtensa-esp-elf @ 15.2.0+20251204
Reading CMake configuration...
Warning! Flash memory size mismatch detected. Expected 4MB, found 2MB!
Please select a proper value in your `sdkconfig.defaults` or via the `menuconfig` target!
LDF: Library Dependency Finder -> https://bit.ly/configure-pio-ldf
LDF Modes: Finder ~ chain, Compatibility ~ soft
Found 6 compatible libraries
Scanning dependencies...
Dependency Graph
|-- core
Building in release mode
Retrieving maximum program size .pio/build/esp32_sim/firmware.elf
Checking size .pio/build/esp32_sim/firmware.elf
Advanced Memory Usage is available via "PlatformIO Home > PlatformIO Home > Project Inspect"
RAM:   [=         ]  11.5% (used 37648 bytes from 327680 bytes)
Flash: [==        ]  18.6% (used 194545 bytes from 1048576 bytes)
========================= [SUCCESS] Took 23.77 seconds =========================

Environment    Status    Duration
-------------  --------  ------------
esp32_sim      SUCCESS   00:00:23.766
========================= 1 succeeded in 00:00:23.766 =========================
```
