const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {SCPI,InstrumentRegistry,registerRigolDS1000Z} = require("./load-browser-scripts.js");

function fixture(protocol = "file:")
{
    const sockets = [],errors = [];
    function Socket(url)
    {
        sockets.push(this);
        this.url = url;
        this.sent = [];
        this.send = data => this.sent.push(data);
        this.close = () => { this.readyState = 3; };
        this.open = () =>
        {
            this.readyState = 1;
            this.onopen();
        };
        this.reply = data => this.onmessage({data});
    }
    const source = ["WebSocketSCPI","SimulatedScope"].map(file =>
        fs.readFileSync(path.join(__dirname,"..","res",file+".js"),"utf8")).join("\n");
    const {WebSocketSCPI,registerSimulatedScope} = new Function("WebSocket","location",
        source+"\nreturn {WebSocketSCPI,registerSimulatedScope};")(Socket,{protocol});
    const oTransport = new WebSocketSCPI(error => errors.push(error));
    const oRegistry = new InstrumentRegistry();
    registerRigolDS1000Z(oRegistry);
    registerSimulatedScope(oRegistry);
    async function connect(real = false)
    {
        const opening = oTransport.connect("ws://192.168.4.1:81/"+(real ? "rigol" : "sim"),"12345678",1000);
        const socket = sockets.at(-1);
        socket.open();
        assert.equal(oTransport.connected,false);
        assert.equal(socket.sent[0],real ? "VIBE1 12345678" : "VIBE1");
        socket.reply(real ? "READY RIGOL" : "READY SIM");
        await opening;
        return socket;
    }
    return {oTransport,oRegistry,oSCPI:new SCPI(oTransport),connect,sockets,errors};
}

test("Wi-Fi uses an explicit target and rejects invalid settings before opening",async() =>
{
    const {oTransport,sockets} = fixture();
    for (const address of ["http://host/sim","ws://user:pass@host/sim","ws://host/","ws://host/sim?code=1","ws://host/rigol"])
        await assert.rejects(oTransport.connect(address));
    await assert.rejects(oTransport.connect("ws://host/sim","",0));
    assert.equal(sockets.length,0);
    await assert.rejects(fixture("https:").oTransport.connect("ws://host/sim"),/local Studio/);
});

test("writes await acknowledgement and queries preserve binary bytes",async() =>
{
    const {oTransport,connect,oSCPI} = fixture();
    const socket = await connect(true);
    const write = oSCPI.execute(":RUN");
    assert.equal(socket.sent.at(-1),"W :RUN");
    await assert.rejects(oSCPI.execute("*IDN?"),/active/);
    socket.reply("OK");
    await write;
    const wave = oSCPI.execute(":WAV:DATA?");
    assert.equal(socket.sent.at(-1),"Q :WAV:DATA?");
    socket.reply(Uint8Array.of(35,49,51,0,10,255,10).buffer);
    assert.deepEqual(await wave,Uint8Array.of(0,10,255));
    const image = oSCPI.execute(":DISP:DATA? ON,OFF,PNG",{exactBlock:true});
    assert.equal(socket.sent.at(-1),"B :DISP:DATA? ON,OFF,PNG");
    socket.reply(Uint8Array.of(137,80,78,71,10).buffer);
    assert.deepEqual(await image,Uint8Array.of(137,80,78,71,10));
    oTransport.disconnect();
    assert.equal(oTransport.connected,false);
});

test("simulator identification keeps numerical capture and hides hardware-only features",async() =>
{
    const {connect,oSCPI,oRegistry,oTransport} = fixture();
    const socket = await connect();
    const id = oSCPI.execute("*IDN?");
    socket.reply(new TextEncoder().encode("BeyondMicroControl,ESP32-S3-SIM,SIM001,1.0\n").buffer);
    const choice = oRegistry.select(await id,oSCPI);
    assert.equal(choice.driverId,"esp32-s3-simulator");
    const capabilities = choice.instrument.getCapabilities();
    assert.equal(capabilities.frozenCapture,true);
    assert.deepEqual(capabilities.screenshotFormats,[]);
    assert.equal(capabilities.liveScreenshot,false);
    assert.equal(oRegistry.select("RIGOL TECHNOLOGIES,DS1202Z-E,Z123,1.0",oSCPI).driverId,"rigol-ds1000z");
    oTransport.disconnect();
});

test("timeout invalidates a socket and stale events cannot complete a later request",async() =>
{
    const {connect,oTransport,oSCPI,errors} = fixture();
    const old = await connect();
    await assert.rejects(oSCPI.execute("*IDN?"),/timeout/);
    assert.equal(oTransport.connected,false);
    const current = await connect();
    const response = oSCPI.execute(":TIM:SCAL?");
    old.reply("OK");
    old.onclose();
    current.reply(new TextEncoder().encode("0.001").buffer);
    assert.equal(await response,"0.001");
    assert.equal(errors.length,1);
    current.onclose();
    assert.equal(errors.length,2);
    assert.equal(oTransport.connected,false);
});

test("bridge failure, bad handshake and unexpected frames fail closed",async() =>
{
    const {connect,oTransport,oSCPI,sockets} = fixture();
    const opening = oTransport.connect("ws://host/sim");
    sockets[0].open();
    sockets[0].reply("READY RIGOL");
    await assert.rejects(opening,/Unexpected/);
    const socket = await connect(true);
    const pending = oSCPI.execute("*IDN?");
    socket.reply("ERR USB disconnected");
    await assert.rejects(pending,/USB disconnected/);
    const other = await connect();
    other.reply("OK");
    assert.equal(oTransport.connected,false);
});

test("stopped dual-channel capture needs 13 exchanges on both WebSocket targets",async() =>
{
    const MeasurementCapture = new Function(
        fs.readFileSync(path.join(__dirname,"../res/MeasurementCapture.js"),"utf8")+"\nreturn MeasurementCapture;")();
    for (const real of [false,true])
    {
        const {connect,oRegistry,oSCPI,oTransport} = fixture();
        const socket = await connect(real);
        const identity = real ? "RIGOL TECHNOLOGIES,DS1202Z-E,Z123,1.0" : "BeyondMicroControl,ESP32-S3-SIM,SIM001,1.0";
        const {instrument} = oRegistry.select(identity,oSCPI);
        const messages = [];
        const replies = {
            "Q :TRIG:STAT?":"STOP",
            "Q :CHAN1:DISP?":"1",
            "Q :CHAN2:DISP?":"1",
            "Q :WAV:PRE?":"0,0,2,1,0.001,0,0,0.1,0,128"
        };
        socket.send = message =>
        {
            messages.push(message);
            if (message.startsWith("W "))socket.reply("OK");
            else if (message === "Q :WAV:DATA?")socket.reply(Uint8Array.of(35,49,50,128,138).buffer);
            else socket.reply(new TextEncoder().encode(replies[message]).buffer);
        };
        const oCapture = new MeasurementCapture();
        const capture = await oCapture.acquire(instrument,{label:"M01",includePNG:false});
        const expected = ["Q :TRIG:STAT?","Q :TRIG:STAT?"];
        for (const channel of [1,2])
        {
            expected.push("Q :CHAN"+channel+":DISP?",
                "W :WAV:SOUR CHAN"+channel+";:WAV:MODE NORM;:WAV:FORM BYTE;:WAV:STAR 1;:WAV:STOP 1200",
                "Q :WAV:PRE?","Q :WAV:DATA?","Q :TRIG:STAT?");
            assert.deepEqual([...capture.channels[channel-1].waveform.voltage],[0,1]);
        }
        expected.push("Q :TRIG:STAT?");
        assert.deepEqual(messages,expected);
        messages.length = 0;
        replies["Q :CHAN2:DISP?"] = "0";
        const single = await oCapture.acquire(instrument,{label:"M02",includePNG:false});
        assert.equal(single.channels[1].status,"disabled");
        assert.equal(messages.filter(m => m.startsWith("W ")).length,1);
        assert.equal(messages.filter(m => m === "Q :CHAN2:DISP?").length,1);
        await assert.rejects(instrument.getWaveform(2),/Enable/);
        oTransport.disconnect();
    }
});
