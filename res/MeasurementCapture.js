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
            const waveform = await oInstrument.getWaveform(channel,{enabledChecked:true});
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
