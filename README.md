# 📡 SmartHome IoT Monitor

**A live IoT dashboard with sensor telemetry, threshold alerts, device control, automation rules and anomaly detection.**

SmartHome IoT Monitor is a web app built with HTML, CSS and JavaScript. It simulates a smart-home device that sends temperature, humidity, CO₂ and light readings every second as JSON messages, the way a real device sends telemetry to a cloud IoT hub. The dashboard shows the readings live, raises alerts, sends commands back to the device, and uses statistics to detect faulty sensor readings.

🔗 **Live demo:** https://misbah-nawaz-cs.github.io/iot-monitor

![SmartHome IoT Monitor screenshot](screenshot.png)

## Features

- **Live telemetry** from 4 simulated sensors: temperature, humidity, CO₂ (air quality) and light
- **JSON telemetry messages** in the format a device sends to a cloud IoT hub (device ID, message ID, timestamp, readings)
- **Live chart** of the last 60 seconds, with warning and alert limits
- **Status badges and alerts** when a reading crosses its warning or alert limit
- **Device control (cloud-to-device commands):** fan, window and lights, and the sensors react to them
- **Automation rules:** the fan turns on above 30 °C, and the window opens above 1000 ppm CO₂
- **Anomaly detection** with a rolling z-score, which catches faulty sensor readings and stops them from triggering automation
- **Simulate a sensor fault** button to test the anomaly detection
- **Export to CSV** to open the data in Excel
- Pause and resume the stream

## How it works

| Part | What happens |
|------|--------------|
| Device | Every second, the simulated device reads its sensors. Values change smoothly towards a target (the room warms up, CO₂ rises), with small random noise like real sensors. |
| Telemetry | Each reading is packed into a JSON message with `deviceId`, `messageId`, `timestamp`, `telemetry` and `actuators`. |
| Commands | Switching the fan, window or lights changes the device, and the readings respond (the fan cools the room, the open window lowers CO₂). |
| Limits | Each sensor has a warning and an alert limit, for example CO₂ warning at 1000 ppm and alert at 1500 ppm. |
| Automation | Simple "if this, then that" rules switch devices automatically. |
| Anomaly detection | For every new reading, the app takes the average and standard deviation of the last 30 normal readings and computes the z-score: `z = (value − average) ÷ standard deviation`. A reading with z above 3 is very unlikely to be real, so it is flagged as a possible sensor fault. Flagged readings raise no limit alerts and do not trigger automation. |

## Built with

- HTML5 and the Canvas API (the chart is drawn by hand, with no chart library)
- CSS3 (responsive layout)
- JavaScript (ES6)

## Run it locally

1. Download or clone this repository.
2. Open `index.html` in any modern browser.

No installation or server is needed.

## Author

**Misbah Nawaz**, BS Computer Science student at the University of Agriculture, Faisalabad, Pakistan
