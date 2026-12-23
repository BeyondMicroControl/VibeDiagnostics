#pragma once

#include <Arduino.h>
#include "usb/usb_host.h"
#include <atomic>
#include "esp_log.h"
#include "esp_system.h"
#if CONFIG_IDF_TARGET_ESP32S3
#include "soc/usb_struct.h"
#endif

// All client callbacks run inside usb_host_client_handle_events on the Arduino
// loop task. Only the IDF library's enumeration daemon needs a separate task.
class RigolPort
{
    usb_host_client_handle_t client = nullptr;
    usb_device_handle_t device = nullptr;
    usb_transfer_t *transfer = nullptr;
    uint8_t address = 0, interfaceNumber = 0, in = 0, out = 0;
    bool removed = false, active = false, fault = false;

    std::atomic<unsigned> daemonEvents{0};
    std::atomic<esp_err_t> daemonError{ESP_OK};
    std::atomic<unsigned> daemonTimeouts{0};
    unsigned newDeviceEvents = 0;
    esp_err_t clientError = ESP_OK;

#if CONFIG_IDF_TARGET_ESP32S3
    // Read only. Writing HPRT can acknowledge interrupts or disable the port.
    // These are controller states, not VBUS measurements.
    static void printPort(uint32_t state)
    {
        Serial.printf("USB port connected=%u enabled=%u reset=%u powerBit=%u HPRT=0x%08x\n",
                      unsigned(state & 1), unsigned((state >> 2) & 1),
                      unsigned((state >> 8) & 1), unsigned((state >> 12) & 1), unsigned(state));
    }
    // S3 DWC host channels 0..7, eight 32-bit words each. Read only.
    // HCCHAR can retain an old target after the channel becomes idle.
    static void reportControlChannels()
    {
        bool found = false;
        for (unsigned ch = 0; ch < 8; ++ch)
        {
            const unsigned base = ch * 8;
            const uint32_t hc = USB0.host_chan_regs[base]; // HCCHAR
            const unsigned mps = hc & 0x7ff;
            if (!mps || ((hc >> 11) & 15) || ((hc >> 18) & 3)) continue;
            const unsigned intr = USB0.host_chan_regs[base + 2]; // HCINT
            found = true;
            Serial.printf("USB EP0 ch=%u enabled=%u target=%u dir=%s mps=%u HCINT=0x%08x\n",
                          ch, unsigned(hc >> 31), unsigned((hc >> 22) & 127),
                          (hc & (1u << 15)) ? "IN" : "OUT", mps, intr);
        }
        if (!found) Serial.println("USB no EP0 channel visible.");
    }

    uint32_t previousPort = UINT32_MAX;
#endif

    void handleClient(TickType_t wait)
    {
        const auto result = usb_host_client_handle_events(client, wait);
        if (result != ESP_OK && result != ESP_ERR_TIMEOUT && result != clientError)
        {
            clientError = result;
            check(result, "client events");
        }
    }

    static bool check(esp_err_t result, const char *operation)
    {
        if (result == ESP_OK) return true;
        Serial.printf("USB %s failed: %s\n", operation, esp_err_to_name(result));
        return false;
    }

    static void event(const usb_host_client_event_msg_t *msg, void *arg)
    {
        auto &port = *static_cast<RigolPort *>(arg);
        if (msg->event == USB_HOST_CLIENT_EVENT_NEW_DEV)
        {
            ++port.newDeviceEvents;
            // A manual scan may have opened this device before callback delivery.
            if (!port.device || port.removed) port.address = msg->new_dev.address;
        }
        if (msg->event == USB_HOST_CLIENT_EVENT_DEV_GONE && msg->dev_gone.dev_hdl == port.device)
            port.removed = true;
    }

    bool findInterface(const usb_config_desc_t *config)
    {
        const auto *p = reinterpret_cast<const uint8_t *>(config);
        const auto *end = p + config->wTotalLength;
        bool match = false;
        while (end - p >= 2 && p[0] >= 2 && p[0] <= end - p)
        {
            if (p[1] == 4) // Interface, alternate zero, application-specific USBTMC
            {
                match = p[0] >= 9 && p[3] == 0 && p[5] == 0xfe && p[6] == 3;
                if (match) interfaceNumber = p[2];
                in = out = 0;
            }
            else if (match && p[1] == 5 && p[0] >= 7 && (p[3] & 3) == 2)
            {
                if (p[2] & 0x80) in = p[2];
                else out = p[2];
                if (in && out) return true;
            }
            p += p[0];
        }
        return false;
    }

    void openDevice(uint8_t addr)
    {
        if (!check(usb_host_device_open(client, addr, &device), "open")) return;
        const usb_device_desc_t *desc = nullptr;
        const usb_config_desc_t *config = nullptr;
        if (check(usb_host_get_device_descriptor(device, &desc), "device descriptor"))
        {
            Serial.printf("USB address %u, VID:PID %04x:%04x\n", addr, desc->idVendor, desc->idProduct);
            if (desc->idVendor != 0x1ab1 || desc->idProduct != 0x0517)
                Serial.println("Unsupported device. Expected Rigol 1ab1:0517 in Computer mode.");
            else if (check(usb_host_get_active_config_descriptor(device, &config), "configuration"))
            {
                if (!findInterface(config))
                    Serial.println("No USBTMC bulk interface. Set Rigol USB Device to Computer.");
                else if (check(usb_host_interface_claim(client, device, interfaceNumber, 0), "interface claim"))
                {
                    fault = false;
                    printClaim();
                    return;
                }
            }
        }
        usb_host_device_close(client, device);
        device = nullptr;
    }

    int submit(uint8_t endpoint, size_t count)
    {
        if (!ready() || count > 4096) return -1;
        transfer->device_handle = device;
        transfer->bEndpointAddress = endpoint;
        transfer->num_bytes = count;
        transfer->context = this;
        transfer->callback = [](usb_transfer_t *t)
        {
            static_cast<RigolPort *>(t->context)->active = false;
        };
        if (!check(usb_host_transfer_submit(transfer), "transfer submission")) return -1;
        active = true;
        const uint32_t start = millis();
        while (active)
        {
            handleClient(pdMS_TO_TICKS(5));
            if (!active) break;
            if (removed || millis() - start > 4000)
            {
                Serial.printf("USB endpoint %02x: %s\n", endpoint, removed ? "unplugged" : "transfer timeout");
                // Keep the transfer allocated until its callback returns.
                usb_host_endpoint_halt(device, endpoint);
                usb_host_endpoint_flush(device, endpoint);
                fault = true;
                return -1;
            }
        }
        if (removed || transfer->status != USB_TRANSFER_STATUS_COMPLETED)
        {
            Serial.printf("USB endpoint %02x transfer status %d\n", endpoint, int(transfer->status));
            return -1;
        }
        return transfer->actual_num_bytes;
    }

public:
    bool begin()
    {
        // Enable only enumeration stage messages, never verbose descriptor dumps.
        esp_log_level_set("ENUM", ESP_LOG_DEBUG);
        Serial.printf("USB IDF %s, ENUM log level=%d (debug=4)\n",
                      esp_get_idf_version(), int(esp_log_level_get("ENUM")));
        usb_host_config_t config = {};
        config.intr_flags = ESP_INTR_FLAG_LEVEL1;
#if CONFIG_USB_HOST_ENABLE_ENUM_FILTER_CALLBACK
        // IDF 5.5.5 select_active_configuration() cancels enumeration if
        // filtering is enabled and no callback explicitly allows the device.
        // Keep IDF's default configuration 1. openDevice validates VID/PID
        // and USBTMC endpoints before we claim any interface.
        config.enum_filter_cb = [](const usb_device_desc_t *, uint8_t *configuration) -> bool
        {
            *configuration = 1;
            return true;
        };
        Serial.println("USB enumeration filter active, allowing configuration 1.");
#else
        Serial.println("USB enumeration filter disabled in SDK.");
#endif
        if (!check(usb_host_install(&config), "host installation")) return false;
        usb_host_client_config_t options = {};
        options.max_num_event_msg = 5;
        options.async.client_event_callback = event;
        options.async.callback_arg = this;
        if (!check(usb_host_client_register(&options, &client), "client registration") ||
            !check(usb_host_transfer_alloc(4096, 0, &transfer), "transfer allocation")) return false;
        Serial.printf("USB host installed, client registered, CPU %u MHz\n", unsigned(getCpuFrequencyMhz()));
        return xTaskCreate([](void *arg)
        {
            auto &port = *static_cast<RigolPort *>(arg);
            for (;;)
            {
                uint32_t flags;
                const auto result = usb_host_lib_handle_events(pdMS_TO_TICKS(1000), &flags);
                if (result == ESP_OK) ++port.daemonEvents;
                else if (result == ESP_ERR_TIMEOUT) ++port.daemonTimeouts;
                else
                {
                    if (port.daemonError.exchange(result) != result) check(result, "daemon events");
                    vTaskDelay(pdMS_TO_TICKS(100));
                }
            }
        }, "usb-host", 4096, this, 5, nullptr) == pdPASS;
    }

    void poll()
    {
#if CONFIG_IDF_TARGET_ESP32S3
        const uint32_t state = USB0.hprt;
        // Log stable connection/enable changes only. Ignore frame and line activity.
        if ((state ^ previousPort) & 0x5)
        {
            previousPort = state;
            printPort(state);
        }
#endif
        handleClient(0);
        if (removed && !active)
        {
            usb_host_interface_release(client, device, interfaceNumber);
            usb_host_device_close(client, device);
            device = nullptr;
            removed = false;
            Serial.println("Rigol disconnected");
            return;
        }
        if (address && !device)
        {
            const uint8_t addr = address;
            address = 0;
            Serial.printf("USB enumerated address %u\n", addr);
            openDevice(addr);
        }
    }

    void report()
    {
#if CONFIG_IDF_TARGET_ESP32S3
        printPort(USB0.hprt);
#endif
        usb_host_lib_info_t info = {};
        if (check(usb_host_lib_info(&info), "library status"))
            Serial.printf("USB devices=%d clients=%d newDeviceEvents=%u daemonEvents=%u idleTimeouts=%u\n",
                          info.num_devices, info.num_clients, newDeviceEvents, daemonEvents.load(), daemonTimeouts.load());
        check(daemonError.load(), "last daemon event");
        check(clientError, "last client event");
        // A device object may exist while enumeration is still in progress.
        // This direct-connection bridge supports one attached instrument.
        uint8_t addr = 0;
        int count = 0;
        if (check(usb_host_device_addr_list_fill(1, &addr, &count), "address list"))
        {
            if (!count || !addr)
            {
                Serial.println("USB no configured address available.");
#if CONFIG_IDF_TARGET_ESP32S3
                if (USB0.hprt & 1) reportControlChannels();
#endif
            }
            else
            {
                Serial.printf("USB configured address=%u\n", addr);
                if (!device && !active && !removed && !address)
                {
                    Serial.println("USB scanning configured device.");
                    openDevice(addr);
                    if (device) return; // openDevice already printed the claim.
                }
            }
        }
        printClaim();
    }

private:
    void printClaim() const
    {
        if (!device || removed)
            Serial.println("USB host active. No Rigol claimed.");
        else if (fault) Serial.println("USB fault. Unplug and reconnect the scope USB cable.");
        else if (active) Serial.println("USB transfer active.");
        else Serial.printf("Rigol USBTMC ready, interface %u, IN %02x OUT %02x\n", interfaceNumber, in, out);
    }

public:
    bool ready() const { return device && !removed && !active && !fault; }
    void invalidate() { fault = true; }
    uint8_t *buffer() { return transfer->data_buffer; }
    bool write(size_t n) { return submit(out, n) == int(n); }
    int read(size_t n) { return submit(in, (n + 63) & ~size_t(63)); }
};
