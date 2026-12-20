# Measurement capture JSON — v1

The scope console's unified Capture / acquire action freezes the physical instrument, waits for STOP, reads all advertised enabled channels sequentially in NORMAL/BYTE display mode and optionally captures a PNG. It leaves the scope stopped. Press Run explicitly to resume. Enable both CH1 and CH2 before capture if both are required. Disabled channels are recorded as disabled, never fabricated or automatically enabled.

The result is a frozen-display measurement, not proof of hardware-synchronized samples. Each channel retains its own time and voltage arrays, raw sample bytes, calibration preamble, sample interval, resolution, timestamp and statistics. The display-mode limit is currently 1200 points per enabled channel. STOP is verified before, during and after retrieval, but no hardware acquisition identifier is available; do not assume common sample timing without comparing time axes and verifying the instrument's acquisition behavior.

## Output

Download JSON exports one document:

- schema: vibediagnostics.capture.v1
- label: immutable capture-time measurement ID (M01, M02, etc.)
- identity, driverId: instrument provenance
- trigger: manual, timer or voice
- requestedAt, frozenAt, completedAt: host timestamps (not hardware trigger timestamps)
- initialState: instrument acquisition state before STOP
- acquisition: sequential-normal-display-reads-while-stopped
- hardwareSynchronizationVerified: false
- channels: entries with channel, status (captured or disabled), and waveform for captured channels
- screenshot: null, or {mimeType:"image/png",data:"data:image/png;base64,..."}
- warnings: any recoverable screenshot errors

Waveform data includes time (seconds), voltage (volts), raw, preamble, sampleInterval, voltageResolution, capturedAt, statistics. These are plain JSON arrays, not serialized typed-array objects. Statistics refer to full samples, not zoomed display.

The capture is published only when numerical acquisition and final STOP verification succeed. A recoverable PNG validation or browser decode failure may leave a valid numerical bundle with a warning and null screenshot. A transport failure or loss of STOP cannot be represented as a successful frozen capture. The last successful measurement remains available unless a new instrument is connected. Live display preview, zoom and later label edits cannot change the published measurement.

Individual exports are screen-M01.png, CH1-waveform-M01.csv, CH2-waveform-M01.csv and measurement-M01.json. PNG is enabled by default but optional. The screenshot records display context such as scale, trigger and visible channel state; numerical arrays are the essential analysis data. The separate display diagnostics preserve BMP and raw display export for troubleshooting.

The JSON bundle may be attached as evidence to its corresponding step in an AI-prepared VibeDiagnostics session. Automatic capture-to-session transfer remains a future increment.

## Hands-free operations

Timed capture uses a monotonic countdown (default 10 seconds, configurable 1–120). Cancel is available before expiry. The scope remains running or stopped as it was until capture starts. If an automatic live screenshot is already transferring, capture waits for it to finish; other concurrent instrument operations are not interrupted. Keep the application visible and verify the capture completion status before moving probes. A background tab may throttle timer callbacks.

Click **Enable local voice** to start the microphone and allow access when prompted. The console uses the bundled English 18-word model in `res/VoiceCommands.js`. Recognition runs in the browser without downloading a language pack or sending audio to a server. Manual and timed capture remain available if audio input is unavailable. Disabling voice, disconnecting the instrument or leaving the page releases the microphone and clears any pending ID. Enable voice again to resume.

Speak one word at a time, pausing about a second between words. Except for countdown cancellation, the console checks that the next prediction still agrees with the recognised word. Check the displayed result before continuing. A false match can trigger a real measurement or change physical settings.

| Word | Action |
| --- | --- |
| go | Capture using the current label and PNG setting |
| stop | Cancel an armed countdown and discard any pending ID. This does not stop acquisition or interrupt a transfer. |
| one / two | Select CH1 / CH2 |
| up / down | Zoom in / out vertically |
| right / left | Zoom in / out horizontally |
| yes | Advance to the next measurement ID |
| zero | Begin ID entry |

During ID entry, say one to six digits, followed by **yes** to apply or **no** to discard. The first “zero” opens ID entry and is excluded from the number. For example, “zero … three … yes” sets M03 and “zero … one … two … yes” sets M12. The console ignores capture and zoom commands during entry. A seventh digit discards the pending ID.

Voice zoom defaults to the physical scope when supported; the selector permits captured-plot zoom instead. Physical vertical zoom applies to the selected channel and uses scale readback. Horizontal zoom uses normal MAIN timebase. Scale changes use 1–2–5 steps subject to the known driver range and are read back; no raw arbitrary spoken SCPI execution. They may change instrument acquisition context, but never alter saved capture data. Plot zoom is display-only. A stopped scope may retain a prior acquisition when scales change; explicitly Run when a fresh acquisition is required.

Always check electrical safety and probe placement. Voice and countdown control do not authorize an unsafe measurement or automatically operate probes.
