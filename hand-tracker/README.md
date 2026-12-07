# Hand Skeleton Tracker

The tracker draws 21 joints and their connections over one hand on a live camera feed, shows when you make a grip, and draws a box around a trash bin. You can keep the bin's motors powered off during this test. [Hand Landmarker guide](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker) · [D-FINE bin detection model](https://huggingface.co/onnx-community/dfine_s_obj365-ONNX)

Python runs both models on the computer. The ESP32-CAM can supply video to the standalone tracker, and the vehicle's ESP32 runs motor control, sensor sampling, telemetry, and OTA firmware updates. [Project architecture and firmware demos](../README.md)

## Set up on Windows

Open PowerShell in this folder with Python 3.11 or 3.12 and run these commands once.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
curl.exe --fail --location --output hand_landmarker.task https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task
curl.exe --fail --location --remove-on-error --output trash_bin_detector.onnx 'https://huggingface.co/onnx-community/dfine_s_obj365-ONNX/resolve/a61e4cdfe4f9d3188a305d91e37dbf38688ffbb8/onnx/model.onnx?download=true'
```

For an existing hand-tracker setup, run the `pip install` command and download `trash_bin_detector.onnx` to enable bin detection.

## Run with the USB camera

Use the external USB camera's index. On the development computer it is `1`. Omit the number to use the default webcam.

```powershell
.\.venv\Scripts\python.exe hand_tracker.py 1
```

## Run with the ESP32-CAM

1. Power the ESP32-CAM and connect your computer to the same Wi-Fi. Open the camera URL printed by the Arduino Serial Monitor and confirm that **Start Stream** shows live video. Start with **QVGA (320×240)**.
2. Close the camera's live preview. Run the command below with your camera's IP in place of `192.168.1.50`. The CameraWebServer sketch serves the MJPEG feed at `:81/stream`.

```powershell
.\.venv\Scripts\python.exe hand_tracker.py http://192.168.1.50:81/stream
```

## Check grip detection

Hold one open hand in frame and look for **Hand detected**. Curl your fingers as if gripping an object and look for **Grip detected**. Open your hand again to return to **Hand detected**, then move it out of frame to see **No hand**. The green lines and white joint markers should follow your hand while it is visible.

The tracker looks for a bend in your index and middle fingers and at least one of your ring and pinky fingers. If tracking drops, move your hand closer and check that the wrist and fingers are visible and well lit. Press **Q** or **Esc** to exit.

## Check bin detection

Point the camera at the bin with its full body in view. An amber **Trash bin** box marks the strongest bin detection. Move the bin out of view and the box should clear. Bring your hand into the same frame to check grip detection alongside the bin overlay.

## Use the tracker from Jonggorn Bin Dashboard

1. Install the models above. In PowerShell, open `JonggornDashboard` and start the server with the tracker directory set.

   ```powershell
   $env:HAND_TRACKER_DIR = (Resolve-Path '..\hand-tracker').Path
   node server.mjs
   ```

2. Open **Camera → กล้อง USB พร้อมตรวจจับ**, choose the USB camera index, and start detection.
3. Position the bin under the intended release point, then select **บันทึกจุดปล่อย**. Hold **กดค้างเพื่อจัดรถ** to align the bin with the saved point. Release the button to stop the vehicle.

The Dashboard uses its USB source for detection and alignment. The network camera source displays JPEG or MJPEG, and the standalone command above can run detection on an ESP32-CAM stream from the computer. [Dashboard setup and calibration](../JonggornDashboard/README.md)

The tracker source is available under the [Apache 2.0 license](LICENSE).
