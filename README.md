# VibeDiagnostics
Standalone client-side electronics diagnostic test bench

## Oscilloscope Studio v0.4.0

A standalone, entirely client-side HTML/JavaScript application for communicating with laboratory instruments via WebUSB or an ESP32-S3 Wi-Fi bridge. Manufacturer-independent architecture; the first supported and hardware-tested model is the RIGOL DS1202Z-E (USB VID 1AB1, PID 0517). Other USBTMC/SCPI devices can use the manual console, subject to transport compatibility.

### Standalone by design

Oscilloscope Studio runs entirely in the browser. The browser connects via WebUSB or a WebSocket on the ESP32-S3. SCPI commands, screenshot acquisition and validation, waveform processing, rendering, measurement scripts, and file import/export are all handled locally.

- No application server or USB software on the Mac. In Wi-Fi mode the ESP32 hosts the socket and handles USBTMC.
- No server-side processing, remote runtime libraries, package installation, or build step.
- The local copy needs no Internet access. Wi-Fi mode uses the board’s local network.
- All application JavaScript and CSS are included through static classic script and stylesheet tags.
- Measurement profiles and captured data are imported and exported using browser-native file handling.

The application consists of ordinary HTML, JavaScript and CSS files. Keep the directory structure intact when copying the project.

### Run directly from the filesystem

1. Download or clone the repository, or copy its files from an existing local installation.
2. Open `index.html` directly to enter the diagnostic test bench. The application runs from a `file://` URL. Only direct USB instrument control needs a WebUSB-capable browser.
3. Choose direct USB, or follow the [ESP32-S3 Wi-Fi setup](docs/ESP32_WEBSOCKET.md) for Safari.

No server needs to be started. No Python, Node.js, npm, or command-line tools are required to run the application. Browser/OS support and USB device permissions still apply; WebUSB availability from local files depends on browser security policy.

### Optional online edition

[Launch Oscilloscope Studio on GitHub Pages](https://beyondmicrocontrol.github.io/VibeDiagnostics/).

GitHub Pages is an optional static distribution of the same client-side HTML, JavaScript and CSS. Its web server delivers the application files only; it does not communicate with the oscilloscope, execute SCPI commands, process measurements, or store captured data. USB communication and all application processing still take place locally in the user's browser.

The hosted edition is a convenience, not a dependency of the standalone application.

### Connect over Wi-Fi from Safari

The [VibeScope Arduino sketch](firmware/VibeScope/VibeScope.ino) offers a two-channel simulator and a separate USB host bridge to the Rigol DS1202Z-E. Start with **Wi-Fi · WebSocket → Simulator** in the local scope console. Switch to **Rigol USB** only after checking the host adapter and VBUS. See [wiring, Arduino settings and the bench test](docs/ESP32_WEBSOCKET.md).

### Connect the instrument directly via USB

Disconnect WebUSBTMC, Ultra Sigma, and any VM that holds the USB device. Use the rear USB device port; choose Computer for the USB device setting where applicable. Open Oscilloscope console from the test bench, click Connect USB and select your USBTMC instrument. Studio queries *IDN? automatically and selects a registered driver by manufacturer and model. The Rigol USB descriptor may identify it as DS1000Z Series rather than the precise model. Unsupported or unrecognized instruments are restricted to the manual SCPI console and offline demo; model-specific controls stay disabled.

On Windows, Chrome may need a WinUSB binding; changing drivers can break VISA/Ultra Sigma. On Linux, USB permissions may be required. Safari and Firefox do not support WebUSB.

### First hardware acceptance checks (Rigol DS1202Z-E)

1. Identify returns the instrument model, serial and firmware.
2. Execute `:CHAN1:DISP ON;:CHAN2:DISP OFF;:TIM:SCAL 0.001`.
3. Query `:CHAN1:DISP?`, `:CHAN2:DISP?`, and `:TIM:SCAL?` individually (expect 1, 0, and 0.001), then `:SYST:ERR?`.
4. Capture PNG and verify the image matches the scope display.
5. Import data/read-only.json, review the script, execute, and export the log.
6. Disconnect and reconnect.

### Coding style

Follow [docs/CODING_STYLE.md](docs/CODING_STYLE.md). New browser-side containers use top-level named constructor functions with public members on `this` and `o`-prefixed primary instances. The built-in scripts use plain named constructors and directly loaded shared helpers; all internal callers and Node-only tests use those APIs rather than the former `OSCILLOSCOPE` namespace. All scripts are loaded statically in dependency order. Node is used only for optional development tests.

### Architecture

The repository separates executable resources, standalone HTML tools and user data:

```text
VibeDiagnostics/
├── index.html   Central diagnostic test bench
├── res/         All JavaScript and CSS includes
├── tools/       Standalone HTML tool pages
├── data/        Sessions, equipment inventories, profiles and exported evidence
├── docs/        Documentation
└── tests/       Optional development tests
```

Use [data/](data/README.md) for user-owned diagnostic session JSON, equipment inventory JSON, SCPI profiles, PCB photographs, annotated images, waveform CSV and logs. Select this directory explicitly in the browser's open/save workflow. Downloads may initially go to the browser's configured download location; the application does not have unrestricted filesystem access. The data directory is not a startup dependency and is never automatically fetched. Local user data is excluded from Git by default; only the documentation and example profile are tracked.


- res/WebSocketSCPI.js and res/SimulatedScope.js handle ESP32 exchanges and simulated capture.
- res/USBTMC.js: interface discovery, bulk endpoints, USBTMC framing, EOM response assembly, timeout and disconnect handling.
- res/SCPI.js: text commands, binary blocks, sequential scripts and logging.
- res/InstrumentRegistry.js: USBTMC discovery filters, identity parsing and driver registration/selection.
- res/Rigol_DS1000Z.js: Rigol-specific commands, capabilities, screenshot validation and waveform calibration.
- res/Waveform.js: manufacturer-independent numerical waveform statistics, Canvas rendering and CSV export.
- res/LiveRefresh.js: client-side screenshot refresh scheduling.
- res/VoiceCommands.js: bundled English recogniser with TensorFlow.js, Speech Commands and pretrained weights. The include contains its licence and notices.
- res/ScopeVoice.js: scope command mapping, measurement ID entry and microphone lifecycle.
- res/Studio.js: oscilloscope console UI, file import and export.
- res/TestBench.js: central diagnostic protocol and PCB mapping UI.
- res/DiagnosticData.js: equipment and legacy session models, local file import/export.
- res/DiagnosticSession.js: AI-prepared v2 session validation, migration and findings persistence.
- res/ToolManager.js and res/ComponentID.js: standalone equipment and component tools.
- res/tools.css: shared diagnostic tool styling.
- res/studio.css: application styling.
- data/read-only.json: example measurement profile. Import never executes automatically.

JSON profiles accept a name, description, commands array, and optional measurements array. Each entry is one SCPI message; each query is read before continuing. Binary screenshots use a dedicated button. Manual waveform snapshots are supported; live native screenshots are supported, but no continuous numerical waveform acquisition or automatic capture flags yet. Commands can alter instrument state; inspect before running. The app does not set physical probe switches or establish electrical safety. Scope grounds are earth-referenced.

Transport failures invalidate the connection; disconnect/reconnect, and power-cycle the instrument if pending I/O remains. Standard USBTMC framing is implemented; firmware-specific quirks, USBTMC class clear/abort, and sustained large-data transfer still need hardware testing. Instrument SCPI errors do not necessarily raise USB errors; query the error queue separately.

### Optional development tests

Node.js 18+ and `npm test` are used only for automated development checks. They are not required to launch or operate Oscilloscope Studio. No npm dependencies need to be installed. Tests exercise packet framing, response validation, binary block parsing and command sequencing using mocks. Physical instrument testing is still required.

References: [RIGOL DS1000Z-E programming guide](https://www.batronix.com/files/Rigol/Oszilloskope/DS1000Z-E/DS1000Z-E-ProgrammingGuide.pdf), [USB-IF USBTMC specification](https://www.usb.org/document-library/test-measurement-class-specification).

### Waveform acquisition (v0.2)
Select CH1 or CH2 and click Acquire waveform. The selected channel must be enabled. NORMAL/BYTE mode retrieves up to 1200 display points, not deep acquisition memory. For stable data, stop the scope manually first; the app does not change run/stop state. Calibration is read from the ten-field waveform preamble: t=(i-xref)*dx+x0; V=(byte-y0-yref)*dy. Plot auto-scales vertically; horizontal zoom/pan, pointer sample inspection, min/max/mean/RMS/Vpp and CSV export are provided. Statistics are calculated from the full captured display waveform, not the zoomed region. Demo mode is explicitly simulated and needs no instrument. Check real amplitudes and time coordinates against a known calibration signal before relying on them. The waveform read settings are changed by acquisition and not restored; other channel/timebase settings are left unchanged. Deep memory, continuous numerical waveform acquisition and simultaneous dual-channel acquisition are deferred.

### USBTMC troubleshooting
The driver tolerates packet-alignment trailers and assembles short bulk IN fragments belonging to the same USBTMC response. Length errors report declared/received/requested sizes and the 12-byte header. Export the communication log if identification still fails. These compatibility changes require hardware verification.

### Screenshot integrity
Screenshot acquisition logs each USBTMC response frame (requested, declared, received, EOM, cumulative bytes). PNG chunks, CRCs and IEND are validated before display/download, followed by browser decoding. If capture fails, export the communication log for diagnosis. Hardware validation is required.

PNG screenshot reads use one USB endpoint packet per WebUSB transfer (64 bytes on the tested Rigol). Only tEXt chunks with the observed Rigol reused-IHDR-checksum defect may be omitted with a warning; all other CRC errors are rejected. Image chunks must pass CRC and browser decoding. Capture BMP uses the documented uncompressed BMP24 alternative and checks image layout and complete pixel storage. Download raw capture preserves the exact image payload for diagnosis. BMP layout validation cannot prove pixel integrity (BMP has no per-chunk CRC).

### Exact screenshot block reads
PNG and BMP24 capture now request the IEEE 488.2 marker, length digit and decimal length field separately, then request exactly the advertised image bytes. Bulk IN reads use the endpoint packet size and the terminator is handled separately. PNG capture requires all CRCs to pass, except for the specific repeated-IHDR-checksum defect described below. BMP structural checks alone cannot prove pixel integrity. This path is isolated to screenshot capture; normal queries and waveform reads retain their previous EOM-based behavior. The exact-block technique is also used in [WebUSBTMC](https://github.com/ananswer/webusbtmc/blob/main/v2/webusbtmc/webusbtmc.js) and [rigol-ds1000z-tools](https://github.com/jasoncopeland/rigol-ds1000z-tools/blob/main/get_screenshot.py). Hardware validation is required.

### Rigol PNG firmware compatibility
A real DS1202Z-E capture (firmware 00.06.04) contained four tEXt chunks with the preceding IHDR checksum reused instead of their own CRCs. IHDR, IDAT and IEND were valid, and the compressed pixel data decompressed to the expected size. The screenshot driver opts in to a narrow workaround: discard only invalid tEXt chunks whose stored CRC exactly equals the verified IHDR CRC. Keep valid metadata, reject unrelated CRC failures and require normal browser image decoding. The untouched instrument payload remains downloadable. No pixel values are changed and the USBTMC transport is unchanged.


### Live instrument display (v0.3.1)

The native display is now the primary panel. Connect USB and select Start live refresh. The default target interval is 1 s; options range from 250 ms to 5 s. This is a target start-to-start interval, not a guaranteed frame rate. Each frame uses the hardware-validated PNG screenshot path, including exact binary blocks and the narrow Rigol metadata CRC workaround. The previous valid image remains visible until a new image has decoded successfully. Capture failures stop automatic refresh. Pause cancels future refreshes, allowing any current transfer to finish; it does not stop scope acquisition.

Run, Stop and Single send :RUN, :STOP and :SING respectively. While live refresh is paused, they also request one PNG to update the display. A single acquisition may still be waiting for its trigger. Controls, scripts and waveform acquisition use the existing exclusive UI transaction guard; they can be used between live frames. A minimum 100 ms idle window is retained even at the shortest target interval. Pause remains available during a transfer. Unplugging or disconnecting the instrument stops refresh. The communication log retains up to 1500 recent entries, and exports count older entries removed.

The screenshot transport and CRC validator are unchanged. BMP capture and raw image exports remain available. The live display runs entirely in the browser, including its refresh scheduling and USB communication. Continuous calibrated waveform refresh and dual-channel display are planned for later increments.

Hardware acceptance:
1. Connect the scope, start live refresh at 1 s and verify at least 10 consecutive correct PNGs.
2. Change the physical timebase, check that the browser display updates, and try Run, Stop and Single between frames.
3. Pause during a frame and check that no further captures start; the last image remains.
4. Resume at 500 ms, try a SCPI query and a waveform capture between frames, then unplug the USB cable and verify automatic refresh stops.
5. Export the log if any frame fails; the latest raw payload is available when the instrument returned one.

### Constructor refactoring
The browser components use plain constructors with own instance methods and state, local UI helpers and cached DOM references. The previous internal namespace is no longer needed; constructor and method names, arguments, SCPI commands, packet framing, PNG integrity checks and scheduling behaviour are retained. The Node-only test loader evaluates the classic scripts in their declared order.


### Instrument driver architecture

Studio uses a common instrument API rather than a manufacturer-specific driver directly. USBTMC discovery uses the USB class/subclass filter plus registered model compatibility filters. After connection, the only automatic SCPI command is *IDN?. Driver selection uses the returned manufacturer and model, not the USB vendor ID. Currently only DS1202Z-E is enabled for automatic driver selection; additional Rigol models and other manufacturers require explicit registration and validation. Unknown models retain the manual SCPI console, script import/execution and offline demo, but do not receive automatic model-specific commands.

To add a driver, define a named plain constructor in a classic script, provide a registration function, include that file explicitly in index.html, and register it in Studio alongside the existing driver. No dynamic module loading or server is involved.

The common driver contract is documented in [docs/INSTRUMENT_DRIVER.md](docs/INSTRUMENT_DRIVER.md). The default command script is now only *IDN?; the Rigol-specific example remains available as data/read-only.json and should only be used with compatible instruments. Screenshot downloads use manufacturer-neutral file names. The existing transport and exact PNG/BMP24 acquisition algorithms remain unchanged.

### Generic instrument configuration (v0.4.0)

The optional driver configuration API supports partial channel, main timebase and edge-trigger settings, normalized readback with explicit mismatches, acquisition status/settings and bounded instrument error queue reporting. Supported groups and values are advertised through getCapabilities(). The Rigol DS1202Z-E is the initial implementation. The API does not change physical probe switches or guarantee fresh acquisitions, and callers must serialize operations and explicitly check both readback and instrument errors. No new UI or diagnostic execution workflow is introduced yet. See [the configuration contract and hardware acceptance procedure](docs/INSTRUMENT_DRIVER.md#optional-generic-configuration-api-v040). Screenshot transfer, live refresh, existing SCPI profiles and standalone file loading are unchanged.


### Diagnostic test bench — AI-prepared storyboard

The test bench is a session runner, not a protocol authoring form. Give the AI your briefing, original/annotated PCB photographs, equipment inventory JSON, and [the session JSON API](docs/SESSION_API.md). The AI prepares one self-contained session JSON containing image bytes, overlay geometry, equipment, an ordered storyboard, actions and requested measurements.

Open the session at index.html, follow each step, record the actual results, attach exported scope screenshots/CSV/logs or other evidence, then save the same session document. Return it to the AI for interpretation and additional steps. The prepared plan is read-only in the test bench; only findings are updated. Multiple image views and overlay toggling are supported.

- tools/ToolManager.html: standalone equipment inventory and specification editor.
- tools/ComponentID.html: offline marking and resistor band helper.
- tools/Oscilloscope.html: standalone USB and Wi-Fi oscilloscope console; staged launch from a storyboard step.
- data/example-session.json: complete text-only demonstration.
- docs/SESSION_API.md: exact versioned session format, authoring rules, limits and examples for AI exchange.

Direct file write-back is optional via the browser File System Access API after explicit file selection and permission. Otherwise Save session downloads the complete JSON for manual replacement in data/. No separate findings report is required. Previous v1 single-photo sessions with valid steps can be migrated on opening.

Small URI requests using name, step, script, channel and interval remain supported; they stage a minimal storyboard or scope console request, not a full photo-based session. No commands execute automatically. Scope results are attached manually in this increment; automatic result capture remains future work. No backend or external runtime dependencies.

See [diagnostic roadmap](docs/DIAGNOSTIC_ROADMAP.md).


### Unified measurement capture and hands-free operation (v0.4.1 preview)

The scope console now has one Capture / acquire operation: stop the instrument, confirm STOP, read every enabled channel sequentially and optionally obtain a PNG. It stays stopped after capture. Both channel CSVs, the frozen display PNG and one labelled JSON measurement bundle are available independently. Live display preview remains separate from the saved evidence. This does not claim hardware-synchronized sampling or deep-memory acquisition.

For hands-free probing, arm the configurable timer (10 seconds by default) or select **Enable local voice** and allow microphone access. Say **go** to capture or **stop** to cancel a countdown. The bundled recogniser works offline without a browser speech pack. Open **Voice commands** in the console for channel, zoom and ID controls. See [CAPTURE_API.md](docs/CAPTURE_API.md) for the file contract, limitations and supported commands. The instrument display and numerical plot now sit side by side, with the SCPI script and logs below them.
