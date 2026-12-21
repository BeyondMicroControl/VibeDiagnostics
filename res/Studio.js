"use strict";

function Studio()
{
    const elements = new Map();
    function $(id)
    {
        if (!elements.has(id))
        {
            elements.set(id,document.getElementById(id));
        }
        return elements.get(id);
    }
    const oUSBTMC = new USBTMC();
    let log = [],isBusy = false,imageURL = null,profile = null;
    let droppedLogEntries = 0,liveFrames = 0;
    const oMeasurementCapture = new MeasurementCapture();
    let lastCapture = null, pendingCapture = null, voiceEnabled = false;
    const oCaptureTimer = new CaptureTimer({
        onTick:seconds =>
        {
            $("countdown").textContent = seconds === null ? "" : seconds === 0 ? "Capturing…" : seconds+" s";
            $("cancelTimer").disabled = seconds === null || seconds === 0;
        },
        onFire:() => requestCapture("timer")
    });
    const oScopeVoice = new ScopeVoice({
        onCommand:voiceCommand,
        onStatus:(message,active) =>
        {
            voiceEnabled = active;
            $("voiceStatus").textContent = message;
            $("voiceToggle").textContent = active ? "Disable voice" : "Enable local voice";
            $("voiceToggle").setAttribute("aria-pressed",String(active));
        }
    });
    const logElement = $("log");
    const LOG_LIMIT = 1500;
    const connectedControls = document.querySelectorAll("[data-connected]");
    function record(direction,message)
    {
        const line = {time:new Date().toISOString(),direction,message:String(message)};
        log.push(line);
        // A live display can generate thousands of USB diagnostics.
        if (log.length>LOG_LIMIT)
        {
            const removed = log.splice(0,250);
            droppedLogEntries += removed.length;
            logElement.textContent = log.map(entry => entry.time.slice(11,23)+" "+entry.direction+"  "+entry.message+"\n").join("");
        }
        else
        {
            logElement.textContent += line.time.slice(11,23)+" "+direction+"  "+line.message+"\n";
        }
        logElement.scrollTop = logElement.scrollHeight;
    }
    const oWebSocketSCPI = new WebSocketSCPI(message =>
    {
        record("ERR",message);
        oLiveRefresh.stop("Disconnected");
        resetInstrument();
        $("identity").textContent = "No instrument";
        $("driverStatus").textContent = message;
        refresh();
    });
    let oTransport = oUSBTMC;
    const oSCPI = new SCPI(oTransport,record);
    const oRegistry = new InstrumentRegistry();
    registerRigolDS1000Z(oRegistry);
    registerSimulatedScope(oRegistry);
    let oInstrument = null;
    let instrumentIdentity = null;
    let driverId = null;
    const emptyCapabilities = {"channels":[],"waveform":false,"screenshotFormats":[],"liveScreenshot":false,"acquisition":[]};
    let capabilities = emptyCapabilities;
    let quickCommands = {};
    const quickControls = document.querySelectorAll("[data-quick]");

    function selectChannels(channels)
    {
        const select = $("waveChannel");
        const selected = Number(select.value);
        const options = channels.length ? channels : [1,2];
        select.replaceChildren();
        for (const channel of options)
        {
            const option = document.createElement("option");
            option.value = String(channel);
            option.textContent = "CH"+channel;
            select.appendChild(option);
        }
        select.value = String(options.includes(selected) ? selected : options[0]);
    }

    function resetInstrument()
    {
        oCaptureTimer.stop();
        oScopeVoice.stop();
        pendingCapture = null;
        oInstrument = null;
        instrumentIdentity = null;
        driverId = null;
        capabilities = emptyCapabilities;
        quickCommands = {};
        $("driverStatus").textContent = oTransport === oUSBTMC ? "USBTMC · direct browser connection" :
            $("socketTarget").value === "rigol" ? "Enter the code from Serial Monitor to control the real scope." :
            "Simulator · no instrument required";
        $("screenPlaceholder").textContent = "Connect and capture the instrument.";
        $("waveHint").textContent = "Connect a supported instrument to acquire waveforms, or use the offline demo.";
        selectChannels([]);
    }

    function clearCaptures()
    {
        if (imageURL)
        {
            URL.revokeObjectURL(imageURL);
            imageURL = null;
        }
        $("screen").removeAttribute("src");
        $("screen").hidden = true;
        $("screenPlaceholder").hidden = false;
        $("savePNG").hidden = true;
        $("savePNG").removeAttribute("href");
        $("saveRaw").hidden = true;
        $("saveRaw").onclick = null;
        $("screenStatus").textContent = "No capture yet.";
        lastCapture = null;
        currentWave = null;
        $("waveCSV").disabled = true;
        refreshExports();
        $("waveMeta").textContent = "No waveform acquired.";
        $("waveStats").textContent = "";
        $("waveCursor").textContent = "";
        oWaveformView.setWave(null);
    }

    function selectInstrument(response)
    {
        // Do not infer a supported driver from USB vendor ID alone.
        let selection;
        try
        {
            selection = oRegistry.select(response,oSCPI);
        }
        catch (error)
        {
            oLiveRefresh.stop("Unrecognized instrument");
            resetInstrument();
            $("identity").textContent = String(response);
            $("driverStatus").textContent = "Unrecognized identification · manual SCPI only";
            record("WARN",error.message);
            return;
        }
        if (instrumentIdentity?.raw === selection.identity.raw)
        {
            return;
        }
        oLiveRefresh.stop("Instrument changed");
        clearCaptures();
        instrumentIdentity = selection.identity;
        driverId = selection.driverId;
        oInstrument = selection.instrument;
        capabilities = oInstrument ? oInstrument.getCapabilities() : emptyCapabilities;
        quickCommands = oInstrument ? oInstrument.getQuickCommands() : {};
        $("identity").textContent = instrumentIdentity.raw;
        $("driverStatus").textContent = oInstrument ? "Driver: "+driverId : "No supported driver · manual SCPI only";
        $("waveHint").textContent = oInstrument && capabilities.waveform ?
            capabilities.waveformDescription+" Stop acquisition for a stable capture if needed." :
            "Waveform acquisition is unavailable for this instrument. Offline demo remains available.";
        $("screenPlaceholder").textContent = driverId === "esp32-s3-simulator" ?
            "Simulator · use Capture / acquire to plot synthetic CH1 and CH2 data." : "Connect and capture the instrument.";
        selectChannels(capabilities.channels);
        record("INFO",oInstrument ? "Selected driver "+driverId : "Unrecognized model; manual SCPI only");
    }

    const oLiveRefresh = new LiveRefresh({
        capture:() => act(() => updateScreen("PNG",true)),
        canCapture:() => oTransport.connected && capabilities.liveScreenshot && capabilities.screenshotFormats.includes("PNG") && !isBusy,
        onChange:(running,reason) =>
        {
            $("liveToggle").textContent = running ? "Pause live refresh":"Start live refresh";
            $("liveToggle").setAttribute("aria-pressed",String(running));
            $("liveStatus").textContent = running ? "Live refresh on — waiting for frame":(reason || "Paused")+" — "+liveFrames+" live frames";
            record("INFO",running ? "Live refresh started":"Live refresh "+(reason || "paused"));
            refresh();
        }
    });
    function refresh()
    {
        const locked = isBusy || oTransport.connected;
        for (const id of ["transport","socketURL","socketTarget","socketCode","socketTimeout","connect"])
        {
            $(id).disabled = locked;
        }
        $("includePNG").disabled = oTransport.connected && !capabilities.screenshotFormats.includes("PNG");
        $("pngChoice").hidden = $("includePNG").disabled;
        $("disconnect").disabled = isBusy || !oTransport.connected;
        for (const el of connectedControls)
        {
            const available = (!el.dataset.format || capabilities.screenshotFormats.includes(el.dataset.format)) &&
                (!el.dataset.acquisition || capabilities.acquisition.includes(el.dataset.acquisition)) &&
                (!el.hasAttribute("data-waveform") || capabilities.waveform) &&
                (!el.hasAttribute("data-frozen") || capabilities.frozenCapture) &&
                (!el.dataset.quick || Boolean(quickCommands[el.dataset.quick]));
            el.disabled = (isBusy && !(el.id === "capture" && oLiveRefresh.running)) || !oTransport.connected || !available;
            if (el.dataset.quick)
            {
                el.hidden = !available;
            }
        }
        $("load").disabled = isBusy;
        $("waveDemo").disabled = isBusy;
        $("voiceToggle").disabled = !oScopeVoice.supported;
        $("timedCapture").disabled = isBusy || !oTransport.connected || !capabilities.frozenCapture || oCaptureTimer.active;
        $("zoomTarget").querySelector('option[value="scope"]').disabled = oTransport.connected && !(capabilities.configuration?.channel && capabilities.configuration?.timebase);
        $("cancelTimer").disabled = !oCaptureTimer.active;
        refreshExports();
        // Pause must remain available while a screenshot is being received.
        $("liveToggle").disabled = !oLiveRefresh.running && (isBusy || !oTransport.connected || !capabilities.liveScreenshot || !capabilities.screenshotFormats.includes("PNG"));
        $("status").textContent = isBusy ? "Working…":oTransport.connected ? "Connected":"Disconnected";
        $("status").dataset.connected = String(oTransport.connected);
    }
    async function act(fn)
    {
        if (isBusy)
        {
            return false;
        }
        isBusy = true;
        refresh();
        try
        {
            await fn();
            return true;
        }
        catch (error)
        {
            record("ERR",error.message || error);
            if (!oTransport.connected)
            {
                $("identity").textContent = "No instrument";
                oLiveRefresh.stop("Disconnected");
                resetInstrument();
                if (oTransport === oWebSocketSCPI)$("driverStatus").textContent = error.message || String(error);
            }
            return false;
        }
        finally
        {
            isBusy = false;
            refresh();
            if (pendingCapture)
            {
                const request = pendingCapture;
                pendingCapture = null;
                if (oTransport.connected)startCapture(request);
            }
        }
    }
    function download(name,blob)
    {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url),2000);
    }
    function selectTransport()
    {
        const wireless = $("transport").value === "ws";
        oTransport = wireless ? oWebSocketSCPI : oUSBTMC;
        oSCPI.transport = oTransport;
        $("socketSettings").hidden = !wireless;
        $("socketCode").hidden = $("codeLabel").hidden = $("socketTarget").value !== "rigol";
        $("connect").textContent = wireless ? "Connect Wi-Fi" : "Connect USB";
        $("socketCode").value = "";
        resetInstrument();
        refresh();
    }

    $("transport").onchange = $("socketTarget").onchange = selectTransport;
    $("connect").onclick = () => act(async() =>
    {
        resetInstrument();
        clearCaptures();
        if (oTransport === oUSBTMC)
        {
            const info = await oUSBTMC.connect(oRegistry.getUSBFilters());
            record("USB",JSON.stringify(info));
            $("identity").textContent = info.product || "USBTMC instrument";
        }
        else
        {
            const endpoint = $("socketURL").value.trim().replace(/\/+$/,"");
            const address = endpoint+"/"+$("socketTarget").value;
            const target = await oWebSocketSCPI.connect(address,$("socketCode").value,Number($("socketTimeout").value)*1000);
            $("socketCode").value = "";
            record("WS",target+" · "+address);
        }
        // The only automatic SCPI command is the standard identification query.
        selectInstrument(await oSCPI.execute("*IDN?"));
    });
    $("disconnect").onclick = () => act(async() =>
    {
        oCaptureTimer.stop();
        oScopeVoice.stop();
        oLiveRefresh.stop("Disconnected");
        await oTransport.disconnect();
        resetInstrument();
        $("identity").textContent = "No instrument";
        record(oTransport === oUSBTMC ? "USB" : "WS","Disconnected");
    });
    $("execute").onclick = () => act(async() =>
    {
        const result = await oSCPI.execute($("command").value);
        if (result instanceof Uint8Array)
        {
            download("response.bin",new Blob([result]));
        }
        if ($("command").value.trim().toUpperCase() === "*IDN?" && typeof result === "string")
        {
            selectInstrument(result);
        }
    });
    $("command").onkeydown = e =>
    {
        if (e.key === "Enter" && !$("execute").disabled)
        {
            e.preventDefault();
            $("execute").click();
        }
    };
    for (const button of document.querySelectorAll("[data-command]"))
    {
        button.onclick = () =>
        {
            $("command").value = button.dataset.command;
            $("execute").click();
        };
    }
    for (const button of quickControls)
    {
        button.onclick = () =>
        {
            const command = quickCommands[button.dataset.quick];
            if (command)
            {
                $("command").value = command;
                $("execute").click();
            }
        };
    }
    $("runScript").onclick = () => act(async() =>
    {
        const lines = $("script").value.split(/\r?\n/);
        if (!confirm("Execute the displayed SCPI script? It may change instrument settings."))
        {
            return;
        }
        const results = await oSCPI.script(lines);
        for (const result of results)
        {
            if (result.command.toUpperCase() === "*IDN?" && typeof result.response === "string")
            {
                selectInstrument(result.response);
            }
        }
        record("INFO","Script complete (check instrument errors separately)");
    });
    $("load").onclick = () => $("file").click();
    $("file").onchange = () => act(async() =>
    {
        const file = $("file").files[0];
        if (!file)
        {
            return;
        }
        try
        {
            const data = await file.text();
            if (file.name.toLowerCase().endsWith(".json"))
            {
                const p = JSON.parse(data);
                if (!Array.isArray(p.commands) || !p.commands.every(x => typeof x === "string") || (p.measurements !== undefined && (!Array.isArray(p.measurements) || !p.measurements.every(x => typeof x === "string"))))
                {
                    throw new Error("Profile requires commands and optional measurements string arrays");
                }
                const lines = [...p.commands,...(p.measurements || [])];
                if (lines.some(x => /[\r\n]/.test(x)))
                {
                    throw new Error("Profile entries must be single-line SCPI messages");
                }
                profile = {name:String(p.name || file.name),description:String(p.description || "")};
                $("profile").textContent = profile.name+" — "+profile.description;
                $("script").value = lines.join("\n");
                if (p.capture?.screenshot || p.capture?.waveform)
                {
                    record("INFO","Capture flags not executed automatically; use Capture PNG manually. Use Acquire waveform manually.");
                }
            }
            else
            {
                $("script").value = data;
                profile = null;
                $("profile").textContent = file.name;
            }
            record("INFO","Loaded "+file.name+"; review before execution");
        }
        finally
        {
            $("file").value = "";
        }
    });
    async function updateScreen(format,isLive = false)
    {
        const instrument = oInstrument;
        if (!instrument || !capabilities.screenshotFormats.includes(format))
        {
            throw new Error("Screenshot format unavailable for this instrument");
        }
        const started = performance.now();
        $("saveRaw").hidden = true;
        $("screenStatus").textContent = "Capturing "+format+"…";
        let candidate;
        try
        {
            const blob = await instrument.getScreenshot(format);
            candidate = URL.createObjectURL(blob);
            const image = new Image();
            image.src = candidate;
            await image.decode();
            if (!oTransport.connected || oInstrument !== instrument)
            {
                throw new Error("Instrument disconnected during capture");
            }
            // Commit only a fully decoded frame. Keep the previous frame on failure.
            const previous = imageURL;
            imageURL = candidate;
            $("screen").src = imageURL;
            $("screen").hidden = false;
            $("screenPlaceholder").hidden = true;
            $("savePNG").href = imageURL;
            $("savePNG").download = format === "PNG" ? "oscilloscope-screen.png":"oscilloscope-screen.bmp";
            $("savePNG").textContent = format === "PNG" ? "Download PNG":"Download BMP";
            $("savePNG").hidden = false;
            if (previous)
            {
                URL.revokeObjectURL(previous);
            }
            const elapsed = Math.round(performance.now()-started);
            $("screenStatus").textContent = "Display preview (not saved capture) — "+format+" — "+image.naturalWidth+" × "+
            image.naturalHeight+" | "+elapsed+" ms | "+new Date().toLocaleTimeString();
            if (isLive)
            {
                liveFrames++;
                if (oLiveRefresh.running)
                {
                    $("liveStatus").textContent = "Live refresh on — "+liveFrames+" frames | last capture "+elapsed+" ms";
                }
                else
                {
                    $("liveStatus").textContent = "Paused — "+liveFrames+" live frames";
                }
            }
        }
        catch (error)
        {
            if (candidate && candidate !== imageURL)
            {
                URL.revokeObjectURL(candidate);
            }
            $("screenStatus").textContent = error.message+(imageURL ? " — last valid frame retained":"");
            throw error;
        }
        finally
        {
            const raw = instrument.getRawScreenshot();
            if (raw && oInstrument === instrument)
            {
                $("saveRaw").hidden = false;
                $("saveRaw").onclick = () => download("oscilloscope-raw-"+format.toLowerCase()+".bin",new Blob([raw]));
            }
        }
    }
    function captureScreen(format)
    {
        return act(() => updateScreen(format));
    }
    function acquisitionCommand(action)
    {
        return act(async() =>
        {
            if (!oInstrument || !capabilities.acquisition.includes(action))
            {
                throw new Error("Acquisition control unavailable for this instrument");
            }
            await oInstrument[action]();
            // A single acquisition may still be waiting for its trigger.
            if (!oLiveRefresh.running && capabilities.screenshotFormats.includes("PNG"))
            {
                await updateScreen("PNG");
            }
        });
    }
    $("capture").onclick = () => requestCapture("manual");
    $("captureBMP").onclick = () => captureScreen("BMP");
    $("scopeRun").onclick = () => acquisitionCommand("run");
    $("scopeStop").onclick = () => acquisitionCommand("stop");
    $("scopeSingle").onclick = () => acquisitionCommand("single");
    $("liveToggle").onclick = () =>
    {
        if (oLiveRefresh.running)
        {
            oLiveRefresh.stop();
        }
        else if (oTransport.connected && !isBusy && capabilities.liveScreenshot && capabilities.screenshotFormats.includes("PNG"))
        {
            liveFrames = 0;
            oLiveRefresh.start();
        }
    };
    $("liveInterval").onchange = () => oLiveRefresh.setInterval(Number($("liveInterval").value));
    const oWaveformView = new WaveformView($("waveCanvas"),$("waveCursor"));
    let currentWave = null, isSimulated = false;

    function refreshExports()
    {
        $("bundle").disabled = !lastCapture || isBusy;
        $("saveCapturePNG").disabled = !lastCapture?.screenshot || isBusy;
        for (const channel of [1,2])
        {
            $("csv"+channel).disabled = isBusy || !lastCapture?.channels.some(entry => entry.channel === channel && entry.status === "captured");
        }
    }

    function showWave(w,demo = false)
    {
        currentWave = w;
        isSimulated = demo;
        $("waveZoom").value = 1;
        $("verticalZoom").value = 1;
        $("wavePan").value = .5;
        $("waveCSV").disabled = !w;
        $("waveCSV").hidden = !demo;
        oWaveformView.setWave(w);
        const simulated = demo || lastCapture?.driverId === "esp32-s3-simulator";
        $("waveMeta").textContent = w ? (simulated ? "SIMULATED — " : "")+(demo ? "" : lastCapture.label+" — ")+"CH"+w.channel+" | "+w.time.length+" samples | "+(w.sampleInterval*1e6).toPrecision(5)+" µs/sample" : "Selected channel not captured.";
        $("waveStats").textContent = w ? Object.entries(statistics(w)).map(([k,v]) => k.toUpperCase()+" "+v.toPrecision(5)+" V").join("  |  ") : "";
    }

    function selectedWave()
    {
        const channel = Number($("waveChannel").value);
        return lastCapture?.channels.find(entry => entry.channel === channel)?.waveform || null;
    }

    function nextLabel()
    {
        const match = /^M(\d{1,6})$/i.exec($("measurementLabel").value);
        $("measurementLabel").value = match ? "M"+String(Number(match[1])+1).padStart(Math.max(2,match[1].length),"0") : "M01";
    }

    function requestCapture(trigger)
    {
        if (!oTransport.connected || !capabilities.frozenCapture)
        {
            $("captureStatus").textContent = "Connect a supported scope first.";
            return;
        }
        const request = {trigger,label:$("measurementLabel").value.trim(),includePNG:$("includePNG").checked};
        if (!/^[A-Za-z0-9_-]{1,40}$/.test(request.label))
        {
            $("captureStatus").textContent = "Invalid measurement label.";
            return;
        }
        oCaptureTimer.stop();
        if (isBusy)
        {
            if (oLiveRefresh.running && !pendingCapture)
            {
                pendingCapture = request;
                oLiveRefresh.stop("Measurement requested");
                $("captureStatus").textContent = "Waiting for current live frame to finish…";
            }
            else $("captureStatus").textContent = "Instrument busy — capture not started.";
            return;
        }
        startCapture(request);
    }

    async function startCapture(request)
    {
        const instrument = oInstrument;
        oLiveRefresh.stop("Measurement capture");
        $("captureStatus").textContent = "Capturing "+request.label+" — hold probes steady…";
        const ok = await act(async() =>
        {
            const result = await oMeasurementCapture.acquire(instrument,{...request,identity:instrumentIdentity,driverId});
            if (oInstrument !== instrument || !oTransport.connected)throw new Error("Instrument disconnected during capture");
            // Browser-decode PNG before publishing; keep valid numerical evidence if PNG fails.
            if (result.screenshot)
            {
                const candidate = URL.createObjectURL(result.screenshot);
                try
                {
                    const image = new Image();
                    image.src = candidate;
                    await image.decode();
                    if (imageURL)URL.revokeObjectURL(imageURL);
                    imageURL = candidate;
                    $("screen").src = imageURL;
                    $("screen").hidden = false;
                    $("screenPlaceholder").hidden = true;
                    $("screenStatus").textContent = "Frozen display — "+result.label;
                    $("savePNG").hidden = false;
                    $("savePNG").href = imageURL;
                    $("savePNG").download = "screen-"+result.label+".png";
                    $("savePNG").textContent = "Download displayed PNG";
                }
                catch (error)
                {
                    URL.revokeObjectURL(candidate);
                    result.screenshot = null;
                    result.warnings.push("PNG browser decode failed: "+error.message);
                }
            }
            if (!result.screenshot)
            {
                if (imageURL)URL.revokeObjectURL(imageURL);
                imageURL = null;
                $("screen").removeAttribute("src");
                $("screen").hidden = true;
                $("screenPlaceholder").hidden = false;
                $("savePNG").hidden = true;
                $("screenStatus").textContent = "No PNG for "+result.label;
            }
            $("saveRaw").hidden = true;
            if (oInstrument !== instrument || !oTransport.connected)throw new Error("Instrument disconnected before publishing capture");
            lastCapture = result;
            if (!selectedWave())$("waveChannel").value = result.channels.find(entry => entry.waveform).channel;
            showWave(selectedWave());
            $("captureStatus").textContent = result.label+" — "+result.channels.map(entry => "CH"+entry.channel+" "+entry.status).join(" · ")+
                " — scope stopped. "+result.warnings.join(" ");
            record("INFO","Measurement "+result.label+" captured");
        });
        if (!ok)$("captureStatus").textContent = "Capture failed; previous measurement retained. Check log and scope state.";
        refresh();
    }

    $("nextLabel").onclick = nextLabel;
    $("timedCapture").onclick = () =>
    {
        try
        {
            oCaptureTimer.start(Number($("timerSeconds").value));
            $("captureStatus").textContent = "Countdown armed — position probes before zero.";
            refresh();
        }
        catch (error) { $("captureStatus").textContent = error.message; }
    };
    $("cancelTimer").onclick = () =>
    {
        oCaptureTimer.stop();
        $("captureStatus").textContent = "Countdown cancelled.";
        refresh();
    };
    $("voiceToggle").onclick = function()
    {
        if (voiceEnabled)
        {
            oScopeVoice.stop();
        }
        else
        {
            oScopeVoice.start();
        }
    };
    window.addEventListener("pagehide",() =>
    {
        oScopeVoice.stop();
        if (oTransport === oWebSocketSCPI)
        {
            oWebSocketSCPI.disconnect();
            oLiveRefresh.stop("Disconnected");
            resetInstrument();
            $("identity").textContent = "No instrument";
            refresh();
        }
    });

    function applyZoom()
    {
        oWaveformView.setView(Number($("waveZoom").value),Number($("wavePan").value),Number($("verticalZoom").value));
    }

    async function zoomInstrument(action)
    {
        if (!oTransport.connected || !oInstrument || !capabilities.configuration)
        {
            $("captureStatus").textContent = "Physical zoom requires a supported connected scope. Select Captured plot for offline zoom.";
            return;
        }
        if (isBusy || oCaptureTimer.active)
        {
            $("captureStatus").textContent = "Instrument busy or countdown armed; zoom not applied.";
            return;
        }
        const instrument = oInstrument;
        const inward = action.endsWith("-in");
        const vertical = action.startsWith("vertical");
        oLiveRefresh.stop("Scale adjustment");
        const ok = await act(async() =>
        {
            let result,requested;
            if (vertical)
            {
                const channel = Number($("waveChannel").value);
                const settings = await instrument.getChannelSettings(channel);
                if (!settings.enabled || settings.unit !== "V" || !settings.voltsPerDiv || !settings.probeRatio)
                {
                    throw new Error("Select an enabled voltage channel");
                }
                requested = scopeScaleStep(settings.voltsPerDiv,inward,.001*settings.probeRatio,10*settings.probeRatio);
                if (requested === settings.voltsPerDiv)
                {
                    $("captureStatus").textContent = "CH"+channel+" vertical scale limit reached.";
                    return;
                }
                result = await instrument.configureChannel(channel,{voltsPerDiv:requested});
                $("captureStatus").textContent = "CH"+channel+" actual scale: "+result.actual.voltsPerDiv+" V/div";
            }
            else
            {
                const settings = await instrument.getTimebaseSettings();
                if (settings.mode !== "MAIN" || settings.delayed)
                {
                    throw new Error("Physical horizontal zoom requires normal MAIN timebase");
                }
                requested = scopeScaleStep(settings.secondsPerDiv,inward,2e-9,50);
                if (requested === settings.secondsPerDiv)
                {
                    $("captureStatus").textContent = "Horizontal scale limit reached.";
                    return;
                }
                result = await instrument.configureTimebase({secondsPerDiv:requested});
                $("captureStatus").textContent = "Actual timebase: "+result.actual.secondsPerDiv+" s/div";
            }
            if (result.mismatches.length)
            {
                $("captureStatus").textContent += " — instrument readback differs from requested value.";
                record("WARN",JSON.stringify(result.mismatches));
            }
            // Refresh the displayed image only; never replace the frozen measurement bundle.
            if (capabilities.screenshotFormats.includes("PNG"))await updateScreen("PNG");
        });
        if (!ok)$("captureStatus").textContent = "Scale adjustment failed; check log and instrument settings.";
    }

    function voiceCommand(command)
    {
        if (command.action === "capture")
        {
            requestCapture("voice");
        }
        else if (command.action === "cancel")
        {
            // A disabled Cancel button must not report a stopped acquisition.
            $("cancelTimer").click();
        }
        else if (command.action === "label")
        {
            $("measurementLabel").value = command.label;
        }
        else if (command.action === "next-label")
        {
            nextLabel();
        }
        else if (command.action === "ch1" || command.action === "ch2")
        {
            $("waveChannel").value = command.action === "ch1" ? "1" : "2";
            showWave(selectedWave());
        }
        else if ($("zoomTarget").value === "scope")
        {
            zoomInstrument(command.action);
        }
        else
        {
            const slider = $(command.action.startsWith("vertical") ? "verticalZoom" : "waveZoom");
            const factor = command.action.endsWith("-in") ? 2 : .5;
            const value = Number(slider.value)*factor;
            const increment = Number(slider.step);
            slider.value = Math.max(Number(slider.min),Math.min(Number(slider.max),Math.round(value/increment)*increment));
            applyZoom();
        }
    }

    $("waveChannel").onchange = () => showWave(selectedWave());
    $("waveDemo").onclick = () => act(async() =>
    {
        const sampleInterval = .00001,voltageResolution = .02;
        const raw = Uint8Array.from({length:1200},(_,i) => Math.round(128+75*Math.sin(2*Math.PI*750*i*sampleInterval)));
        showWave({channel:Number($("waveChannel").value),raw,
            time:Float64Array.from(raw,(_,i) => i*sampleInterval-.006),
            voltage:Float64Array.from(raw,value => (value-128)*voltageResolution),
            sampleInterval,voltageResolution,capturedAt:new Date().toISOString()},true);
    });
    for (const id of ["waveZoom","wavePan","verticalZoom"])$(id).oninput = applyZoom;
    function exportChannel(channel)
    {
        const wave = lastCapture?.channels.find(entry => entry.channel === channel)?.waveform;
        const prefix = lastCapture?.driverId === "esp32-s3-simulator" ? "simulated-" : "";
        if (wave)download(prefix+"CH"+channel+"-waveform-"+lastCapture.label+".csv",new Blob([waveformCSV(wave)],{type:"text/csv"}));
    }
    $("csv1").onclick = () => exportChannel(1);
    $("csv2").onclick = () => exportChannel(2);
    $("waveCSV").onclick = () =>
    {
        if (isSimulated && currentWave)download("demo-CH"+currentWave.channel+".csv",new Blob([waveformCSV(currentWave)],{type:"text/csv"}));
        else if (currentWave)exportChannel(currentWave.channel);
    };
    $("saveCapturePNG").onclick = () =>
    {
        if (lastCapture?.screenshot)download("screen-"+lastCapture.label+".png",lastCapture.screenshot);
    };
    $("bundle").onclick = async() =>
    {
        const capture = lastCapture;
        if (!capture)return;
        try
        {
            const document = await oMeasurementCapture.export(capture);
            const prefix = capture.driverId === "esp32-s3-simulator" ? "simulated-" : "";
            download(prefix+"measurement-"+capture.label+".json",new Blob([JSON.stringify(document,null,2)],{type:"application/json"}));
        }
        catch (error) { $("captureStatus").textContent = error.message; }
    };
    $("clear").onclick = () =>
    {
        log = [];
        droppedLogEntries = 0;
        logElement.textContent = "";
    };
    $("export").onclick = () => download("oscilloscope-log.json",new Blob([JSON.stringify({profile,identity:$("identity").textContent,driverId,droppedLogEntries,entries:log},null,2)],{type:"application/json"}));
    navigator.usb?.addEventListener("disconnect",event =>
    {
        if (oTransport === oUSBTMC && event.device === oUSBTMC.device)
        {
            oUSBTMC.device = null;
            oCaptureTimer.stop();
            oScopeVoice.stop();
            oLiveRefresh.stop("Instrument unplugged");
            resetInstrument();
            record("USB","Instrument unplugged");
            $("identity").textContent = "No instrument";
            refresh();
        }
    });
    if (!navigator.usb || !globalThis.isSecureContext)
    {
        $("transport").value = "ws";
        $("transport").querySelector('option[value="usb"]').disabled = true;
        record("INFO","WebUSB unavailable. Use Wi-Fi or the offline demo.");
    }
    selectTransport();
    try
    {
        const oURL = new StudioURL();
        const args = oURL.parse(window.location.href);
        if (args.step && /^[A-Za-z0-9_-]{1,40}$/.test(args.step))$("measurementLabel").value = args.step;
        if (args.script !== undefined)
        {
            $("script").value = args.script;
            $("profile").textContent = "URI-staged protocol "+(args.step || "")+" "+(args.name || "")+" — review before execution";
            record("INFO","URI script staged; no commands executed.");
        }
        if (args.interval !== undefined)
        {
            $("liveInterval").value = args.interval;
            oLiveRefresh.setInterval(Number(args.interval));
        }
        if (args.channel !== undefined)
        {
            if (["1","2"].includes(args.channel))$("waveChannel").value = args.channel;
            else record("WARN","Requested channel is not available in the offline demo; select after connection.");
        }
    }
    catch (error)
    {
        record("WARN","URI arguments rejected: "+error.message);
    }
    refresh();
}

var oStudio = new Studio();
