# SPDX-License-Identifier: Apache-2.0
"""Find the strongest trash-bin detection in a camera frame."""

import math
from pathlib import Path

import cv2
import numpy as np


BIN_MODEL = Path(__file__).with_name("trash_bin_detector.onnx")
MODEL_SIZE = (640, 640)
TRASH_BIN_CLASS = 45  # D-FINE-S Objects365: Trash bin Can.
STORAGE_BOX_CLASS = 21  # D-FINE-S Objects365: Storage box.
MIN_CONFIDENCE = 0.40
MIN_LOGIT = math.log(MIN_CONFIDENCE / (1 - MIN_CONFIDENCE))


class BinDetector:
    def __init__(self, *, include_storage_box=False):
        self.classes = (TRASH_BIN_CLASS, STORAGE_BOX_CLASS) if include_storage_box else (TRASH_BIN_CLASS,)
        try:
            import onnxruntime as ort
        except ImportError as error:
            raise RuntimeError("Install requirements.txt to enable trash-bin detection.") from error

        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        try:
            self.session = ort.InferenceSession(
                str(BIN_MODEL), sess_options=options, providers=["CPUExecutionProvider"],
            )
        except Exception as error:
            raise RuntimeError(f"Could not load {BIN_MODEL.name}. See README.md for the download command.") from error

    def detect(self, frame):
        """Return the bin's pixel bounds (left, top, right, bottom) or None."""
        pixels = cv2.dnn.blobFromImage(frame, 1 / 255, MODEL_SIZE, swapRB=True)
        logits, boxes = self.session.run(["logits", "pred_boxes"], {"pixel_values": pixels})
        logits = logits[0]
        classes = logits.argmax(axis=1)
        best_class_logits = logits[np.arange(len(logits)), classes]
        bin_logits = np.where(np.isin(classes, self.classes), best_class_logits, -np.inf)
        best = int(bin_logits.argmax())
        if bin_logits[best] < MIN_LOGIT:
            return None

        cx, cy, box_width, box_height = boxes[0, best]
        height, width = frame.shape[:2]
        left = max(0, round((cx - box_width / 2) * width))
        right = min(width - 1, round((cx + box_width / 2) * width))
        top = max(0, round((cy - box_height / 2) * height))
        bottom = min(height - 1, round((cy + box_height / 2) * height))
        if left >= right or top >= bottom:
            return None
        return left, top, right, bottom
