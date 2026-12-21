#pragma once
#include <stdint.h>

class WifiIndicator
{
    bool online = false;
    bool blinking = false;
    uint32_t started = 0;

public:
    enum Color { RED, GREEN, OFF };

    Color update(bool connected, uint32_t now)
    {
        if (connected != online)
        {
            online = connected;
            blinking = connected;
            started = now;
        }
        if (!online) return RED;
        const uint32_t elapsed = now - started;
        if (elapsed >= 1000) blinking = false;
        return blinking && elapsed % 250 < 125 ? GREEN : OFF;
    }
};
