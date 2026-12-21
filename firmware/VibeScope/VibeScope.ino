// ESP32-S3 DevKitC-1 N16R8. Upload and monitor via the USB-to-UART connector.
// Keep native USB free for the host. See docs/ESP32_WEBSOCKET.md for VBUS.
#include <Arduino.h>
#include <WiFi.h>
#include <WebSocketsServer.h>
#include <esp_random.h>
#include "ScopeSimulator.h"
#include "RigolPort.h"
#include "UsbTmc.h"

#if __has_include("BenchConfig.h")
#include "BenchConfig.h"
#endif

#if defined(VIBE_STA_SSID) != defined(VIBE_STA_PASSWORD)
#error "Define both VIBE_STA_SSID and VIBE_STA_PASSWORD for router mode"
#endif
#ifdef VIBE_STA_SSID
#include <ESPmDNS.h>
static_assert(sizeof(VIBE_STA_SSID) > 1 && sizeof(VIBE_STA_SSID) <= 33, "Check router SSID");
static_assert(sizeof(VIBE_STA_PASSWORD) >= 9 && sizeof(VIBE_STA_PASSWORD) <= 64, "Use an 8-63 byte Wi-Fi passphrase");
static IPAddress boundIP;
static uint32_t lastAttempt;
static bool mdnsStarted = false;
#endif

static WebSocketsServer server(81);
static RigolPort port;
static UsbTmc<RigolPort> rigol(port);
static ScopeSimulator simulator;
static bool hostStarted = false, realScope = false, paired = false;
static int owner = -1;
static uint32_t openedAt;
static char code[9], command[1025];
static uint8_t smallReply[4096];
static uint8_t *reply = smallReply;
static size_t capacity = sizeof(smallReply);

static void rejectClient(uint8_t client, const char *reason)
{
    server.sendTXT(client, reason);
    server.disconnect(client);
}

static void socketEvent(uint8_t client, WStype_t type, uint8_t *data, size_t size)
{
    if (type == WStype_DISCONNECTED)
    {
        if (owner == client)
        {
            owner = -1;
            paired = false;
            realScope = false;
        }
        return;
    }
    if (type == WStype_CONNECTED)
    {
        if (owner >= 0) return rejectClient(client, "ERR Already in use by another client");
        const bool real = size == 6 && !memcmp(data, "/rigol", 6);
        if (!real && !(size == 4 && !memcmp(data, "/sim", 4)))
            return rejectClient(client, "ERR Select /sim or /rigol");
        owner = client;
        realScope = real;
        paired = false;
        openedAt = millis();
        return;
    }
    if (client != owner || type == WStype_PING || type == WStype_PONG) return;
    if (type != WStype_TEXT) return rejectClient(client, "ERR Expected one text message");
    if (!paired)
    {
        if (realScope)
        {
            if (size != 14 || memcmp(data, "VIBE1 ", 6) || memcmp(data + 6, code, 8))
                return rejectClient(client, "ERR Check the Rigol code in Serial Monitor");
            if (!hostStarted || !port.ready())
                return rejectClient(client, "ERR Rigol unavailable. Check USB host power, Computer mode and Serial Monitor.");
        }
        else if (size != 5 || memcmp(data, "VIBE1", 5))
            return rejectClient(client, "ERR Expected VIBE1");
        paired = true;
        server.sendTXT(client, realScope ? "READY RIGOL" : "READY SIM");
        return;
    }

    if (size < 3 || size > 1026 || data[1] != ' ' || (data[0] != 'Q' && data[0] != 'B' && data[0] != 'W'))
        return rejectClient(client, "ERR Invalid SCPI request");
    for (size_t i = 2; i < size; ++i)
        if (data[i] < 32 || data[i] > 126) return rejectClient(client, "ERR Expected printable ASCII");
    memcpy(command, data + 2, size - 2);
    command[size - 2] = 0;
    size_t length = 0;
    const char kind = data[0];
    if (realScope)
    {
        if (!port.ready() || !rigol.execute(kind, command, reply, capacity, length))
        {
            port.invalidate();
            return rejectClient(client, "ERR USBTMC failure. Replug scope USB and reconnect. Check PSRAM for large reads.");
        }
    }
    else if (!simulator.execute(kind, command, reply, capacity, length))
        return rejectClient(client, "ERR Unsupported simulator request");

    const bool sent = kind == 'W' ? server.sendTXT(client, "OK") : server.sendBIN(client, reply, length);
    if (!sent) server.disconnect(client);
}

static void startServer(IPAddress ip)
{
    server.onEvent(socketEvent);
    server.enableHeartbeat(15000, 5000, 2);
    server.begin();
    Serial.printf("Endpoint: ws://%s:81   Rigol code: %s\n", ip.toString().c_str(), code);
}

#ifdef VIBE_STA_SSID
// Run network transitions on the same task as the WebSocket and USB clients.
static bool stationReady()
{
    const IPAddress ip = WiFi.status() == WL_CONNECTED ? WiFi.localIP() : IPAddress();
    if (boundIP != IPAddress() && ip != boundIP)
    {
        server.close();
        owner = -1;
        realScope = paired = false;
        if (mdnsStarted) MDNS.end();
        mdnsStarted = false;
        boundIP = IPAddress();
        Serial.println("Network changed. Reconnect Studio after the endpoint appears.");
    }
    if (ip == IPAddress())
    {
        if (millis() - lastAttempt >= 20000)
        {
            lastAttempt = millis();
            Serial.println("Waiting for router. Retrying Wi-Fi connection.");
            WiFi.reconnect();
        }
        return false;
    }
    if (ip != boundIP)
    {
        boundIP = ip;
        startServer(ip);
        mdnsStarted = MDNS.begin("vibescope");
        if (mdnsStarted) Serial.println("Local endpoint: ws://vibescope.local:81");
        else Serial.println("mDNS unavailable. Use the IP address above.");
    }
    return true;
}
#endif

void setup()
{
    Serial.begin(115200);
    delay(1000);
    if (psramFound())
    {
        const size_t maxReply = 2 * 1024 * 1024;
        auto *memory = static_cast<uint8_t *>(ps_malloc(maxReply));
        if (memory)
        {
            reply = memory;
            capacity = maxReply;
        }
    }
    Serial.printf("Response capacity: %u bytes\n", unsigned(capacity));
    hostStarted = port.begin();
    if (!hostStarted) Serial.println("USB host unavailable, simulator only");
#ifdef VIBE_STA_SSID
    WiFi.persistent(false);
    WiFi.setHostname("vibescope");
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    lastAttempt = millis();
    WiFi.begin(VIBE_STA_SSID, VIBE_STA_PASSWORD);
    Serial.println("Joining router in station mode...");
#else
    WiFi.mode(WIFI_AP);
#endif

#ifdef VIBE_RIGOL_CODE
    static_assert(sizeof(VIBE_RIGOL_CODE) == 9, "Use an eight-digit Rigol code");
    memcpy(code, VIBE_RIGOL_CODE, sizeof(code));
#else
    snprintf(code, sizeof(code), "%08lu", (unsigned long)(esp_random() % 100000000));
#endif

#ifndef VIBE_STA_SSID
#ifdef VIBE_AP_PASSWORD
    static const char password[] = VIBE_AP_PASSWORD;
    static_assert(sizeof(password) >= 13 && sizeof(password) <= 64, "Use a 12-63 character Wi-Fi password");
#else
    char password[17];
    snprintf(password, sizeof(password), "%08lx%08lx", (unsigned long)esp_random(), (unsigned long)esp_random());
#endif
    if (!WiFi.softAP("VibeScope-S3", password, 1, false, 1))
    {
        Serial.println("Wi-Fi AP failed. Reset the board.");
        while (true) delay(1000);
    }
    Serial.printf("Wi-Fi: VibeScope-S3   Password: %s\n", password);
    startServer(WiFi.softAPIP());
#endif
}

void loop()
{
    if (hostStarted) port.poll();
#ifdef VIBE_STA_SSID
    if (!stationReady())
    {
        delay(10);
        return;
    }
#endif
    if (owner >= 0)
    {
        if (!paired && millis() - openedAt > 5000) server.disconnect(owner);
        else if (paired && realScope && !port.ready()) rejectClient(owner, "ERR Rigol USB disconnected");
    }
    server.loop();
    delay(1);
}
