const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// TensorFlow's table.import(...) is a method call, not the import() operator.
const DYNAMIC_IMPORT = /(?<!\.)\bimport\s*\(/;

test("dynamic import check distinguishes member calls", function()
{
    assert.match('const library = import ("./module.js");', DYNAMIC_IMPORT);
    assert.doesNotMatch("table.import(keys, values);", DYNAMIC_IMPORT);
});

test("classic scripts are explicitly loaded in dependency order", function()
{
    const root = path.join(__dirname, "..");
    const html = fs.readFileSync(path.join(root, "tools", "Oscilloscope.html"), "utf8");
    const scripts = Array.from(html.matchAll(/<script src="([^"]+)"><\/script>/g), m => m[1]);
    assert.deepEqual(scripts, [
        "../res/USBTMC.js","../res/WebSocketSCPI.js","../res/SCPI.js","../res/Waveform.js","../res/InstrumentRegistry.js",
        "../res/Rigol_DS1000Z.js","../res/SimulatedScope.js","../res/LiveRefresh.js","../res/StudioURL.js","../res/MeasurementCapture.js",
        "../res/VoiceCommands.js","../res/ScopeVoice.js","../res/Studio.js"
    ]);
    assert.doesNotMatch(html, /type=["']module["']/);
    for (const script of scripts)
    {
        const code = fs.readFileSync(path.join(root, "tools", script), "utf8");
        assert.doesNotMatch(code, /^\s*(import|export)\s/m);
        assert.doesNotMatch(code, DYNAMIC_IMPORT);
        assert.doesNotMatch(code, /\bclass\s+\w+\s*\{/);
        assert.doesNotMatch(code, /\(function\s*\(scope\)/);
        assert.doesNotMatch(code, /globalThis\.OSCILLOSCOPE/);
        new vm.Script(code, { filename: script });
    }
});


test("test bench and standalone tools load classic local resources", function()
{
    const root = path.join(__dirname,"..");
    for (const page of ["index.html","tools/ToolManager.html","tools/ComponentID.html","tools/Oscilloscope.html","tools/PCBMap.html"])
    {
        const filename = path.join(root,page);
        const html = fs.readFileSync(filename,"utf8");
        const scripts = Array.from(html.matchAll(/<script src="([^"]+)"><\/script>/g),m => m[1]);
        if (page !== "tools/PCBMap.html")assert.ok(scripts.length);
        const styles = Array.from(html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g),m => m[1]);
        assert.ok(styles.length);
        for (const style of styles)
        {
            assert.equal(path.dirname(path.resolve(path.dirname(filename),style)),path.join(root,"res"));
            assert.ok(fs.existsSync(path.resolve(path.dirname(filename),style)));
        }
        for (const script of scripts)
        {
            assert.doesNotMatch(script,/^(?:https?:|\/\/)/);
            assert.equal(path.dirname(path.resolve(path.dirname(filename),script)),path.join(root,"res"));
            const code = fs.readFileSync(path.join(path.dirname(filename),script),"utf8");
            new vm.Script(code,{filename:script});
            assert.doesNotMatch(code,DYNAMIC_IMPORT);
        }
    }
});


test("example profile resides in data, not res", function()
{
    const root = path.join(__dirname,"..");
    const profile = JSON.parse(fs.readFileSync(path.join(root,"data","read-only.json"),"utf8"));
    assert.ok(Array.isArray(profile.commands));
    assert.equal(fs.existsSync(path.join(root,"res","read-only.json")),false);
});
