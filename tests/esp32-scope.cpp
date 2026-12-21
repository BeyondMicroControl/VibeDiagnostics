// Run from the repository root with a host C++ compiler. No Arduino SDK required.
#include "../firmware/VibeScope/UsbTmc.h"
#include "../firmware/VibeScope/ScopeSimulator.h"
#include <cassert>
#include <string>
#include <vector>

struct MockPort
{
    uint8_t bytes[4096] = {};
    std::string response;
    std::vector<uint8_t> frame;
    std::vector<size_t> requests;
    bool badTag = false, zlp = false;
    uint8_t previous = 0;
    uint8_t *buffer() { return bytes; }

    bool write(size_t n)
    {
        const size_t size = bytes[4] + 256 * bytes[5];
        assert(bytes[1] == previous % 255 + 1 && bytes[2] == (bytes[1] ^ 255));
        previous = bytes[1];
        if (bytes[0] == 1)
        {
            assert(bytes[8] == 1 && n == 12 + ((size + 3) & ~size_t(3)));
            assert(bytes[11 + size] == '\n');
            for (size_t i = 12 + size; i < n; ++i) assert(!bytes[i]);
            return true;
        }
        assert(bytes[0] == 2 && n == 12 && !bytes[8] && size <= 4084);
        requests.push_back(size);
        const size_t count = std::min(response.size(), size);
        frame.assign(bytes, bytes + 12);
        if (badTag) ++frame[1];
        frame[4] = count & 255;
        frame[5] = count >> 8;
        frame[8] = count == response.size();
        frame.insert(frame.end(), response.begin(), response.begin() + count);
        response.erase(0, count);
        while (frame.size() % 4) frame.push_back(0);
        return true;
    }

    int read(size_t n)
    {
        if (zlp)
        {
            zlp = false;
            return 0;
        }
        const size_t count = std::min(frame.size(), std::min(size_t(64), (n + 63) & ~size_t(63)));
        memcpy(bytes, frame.data(), count);
        frame.erase(frame.begin(), frame.begin() + count);
        return int(count);
    }
};

int main()
{
    MockPort port;
    UsbTmc<MockPort> scope(port);
    uint8_t data[10000];
    size_t length;
    for (int i = 0; i < 260; ++i) assert(scope.execute('W', ":RUN", data, sizeof(data), length));
    assert(port.requests.empty());
    port.zlp = true;
    port.response = "RIGOL TECHNOLOGIES,DS1202Z-E,TEST,1\n";
    assert(scope.execute('Q', "*IDN?", data, sizeof(data), length));
    assert(std::string((char *)data, length) == "RIGOL TECHNOLOGIES,DS1202Z-E,TEST,1\n");
    std::string image(9000, '\0');
    for (size_t i = 0; i < image.size(); ++i) image[i] = char(i);
    port.response = "#49000" + image + "\n";
    port.requests.clear();
    assert(scope.execute('B', ":DISP:DATA? ON,OFF,PNG", data, sizeof(data), length));
    assert(std::string((char *)data, length) == image);
    assert((port.requests == std::vector<size_t>{1,1,4,4084,4084,832,2}));
    port.response = "#49000" + image;
    assert(!scope.execute('B', ":DISP:DATA?", data, 500, length));
    port.response = "#14abc";
    assert(!scope.execute('B', ":DISP:DATA?", data, sizeof(data), length));
    port.badTag = true;
    port.response = "bad tag";
    assert(!scope.execute('Q', "*IDN?", data, sizeof(data), length));

    ScopeSimulator simulator;
    auto run = [&](char kind, std::string command)
    {
        assert(simulator.execute(kind, command.data(), data, sizeof(data), length));
        return std::string((char *)data, length);
    };
    assert(run('Q', "*IDN?").find("ESP32-S3-SIM") != std::string::npos);
    assert(run('W', ":STOP;:CHAN2:DISP OFF;:TIM:SCAL 0.0005").empty());
    assert(run('Q', ":TRIG:STAT?;:CHAN2:DISP?;:TIM:SCAL?") == "STOP;0;0.0005");
    assert(run('Q', ":WAV:PRE?") == "0,0,1200,1,5e-06,0,600,0.02,0,128");
    const auto wave = run('Q', ":WAV:DATA?");
    assert(wave.size() == 1206 && wave.substr(0, 6) == "#41200");
    run('W', ":CHAN2:DISP ON");
    assert(run('W', ":WAV:SOUR CHAN2;:WAV:MODE NORM;:WAV:FORM BYTE;:WAV:STAR 1;:WAV:STOP 1200").empty());
    const auto second = run('Q', ":WAV:DATA?");
    assert(second.size() == 1206 && second != wave);
    assert(run('Q', ":SYST:ERR?") == "0,\"No error\"");
    run('W', ":CHAN1:SCAL -1");
    assert(run('Q', ":SYST:ERR?").find("-222") == 0);
    assert(run('Q', ":SYST:ERR?") == "0,\"No error\"");
}
