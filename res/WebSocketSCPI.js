"use strict";

// One outstanding exchange per socket. A timeout invalidates the session because
// a late response could otherwise be mistaken for the next command's result.
function WebSocketSCPI(onDisconnect = () => {})
{
    let socket = null, pending = null, timeout = 15000, ready = false;
    Object.defineProperty(this,"connected",{get:() => ready && socket?.readyState === 1});

    function finish(value,error)
    {
        const request = pending;
        if (!request)return;
        pending = null;
        clearTimeout(request.timer);
        if (error)request.reject(error);
        else request.resolve(value);
    }

    function close(error)
    {
        const current = socket;
        if (!current)return;
        const notify = ready && error;
        ready = false;
        socket = null;
        finish(null,error || new Error("WebSocket disconnected"));
        current.close();
        if (notify)onDisconnect(error.message);
    }

    function exchange(kind,send)
    {
        if (pending)throw new Error("Another WebSocket exchange is active");
        return new Promise((resolve,reject) =>
        {
            pending = {kind,resolve,reject,timer:setTimeout(() =>
                close(new Error("WebSocket timeout during "+kind+". Check Wi-Fi and reconnect.")),timeout)};
            try
            {
                send();
            }
            catch (error)
            {
                close(error);
            }
        });
    }

    this.connect = async function(address,code = "",timeoutMs = 15000)
    {
        if (socket)throw new Error("Already connected or connecting");
        const url = new URL(address);
        if (!/^wss?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash ||
            !["/sim","/rigol"].includes(url.pathname))
        {
            throw new Error("Use a ws:// or wss:// endpoint ending in /sim or /rigol");
        }
        if (url.protocol === "ws:" && location.protocol === "https:")
        {
            throw new Error("Open the local Studio file for ws:// or use a trusted wss:// endpoint");
        }
        if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000)
        {
            throw new Error("Choose a timeout of 1–120 seconds");
        }
        const real = url.pathname === "/rigol";
        if (real && !/^[0-9]{8}$/.test(code))throw new Error("Enter the eight-digit Rigol code from Serial Monitor");
        timeout = timeoutMs;
        const current = new WebSocket(url.href);
        socket = current;
        current.binaryType = "arraybuffer";
        current.onclose = current.onerror = () =>
        {
            if (socket === current)close(new Error("WebSocket closed. Check the board address, Wi-Fi and local network access."));
        };
        current.onmessage = event =>
        {
            if (socket !== current)return;
            const data = event.data;
            if (typeof data === "string" && data.startsWith("ERR "))
            {
                close(new Error(data.slice(4)));
            }
            else if (pending?.kind === "open" && data === (real ? "READY RIGOL" : "READY SIM"))
            {
                ready = true;
                finish();
            }
            else if (pending?.kind === "write" && data === "OK")finish();
            else if (pending?.kind === "query" && data instanceof ArrayBuffer && data.byteLength > 0 &&
                data.byteLength <= 2*1024*1024)finish(new Uint8Array(data));
            else close(new Error("Unexpected WebSocket response. Reconnect before retrying."));
        };
        await exchange("open",() =>
        {
            current.onopen = () =>
            {
                if (socket !== current)return;
                try
                {
                    current.send(real ? "VIBE1 "+code : "VIBE1");
                }
                catch (error)
                {
                    close(error);
                }
            };
        });
        return real ? "Rigol USBTMC bridge" : "ESP32 simulator";
    };

    this.disconnect = function()
    {
        close();
    };

    function send(prefix,command)
    {
        if (!ready || socket?.readyState !== 1)throw new Error("Connect the WebSocket first");
        if (!/^[\x20-\x7e]{1,1024}$/.test(command))throw new Error("Use 1–1024 printable ASCII characters");
        return exchange(prefix === "W" ? "write" : "query",() => socket.send(prefix+" "+command));
    }

    this.write = async function(command)
    {
        await send("W",command);
    };

    this.queryBinary = async function(command,{exactBlock = false} = {})
    {
        // B asks the bridge to read and strip the definite-length block header.
        return send(exactBlock ? "B" : "Q",command);
    };
}
