#pragma once
#include <stdint.h>

// Optional 96x16 SSD1306 OLED. Define VIBE_OLED_ENABLE to 1 in
// BenchConfig.h after installing U8g2. Native USB uses GPIO19 and 20.
#ifndef VIBE_OLED_ENABLE
#define VIBE_OLED_ENABLE 0
#endif

#if VIBE_OLED_ENABLE
#include <Wire.h>
#include <U8g2lib.h>
#include <string.h>

#ifndef VIBE_OLED_SDA
#define VIBE_OLED_SDA 8
#endif
#ifndef VIBE_OLED_SCL
#define VIBE_OLED_SCL 9
#endif
#ifndef VIBE_OLED_ADDRESS
#define VIBE_OLED_ADDRESS 0x3c
#endif

class StatusDisplay
{
    U8G2_SSD1306_96X16_ER_F_HW_I2C display{U8G2_R0, U8X8_PIN_NONE};
    bool present = false, ap = false;
    char password[17] = {};
    char pairing[9] = {};
    char ip[16] = {};
    uint32_t lastDraw = 0;
    int lastPage = -1;

public:
    void begin(bool accessPoint, const char *code)
    {
        ap = accessPoint;
        strncpy(pairing, code, sizeof(pairing) - 1);
        if (!Wire.begin(VIBE_OLED_SDA, VIBE_OLED_SCL)) return;
        Wire.setTimeOut(50);
        Wire.beginTransmission(VIBE_OLED_ADDRESS);
        if (Wire.endTransmission() != 0) return;
        display.setI2CAddress(VIBE_OLED_ADDRESS << 1);
        display.begin();
        display.setFont(u8g2_font_5x7_tf);
        present = true;
    }

    void setPassword(const char *value)
    {
        strncpy(password, value, sizeof(password) - 1);
        password[sizeof(password) - 1] = 0;
        lastPage = -1;
    }

    void update(const char *address, uint32_t now)
    {
        if (!present) return;
        if (strcmp(ip, address))
        {
            strncpy(ip, address, sizeof(ip) - 1);
            ip[sizeof(ip) - 1] = 0;
            lastPage = -1;
        }
        const int page = ap && password[0] ? (now / 5000) % 3 : (now / 5000) % 2;
        if (page == lastPage && now - lastDraw < 1000) return;
        lastPage = page;
        lastDraw = now;
        display.clearBuffer();
        if (page == 0)
        {
            display.drawStr(0, 7, ap ? "AP IP :81" : "LAN IP :81");
            display.drawStr(0, 15, ip[0] ? ip : "Connecting...");
        }
        else if (page == 1)
        {
            display.drawStr(0, 7, "Rigol code");
            display.drawStr(0, 15, pairing);
        }
        else
        {
            display.drawStr(0, 7, "WiFi password");
            display.drawStr(0, 15, password);
        }
        display.sendBuffer();
    }
};
#else
class StatusDisplay
{
public:
    void begin(bool, const char *) {}
    void setPassword(const char *) {}
    void update(const char *, uint32_t) {}
};
#endif
