const test = require("node:test");
const assert = require("node:assert/strict");
const {parsePreamble,decodeWaveform,statistics,waveformCSV} = require("./load-browser-scripts.js");
const {RigolDS1000Z} = require("./load-browser-scripts.js");
test("Rigol BYTE conversion includes both offsets",()=>{
 const p=parsePreamble("0,0,3,1,0.001,-0.002,1,0.5,2,128");
 const w=decodeWaveform(Uint8Array.of(128,130,134),p,1);
 assert.deepEqual([...w.voltage],[-1,0,2]);
 assert.deepEqual([...w.time],[-0.003,-0.002,-0.001]);
 assert.equal(statistics(w).vpp,3);
 assert.match(waveformCSV(w),/time_s,voltage_v,raw_byte/);
});
test("reject invalid preamble and truncated payload",()=>{
 assert.throws(()=>parsePreamble("0,2,3,1,1,0,0,1,0,0"));
 assert.throws(()=>decodeWaveform(Uint8Array.of(1),parsePreamble("0,0,3,1,1,0,0,1,0,0"),1));
});
test("waveform command sequence",async()=>{
 const calls=[];
 const scope=new RigolDS1000Z({execute:async(c)=>{calls.push(c);if(c.endsWith(":DISP?"))return "1";if(c===":WAV:PRE?")return "0,0,2,1,0.001,0,0,0.1,0,128";if(c===":WAV:DATA?")return Uint8Array.of(128,138);}});
 const w=await scope.waveform(2);
 assert.deepEqual(calls,[":CHAN2:DISP?",":WAV:SOUR CHAN2;:WAV:MODE NORM;:WAV:FORM BYTE;:WAV:STAR 1;:WAV:STOP 1200",":WAV:PRE?",":WAV:DATA?"]);
 assert.deepEqual([...w.voltage],[0,1]);
});
