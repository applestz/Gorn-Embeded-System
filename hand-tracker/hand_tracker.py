# SPDX-License-Identifier: Apache-2.0
"""Track a hand and detect a grip on an ESP32-CAM stream or a USB webcam."""

import argparse
import math
from pathlib import Path
import sys
import time
from urllib.parse import urlsplit

import cv2
import mediapipe as mp


MODEL = Path(__file__).with_name("hand_landmarker.task")
WINDOW = "Hand Skeleton Tracker"
FINGER_BASES = (5, 9, 13, 17)  # Index, middle, ring, and pinky knuckles.
GRIP_BEND_DEGREES = 50


def camera_source(value):
    if value.isdecimal():
        return int(value)

    address = urlsplit(value)
    if address.scheme in {"http", "https"} and address.hostname:
        return value
    raise argparse.ArgumentTypeError("enter a camera number or an HTTP stream URL")


def open_camera(source):
    if isinstance(source, int):
        return cv2.VideoCapture(source)

    return cv2.VideoCapture(
        source,
        cv2.CAP_FFMPEG,
        [cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, 5000, cv2.CAP_PROP_READ_TIMEOUT_MSEC, 5000],
    )


def joint_bend(first, joint, last):
    incoming = (joint.x - first.x, joint.y - first.y, joint.z - first.z)
    outgoing = (last.x - joint.x, last.y - joint.y, last.z - joint.z)
    lengths = math.hypot(*incoming) * math.hypot(*outgoing)
    if lengths == 0:
        return 0.0

    cosine = math.fsum(a * b for a, b in zip(incoming, outgoing)) / lengths
    return math.degrees(math.acos(max(-1.0, min(cosine, 1.0))))


def is_grip(landmarks):
    curled = []
    for base in FINGER_BASES:
        knuckle, middle, outer, tip = landmarks[base:base + 4]
        bend = joint_bend(knuckle, middle, outer) + joint_bend(middle, outer, tip)
        curled.append(bend >= GRIP_BEND_DEGREES)

    index, middle, ring, pinky = curled
    return index and middle and (ring or pinky)


def draw_result(frame, result, status):
    height, width = frame.shape[:2]
    scale = max(1, round(width / 640))
    for landmarks in result.hand_landmarks:
        points = [
            (round(joint.x * (width - 1)), round(joint.y * (height - 1)))
            for joint in landmarks
        ]
        for connection in mp.tasks.vision.HandLandmarksConnections.HAND_CONNECTIONS:
            start, end = points[connection.start], points[connection.end]
            cv2.line(frame, start, end, (22, 24, 26), 4 * scale, cv2.LINE_AA)
            cv2.line(frame, start, end, (136, 245, 67), 2 * scale, cv2.LINE_AA)
        for point in points:
            cv2.circle(frame, point, 4 * scale, (22, 24, 26), -1, cv2.LINE_AA)
            cv2.circle(frame, point, 2 * scale, (255, 255, 255), -1, cv2.LINE_AA)

    position = (10 * scale, 24 * scale)
    font = cv2.FONT_HERSHEY_SIMPLEX
    cv2.putText(frame, status, position, font, 0.6 * scale, (22, 24, 26), 4 * scale, cv2.LINE_AA)
    cv2.putText(frame, status, position, font, 0.6 * scale, (255, 255, 255), scale, cv2.LINE_AA)


def track(source):
    if not MODEL.is_file():
        raise RuntimeError("hand_landmarker.task is missing. See README.md for the download command.")

    camera = open_camera(source)
    window_open = False
    try:
        if not camera.isOpened():
            raise RuntimeError("Could not open the camera. Check the stream URL or webcam permissions.")

        options = mp.tasks.vision.HandLandmarkerOptions(
            base_options=mp.tasks.BaseOptions(model_asset_path=str(MODEL)),
            running_mode=mp.tasks.vision.RunningMode.VIDEO,
            num_hands=1,
        )
        last_timestamp = -1
        previous_status = None
        previous_grip_sample = False
        gripping = False
        with mp.tasks.vision.HandLandmarker.create_from_options(options) as detector:
            while True:
                ok, frame = camera.read()
                if not ok:
                    raise RuntimeError("Camera stopped sending frames. Check the feed and restart the tracker.")

                timestamp = max(last_timestamp + 1, time.monotonic_ns() // 1_000_000)
                last_timestamp = timestamp
                rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                result = detector.detect_for_video(image, timestamp)

                if result.hand_world_landmarks:
                    grip_sample = is_grip(result.hand_world_landmarks[0])
                    # Require two matching frames to avoid flicker during a gesture change.
                    if grip_sample == previous_grip_sample:
                        gripping = grip_sample
                    previous_grip_sample = grip_sample
                else:
                    gripping = previous_grip_sample = False

                if gripping:
                    status = "Grip detected"
                elif result.hand_landmarks:
                    status = "Hand detected"
                else:
                    status = "No hand"

                draw_result(frame, result, status)
                if not window_open:
                    cv2.namedWindow(WINDOW, cv2.WINDOW_NORMAL | cv2.WINDOW_KEEPRATIO)
                    window_open = True
                    height, width = frame.shape[:2]
                    cv2.resizeWindow(WINDOW, 640, round(640 * height / width))

                if status != previous_status:
                    cv2.setWindowTitle(WINDOW, f"{WINDOW} | {status}")
                    previous_status = status

                cv2.imshow(WINDOW, frame)
                if (cv2.waitKey(1) & 0xFF) in (27, ord("q")):
                    break
                if cv2.getWindowProperty(WINDOW, cv2.WND_PROP_VISIBLE) < 1:
                    break
    finally:
        camera.release()
        if window_open:
            cv2.destroyAllWindows()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "source", nargs="?", type=camera_source, default=0,
        help="webcam number (default 0) or ESP32-CAM MJPEG stream URL",
    )
    args = parser.parse_args()
    try:
        track(args.source)
    except (RuntimeError, OSError, ValueError, cv2.error) as error:
        print(error, file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
