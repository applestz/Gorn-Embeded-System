"""Stream annotated USB camera frames to the local dashboard."""

from base64 import b64encode
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import sys
import time


GRIP_TIPS = (4, 8, 12)  # Thumb, index and middle fingertips.


def send(message):
    print(json.dumps(message, separators=(",", ":")), flush=True)


def grip_center(hand_landmarks, width, height):
    if not hand_landmarks:
        return None
    tips = [hand_landmarks[0][index] for index in GRIP_TIPS]
    x = round(sum(tip.x for tip in tips) / len(tips) * (width - 1))
    y = round(sum(tip.y for tip in tips) / len(tips) * (height - 1))
    return (x, y) if 0 <= x < width and 0 <= y < height else None


def box_center(box):
    if box is None:
        return None
    left, top, right, bottom = box
    return ((left + right) // 2, (top + bottom) // 2)


def draw_center(cv2, frame, point, color):
    if point is None:
        return
    cv2.drawMarker(frame, point, (22, 24, 26), cv2.MARKER_CROSS, 21, 5, cv2.LINE_AA)
    cv2.drawMarker(frame, point, color, cv2.MARKER_CROSS, 21, 2, cv2.LINE_AA)


def stream(tracker, camera):
    cv2, mp = tracker.cv2, tracker.mp
    bin_detector = tracker.BinDetector(include_storage_box=True) if tracker.BIN_MODEL.is_file() else None
    options = mp.tasks.vision.HandLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=str(tracker.MODEL)),
        running_mode=mp.tasks.vision.RunningMode.VIDEO,
        num_hands=1,
    )
    last_timestamp = -1
    previous_grip = gripping = False
    bin_future = None
    pending_bin_timestamp = last_bin_timestamp = last_bin_result_timestamp = -1
    bin_box = None
    with (
        mp.tasks.vision.HandLandmarker.create_from_options(options) as detector,
        ThreadPoolExecutor(max_workers=1) as bin_worker,
    ):
        while True:
            ok, frame = camera.read()
            if not ok:
                send({"error": "read"})
                return
            captured_at = time.time_ns() // 1_000_000
            height, width = frame.shape[:2]
            if width > 640:
                frame = cv2.resize(frame, (640, round(height * 640 / width)), interpolation=cv2.INTER_AREA)
            timestamp = max(last_timestamp + 1, time.monotonic_ns() // 1_000_000)
            last_timestamp = timestamp

            if bin_detector is not None:
                if bin_future is not None and bin_future.done():
                    bin_box = bin_future.result()
                    last_bin_timestamp = pending_bin_timestamp
                    last_bin_result_timestamp = timestamp
                    bin_future = None
                if bin_future is None:
                    bin_future = bin_worker.submit(bin_detector.detect, frame.copy())
                    pending_bin_timestamp = timestamp
                if timestamp - last_bin_timestamp > tracker.BIN_BOX_MAX_AGE_MS:
                    bin_box = None

            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
            result = detector.detect_for_video(image, timestamp)
            if result.hand_world_landmarks:
                grip = tracker.is_grip(result.hand_world_landmarks[0])
                if grip == previous_grip:
                    gripping = grip
                previous_grip = grip
            else:
                previous_grip = gripping = False

            status = "Grip detected" if gripping else "Hand detected" if result.hand_landmarks else "No hand"
            tracker.draw_result(frame, result, status, bin_box)
            height, width = frame.shape[:2]
            grip_point = grip_center(result.hand_landmarks, width, height)
            car_point = box_center(bin_box)
            draw_center(cv2, frame, grip_point, (255, 225, 72))
            draw_center(cv2, frame, car_point, (40, 190, 255))
            ok, jpeg = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 78])
            if ok:
                send({"frame": b64encode(jpeg).decode("ascii"), "hand": status,
                      "bin": bin_box is not None if bin_detector is not None else None,
                      "gripCenter": grip_point, "carCenter": car_point, "frameSize": (width, height),
                      "capturedAtMs": captured_at,
                      "binAgeMs": timestamp - last_bin_timestamp if car_point is not None else None,
                      "binResultAgeMs": timestamp - last_bin_result_timestamp if car_point is not None else None})


def main(tracker_dir, index):
    folder = Path(tracker_dir)
    if not (folder / "hand_tracker.py").is_file():
        send({"error": "tracker"})
        return
    sys.path.insert(0, str(folder))
    try:
        import hand_tracker as tracker
    except ImportError as error:
        print(error, file=sys.stderr)
        send({"error": "dependencies"})
        return
    if not tracker.MODEL.is_file():
        send({"error": "hand-model"})
        return
    camera = tracker.open_camera(index)
    try:
        if not camera.isOpened():
            send({"error": "camera"})
            return
        camera.set(tracker.cv2.CAP_PROP_FRAME_WIDTH, 640)
        camera.set(tracker.cv2.CAP_PROP_FRAME_HEIGHT, 480)
        stream(tracker, camera)
    finally:
        camera.release()


if __name__ == "__main__":
    try:
        main(sys.argv[1], int(sys.argv[2]))
    except BrokenPipeError:
        pass
    except Exception as error:
        print(error, file=sys.stderr)
        send({"error": "detector"})
