#pragma once

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <ctype.h>
#include <math.h>

class ScopeSimulator
{
    bool running = true, enabled[2] = {true, true};
    int source = 0;
    double scale[2] = {0.5, 0.5}, timebase = 0.001;
    const char *error = nullptr;

    void fail(const char *message)
    {
        if (!error) error = message;
    }

    void setScale(double &value, const char *arg)
    {
        char *end;
        const double number = strtod(arg, &end);
        if (*end || !isfinite(number) || number < 1e-9 || number > 100)
            fail("-222,\"Data out of range\"");
        else value = number;
    }

    const char *one(const char *cmd, char *text, size_t capacity)
    {
        if (!strcmp(cmd, "*IDN?")) return "BeyondMicroControl,ESP32-S3-SIM,SIM001,1.0";
        if (!strcmp(cmd, "*OPC?")) return "1";
        if (!strcmp(cmd, "*RST")) *this = ScopeSimulator();
        else if (!strcmp(cmd, "*CLS")) error = nullptr;
        else if (!strcmp(cmd, "SYST:ERR?"))
        {
            const char *result = error;
            error = nullptr;
            return result ? result : "0,\"No error\"";
        }
        else if (!strcmp(cmd, "RUN")) running = true;
        else if (!strcmp(cmd, "STOP") || !strcmp(cmd, "SING")) running = false;
        else if (!strcmp(cmd, "TRIG:STAT?")) return running ? "RUN" : "STOP";
        else if (!strcmp(cmd, "TIM:SCAL?") || !strcmp(cmd, "TIM:MAIN:SCAL?"))
            snprintf(text, capacity, "%.9g", timebase);
        else if (!strncmp(cmd, "TIM:SCAL ", 9)) setScale(timebase, cmd + 9);
        else if (!strncmp(cmd, "TIM:MAIN:SCAL ", 14)) setScale(timebase, cmd + 14);
        else if (!strcmp(cmd, "MEAS:ITEM? FREQ,CHAN1")) return "1000";
        else if (!strcmp(cmd, "MEAS:ITEM? FREQ,CHAN2")) return "500";
        else if (!strncmp(cmd, "CHAN1:", 6) || !strncmp(cmd, "CHAN2:", 6))
        {
            const int c = cmd[4] - '1';
            cmd += 6;
            if (!strcmp(cmd, "DISP?")) return enabled[c] ? "1" : "0";
            if (!strcmp(cmd, "DISP ON") || !strcmp(cmd, "DISP 1")) enabled[c] = true;
            else if (!strcmp(cmd, "DISP OFF") || !strcmp(cmd, "DISP 0")) enabled[c] = false;
            else if (!strcmp(cmd, "SCAL?")) snprintf(text, capacity, "%.9g", scale[c]);
            else if (!strncmp(cmd, "SCAL ", 5)) setScale(scale[c], cmd + 5);
            else fail("-113,\"Undefined header\"");
        }
        else if (!strcmp(cmd, "WAV:SOUR CHAN1")) source = 0;
        else if (!strcmp(cmd, "WAV:SOUR CHAN2")) source = 1;
        else if (!strcmp(cmd, "WAV:PRE?"))
            snprintf(text, capacity, "0,0,1200,1,%.12g,0,600,%.12g,0,128", timebase / 100, scale[source] / 25);
        else if (strcmp(cmd, "WAV:MODE NORM") && strcmp(cmd, "WAV:FORM BYTE") &&
                 strcmp(cmd, "WAV:STAR 1") && strcmp(cmd, "WAV:STOP 1200"))
            fail("-113,\"Undefined header\"");
        if (*text) return text;
        return strchr(cmd, '?') ? "ERR" : nullptr;
    }

public:
    bool execute(char kind, char *command, uint8_t *dest, size_t capacity, size_t &length)
    {
        length = 0;
        if (kind == 'B') return false;
        for (char *p = command; *p; ++p) *p = toupper((unsigned char)*p);
        if (kind == 'Q' && !strcmp(command + (command[0] == ':'), "WAV:DATA?"))
        {
            if (capacity < 1206) return false;
            memcpy(dest, "#41200", 6);
            for (int i = 0; i < 1200; ++i)
            {
                const double t = (i - 600) * timebase / 100;
                const double v = source ? (sin(3141.592653589793 * t) >= 0 ? 0.75 : -0.75) : sin(6283.185307179586 * t);
                dest[i + 6] = uint8_t(lround(fmin(255.0, fmax(0.0, 128 + v * 25 / scale[source]))));
            }
            length = 1206;
            return true;
        }
        char *next = nullptr;
        for (char *p = strtok_r(command, ";", &next); p; p = strtok_r(nullptr, ";", &next))
        {
            while (*p == ' ') ++p;
            if (*p == ':') ++p;
            char *end = p + strlen(p);
            while (end > p && end[-1] == ' ') *--end = 0;
            char text[128] = {};
            const char *value = one(p, text, sizeof(text));
            if (!value) continue;
            const size_t n = strlen(value);
            if (length + n + 1 > capacity) return false;
            if (length) dest[length++] = ';';
            memcpy(dest + length, value, n);
            length += n;
        }
        return kind == 'W' ? length == 0 : length > 0;
    }
};
