# Hand Skeleton Tracker

The tracker draws 21 joints and their connections over one hand on a live camera feed and shows when you make a grip. The computer runs Google's pretrained MediaPipe Hand Landmarker locally. You can keep the bin's motors powered off during this test. [MediaPipe source](https://github.com/google-ai-edge/mediapipe) · [Hand Landmarker guide](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker)

## Set up on Windows

Open PowerShell in this folder with Python 3.11 or 3.12 and run these commands once.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
curl.exe --fail --location --output hand_landmarker.task https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task
```

## Run with the ESP32-CAM

1. Power the ESP32-CAM and connect your computer to the same Wi-Fi. Open the camera URL printed by the Arduino Serial Monitor and confirm that **Start Stream** shows live video. Start with **QVGA (320×240)**.
2. Close the camera's live preview. Run the command below with your camera's IP in place of `192.168.1.50`. The CameraWebServer sketch serves the MJPEG feed at `:81/stream`.

```powershell
.\.venv\Scripts\python.exe hand_tracker.py http://192.168.1.50:81/stream
```

To try your computer's webcam, run the same script without the URL. Supply `1` as the argument to try a second webcam.

```powershell
.\.venv\Scripts\python.exe hand_tracker.py
```

## Check grip detection

Hold one open hand in frame and look for **Hand detected**. Curl your fingers as if gripping an object and look for **Grip detected**. Open your hand again to return to **Hand detected**, then move it out of frame to see **No hand**. The green lines and white joint markers should follow your hand while it is visible.

The tracker looks for a bend in your index and middle fingers and at least one of your ring and pinky fingers. If tracking drops, move your hand closer and check that the wrist and fingers are visible and well lit. Press **Q** or **Esc** to exit.

The next milestone is to time a continuous grip for two seconds and keep a calibrated drop target visible while the hand stays still.

The tracker source is available under the [Apache 2.0 license](LICENSE). The setup command downloads the pretrained model from Google.
