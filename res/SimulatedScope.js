"use strict";

function SimulatedScope(scpi)
{
    // The test instrument implements the Rigol NORMAL/BYTE acquisition subset.
    const oRigol = new RigolDS1000Z(scpi);
    this.getCapabilities = function()
    {
        return {
            channels:[1,2],waveform:true,frozenCapture:true,
            waveformDescription:"Simulation · 1200 synthetic samples per channel.",
            acquisition:["run","stop","single"],screenshotFormats:[],liveScreenshot:false
        };
    };
    this.getQuickCommands = () => oRigol.getQuickCommands();
    this.getAcquisitionStatus = () => oRigol.getAcquisitionStatus();
    this.isChannelEnabled = channel => oRigol.isChannelEnabled(channel);
    this.getWaveform = (channel,options) => oRigol.getWaveform(channel,options);
    this.run = () => oRigol.run();
    this.stop = () => oRigol.stop();
    this.single = () => oRigol.single();
}

function registerSimulatedScope(oRegistry)
{
    oRegistry.register({
        id:"esp32-s3-simulator",
        matches:identity => identity.manufacturer === "BeyondMicroControl" && identity.model === "ESP32-S3-SIM",
        create:scpi => new SimulatedScope(scpi)
    });
}
