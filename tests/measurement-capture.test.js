const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname,"..");
const {MeasurementCapture,CaptureTimer,parseScopeVoiceCommand,scopeScaleStep} = new Function(
    ["res/Waveform.js","res/MeasurementCapture.js"].map(p => fs.readFileSync(path.join(root,p),"utf8")).join("\n")+
    "\nreturn {MeasurementCapture,CaptureTimer,parseScopeVoiceCommand,scopeScaleStep};"
)();

function fixture({disabled = [],pngFails = false,refuseStop = false} = {})
{
    let stopped = false;
    const calls = [];
    const instrument = {
        getCapabilities:() => ({channels:[1,2],screenshotFormats:["PNG"]}),
        getAcquisitionStatus:async() => ({state:stopped ? "STOPPED" : "RUNNING",isStopped:stopped}),
        stop:async() => { calls.push("stop"); stopped = !refuseStop; },
        isChannelEnabled:async channel => !disabled.includes(channel),
        getWaveform:async channel =>
        {
            assert.equal(stopped,true);
            calls.push("CH"+channel);
            return {channel,time:Float64Array.of(0,.001),voltage:Float64Array.of(0,channel),
                raw:Uint8Array.of(128,130),sampleInterval:.001,voltageResolution:.1,capturedAt:"test"};
        },
        getScreenshot:async format =>
        {
            calls.push(format);
            if (pngFails)throw new Error("CRC");
            return {arrayBuffer:async() => Uint8Array.of(1,2,3,4).buffer};
        }
    };
    return {instrument,calls};
}

test("unified frozen capture and serializable joint export",async function()
{
    const f = fixture();
    const oCapture = new MeasurementCapture();
    const capture = await oCapture.acquire(f.instrument,{label:"M01",trigger:"voice"});
    assert.deepEqual(f.calls,["stop","CH1","CH2","PNG"]);
    assert.equal(capture.hardwareSynchronizationVerified,false);
    const document = await oCapture.export(capture);
    assert.deepEqual(document.channels[1].waveform.voltage,[0,2]);
    assert.deepEqual(document.channels[0].waveform.raw,[128,130]);
    assert.equal(document.screenshot.data,"data:image/png;base64,AQIDBA==");
    assert.equal(document.trigger,"voice");
});

test("disabled channels and optional or recoverably failed PNG",async function()
{
    const oCapture = new MeasurementCapture();
    const f = fixture({disabled:[2]});
    const result = await oCapture.acquire(f.instrument,{label:"M02",includePNG:false});
    assert.deepEqual(f.calls,["stop","CH1"]);
    assert.equal(result.channels[1].status,"disabled");
    assert.equal(result.screenshot,null);
    const g = fixture({pngFails:true});
    const failed = await oCapture.acquire(g.instrument,{label:"M03"});
    assert.equal(failed.channels.length,2);
    assert.equal(failed.screenshot,null);
    assert.equal(failed.warnings.length,1);
});

test("STOP failure and missing enabled channels do not publish a capture",async function()
{
    const oCapture = new MeasurementCapture();
    const f = fixture({refuseStop:true});
    await assert.rejects(oCapture.acquire(f.instrument,{label:"M01",sleep:async() => {}}),/STOP/);
    assert.deepEqual(f.calls,["stop"]);
    await assert.rejects(oCapture.acquire(fixture({disabled:[1,2]}).instrument,{label:"M01"}),/No enabled/);
});

test("timer fires once, cancellation prevents capture",function()
{
    let now = 0,callback = null,fires = 0;
    const oTimer = new CaptureTimer({now:() => now,schedule:fn => {callback = fn;return 1;},cancel:() => {callback = null;},
        onTick:() => {},onFire:() => fires++});
    oTimer.start(10);
    now = 9999;
    callback();
    assert.equal(fires,0);
    now = 10000;
    callback();
    assert.equal(fires,1);
    assert.equal(oTimer.active,false);
    oTimer.start(10);
    oTimer.stop();
    assert.equal(callback,null);
    assert.equal(fires,1);
});

test("voice parser is exact and scale step follows 1-2-5",function()
{
    assert.deepEqual(parseScopeVoiceCommand("Capture."),{action:"capture"});
    assert.deepEqual(parseScopeVoiceCommand("label M 02"),{action:"label",label:"M02"});
    assert.deepEqual(parseScopeVoiceCommand("measurement zero three"),{action:"label",label:"M03"});
    assert.equal(parseScopeVoiceCommand("do not capture"),null);
    assert.equal(scopeScaleStep(.002,true,.001,10),.001);
    assert.equal(scopeScaleStep(.002,false,.001,10),.005);
    assert.equal(scopeScaleStep(10,false,.001,10),10);
});
