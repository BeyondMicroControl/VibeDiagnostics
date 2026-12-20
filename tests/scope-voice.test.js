const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "..", "res", "ScopeVoice.js"), "utf8");

function fixture(start = async () => true, hasMicrophone = true)
{
    const commands = [];
    const statuses = [];
    const instances = [];

    function VoiceCommands(options)
    {
        assert.equal(options.emitWindowEvent, false);
        this.start = start;
        this.stops = 0;
        this.stop = function() { this.stops++; };
        instances.push(this);
    }

    const browser = {
        AudioContext: {prototype: {createScriptProcessor() {}}},
        navigator: {mediaDevices: hasMicrophone ? {getUserMedia() {}} : undefined}
    };
    const ScopeVoice = new Function("window", "VoiceCommands", source + "\nreturn ScopeVoice;")(browser, VoiceCommands);
    const oScopeVoice = new ScopeVoice({
        onCommand: command => commands.push(command),
        onStatus: (message, active) => statuses.push({message, active})
    });

    function say(...words)
    {
        for (const word of words)
        {
            instances[0].onCommand(word);
            instances[0].onScores({word, isMatch: true});
        }
    }

    return {oScopeVoice, commands, statuses, instances, say};
}

test("the microphone is opt-in and commands use only the scope allowlist", async function()
{
    const f = fixture();
    assert.equal(f.instances.length, 0);
    await f.oScopeVoice.start();
    assert.equal(f.statuses.at(-1).active, true);
    f.say("capture", "zoom in vertical", "constructor", "unknown", "three", "no", "*RST");
    assert.deepEqual(f.commands, []);
    f.say("go", "stop", "one", "two", "up", "down", "left", "right", "yes");
    assert.deepEqual(f.commands.map(command => command.action), [
        "capture","cancel","ch1","ch2","vertical-in","vertical-out","horizontal-out","horizontal-in","next-label"
    ]);
});

test("ID entry consumes digits and requires confirmation before changing the label", async function()
{
    const f = fixture();
    await f.oScopeVoice.start();
    f.say("zero", "yes", "go", "up", "two", "right");
    assert.deepEqual(f.commands, []);
    f.say("yes", "zero", "zero", "one", "two", "three", "four", "five", "yes");
    assert.deepEqual(f.commands, [
        {action: "label", label: "M02"},
        {action: "label", label: "M012345"}
    ]);
});

test("discard, overflow and stop leave the current label unchanged", async function()
{
    const f = fixture();
    await f.oScopeVoice.start();
    f.say("zero", "two", "no");
    f.say("zero", "one", "two", "three", "four", "five", "six", "seven");
    assert.match(f.statuses.at(-1).message, /too long/);
    f.say("zero", "one", "stop", "one");
    assert.deepEqual(f.commands, [{action: "cancel"}, {action: "ch1"}]);
});

test("a missing microphone, rejected permission or false start leaves voice off", async function()
{
    const missing = fixture(undefined, false);
    await missing.oScopeVoice.start();
    assert.equal(missing.oScopeVoice.supported, false);
    assert.equal(missing.instances.length, 0);

    const denied = fixture(async function()
    {
        throw new DOMException("Denied", "NotAllowedError");
    });
    await denied.oScopeVoice.start();
    assert.match(denied.statuses.at(-1).message, /permission denied/);
    assert.equal(denied.statuses.at(-1).active, false);
    denied.say("go");
    assert.deepEqual(denied.commands, []);

    const cancelled = fixture(async () => false);
    await cancelled.oScopeVoice.start();
    assert.equal(cancelled.statuses.at(-1).active, false);
});

test("disable during startup invalidates late callbacks and permits a fresh start", async function()
{
    let resolve;
    const pending = new Promise(done => { resolve = done; });
    let starts = 0;
    const f = fixture(() => ++starts === 1 ? pending : Promise.resolve(true));
    const starting = f.oScopeVoice.start();
    await f.oScopeVoice.start();
    assert.equal(starts, 1);
    const previous = f.instances[0].onCommand;
    f.say("go");
    f.oScopeVoice.stop();
    assert.equal(f.instances[0].stops, 1);
    assert.equal(f.statuses.at(-1).active, false);
    await f.oScopeVoice.start();
    resolve(true);
    await starting;
    previous("go");
    f.say("one");
    assert.equal(f.instances.length, 1);
    assert.deepEqual(f.commands, [{action: "ch1"}]);
});

test("audio failure ends the session and clears a partially spoken ID", async function()
{
    const f = fixture();
    await f.oScopeVoice.start();
    f.say("zero", "two");
    f.instances[0].onError(new Error("Microphone disconnected"));
    assert.equal(f.statuses.at(-1).active, false);
    assert.match(f.statuses.at(-1).message, /disconnected/);
    f.say("go");
    await f.oScopeVoice.start();
    f.say("yes");
    assert.deepEqual(f.commands, [{action: "next-label"}]);
    f.oScopeVoice.stop();
    f.say("go");
    assert.equal(f.commands.length, 1);
});

test("a transient match after stop cannot change scales or trigger capture", async function()
{
    const f = fixture();
    await f.oScopeVoice.start();
    const oVoiceCommands = f.instances[0];
    oVoiceCommands.onCommand("stop");
    assert.deepEqual(f.commands, [{action: "cancel"}]);
    oVoiceCommands.onCommand("up");
    oVoiceCommands.onScores({word: "_background_noise_", isMatch: false});
    oVoiceCommands.onCommand("go");
    oVoiceCommands.onScores({word: "go", isMatch: false});
    oVoiceCommands.onCommand("right");
    oVoiceCommands.onScores({word: "down", isMatch: true});
    oVoiceCommands.onCommand("go");
    f.oScopeVoice.stop();
    oVoiceCommands.onScores({word: "go", isMatch: true});
    assert.deepEqual(f.commands, [{action: "cancel"}]);
});
