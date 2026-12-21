#pragma once

#include <stdint.h>
#include <stddef.h>
#include <string.h>

// The host adapter owns the DMA buffer. Only payload bytes reach the PSRAM buffer.
template<typename Port>
class UsbTmc
{
    Port &port;
    uint8_t tag = 0;
    static constexpr size_t chunk = 4096 - 12;

    void header(uint8_t *p, uint8_t id, size_t size)
    {
        if (++tag == 0) ++tag;
        memset(p, 0, 12);
        p[0] = id;
        p[1] = tag;
        p[2] = tag ^ 0xff;
        p[4] = size & 0xff;
        p[5] = size >> 8;
        p[8] = id == 1 ? 1 : 0;
    }

    bool readPart(uint8_t *dest, size_t limit, size_t &count, bool &eom)
    {
        uint8_t *p = port.buffer();
        header(p, 2, limit);
        if (!port.write(12)) return false;
        int n = 0;
        // A previous packet-aligned response can leave a zero length packet.
        for (int i = 0; i < 3 && n == 0; ++i) n = port.read(12 + limit);
        if (n < 12 || p[0] != 2 || p[1] != tag || p[2] != (tag ^ 0xff)) return false;
        const uint32_t size = p[4] | (uint32_t(p[5]) << 8) | (uint32_t(p[6]) << 16) | (uint32_t(p[7]) << 24);
        if (!size || size > limit || size_t(n) > 12 + size + 63) return false;
        eom = p[8] & 1;
        count = size;
        size_t copied = n - 12;
        if (copied > size) copied = size;
        memcpy(dest, p + 12, copied);
        while (copied < size)
        {
            n = port.read(size - copied);
            if (n <= 0 || size_t(n) > size - copied + 63) return false;
            const size_t take = size_t(n) < size - copied ? size_t(n) : size - copied;
            memcpy(dest + copied, p, take);
            copied += take;
        }
        return true;
    }

    bool readInto(uint8_t *dest, size_t limit, size_t &received, bool &eom)
    {
        eom = false;
        received = 0;
        while (received < limit && !eom)
        {
            size_t count = 0, remaining = limit - received;
            if (!readPart(dest + received, remaining < chunk ? remaining : chunk, count, eom)) return false;
            received += count;
        }
        return true;
    }

    // Mirror Studio's staged Rigol screenshot reads. Never scan binary data for LF.
    bool block(uint8_t *dest, size_t capacity, size_t &length)
    {
        uint8_t field[9];
        bool eom;
        size_t n;
        if (!readInto(field, 1, n, eom) || eom || field[0] != '#') return false;
        if (!readInto(field, 1, n, eom) || eom || field[0] < '1' || field[0] > '9') return false;
        const size_t digits = field[0] - '0';
        if (!readInto(field, digits, n, eom) || eom) return false;
        size_t size = 0;
        for (size_t i = 0; i < digits; ++i)
        {
            if (field[i] < '0' || field[i] > '9') return false;
            size = 10 * size + field[i] - '0';
        }
        if (!size || size > capacity || !readInto(dest, size, length, eom) || length != size) return false;
        if (eom) return true;
        if (!readInto(field, 2, n, eom) || !eom) return false;
        for (size_t i = 0; i < n; ++i)
            if (field[i] != '\r' && field[i] != '\n') return false;
        return true;
    }

public:
    explicit UsbTmc(Port &adapter) : port(adapter) {}

    bool execute(char kind, const char *command, uint8_t *dest, size_t capacity, size_t &length)
    {
        length = 0;
        const size_t size = strlen(command) + 1;
        if (size < 2 || size > 1025) return false;
        uint8_t *p = port.buffer();
        header(p, 1, size);
        memcpy(p + 12, command, size - 1);
        p[12 + size - 1] = '\n';
        const size_t padded = (size + 3) & ~size_t(3);
        memset(p + 12 + size, 0, padded - size);
        if (!port.write(12 + padded)) return false;
        if (kind == 'W') return true;
        if (kind == 'B') return block(dest, capacity, length);
        bool eom;
        return readInto(dest, capacity, length, eom) && eom;
    }
};
