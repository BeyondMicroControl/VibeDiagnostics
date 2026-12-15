"use strict";

function MeasurementCapture()
{
    this.acquire = async function(oInstrument,{label,includePNG = true,identity,driverId,trigger = "manual",sleep = ms => new Promise(resolve => setTimeout(resolve,ms))})
    {
        if (!/^[A-Za-z0-9_-]{1,40}$/.test(label))
        {
            throw new Error("Use a measurement label of 1–40 letters, digits, underscores or hyphens");
        }
        const requestedAt = new Date().toISOString();
        const capabilities = oInstrument.getCapabilities();
        const initial = await oInstrument.getAcquisitionStatus();
        if (!initial.isStopped)await oInstrument.stop();
        let stopped = false;
        for (let i = 0;i < 20;i++)
        {
            if ((await oInstrument.getAcquisitionStatus()).isStopped)
            {
                stopped = true;
                break;
            }
            await sleep(50);
        }
        if (!stopped)throw new Error("Scope did not confirm STOP; no capture published");
        const frozenAt = new Date().toISOString();
        const channels = [];
        for (const channel of capabilities.channels)
        {
            const enabled = await oInstrument.isChannelEnabled(channel);
            if (!enabled)
            {
                channels.push({channel,status:"disabled"});
                continue;
            }
            const waveform = await oInstrument.getWaveform(channel);
            channels.push({channel,status:"captured",waveform});
            if (!(await oInstrument.getAcquisitionStatus()).isStopped)
            {
                throw new Error("Scope left STOP during channel read; no capture published");
            }
        }
        if (!channels.some(entry => entry.status === "captured"))
        {
            throw new Error("No enabled channels; enable at least one channel on the instrument");
        }
        let screenshot = null;
        const warnings = [];
        if (includePNG && capabilities.screenshotFormats.includes("PNG"))
        {
            try
            {
                screenshot = await oInstrument.getScreenshot("PNG");
            }
            catch (error)
            {
                warnings.push("PNG unavailable: "+error.message);
            }
        }
        // The sequential NORMAL-mode reads are not a hardware acquisition-ID proof.
        if (!(await oInstrument.getAcquisitionStatus()).isStopped)
        {
            throw new Error("Scope left STOP during capture; no capture published");
        }
        return {
            schema:"vibediagnostics.capture.v1",label,identity,driverId,trigger,requestedAt,frozenAt,
            completedAt:new Date().toISOString(),initialState:initial.state,
            acquisition:"sequential-normal-display-reads-while-stopped",
            hardwareSynchronizationVerified:false,channels,screenshot,warnings
        };
    };

    this.export = async function(capture)
    {
        const {screenshot,channels,...metadata} = capture;
        let image = null;
        if (screenshot)
        {
            const bytes = new Uint8Array(await screenshot.arrayBuffer());
            const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
            let encoded = "";
            for (let i = 0;i < bytes.length;i += 3)
            {
                const a = bytes[i],b = bytes[i+1] || 0,c = bytes[i+2] || 0;
                encoded += alphabet[a >> 2]+alphabet[((a & 3) << 4) | (b >> 4)]+
                    (i+1 < bytes.length ? alphabet[((b & 15) << 2) | (c >> 6)] : "=")+
                    (i+2 < bytes.length ? alphabet[c & 63] : "=");
            }
            image = {mimeType:"image/png",data:"data:image/png;base64,"+encoded};
        }
        return {...metadata,channels:channels.map(entry =>
        {
            if (!entry.waveform)return {...entry};
            const w = entry.waveform;
            return {channel:entry.channel,status:entry.status,waveform:{
                ...w,time:Array.from(w.time),voltage:Array.from(w.voltage),
                raw:w.raw ? Array.from(w.raw) : null,statistics:statistics(w)
            }};
        }),screenshot:image};
    };
}

function CaptureTimer({now = () => performance.now(),schedule = (fn,ms) => setTimeout(fn,ms),cancel = id => clearTimeout(id),onTick,onFire})
{
    let timer = null,deadline = 0;
    this.active = false;
    this.stop = function()
    {
        if (timer !== null)cancel(timer);
        timer = null;
        this.active = false;
        onTick(null);
    };
    this.start = function(seconds)
    {
        if (!Number.isInteger(seconds) || seconds < 1 || seconds > 120)
        {
            throw new Error("Countdown must be 1–120 seconds");
        }
        this.stop();
        deadline = now()+seconds*1000;
        this.active = true;
        const tick = () =>
        {
            if (!this.active)return;
            const remaining = Math.max(0,deadline-now());
            onTick(Math.ceil(remaining/1000));
            if (remaining === 0)
            {
                this.active = false;
                timer = null;
                onFire();
            }
            else timer = schedule(tick,Math.min(remaining,100));
        };
        tick();
    };
}

function parseScopeVoiceCommand(transcript)
{
    const phrase = String(transcript).toLowerCase().trim().replace(/[.!?]+$/,"").replace(/\s+/g," ");
    const commands = {
        "capture":"capture","zoom in vertical":"vertical-in","zoom out vertical":"vertical-out",
        "zoom in horizontal":"horizontal-in","zoom out horizontal":"horizontal-out",
        "cancel capture":"cancel","next measurement":"next-label","channel one":"ch1","channel two":"ch2"
    };
    if (Object.hasOwn(commands,phrase))return {action:commands[phrase]};
    const match = /^(?:label|measurement|label measurement) (?:m\s*)?([0-9]+|(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)(?: (?:zero|oh|one|two|three|four|five|six|seven|eight|nine))*)$/.exec(phrase);
    if (!match)return null;
    const digits = {"zero":0,"oh":0,"one":1,"two":2,"three":3,"four":4,"five":5,"six":6,"seven":7,"eight":8,"nine":9};
    const number = /^\d+$/.test(match[1]) ? match[1] : match[1].split(" ").map(word => digits[word]).join("");
    if (number.length > 6)return null;
    return {action:"label",label:"M"+number.padStart(2,"0")};
}

function ScopeVoice({onCommand,onStatus})
{
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    let recognition = null,active = false,starting = false,generation = 0;
    this.supported = Boolean(Recognition && "processLocally" in Recognition.prototype && typeof Recognition.available === "function");
    this.stop = function()
    {
        generation++;
        active = false;
        starting = false;
        const previous = recognition;
        recognition = null;
        if (previous)
        {
            try { previous.abort(); }
            catch (error) { /* Already ended. */ }
        }
        onStatus("Voice off",false);
    };
    this.start = async function()
    {
        if (!this.supported || starting || active)return;
        starting = true;
        const token = ++generation;
        try
        {
            // An installed pack can appear downloadable until this document
            // has called install(). This is also relevant to file:// pages.
            const options = {langs:["en-US"],processLocally:true};
            onStatus("Checking local English speech pack…",true);
            let available = await Recognition.available(options);
            if (token !== generation)return;
            if (available === "downloadable" || available === "downloading")
            {
                if (typeof Recognition.install !== "function")
                {
                    onStatus("Browser cannot prepare the local speech pack. Use timer.",false);
                    return;
                }
                onStatus("Preparing offline English speech pack…",true);
                const installed = await Recognition.install(options);
                if (token !== generation)return;
                if (!installed)
                {
                    onStatus("Speech pack preparation failed. Retry Enable local voice, or use timer.",false);
                    return;
                }
                available = await Recognition.available(options);
                if (token !== generation)return;
            }
            if (available !== "available")
            {
                onStatus("Offline English speech pack: "+available+". Retry when available, or use timer.",false);
                return;
            }
            recognition = new Recognition();
            recognition.processLocally = true;
            recognition.lang = "en-US";
            recognition.continuous = true;
            recognition.interimResults = false;
            recognition.onresult = event =>
            {
                if (!active || token !== generation)return;
                for (let i = event.resultIndex;i < event.results.length;i++)
                {
                    if (!event.results[i].isFinal)continue;
                    const phrase = event.results[i][0].transcript;
                    const command = parseScopeVoiceCommand(phrase);
                    onStatus(command ? "Heard: "+phrase : "Ignored: "+phrase,true);
                    if (command)onCommand(command);
                }
            };
            recognition.onerror = event =>
            {
                if (token !== generation)return;
                this.stop();
                const message = event.error === "not-allowed" || event.error === "service-not-allowed" ?
                    "Microphone or local recognition permission denied. Check browser settings." :
                    "Voice unavailable: "+event.error;
                onStatus(message,false);
            };
            recognition.onend = () =>
            {
                if (token !== generation)return;
                // Do not restart silently; user explicitly enables the microphone again.
                this.stop();
                onStatus("Voice ended — enable again if needed",false);
            };
            recognition.onstart = () =>
            {
                if (token === generation && active)onStatus("Listening locally — say capture",true);
            };
            active = true;
            onStatus("Starting local microphone…",true);
            recognition.start();
        }
        catch (error)
        {
            if (token !== generation)return;
            this.stop();
            onStatus("Voice unavailable: "+error.message,false);
        }
        finally
        {
            if (token === generation)starting = false;
        }
    };
}


function scopeScaleStep(value,inward,min,max)
{
    if (!Number.isFinite(value) || value <= 0 || !Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || min > max)
    {
        throw new Error("Invalid instrument scale");
    }
    const candidates = [min,max];
    for (let exponent = Math.floor(Math.log10(min))-1;exponent <= Math.ceil(Math.log10(max))+1;exponent++)
    {
        for (const factor of [1,2,5])
        {
            const scale = Number((factor*10**exponent).toPrecision(12));
            if (scale >= min && scale <= max)candidates.push(scale);
        }
    }
    candidates.sort((a,b) => a-b);
    const target = inward ? candidates.filter(scale => scale < value*(1-1e-8)).at(-1) :
        candidates.find(scale => scale > value*(1+1e-8));
    return target ?? value;
}
