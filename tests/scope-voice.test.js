const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname,"..","res","MeasurementCapture.js"),"utf8");

function fixture(states,{installResult = true,installPromise} = {})
{
    const calls = [],statuses = [],commands = [];
    function Recognition()
    {
        this.start = () =>
        {
            assert.equal(this.processLocally,true);
            calls.push("start");
            this.onstart?.();
        };
        this.abort = () => calls.push("abort");
        calls.push("construct");
    }
    Recognition.prototype.processLocally = false;
    Recognition.available = async options =>
    {
        assert.deepEqual(options,{langs:["en-US"],processLocally:true});
        calls.push("available");
        return states.shift();
    };
    Recognition.install = async options =>
    {
        assert.deepEqual(options,{langs:["en-US"],processLocally:true});
        calls.push("install");
        return installPromise ? await installPromise : installResult;
    };
    const ScopeVoice = new Function("window",source+"\nreturn ScopeVoice;")({SpeechRecognition:Recognition});
    const oVoice = new ScopeVoice({onCommand:command => commands.push(command),onStatus:(message,active) => statuses.push({message,active})});
    return {oVoice,calls,statuses,commands};
}

test("downloadable pack is authorized and rechecked before local microphone starts",async function()
{
    const f = fixture(["downloadable","available"]);
    await f.oVoice.start();
    assert.deepEqual(f.calls,["available","install","available","construct","start"]);
    assert.equal(f.statuses.at(-1).message,"Listening locally — say capture");
});

test("available pack starts without install",async function()
{
    const f = fixture(["available"]);
    await f.oVoice.start();
    assert.deepEqual(f.calls,["available","construct","start"]);
});

test("downloading pack follows same preparation path",async function()
{
    const f = fixture(["downloading","available"]);
    await f.oVoice.start();
    assert.deepEqual(f.calls,["available","install","available","construct","start"]);
});

test("unavailable, failed install and unavailable after install never start recognition",async function()
{
    for (const f of [fixture(["unavailable"]),fixture(["downloadable"],{installResult:false}),fixture(["downloadable","downloadable"])])
    {
        await f.oVoice.start();
        assert.equal(f.calls.includes("start"),false);
        assert.equal(f.statuses.at(-1).active,false);
    }
});

test("disabling voice during preparation prevents late microphone start",async function()
{
    let resolve;
    const pending = new Promise(done => {resolve = done;});
    const f = fixture(["downloadable","available"],{installPromise:pending});
    const started = f.oVoice.start();
    await Promise.resolve();
    assert.equal(f.calls.includes("install"),true);
    f.oVoice.stop();
    resolve(true);
    await started;
    assert.equal(f.calls.includes("start"),false);
    assert.equal(f.statuses.at(-1).active,false);
});
