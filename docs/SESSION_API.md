# VibeDiagnostics session JSON API — v2

This is the authoring and interchange contract for an AI assistant and the standalone test bench. It is a **file format**, not an HTTP API. The browser does not call an AI service or execute a session automatically.

## 1. Authoring workflow

The user gives the AI assistant:

- The fault description, symptoms, known operating conditions and observations.
- Original PCB photographs, including front, back and detail views when available. Pre-annotated photographs may also be supplied.
- The actual equipment inventory exported by tools/ToolManager.html (oscilloscope.inventory.v1).
- This document and, for proposed automated oscilloscope operations, INSTRUMENT_DRIVER.md and the appropriate instrument manual.

The assistant prepares a complete, valid UTF-8 session JSON file. Embed the actual image bytes; do not make up image content, coordinates, component identification, equipment ratings, expected voltages or results. Label uncertain interpretations explicitly. Use only equipment known to be available, with stable IDs taken from the supplied inventory. If a necessary tool, safe reference or circuit condition is unknown, make the first step a clarification/verification step or mark the proposed test as blocked by that uncertainty. Do not prescribe an unsafe connection. A planned test does not constitute permission to energize a circuit.

If the AI environment cannot access or encode actual image bytes, ask the user to provide those bytes through a file-capable workflow; do not emit fake Base64 or unreachable file paths. A text-only session is supported if no photo is available, but a complete photo-based session must include its original images.

The user opens the session in index.html, follows the ordered storyboard, records actual readings, notes and evidence, then saves the **same session document**. The resulting file can be returned directly to the AI. No separate report is required.

## 2. Top-level object

Required fields:

| Field | Type | Meaning |
| --- | --- | --- |
| schema | string | Exactly "vibediagnostics.session.v2" |
| id | string | Stable session identifier |
| title | string | Case title, 1–160 characters |
| briefing | string | Original user briefing and known context, up to 16,000 characters |
| equipment | object | Snapshot of the supplied equipment inventory, schema "oscilloscope.inventory.v1" |
| images | array | Embedded PCB images; may be empty |
| annotations | array | Overlay geometry referenced by stable IDs |
| steps | array | Ordered storyboard; at least one step |
| findings | array | Actual results, initially [] for a new plan |

All IDs are 1–80 characters from A–Z, a–z, 0–9, underscore and hyphen. IDs are unique within each object collection; action and measurement IDs are local to a step, evidence IDs local to a finding. Do not rename or recycle IDs during subsequent AI revisions. Preserve all findings and the corresponding step/action/measurement definitions; append new steps for new tests. The browser only updates findings during execution; it does not edit the prepared plan. Additional JSON metadata may be retained, but is not rendered or interpreted by the v2 UI. No executable JavaScript, HTML, external image URLs or secrets are needed.

## 3. Equipment snapshot

Copy the actual ToolManager export into equipment, rather than inventing equipment. Example shape:

    {
      "schema": "oscilloscope.inventory.v1",
      "items": [
        {
          "id": "T1",
          "category": "multimeter",
          "label": "User's actual meter",
          "manufacturer": "",
          "model": "",
          "connection": "manual",
          "specifications": {},
          "source": "",
          "notes": "Verify ratings before use."
        }
      ]
    }

Categories and specification keys are defined by ToolInventory in res/DiagnosticData.js. Accepted categories: oscilloscope, mini-scope, logic-analyser, multimeter, conductivity-tester, component-tester, waveform-generator, passive-probe, differential-probe, current-probe, shunt-resistor, power-supply, other. Unknown specifications must remain blank, not be interpreted as unlimited. The UI can display the recorded specifications for each assigned device or accessory. An inventory is not a safety certification.

## 4. Images and overlay annotations

Each image has required id, label, view, kind and data fields. View is top, bottom, detail or other. Kind is original or annotated. Data is an inline Base64 data URI with MIME image/png, image/jpeg or image/webp. The original, unannotated source photo is preferred for overlay rendering. A pre-annotated image may be stored separately. Do not use remote URLs or relative paths: the session must be self-contained.

Illustrative shape (DATA is a placeholder, not a valid image payload):

    {
      "id": "PCB-top",
      "label": "Original top-side photograph",
      "view": "top",
      "kind": "original",
      "data": "data:image/jpeg;base64,DATA"
    }

Each annotation references an image ID. Coordinates are normalized relative to the **displayed orientation of that exact embedded image**: top-left (0,0), bottom-right (1,1). Bake rotations/crops into the image before locating points; do not reuse coordinates after altering the image. Point annotations use x/y. Rectangular annotations use top-left x/y plus width/height, all normalized and inside the image. Label and notes describe the visual identification and its uncertainty.

    {
      "id": "P1",
      "imageId": "PCB-top",
      "shape": "point",
      "x": 0.32,
      "y": 0.58,
      "label": "Candidate test node — verify",
      "notes": "Illustrative coordinates only; not a verified electrical node."
    }

    {
      "id": "R1",
      "imageId": "PCB-top",
      "shape": "rect",
      "x": 0.1,
      "y": 0.2,
      "width": 0.25,
      "height": 0.18,
      "label": "Area of interest",
      "notes": "Identify components before measuring."
    }

The renderer can switch views and toggle overlays. Connection-referenced annotations are highlighted. Rectangle overlays identify regions; use point annotations for a specific probe location. A photo never establishes a safe ground reference by itself.

## 5. Storyboard steps

Each step contains:

| Field | Type | Meaning |
| --- | --- | --- |
| id, title | strings | Stable ID; concise heading |
| objective | string | What the test is intended to establish |
| powerState | string | Required/unknown circuit power condition |
| safety | string | Explicit verification prerequisites and stop conditions |
| expected | string | Hypothesis/expected observation, not an actual finding |
| imageIds | string[] | Relevant image IDs, in plan order |
| equipmentIds | string[] | Relevant equipment IDs, including manually used tools |
| connections | object[] | Physical connection and probe plan |
| actions | object[] | Ordered instructions, each {id,text} |
| measurements | object[] | Requested result fields |
| scope | object or null | Optional staged SCPI script and console preferences |

A connection can refer to a visual point, a textual location, or both. Its role is free text (e.g. CH1, CH2, EXT trigger input, DMM, logic analyser, power supply). A reference point/location is distinct from a signal point. The toolId and accessoryId identify inventory entries; omitted or empty values indicate unspecified, not an assumed tool. Output connections must clearly distinguish output from input and state verified load/rating requirements.

    {
      "role": "DMM",
      "toolId": "T1",
      "accessoryId": "",
      "pointId": "P1",
      "referenceId": "",
      "location": "Candidate node; identify before connection",
      "referenceLocation": "Unknown; must be verified before proceeding",
      "setup": "Do not connect until safe reference and measurement mode are confirmed."
    }

For a text-only step use location and leave pointId empty. If supplied, pointId and referenceId must exist; toolId and accessoryId must exist in the inventory.

Actions are user-checkable instructions, not executable commands. Measurement fields have id, label, unit, type (number or text), and optional expected. Use separate numeric fields for separate physical quantities and explicit units. For non-numeric observations such as OL, unknown, continuity state or visible markings, use type text. Never encode a missing reading as zero.

    {
      "id": "V1",
      "label": "Measured DC voltage",
      "type": "number",
      "unit": "V",
      "expected": "Unknown until supply circuit is identified."
    }

Optional scope configuration is only a console launch request:

    {
      "script": "*IDN?",
      "channel": "1",
      "interval": "1000"
    }

channel must be a string 1–4, interval one of 250, 500, 1000, 2000, 5000 (milliseconds). These are UI preferences, not proof of actual channel availability. Script is plain SCPI text (max 8192 characters), staged in the existing console using URI arguments. It is never executed on import or launch. The user must connect and explicitly review/execute it; verify instrument compatibility and readback. For non-SCPI instruments set scope to null. The AI must not put hazardous or unverified instrument commands into a session.

## 6. Findings — actual measurements only

New sessions start with findings: []. The app adds or updates at most one finding per step ID. It stores completed action IDs, actual readings, notes, status, timestamp and evidence inside the original session. A result may be incomplete. A checked action or status is the user's record, not automatic safety validation.

    {
      "stepId": "M1",
      "status": "inconclusive",
      "notes": "Reference not confirmed; did not connect probes.",
      "updatedAt": "2026-01-01T12:00:00.000Z",
      "completedActions": ["A1"],
      "readings": [],
      "evidence": []
    }

Status: planned, measured, inconclusive, skipped. Readings are {measurementId,value,notes?}. The value is a finite JSON number for number fields or a string for text fields. Units are defined in the measurement plan. Absent readings remain absent. Evidence entries contain id, name, addedAt, data: a Base64 data URI. Supported media: PNG, JPEG, WebP, plain text, CSV, JSON and binary. The user can attach actual exported instrument screenshots, CSV waveforms and logs. Evidence is not automatically acquired or interpreted in this release.

## 7. Limits and validation

- Session file max 64 MB; each embedded image or evidence data URI max 11,000,000 characters (approximately 8 MB raw). Imported PCB images max 40 megapixels; locally attached image evidence also checked against this dimension limit.
- Up to 20 images, 1000 annotations, 500 steps, 500 equipment entries, 24 connections, 100 actions and 100 requested measurements per step; 30 evidence items per finding.
- Ordinary string fields max 4000 characters unless specified otherwise; title/label max 160, unit max 80, notes for findings/briefing max 16,000, evidence name max 255.
- All cross-references must resolve. The app rejects invalid documents instead of partially opening them. Image syntax is checked by the model and PCB image decoding by the browser.
- See ../data/example-session.json for a complete, loadable **text-only demonstration**. It contains no fabricated PCB or measurement.

The earlier oscilloscope.pcb.v1 single-photo format can be migrated when it contains at least one valid step; old observations become finding notes. Save produces v2. Keep a backup of legacy files.

## 8. Local persistence and subsequent AI review

Open session JSON uses the File System Access API where supported; Save session writes back to the selected file only with user permission. In other browsers the file picker and a download of the same document are used; the user saves/replaces the file in data/. Download copy is always available. No server, auto-fetch, unrestricted filesystem access or automatic cloud storage. Keep backups. Review sensitive images, equipment details and logs before sharing with an AI service.

When reviewing a completed session, distinguish actual findings from hypotheses, notes and expected values. Do not rewrite or manufacture observed readings. The AI can propose additional steps in an updated copy, preserving existing IDs, plans, readings and evidence. The test bench reopens the updated document and starts at the first step without a recorded terminal outcome.

For direct instrument commands see [INSTRUMENT_DRIVER.md](INSTRUMENT_DRIVER.md).
