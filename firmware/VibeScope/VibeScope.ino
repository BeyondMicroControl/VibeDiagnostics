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

#include <ESPmDNS.h>
#include "SerialWifi.h"
#include "WifiIndicator.h"
#include "StatusDisplay.h"
#include <esp32-hal-rgb-led.h>

#ifndef VIBE_RGB_PIN
#define VIBE_RGB_PIN 48  // DevKitC-1 v1.1. Use 48 for the original board.
#endif

static SerialWifi serialWifi;
static StatusDisplay statusDisplay;
static bool stationMode = false;
static IPAddress boundIP;
static uint32_t lastReport;
static bool mdnsStarted = false;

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

// Called only by the serial command parser on the same task as server.loop().
static void usbDiagnostic(bool identify)
{
    if (!hostStarted)
    {
        Serial.println("USB host unavailable. Check startup errors and reset.");
        return;
    }
    port.report();
    if (!identify || !port.ready()) return;
    if (owner >= 0 && realScope)
    {
        Serial.println("Disconnect the Rigol session in Studio before a serial query.");
        return;
    }
    size_t length = 0;
    const uint32_t start = millis();
    if (!rigol.execute('Q', "*IDN?", reply, 512, length))
    {
        port.invalidate();
        Serial.println("USB identification failed. Reconnect the scope USB cable.");
        return;
    }
    while (length && (reply[length - 1] == '\n' || reply[length - 1] == '\r')) --length;
    Serial.printf("USB *IDN? (%lu ms): ", (unsigned long)(millis() - start));
    Serial.write(reply, length);
    Serial.println();
}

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
        if (millis() - lastReport >= 20000)
        {
            lastReport = millis();
            Serial.printf("Waiting for router IP (Wi-Fi status %d). Send WIFI to change credentials.\n",
                          int(WiFi.status()));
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

// Run independently of blocking USBTMC reads and WebSocket transfers.
static void wifiIndicatorTask(void *)
{
    WifiIndicator indicator;
    WifiIndicator::Color previous = WifiIndicator::RED;
    for (;;)
    {
        const bool connected = stationMode ?
            WiFi.status() == WL_CONNECTED && WiFi.localIP() != IPAddress() :
            WiFi.softAPgetStationNum() > 0;
        const auto color = indicator.update(connected, millis());
        if (color != previous)
        {
            rgbLedWrite(VIBE_RGB_PIN, color == WifiIndicator::RED ? 32 : 0,
                        color == WifiIndicator::GREEN ? 32 : 0, 0);
            previous = color;
        }
        vTaskDelay(pdMS_TO_TICKS(10));
    }
}

void setup()
{
    Serial.begin(115200);
    rgbLedWrite(VIBE_RGB_PIN, 32, 0, 0);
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
    WiFi.persistent(false);
    Serial.println("USB commands: USB for status, *IDN? to identify the physical Rigol.");
    stationMode = serialWifi.load(usbDiagnostic);
    if (stationMode)
    {
        WiFi.setHostname("vibescope");
        WiFi.mode(WIFI_STA);
        WiFi.setAutoReconnect(true);
        // Let the Arduino Wi-Fi driver own retries. A missing IP can also mean
        // association is still in progress or DHCP has not completed yet.
        WiFi.onEvent([](arduino_event_id_t event, arduino_event_info_t info)
        {
            if (event == ARDUINO_EVENT_WIFI_STA_CONNECTED)
                Serial.println("Router associated. Waiting for DHCP.");
            else if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED)
            {
                const int reason = info.wifi_sta_disconnected.reason;
                Serial.printf("Router disconnected (reason %d).\n", reason);
                if (reason == WIFI_REASON_NO_AP_FOUND)
                    Serial.println("Network not found. Check the SSID and 2.4 GHz coverage.");
                else if (reason == WIFI_REASON_AUTH_FAIL || reason == WIFI_REASON_HANDSHAKE_TIMEOUT ||
                         reason == WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT)
                    Serial.println("Authentication or handshake failed. Check router security and passphrase.");
            }
        });
        lastReport = millis();
        serialWifi.connect();
        Serial.println("Joining router. Send WIFI to change credentials.");
    }
    else WiFi.mode(WIFI_AP);

#ifdef VIBE_RIGOL_CODE
    static_assert(sizeof(VIBE_RIGOL_CODE) == 9, "Use an eight-digit Rigol code");
    memcpy(code, VIBE_RIGOL_CODE, sizeof(code));
#else
    snprintf(code, sizeof(code), "%08lu", (unsigned long)(esp_random() % 100000000));
#endif

    statusDisplay.begin(!stationMode, code);
    if (xTaskCreate(wifiIndicatorTask, "wifi-led", 3072, nullptr, 2, nullptr) != pdPASS)
        Serial.println("Could not start Wi-Fi indicator");
    if (stationMode) return;
    char password[17];
    snprintf(password, sizeof(password), "%08lx%08lx", (unsigned long)esp_random(), (unsigned long)esp_random());
    if (!WiFi.softAP("VibeScope-S3", password, 1, false, 1))
    {
        Serial.println("Wi-Fi AP failed. Send WIFI to configure the router.");
        while (true)
        {
            serialWifi.poll();
            delay(10);
        }
    }
    statusDisplay.setPassword(password);
    Serial.printf("Wi-Fi: VibeScope-S3   Password: %s\n", password);
    startServer(WiFi.softAPIP());
}

void loop()
{
    const IPAddress displayIP = stationMode ?
        (WiFi.status() == WL_CONNECTED ? WiFi.localIP() : IPAddress()) : WiFi.softAPIP();
    const String displayAddress = displayIP == IPAddress() ? "" : displayIP.toString();
    statusDisplay.update(displayAddress.c_str(), millis());
    if (hostStarted) port.poll();
    serialWifi.poll();
    if (stationMode && !stationReady())
    {
        delay(10);
        return;
    }
    if (owner >= 0)
    {
        if (!paired && millis() - openedAt > 5000) server.disconnect(owner);
        else if (paired && realScope && !port.ready()) rejectClient(owner, "ERR Rigol USB disconnected");
    }
    server.loop();
    delay(1);
}

