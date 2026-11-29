"""Compare 2D pose models on identical swimmer boxes at chosen video times."""

import argparse
from contextlib import ExitStack
import json
from pathlib import Path
from statistics import median
from time import perf_counter

import cv2
import numpy as np


MEDIAPIPE_COCO = [0, 2, 5, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]


def mediapipe_runner(model, stack):
    import mediapipe as mp

    vision = mp.tasks.vision
    landmarker = stack.enter_context(vision.PoseLandmarker.create_from_options(vision.PoseLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=str(model)),
        running_mode=vision.RunningMode.IMAGE,
    )))

    def infer(frame, box):
        x1, y1, x2, y2 = (int(value) for value in box)
        crop = cv2.cvtColor(frame[y1:y2, x1:x2], cv2.COLOR_BGR2RGB)
        image = mp.Image(image_format=mp.ImageFormat.SRGB, data=crop)
        output = landmarker.detect(image).pose_landmarks
        if not output:
            return np.zeros((17, 3))
        return np.array([
            [x1 + output[0][i].x * (x2 - x1), y1 + output[0][i].y * (y2 - y1), output[0][i].visibility]
            for i in MEDIAPIPE_COCO
        ])

    return infer


def rtmpose_runner(model, device):
    from rtmlib import RTMPose

    pose = RTMPose(str(model), device=device)
    if device == "cuda" and "CUDAExecutionProvider" not in pose.session.get_providers():
        raise RuntimeError("ONNX Runtime did not activate CUDAExecutionProvider.")

    def infer(frame, box):
        points, scores = pose(frame, [box.tolist()])
        return np.column_stack((points[0, :17], scores[0, :17]))

    return infer


def vitpose_runner(model, device):
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    provider = "CUDAExecutionProvider" if device == "cuda" else "CPUExecutionProvider"
    session = ort.InferenceSession(str(model), options, providers=[provider])
    if provider not in session.get_providers():
        raise RuntimeError(f"ONNX Runtime did not activate {provider}.")
    inputs = session.get_inputs()
    mean = np.array([.485, .456, .406], dtype=np.float32)
    deviation = np.array([.229, .224, .225], dtype=np.float32)

    def infer(frame, box):
        x1, y1, x2, y2 = box
        cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
        width = max(x2 - x1, (y2 - y1) * 192 / 256) * 1.25
        height = width * 256 / 192
        left, top = cx - width / 2, cy - height / 2
        matrix = np.array([[191 / width, 0, -left * 191 / width], [0, 255 / height, -top * 255 / height]])
        crop = cv2.warpAffine(frame, matrix, (192, 256))
        rgb = crop[:, :, ::-1].astype(np.float32) / 255
        feed = {inputs[0].name: ((rgb - mean) / deviation).transpose(2, 0, 1)[None].copy()}
        if len(inputs) == 2:
            feed[inputs[1].name] = np.array([0], dtype=np.int64)
        heatmaps = session.run(None, feed)[0][0]
        if heatmaps.shape[0] != 17:
            raise ValueError("Expected an ONNX checkpoint with 17 COCO keypoints.")
        heat_height, heat_width = heatmaps.shape[1:]
        flattened = heatmaps.reshape(17, -1)
        indices = flattened.argmax(axis=1)
        y, x = np.divmod(indices, heat_width)
        scores = flattened[np.arange(17), indices]
        return np.column_stack((left + x * width / (heat_width - 1), top + y * height / (heat_height - 1), scores))

    return infer


def frame_at(video, time):
    # Seek on the source timeline, then decode the first frame at that time.
    video.set(cv2.CAP_PROP_POS_MSEC, time * 1000)
    ok, frame = video.read()
    if not ok:
        raise ValueError(f"Could not decode frame at {time}s.")
    return frame


def run(args, infer, annotations):
    video = cv2.VideoCapture(str(args.video))
    elapsed_ms, poses, position = [], [], []
    covered = visible = correct = 0
    try:
        for index, row in enumerate(annotations):
            timestamp = row["time"]
            frame = frame_at(video, timestamp)
            height, width = frame.shape[:2]
            box = np.asarray(row["box"], dtype=float) * [width, height, width, height]
            if not (0 <= box[0] < box[2] <= width and 0 <= box[1] < box[3] <= height):
                raise ValueError(f"Invalid normalized box at {timestamp}s.")
            if index == 0:
                infer(frame, box)
            start = perf_counter()
            prediction = infer(frame, box)
            elapsed_ms.append((perf_counter() - start) * 1000)
            points = [
                [float(x / width), float(y / height)]
                if score >= args.threshold and 0 <= x < width and 0 <= y < height else None
                for x, y, score in prediction
            ]
            for point, truth in zip(points, row.get("visible", [None] * 17), strict=True):
                if truth is None:
                    continue
                visible += 1
                if point is not None:
                    covered += 1
                    pixel_error = np.linalg.norm((np.asarray(point) - truth) * [width, height])
                    correct += int(pixel_error <= .1 * np.linalg.norm(box[2:] - box[:2]))
            poses.append({"time": timestamp, "points": points})
            torso = [points[i][0] for i in (5, 6, 11, 12) if points[i] is not None]
            if len(torso) >= 2:
                position.append({"time": timestamp, "value": round(100 * float(np.mean(torso)), 2)})
    finally:
        video.release()
    result = {
        "model": args.model,
        "device": args.device,
        "threshold": args.threshold,
        "frames": len(poses),
        "frames_with_points": sum(any(p is not None for p in frame["points"]) for frame in poses),
        "points_emitted": sum(p is not None for frame in poses for p in frame["points"]),
        "median_ms_per_frame": round(median(elapsed_ms), 1),
        "labeled_visible_points": visible,
        "visible_point_coverage": covered / visible if visible else None,
        "pck_at_10_percent_box_diagonal": correct / visible if visible else None,
    }
    args.output.write_text(json.dumps({"poses": poses, "position": position, "benchmark": result}, allow_nan=False) + "\n")
    print(json.dumps(result))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", choices=["mediapipe", "rtmpose", "vitpose"])
    parser.add_argument("weights", type=Path)
    parser.add_argument("video", type=Path)
    parser.add_argument("annotations", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--device", choices=["cpu", "cuda"], default="cpu")
    parser.add_argument("--threshold", type=float, default=.3)
    args = parser.parse_args()
    annotations = json.loads(args.annotations.read_text())
    if not annotations:
        parser.error("Provide at least one annotated frame.")
    if args.device == "cuda":
        if args.model == "mediapipe":
            parser.error("The MediaPipe baseline in this script runs on CPU.")
        import onnxruntime as ort
        if "CUDAExecutionProvider" not in ort.get_available_providers():
            parser.error("CUDAExecutionProvider is unavailable. Check onnxruntime-gpu and CUDA.")
    with ExitStack() as stack:
        if args.model == "mediapipe":
            infer = mediapipe_runner(args.weights, stack)
        elif args.model == "rtmpose":
            infer = rtmpose_runner(args.weights, args.device)
        else:
            infer = vitpose_runner(args.weights, args.device)
        run(args, infer, annotations)


if __name__ == "__main__":
    main()
