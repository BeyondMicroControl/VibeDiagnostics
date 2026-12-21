#pragma once

#include <stdint.h>
#include <string.h>
#include <Arduino.h>
#include <WiFi.h>
#include <Preferences.h>

// Parse complete lines without blocking USB polling or the WebSocket server.
class SerialWifi
{
    struct Credentials
    {
        char ssid[33];
        char password[64];
    } credentials = {};
    enum Stage { COMMAND, SSID, PASSWORD } stage = COMMAND;
    char line[64] = {};
    size_t used = 0;
    bool invalid = false, skipLF = false;
    uint32_t lastInput = 0;
    void (*diagnostic)(bool) = nullptr;
    Preferences storage;
    bool available = false;

    static void wipe(void *memory, size_t count)
    {
        volatile uint8_t *p = static_cast<volatile uint8_t *>(memory);
        while (count--) *p++ = 0;
    }

    void reset()
    {
        wipe(&credentials, sizeof(credentials));
        wipe(line, sizeof(line));
        used = 0;
        invalid = false;
        stage = COMMAND;
    }

    void reboot()
    {
        reset();
        Serial.println("Restarting VibeScope...");
        Serial.flush();
        ESP.restart();
    }

    void accept()
    {
        if (invalid)
        {
            reset();
            Serial.println("Invalid or oversized line. Start again with WIFI.");
            return;
        }
        if (stage == COMMAND)
        {
            if (!used) return;
            if (diagnostic && (!strcmp(line, "USB") || !strcmp(line, "*IDN?")))
                diagnostic(!strcmp(line, "*IDN?"));
            else if (!available) Serial.println("Wi-Fi storage unavailable. Reset the board.");
            else if (!strcmp(line, "WIFI"))
            {
                stage = SSID;
                Serial.println("Enter the router SSID (1-32 bytes). Send an empty line to cancel.");
            }
            else if (!strcmp(line, "FORGET"))
            {
                if (storage.clear()) reboot();
                else Serial.println("Could not clear Wi-Fi settings.");
            }
            else Serial.println("Commands: WIFI, FORGET, USB, *IDN?");
            return;
        }
        if (!used)
        {
            reset();
            Serial.println("Setup cancelled.");
            return;
        }
        if (stage == SSID)
        {
            if (used > 32)
            {
                Serial.println("SSID too long. Enter 1-32 bytes.");
                return;
            }
            memcpy(credentials.ssid, line, used);
            stage = PASSWORD;
            Serial.println("Enter the router passphrase (8-63 bytes). Terminal input may be visible.");
            return;
        }
        if (used < 8)
        {
            Serial.println("Passphrase too short. Enter 8-63 bytes.");
            return;
        }
        memcpy(credentials.password, line, used);
        // Keep both fields in a single NVS value so they always change together.
        if (storage.putBytes("router", &credentials, sizeof(credentials)) == sizeof(credentials)) reboot();
        else
        {
            reset();
            Serial.println("Could not save credentials. Send WIFI to retry.");
        }
    }

public:
    bool load(void (*usbCommand)(bool) = nullptr)
    {
        diagnostic = usbCommand;
        available = storage.begin("vibe-wifi", false);
        Serial.println("Serial setup: WIFI to set router credentials, FORGET to erase and restart in AP mode.");
        if (!available || !storage.isKey("router")) return false;
        if (storage.getBytes("router", &credentials, sizeof(credentials)) != sizeof(credentials) ||
            !credentials.ssid[0] || credentials.ssid[32] || credentials.password[63] ||
            strlen(credentials.password) < 8)
        {
            reset();
            Serial.println("Invalid saved credentials. Send WIFI to replace them.");
            return false;
        }
        return true;
    }

    void connect()
    {
        WiFi.begin(credentials.ssid, credentials.password);
        reset();
    }

    void poll()
    {
        if ((stage != COMMAND || used || invalid) && millis() - lastInput >= 120000)
        {
            reset();
            Serial.println("Input timed out. Send WIFI to start again.");
        }
        for (int i = 0; i < 128 && Serial.available(); ++i)
        {
            const int c = Serial.read();
            if (c < 0) break;
            lastInput = millis();
            const bool pairedLF = skipLF && c == '\n';
            skipLF = c == '\r';
            if (pairedLF) continue;
            if (c == '\r' || c == '\n')
            {
                accept();
                wipe(line, sizeof(line));
                used = 0;
                invalid = false;
            }
            else if (c == 0 || used == sizeof(line) - 1) invalid = true;
            else line[used++] = char(c);
        }
    }
};
