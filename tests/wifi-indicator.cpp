#include "../firmware/VibeScope/WifiIndicator.h"
#include <cassert>

int main()
{
    WifiIndicator led;
    assert(led.update(false, 0) == WifiIndicator::RED);
    // Exercise the one-second pattern across millis() rollover.
    const uint32_t start = UINT32_MAX - 500;
    for (uint32_t t = 0; t <= 1500; ++t)
    {
        const bool green = t < 1000 && (t / 125) % 2 == 0;
        assert(led.update(true, start + t) == (green ? WifiIndicator::GREEN : WifiIndicator::OFF));
    }
    assert(led.update(true, start) == WifiIndicator::OFF);
    assert(led.update(false, 1000) == WifiIndicator::RED);
    assert(led.update(true, 1010) == WifiIndicator::GREEN);
    assert(led.update(false, 1020) == WifiIndicator::RED);
    assert(led.update(true, 1030) == WifiIndicator::GREEN);
    assert(led.update(true, 2030) == WifiIndicator::OFF);
}
