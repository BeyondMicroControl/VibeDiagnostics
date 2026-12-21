"use strict";

function parsePreamble(text)
{
    if (typeof text !== "string")
    {
        throw Error("Expected text waveform preamble");
    }
    const fields = text.trim().split(",");
    if (fields.length !== 10 || fields.some(x => !x.trim()))
    {
        throw Error("Invalid waveform preamble");
    }
    const [format,type,points,count,dx,x0,xref,dy,y0,yref] = fields.map(Number);
    if (![format,type,points,count,dx,x0,xref,dy,y0,yref].every(Number.isFinite) || format !== 0 || type !== 0 || !Number.isInteger(points) || points<1 || points>1200 || dx <= 0 || dy <= 0)
    {
        throw Error("Invalid NORMAL/BYTE waveform calibration");
    }
    return {format,type,points,count,dx,x0,xref,dy,y0,yref};
}

function decodeWaveform(raw,p,channel)
{
    if (!(raw instanceof Uint8Array) || !raw.length || raw.length !== p.points)
    {
        throw Error("Waveform length differs from preamble: "+raw?.length+" / "+p.points);
    }
    const time = new Float64Array(raw.length),voltage = new Float64Array(raw.length);
    for (let i = 0;i<raw.length;i++)
    {
        time[i] = (i-p.xref)*p.dx+p.x0;
        voltage[i] = (raw[i]-p.y0-p.yref)*p.dy;
    }
    return {channel,preamble:p,time,voltage,raw,sampleInterval:p.dx,voltageResolution:p.dy,capturedAt:new Date().toISOString()};
}

function validatePNG(bytes,{allowRigolTextCRC = false} = {})
{
    function crc32(bytes,start,end)
    {
        let crc = 0xffffffff;
        for (let i = start;i<end;i++)
        {
            crc^=bytes[i];
            for (let bit = 0;bit<8;bit++)
            {
                crc = (crc>>>1)^((crc&1) ? 0xedb88320:0);
            }
        }
        return (crc^0xffffffff)>>>0;
    }

    const signature = [137,80,78,71,13,10,26,10];
    if (!(bytes instanceof Uint8Array) || !signature.every((v,i) => bytes[i] === v))
    {
        throw new Error("Instrument response is not a PNG image");
    }
    const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    let offset = 8,width = 0,height = 0,hasData = false,headerCRC = null;
    const parts = [bytes.subarray(0,8)], warnings = [];
    while (offset+12 <= bytes.length)
    {
        const length = view.getUint32(offset);
        const type = String.fromCharCode(...bytes.subarray(offset+4,offset+8));
        const end = offset+12+length;
        if (end>bytes.length)
        {
            throw new Error("Truncated PNG "+type+": need "+end+" bytes, received "+bytes.length);
        }
        const expected = view.getUint32(end-4);
        const calculated = crc32(bytes,offset+4,end-4);
        if (calculated !== expected)
        {
            const detail = "PNG CRC mismatch in "+type+" at byte "+offset+
            " (stored=0x"+expected.toString(16).padStart(8,"0")+
            ", calculated=0x"+calculated.toString(16).padStart(8,"0")+
            ", chunkLength="+length+", imageBytes="+bytes.length+")";
            // Text metadata is optional and cannot change the image pixels.
            // Never repair or ignore a bad CRC in IHDR, PLTE, IDAT or IEND.
            // DS1202Z-E firmware 00.06.04 was observed to reuse the IHDR CRC.
            if (allowRigolTextCRC && type === "tEXt" && headerCRC !== null && expected === headerCRC)
            {
                warnings.push(detail+"; omitted Rigol tEXt with reused IHDR CRC");
                offset = end;
                continue;
            }
            throw new Error(detail);
        }
        parts.push(bytes.subarray(offset,end));
        if (offset === 8)
        {
            if (type !== "IHDR" || length !== 13)
            {
                throw new Error("Invalid PNG IHDR");
            }
            width = view.getUint32(offset+8);
            height = view.getUint32(offset+12);
            headerCRC = expected;
            if (!width || !height || width>8192 || height>8192)
            {
                throw new Error("Invalid PNG dimensions");
            }
        }
        if (type === "IDAT")
        {
            hasData = true;
        }
        if (type === "IEND")
        {
            if (length !== 0 || !hasData)
            {
                throw new Error("Invalid PNG ending");
            }
            if (bytes.subarray(end).some(b => b !== 0 && b !== 10 && b !== 13))
            {
                throw new Error("Unexpected data after PNG IEND");
            }
            const output = new Uint8Array(parts.reduce((sum,part) => sum+part.length,0));
            let position = 0;
            for (const part of parts)
            {
                output.set(part,position);
                position += part.length;
            }
            return {bytes:output,width,height,warnings};
        }
        offset = end;
    }
    throw new Error("Incomplete PNG: IEND missing ("+bytes.length+" bytes received)");
}

function validateBMP24(bytes)
{
    if (!(bytes instanceof Uint8Array) || bytes.length<54 || bytes[0] !== 66 || bytes[1] !== 77)
    {
        throw new Error("Instrument response is not a BMP file");
    }
    const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    const fileSize = view.getUint32(2,true);
    const pixelOffset = view.getUint32(10,true);
    const headerSize = view.getUint32(14,true);
    const width = view.getInt32(18,true),height = view.getInt32(22,true);
    const rowSize = Math.ceil(width*3/4)*4;
    if (fileSize !== bytes.length || headerSize<40 || pixelOffset<14+headerSize ||
    width !== 800 || Math.abs(height) !== 480 || view.getUint16(26,true) !== 1 ||
    view.getUint16(28,true) !== 24 || view.getUint32(30,true) !== 0 ||
    pixelOffset+rowSize*Math.abs(height)>bytes.length)
    {
        throw new Error("Invalid BMP24 layout: "+width+" x "+height+
        ", declared="+fileSize+", received="+bytes.length+", pixels="+pixelOffset);
    }
    return {width,height:Math.abs(height),bytes};
}

function RigolDS1000Z(scpi)
{
    this.scpi = scpi;
    this.lastScreenshotBytes = null;


    // The configuration API accepts SI units and abstract values, not SCPI.
    const probeRatios = [0.01,0.02,0.05,0.1,0.2,0.5,1,2,5,10,20,50,100,200,500,1000];
    const slopes = {RISING:"POS",FALLING:"NEG",EITHER:"RFAL"};
    const sweeps = {AUTO:"AUTO",NORMAL:"NORM",SINGLE:"SING"};
    const timeModes = {MAIN:"MAIN",ROLL:"ROLL",XY:"XY"};

    function channelPrefix(channel)
    {
        if (channel !== 1 && channel !== 2)
        {
            throw new RangeError("Unsupported channel: "+channel);
        }
        return ":CHAN"+channel;
    }

    function validateSettings(settings,rules)
    {
        if (!settings || typeof settings !== "object" || Array.isArray(settings) ||
            !Object.keys(settings).length)
        {
            throw new TypeError("Expected a nonempty settings object");
        }
        for (const [key,value] of Object.entries(settings))
        {
            if (!Object.prototype.hasOwnProperty.call(rules,key) || !rules[key](value))
            {
                throw new RangeError("Unsupported or invalid setting: "+key);
            }
        }
        return {...settings};
    }

    function finite(value) { return typeof value === "number" && Number.isFinite(value); }
    function positive(value) { return finite(value) && value > 0; }
    function bool(value) { return typeof value === "boolean"; }
    function has(map,value) { return typeof value === "string" && Object.prototype.hasOwnProperty.call(map,value); }

    function responseText(response,command)
    {
        if (typeof response !== "string" || !response.trim())
        {
            throw new Error("Missing instrument response: "+command);
        }
        return response.trim();
    }

    function numberResponse(response,command)
    {
        const value = responseText(response,command);
        if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) || !Number.isFinite(Number(value)))
        {
            throw new Error("Invalid numeric instrument response: "+command+" "+value);
        }
        return Number(value);
    }

    function enumResponse(response,command,values)
    {
        const value = responseText(response,command).toUpperCase();
        if (!values.includes(value))
        {
            throw new Error("Unexpected instrument response: "+command+" "+value);
        }
        return value;
    }

    function boolResponse(response,command)
    {
        return enumResponse(response,command,["0","1","OFF","ON"]) === "1" ||
            String(response).trim().toUpperCase() === "ON";
    }

    function reverse(map,value)
    {
        return Object.keys(map).find(key => map[key] === value);
    }

    function result(requested,actual)
    {
        const mismatches = [];
        for (const [field,expected] of Object.entries(requested))
        {
            const observed = actual[field];
            const equal = typeof expected === "number" && typeof observed === "number" ?
                Math.abs(expected-observed) <= Math.max(Math.abs(expected),Math.abs(observed))*1e-6 :
                expected === observed;
            if (!equal)
            {
                mismatches.push({field,requested:expected,actual:observed});
            }
        }
        return {requested,actual,mismatches};
    }

    const q = command => this.scpi.execute(command);
    async function readNumber(command) { return numberResponse(await q(command),command); }
    async function readEnum(command,values) { return enumResponse(await q(command),command,values); }
    async function readBool(command) { return boolResponse(await q(command),command); }

    this.getChannelSettings = async function(channel)
    {
        const prefix = channelPrefix(channel);
        const unit = await readEnum(prefix+":UNIT?",["VOLT","WATT","AMP","UNKN"]);
        const enabled = await readBool(prefix+":DISP?");
        const coupling = await readEnum(prefix+":COUP?",["DC","AC","GND"]);
        const probeRatio = await readNumber(prefix+":PROB?");
        const scale = await readNumber(prefix+":SCAL?");
        const offset = await readNumber(prefix+":OFFS?");
        const bandwidth = await readEnum(prefix+":BWL?",["OFF","20M"]);
        const inverted = await readBool(prefix+":INV?");
        if (!positive(scale) || !positive(probeRatio))
        {
            throw new Error("Invalid channel scale or probe ratio");
        }
        return {channel,enabled,coupling,probeRatio,unit:unit === "VOLT" ? "V" : unit,
            voltsPerDiv:unit === "VOLT" ? scale : null,offset:unit === "VOLT" ? offset : null,
            bandwidthLimitHz:bandwidth === "OFF" ? null : 20000000,inverted};
    };

    this.configureChannel = async function(channel,settings)
    {
        const prefix = channelPrefix(channel);
        const requested = validateSettings(settings,{
            enabled:bool,coupling:value => ["DC","AC","GND"].includes(value),
            probeRatio:value => probeRatios.includes(value),voltsPerDiv:positive,
            offset:finite,bandwidthLimitHz:value => value === null || value === 20000000,
            inverted:bool,unit:value => value === "V"
        });
        // Validate dependent voltage ranges using the selected or current probe ratio.
        if ("voltsPerDiv" in requested)
        {
            const ratio = requested.probeRatio ?? await readNumber(prefix+":PROB?");
            if (!positive(ratio) || requested.voltsPerDiv < 0.001*ratio*(1-1e-9) ||
                requested.voltsPerDiv > 10*ratio*(1+1e-9))
            {
                throw new RangeError("Vertical scale outside the range for this probe ratio");
            }
        }
        if (("voltsPerDiv" in requested || "offset" in requested) && !("unit" in requested))
        {
            if (await readEnum(prefix+":UNIT?",["VOLT","WATT","AMP","UNKN"]) !== "VOLT")
            {
                throw new Error("Voltage settings require unit V; explicitly request unit: V");
            }
        }
        // Probe ratio precedes scale; scale precedes offset. Disable last.
        const fields = [
            ["unit","UNIT",() => "VOLT"],
            ["probeRatio","PROB",String],["coupling","COUP",String],
            ["voltsPerDiv","SCAL",String],["offset","OFFS",String],
            ["bandwidthLimitHz","BWL",value => value === null ? "OFF" : "20M"],
            ["inverted","INV",value => value ? "ON" : "OFF"]
        ];
        if (requested.enabled === true)
        {
            await q(prefix+":DISP ON");
        }
        for (const [field,command,encode] of fields)
        {
            if (field in requested)
            {
                await q(prefix+":"+command+" "+encode(requested[field]));
            }
        }
        if (requested.enabled === false)
        {
            await q(prefix+":DISP OFF");
        }
        return result(requested,await this.getChannelSettings(channel));
    };

    this.getTimebaseSettings = async function()
    {
        const mode = await readEnum(":TIM:MODE?",Object.values(timeModes));
        const delayed = await readBool(":TIM:DEL:ENAB?");
        const secondsPerDiv = await readNumber(":TIM:MAIN:SCAL?");
        const offsetSeconds = await readNumber(":TIM:MAIN:OFFS?");
        if (!positive(secondsPerDiv))
        {
            throw new Error("Invalid timebase scale");
        }
        return {mode,delayed,secondsPerDiv,offsetSeconds};
    };

    this.configureTimebase = async function(settings)
    {
        const requested = validateSettings(settings,{
            mode:value => value === "MAIN" || value === "ROLL",
            delayed:value => value === false,
            secondsPerDiv:value => finite(value) && value >= 2e-9 && value <= 50,
            offsetSeconds:finite
        });
        if ("secondsPerDiv" in requested)
        {
            const mode = requested.mode ?? await readEnum(":TIM:MODE?",Object.values(timeModes));
            if (mode === "XY" || (mode === "ROLL" && requested.secondsPerDiv < 0.1))
            {
                throw new RangeError("Unsupported scale for current timebase mode");
            }
        }
        if ("mode" in requested)
        {
            await q(":TIM:MODE "+requested.mode);
        }
        if ("delayed" in requested)
        {
            await q(":TIM:DEL:ENAB OFF");
        }
        if ("secondsPerDiv" in requested)
        {
            await q(":TIM:MAIN:SCAL "+requested.secondsPerDiv);
        }
        if ("offsetSeconds" in requested)
        {
            await q(":TIM:MAIN:OFFS "+requested.offsetSeconds);
        }
        return result(requested,await this.getTimebaseSettings());
    };

    this.getTriggerSettings = async function()
    {
        const mode = responseText(await q(":TRIG:MODE?"),":TRIG:MODE?").toUpperCase();
        const sweep = reverse(sweeps,await readEnum(":TRIG:SWE?",Object.values(sweeps)));
        if (mode !== "EDGE")
        {
            return {mode,sweep,source:null,slope:null,levelVolts:null};
        }
        const rawSource = await readEnum(":TRIG:EDGE:SOUR?",["CHAN1","CHAN2","AC","EXT"]);
        const source = rawSource === "CHAN1" ? 1 : rawSource === "CHAN2" ? 2 : rawSource;
        const slope = reverse(slopes,await readEnum(":TRIG:EDGE:SLOP?",Object.values(slopes)));
        let levelVolts = null;
        if (typeof source === "number" &&
            await readEnum(channelPrefix(source)+":UNIT?",["VOLT","WATT","AMP","UNKN"]) === "VOLT")
        {
            levelVolts = await readNumber(":TRIG:EDGE:LEV?");
        }
        return {mode,sweep,source,slope,levelVolts};
    };

    this.configureTrigger = async function(settings)
    {
        const requested = validateSettings(settings,{
            mode:value => value === "EDGE",source:value => value === 1 || value === 2,
            slope:value => has(slopes,value),levelVolts:finite,sweep:value => has(sweeps,value)
        });
        const edgeFields = ["source","slope","levelVolts"].some(field => field in requested);
        if (edgeFields && !("mode" in requested) &&
            responseText(await q(":TRIG:MODE?"),":TRIG:MODE?").toUpperCase() !== "EDGE")
        {
            throw new Error("Edge settings require mode EDGE");
        }
        if ("levelVolts" in requested)
        {
            let source = requested.source;
            if (source === undefined)
            {
                const raw = await readEnum(":TRIG:EDGE:SOUR?",["CHAN1","CHAN2","AC","EXT"]);
                source = raw === "CHAN1" ? 1 : raw === "CHAN2" ? 2 : null;
            }
            if (source === null ||
                await readEnum(channelPrefix(source)+":UNIT?",["VOLT","WATT","AMP","UNKN"]) !== "VOLT")
            {
                throw new Error("Trigger level requires a voltage channel source");
            }
        }
        if ("mode" in requested)
        {
            await q(":TRIG:MODE EDGE");
        }
        if ("source" in requested)
        {
            await q(":TRIG:EDGE:SOUR CHAN"+requested.source);
        }
        if ("slope" in requested)
        {
            await q(":TRIG:EDGE:SLOP "+slopes[requested.slope]);
        }
        if ("levelVolts" in requested)
        {
            await q(":TRIG:EDGE:LEV "+requested.levelVolts);
        }
        if ("sweep" in requested)
        {
            await q(":TRIG:SWE "+sweeps[requested.sweep]);
        }
        return result(requested,await this.getTriggerSettings());
    };

    this.getAcquisitionStatus = async function()
    {
        const raw = await readEnum(":TRIG:STAT?",["TD","WAIT","RUN","AUTO","STOP"]);
        const states = {TD:"TRIGGERED",WAIT:"WAITING",RUN:"RUNNING",AUTO:"AUTO",STOP:"STOPPED"};
        return {state:states[raw],raw,isStopped:raw === "STOP"};
    };

    this.getAcquisitionSettings = async function()
    {
        const raw = await readEnum(":ACQ:TYPE?",["NORM","AVER","PEAK","HRES"]);
        const modes = {NORM:"NORMAL",AVER:"AVERAGE",PEAK:"PEAK",HRES:"HIGH_RESOLUTION"};
        const depth = responseText(await q(":ACQ:MDEP?"),":ACQ:MDEP?");
        const memoryDepth = depth.toUpperCase() === "AUTO" ? "AUTO" : numberResponse(depth,":ACQ:MDEP?");
        const sampleRateHz = await readNumber(":ACQ:SRAT?");
        if ((memoryDepth !== "AUTO" && (!Number.isInteger(memoryDepth) || memoryDepth <= 0)) ||
            sampleRateHz < 0)
        {
            throw new Error("Invalid acquisition settings");
        }
        const averages = raw === "AVER" ? await readNumber(":ACQ:AVER?") : null;
        if (averages !== null && (!Number.isInteger(averages) || averages < 2 || averages > 1024))
        {
            throw new Error("Invalid acquisition average count");
        }
        return {mode:modes[raw],memoryDepth,sampleRateHz,averages};
    };

    this.getInstrumentErrors = async function(maxEntries = 32)
    {
        if (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > 100)
        {
            throw new RangeError("Error queue limit must be 1–100");
        }
        const errors = [];
        for (let i = 0;i<maxEntries;i++)
        {
            const raw = responseText(await q(":SYST:ERR?"),":SYST:ERR?");
            const match = /^([+-]?\d+)\s*,\s*(.+)$/.exec(raw);
            if (!match || !Number.isSafeInteger(Number(match[1])))
            {
                throw new Error("Invalid instrument error response: "+raw);
            }
            const error = {code:Number(match[1]),message:match[2].replace(/^"|"$/g,""),raw};
            if (error.code === 0)
            {
                return {errors,complete:true};
            }
            errors.push(error);
        }
        return {errors,complete:false};
    };

    this.getCapabilities = function()
    {
        return {
            "channels": [1,2],
            "waveform": true,
            "frozenCapture": true,
            "waveformDescription": "NORMAL mode · 1200 display samples maximum · single-channel snapshot.",
            "screenshotFormats": ["PNG","BMP"],
            "liveScreenshot": true,
            "acquisition": ["run","stop","single"],
            "configuration": {
                "channel": {fields:["enabled","coupling","probeRatio","voltsPerDiv","offset","bandwidthLimitHz","inverted","unit"],couplings:["DC","AC","GND"],probeRatios:[...probeRatios],bandwidthLimitsHz:[null,20000000],units:["V"]},
                "timebase": {fields:["mode","delayed","secondsPerDiv","offsetSeconds"],modes:["MAIN","ROLL"],delayedValues:[false],secondsPerDivRange:[2e-9,50]},
                "trigger": {fields:["mode","source","slope","levelVolts","sweep"],modes:["EDGE"],sources:[1,2],slopes:Object.keys(slopes),sweeps:Object.keys(sweeps)},
                "acquisitionStatus": true,
                "acquisitionSettings": true,
                "instrumentErrors": true
            }
        };
    };

    this.getQuickCommands = function()
    {
        return {
            "error": ":SYST:ERR?",
            "trigger": ":TRIG:STAT?",
            "timebase": ":TIM:SCAL?",
            "ch1Scale": ":CHAN1:SCAL?",
            "ch1Frequency": ":MEAS:ITEM? FREQ,CHAN1",
            "run": ":RUN",
            "stop": ":STOP"
        };
    };

    this.run = function() { return this.scpi.execute(":RUN"); };
    this.stop = function() { return this.scpi.execute(":STOP"); };
    this.single = function() { return this.scpi.execute(":SING"); };

    this.isChannelEnabled = async function(channel)
    {
        return readBool(channelPrefix(channel)+":DISP?");
    };

    this.getWaveform = function(channel,options) { return this.waveform(channel,options); };

    this.getScreenshot = function(format = "PNG")
    {
        if (format !== "PNG" && format !== "BMP")
        {
            throw new Error("Unsupported screenshot format");
        }
        return this.screenshot(format === "BMP" ? "BMP24" : "PNG");
    };

    this.getRawScreenshot = function() { return this.lastScreenshotBytes; };


    this.identify = function()
    {
        return this.scpi.execute("*IDN?");
    };

    this.waveform = async function(channel,{enabledChecked = false} = {})
    {
        if (channel !== 1 && channel !== 2)
        {
            throw Error("Select CH1 or CH2");
        }
        // A frozen capture has just checked this channel. Standalone reads still check it.
        if (!enabledChecked && !await this.isChannelEnabled(channel))
        {
            throw Error("Enable the selected channel on the scope first");
        }
        // Absolute headers keep each command independent of the preceding SCPI path.
        await this.scpi.execute(":WAV:SOUR CHAN"+channel+
            ";:WAV:MODE NORM;:WAV:FORM BYTE;:WAV:STAR 1;:WAV:STOP 1200");
        const preamble = parsePreamble(await this.scpi.execute(":WAV:PRE?"));
        const bytes = await this.scpi.execute(":WAV:DATA?",{binary:true});
        return decodeWaveform(bytes,preamble,channel);
    };

    this.screenshot = async function(format = "PNG")
    {
        if (format !== "PNG" && format !== "BMP24")
        {
            throw new Error("Unsupported screenshot format");
        }
        this.lastScreenshotBytes = null;
        const bytes = await this.scpi.execute(":DISP:DATA? ON,OFF,"+format,
        {binary:true,exactBlock:true,trace:true,packetReads:true});
        // Preserve the untouched payload for diagnosis, including on CRC failure.
        this.lastScreenshotBytes = bytes;
        if (format === "BMP24")
        {
            const bmp = validateBMP24(bytes);
            this.scpi.log("INFO","Validated BMP24 layout "+bmp.width+" x "+bmp.height+", "+bytes.length+" bytes");
            return new Blob([bmp.bytes],{type:"image/bmp"});
        }
        const png = validatePNG(bytes,{allowRigolTextCRC:true});
        for (const warning of png.warnings)
        {
            this.scpi.log("WARN",warning);
        }
        this.scpi.log("INFO","Validated PNG "+png.width+" x "+png.height+", "+png.bytes.length+" bytes");
        return new Blob([png.bytes],{type:"image/png"});
    };
}

function registerRigolDS1000Z(oRegistry)
{
    oRegistry.register({
        id: "rigol-ds1000z",
        usbFilters: [{vendorId: 0x1ab1, productId: 0x0517},{vendorId: 0x1ab1}],
        matches: identity => /^(RIGOL|RIGOL TECHNOLOGIES(?:,? INC\.?)?)$/i.test(identity.manufacturer) &&
            identity.model.toUpperCase() === "DS1202Z-E",
        create: scpi => new RigolDS1000Z(scpi)
    });
}
