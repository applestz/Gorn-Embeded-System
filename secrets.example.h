#pragma once

constexpr char CAR_SSID[] = "YOUR_CAR_SSID";
constexpr char CAR_PASSWORD[] = "YOUR_CAR_WIFI_PASSWORD";
constexpr char OTA_PASSWORD[] = "";  // Set a unique OTA password in secrets.h.

// Leave the SSID empty to use the car's own access point.
#define SHARED_WIFI_SSID ""
#define SHARED_WIFI_PASSWORD ""
