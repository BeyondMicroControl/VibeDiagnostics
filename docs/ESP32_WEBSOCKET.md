# Oscilloscope Studio over Wi-Fi

Safari opens the local [scope console](../tools/Oscilloscope.html). The ESP32-S3 hosts a WebSocket on port 81 and either creates a dedicated Wi-Fi network or joins your router. No application server, USB driver or helper runs on the Mac. The board supports one connection at a time.

| Studio target | What the ESP32 does | Expected identification |
| --- | --- | --- |
| Simulator | Generates two synthetic traces entirely on the board | BeyondMicroControl,ESP32-S3-SIM,SIM001,1.0 |
| Rigol USB | Acts as USB host and forwards SCPI to the rear USB Device port | The scope's own DS1202Z-E identity and serial number |

The simulator never forwards commands to USB. The Rigol target never substitutes synthetic data. Treat the physical bridge as experimental until the checks below pass on your board and instrument.

## Onboard Wi-Fi indicator

The RGB LED stays red until the ESP32 has a router connection and IP address, or a client joins its own access point. Each connection produces four green flashes in one second (125 ms on, 125 ms off), then the LED goes dark. Losing Wi-Fi immediately restores red. Opening or closing a Studio session does not affect the LED.

The default is GPIO38 for [DevKitC-1 v1.1](https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32s3/esp32-s3-devkitc-1/user_guide_v1.1.html). For the original board put `#define VIBE_RGB_PIN 48` in BenchConfig.h before uploading. The separate power LED stays on.

## Optional 96 × 16 OLED

An SSD1306-based, four-pin I²C 96 × 16 OLED can show the bridge's network information without a serial monitor. Power off before wiring and check the labels: pin order varies between modules.

| OLED | ESP32-S3 DevKitC-1 |
| --- | --- |
| VCC | 3.3 V |
| GND | GND |
| SDA | GPIO8 |
| SCL | GPIO9 |

Use a 3.3 V supply and 3.3 V I²C pull-ups. GPIO19 and GPIO20 are reserved for native USB host. Check that the selected pins are free on your particular board and attachments.

Install **U8g2 by oliver** using Arduino Library Manager, and add `#define VIBE_OLED_ENABLE 1` to `firmware/VibeScope/BenchConfig.h` (create the local file if needed). The feature is off by default, so the library is not needed for existing builds. Optional settings in the same file are `VIBE_OLED_SDA`, `VIBE_OLED_SCL`, and the **7-bit** `VIBE_OLED_ADDRESS` (default `0x3c`). Restart after uploading. If no display responds at the chosen address, the bridge continues without it and serial output remains available.

The display cycles every five seconds between the numeric IP address (WebSocket port 81) and the eight-digit Rigol pairing code. In access-point mode a third screen shows the newly generated 16-character Wi-Fi password; join SSID `VibeScope-S3`. In router mode it shows `Connecting...` until an IP is assigned and updates after a network change. The router's saved passphrase is never displayed. Screen changes may pause during a blocking instrument transfer. The code and AP password are visible to anyone near the display; use it in a trusted location.

This uses the U8g2 SSD1306 96×16 ER profile. Generic modules may use a different controller or panel mapping; an I²C address response alone does not establish compatibility. Verify the display, its full text and orientation on your actual module; use Serial Monitor as a fallback.

## Choose the Wi-Fi mode

The board starts as an access point when it has no saved router credentials. No network name or passphrase belongs in the source files. Remove old Wi-Fi definitions from any local BenchConfig.h before uploading. The optional BenchConfig.h can set VIBE_RIGOL_CODE and VIBE_RGB_PIN.

### Join a router through Serial Monitor

1. Upload the firmware as described below. Disconnect Studio and open the UART Serial Monitor at **115200 baud**. Select **Newline**, **Carriage return** or **Both NL & CR**.
2. Send `WIFI` on its own line. At each prompt send one value without quotes. Enter the 2.4 GHz router SSID (1–32 bytes), then the personal Wi-Fi passphrase (8–63 bytes). Spaces are preserved. An empty line cancels entry. The prompt expires after two minutes of inactivity.
3. The board saves the pair in ESP32 Preferences (NVS) and restarts. Settings survive power loss. They are saved before authentication. If the board cannot join, send `WIFI` again to correct them, even while it retries.
4. Send `FORGET` at the command prompt to clear the saved pair and restart in access-point mode. Disconnect Studio first because a restart terminates active sessions.

The sketch does not echo the router credentials. Serial Monitor may show or retain sent text. Use a private terminal and keep physical access controlled. Standard NVS storage should be treated as unencrypted. FORGET removes the active setting without guaranteeing forensic erasure.

The board obtains an address via DHCP. Keep the Mac on the same LAN. In Studio use **ws://vibescope.local:81** or the numeric endpoint printed by Serial Monitor. If multicast DNS fails, use the IP address or reserve a DHCP address on the router. Guest network isolation can prevent access.

The ESP32 retries joining the router without starting an access point. If the connection drops or the IP changes, reconnect Studio manually after Wi-Fi returns. Send `FORGET` to return to access-point mode without uploading again.

## 1. Upload the sketch

1. Download the whole branch and unzip it. Keep all files in [firmware/VibeScope](../firmware/VibeScope) together. Open [VibeScope.ino](../firmware/VibeScope/VibeScope.ino) in Arduino IDE.
2. Install **esp32 by Espressif Systems** in Boards Manager and **WebSockets by Markus Sattler** in Library Manager. The target versions are [3.3.5](https://github.com/espressif/arduino-esp32/releases/tag/3.3.5) and [2.7.2](https://github.com/Links2004/arduinoWebSockets/releases/tag/2.7.2). The core supplies the ESP-IDF USB Host Library.
3. Select **ESP32S3 Dev Module**, **16 MB flash**, **OPI PSRAM**, **USB CDC On Boot disabled** and **UART0** upload. Leave native USB free of TinyUSB device, DFU and MSC functions. Use the board's **USB-to-UART** connector for programming, power and logs. Leave the Rigol unplugged during this test.
4. Open Serial Monitor at **115200 baud** and press Reset. Record the endpoint and eight-digit Rigol code. Access-point mode also prints its Wi-Fi password. The large reply buffer should report 2097152 bytes. If it reports 4096, check OPI PSRAM before attempting screenshots.

## 2. Verify the Wi-Fi link without the scope

1. In router mode stay on your LAN. In access-point mode join **VibeScope-S3** on the Mac. Use the Wi-Fi password printed at boot. This network has no Internet access. Stay on it during the test.
2. Open the downloaded **tools/Oscilloscope.html** in Safari from Finder, or choose **Scope console** in the local test bench. Use the local file for the board's plain WebSocket. The HTTPS edition requires a trusted secure WebSocket endpoint.
3. Choose **Wi-Fi · WebSocket**, enter **`ws://192.168.4.1:81`** (or the base endpoint printed by the board), select **Simulator** and click **Connect Wi-Fi**. Studio appends the target path. Allow local network access if prompted. Connection settings stay in this page. No connection is attempted at startup.
4. Check the identity, then use **Import JSON / SCPI** with [data/read-only.json](../data/read-only.json), review it and click **Run script**. Both channel display queries should return 1, the initial timebase 0.001, trigger state RUN and error code 0.
5. Click **Capture / acquire**. Expect 1,200 samples per channel, CH1 at 1 kHz (sine, 2 V peak-to-peak) and CH2 at 500 Hz (square, 1.5 V peak-to-peak). Change **Source** to inspect each channel. Simulator captures are labelled, and CSV and JSON filenames start with `simulated-`. Screenshots and physical zoom are unavailable. Press **Run** to resume.
6. In the simulator try `:CHAN2:DISP OFF;:TIM:SCAL 0.0005` and then `:CHAN2:DISP?;:TIM:SCAL?`. Expect `0;0.0005`. A capture now skips CH2. Use `*RST` **only on the simulator** to restore the initial state. Disconnect before switching targets.

## 3. Connect the rear Rigol USB port

The ESP32-S3 is the **USB host**. The DS1202Z-E is the **USB device**. Use **Utility → IO Setting → USB Device → Computer** on the Rigol. Leave its front USB host socket unused.

**Check VBUS before connecting.** The [official DevKitC-1 v1.1 schematic, sheet 2](https://dl.espressif.com/dl/schematics/SCH_ESP32-S3-DevKitC-1_V1.1_20221130.pdf) shows the native port's VBUS feeding the board through a diode. Powering the board over UART does not provide a host supply through that diode. A passive OTG plug alone cannot supply the missing 5 V. Third-party N16R8 boards can have different connector and power circuits.

For the official board, one option is a short USB-A host breakout with a separate, regulated, current-limited 5 V VBUS supply and reverse-current protection. Wire with power removed. Keep the board's native USB connector empty when using the header pins.

| USB-A female breakout | Connection |
| --- | --- |
| Pin 1, VBUS | Protected 5 V output to the USB device only |
| Pin 2, D− | GPIO19 |
| Pin 3, D+ | GPIO20 |
| Pin 4, GND | DevKit GND and VBUS supply return |

Keep D+ and D− short and together. Use a standard USB-A to USB-B data cable from this host socket to the rear Rigol port. Verify polarity and about 5 V from pin 1 to pin 4 before plugging in the instrument. Keep the external 5 V output isolated from the board's 5 V rail and the Mac's USB supply. Never apply 5 V to a GPIO. Do not connect a computer to the board's native USB data pair while hosting the scope. A purpose-built powered USB host adapter that supplies downstream VBUS and blocks upstream backfeed is another option. This sketch targets a direct connection without a USB hub.

### No-solder USB-C check

A USB-C to USB-B data cable is suitable if the native USB-C port supports host operation and supplies downstream 5 V. Verify this in the exact board schematic or with a USB-C tester that presents a sink on CC. An empty USB-C port can legitimately read zero volts. A successful firmware start cannot verify VBUS. Keep power and Serial Monitor on the separate UART port. Do not bridge the two ports’ power pins or use a passive power injection cable.

## 4. Check the real instrument

Before connecting Studio, use Serial Monitor at 115200 baud with Newline. Finish or cancel any Wi-Fi prompt first. Send `USB` to print the host state without issuing SCPI. Connecting the scope should print the enumerated vendor and product IDs and the claimed interface and endpoints. If no device appears, check the cable, power and port selection. An unsupported ID or missing bulk interface is reported separately.

Send `*IDN?` to read the physical instrument identity and elapsed time. This works independently of the router and never queries the simulator. The command is blocked while Studio owns the Rigol. A failed transfer requires disconnecting and reconnecting the USB cable. The identity contains the instrument serial number, which you can redact when sharing the log.


1. Look for **Rigol USBTMC ready** in Serial Monitor. The firmware matches USB VID/PID `1ab1:0517`, USBTMC interface class/subclass `fe:03`, alternate 0, and a pair of bulk endpoints.
2. Choose **Rigol USB** in Studio. Enter the eight-digit Rigol code and click **Connect Wi-Fi**. Studio automatically sends only `*IDN?`. Check the model and serial against the instrument.
3. Try `:TIM:SCAL?` and `:TRIG:STAT?` first. The read-only profile also reads and consumes an entry from the error queue.
4. When it is acceptable to stop acquisition, uncheck **Include PNG** for the first capture. Compare the numerical traces with the scope. Then test **Include PNG** and live refresh at a slow interval. **Capture / acquire** leaves the scope stopped. **Run** resumes it.
5. Disconnect before removing power. A USB error invalidates the session to prevent a late response from reaching the next query. Replug the instrument USB cable, wait for enumeration and reconnect. If enumeration fails, reset the board and check power and settings. Studio never retries a write automatically.

## Untethered operation and limits

The board generates a fresh access-point password when starting in AP mode. The Rigol code also changes on restart unless a private BenchConfig.h defines VIBE_RIGOL_CODE as an eight-digit string. Keep serial output private.

Both modes accept one active Studio session. On a shared LAN other devices can access the simulator and attempt pairing with the scope. Plain `ws://` has no TLS. Use a trusted, isolated bench network and only enter the code for your own board. Do not expose port 81 to the Internet. If Safari cannot connect, check local network permission, the current Wi-Fi password, the endpoint and any other open console. The connection timeout and each request timeout are configurable from 1 to 120 seconds. Each USB transfer has a separate four-second deadline.

### Wire protocol

Studio opens `/sim` or `/rigol`. The first text message is `VIBE1` for simulation or `VIBE1 <code>` for USB. Expect `READY SIM` or `READY RIGOL`. Each subsequent request is a single text message with one prefix, a space and 1–1024 printable ASCII characters. Studio waits for a reply before sending another request.

| Message | Response |
| --- | --- |
| `W :STOP` | Text `OK` after the write. Query instrument errors separately. |
| `Q *IDN?` | Binary message containing the original SCPI reply, including any line terminator |
| `Q :WAV:DATA?` | Binary message including the IEEE 488.2 block header |
| `B :DISP:DATA? ON,OFF,PNG` | USB only. The ESP32 reads marker, length, image and optional terminator separately and returns the image bytes. |
| Transport failure | Text `ERR <reason>` when possible, followed by disconnect |

The firmware appends LF to physical commands. It validates USBTMC tags and declared lengths, joins responses until EOM and limits replies to 2 MiB with PSRAM or 4 KiB without it. It supports the Studio display workflow, not deep-memory streaming. The simulator implements the short forms used in Studio, a single pending SCPI error, fixed waveform format and immediate single-shot stop. It does not emulate triggering or all Rigol commands.

### Development checks

Run `node --test tests/websocket-scpi.test.js` and `g++ -std=c++17 tests/esp32-scope.cpp -o /tmp/vibe-scope-test && /tmp/vibe-scope-test` from the repository root. These exercise the transport and C++ protocol logic without hardware. The Arduino build, Safari file access, physical USB enumeration and transfer timing require a bench check.

References include the [Espressif board guide](https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32s3/esp32-s3-devkitc-1/user_guide_v1.1.html), [ESP-IDF USB Host Library](https://docs.espressif.com/projects/esp-idf/en/v5.5/esp32s3/api-reference/peripherals/usb_host.html) and [Rigol programming guide](https://www.rigol.com/dam/global/downloads/brochures/en/program-guide/oscilloscopes/DS1000ZE_ProgrammingGuide_EN.pdf).

