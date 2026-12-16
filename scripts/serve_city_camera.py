"""Serve Port Meridian and its live NanoDet endpoint on loopback."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import select
import signal
import struct
import subprocess
import threading

ROOT = Path(__file__).resolve().parents[1]
DETECT = "/api/nanodet"
MAX_FRAME_BYTES = 4 + 640 * 640 * 4


class Detector:
    def __init__(self, executable, model):
        self.command = (executable, model, "--rgba-stdin")
        self.process = None
        self.lock = threading.Lock()

    def close(self):
        process, self.process = self.process, None
        if process is not None:
            if process.poll() is None:
                process.kill()
            process.communicate()

    def detect(self, frame):
        if self.process is None:
            self.process = subprocess.Popen(self.command, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        try:
            self.process.stdin.write(frame)
            self.process.stdin.flush()
            if not select.select([self.process.stdout], [], [], 10)[0]:
                raise TimeoutError("NanoDet did not respond")
            return json.loads(self.process.stdout.readline(65536))
        except (OSError, ValueError):
            self.close()
            raise


class CityHandler(SimpleHTTPRequestHandler):
    def address_is_local(self):
        port = self.server.server_port
        return self.headers.get("Host") in (f"127.0.0.1:{port}", f"localhost:{port}")

    def send_head(self):
        if not self.address_is_local():
            self.send_error(403)
            return None
        return super().send_head()

    def setup(self):
        super().setup()
        self.connection.settimeout(12)

    def do_POST(self):
        if self.path != DETECT:
            self.send_error(404)
            return
        if not self.address_is_local() or self.headers.get("Origin") != "http://" + self.headers["Host"]:
            self.send_error(403)
            return
        if self.headers.get("Content-Type") != "application/octet-stream":
            self.send_error(415)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if not 4 < length <= MAX_FRAME_BYTES:
            self.send_error(400, "Invalid frame size")
            return
        detector = self.server.detector
        if not detector.lock.acquire(blocking=False):
            self.send_error(429)
            return
        try:
            frame = self.rfile.read(length)
            if len(frame) != length:
                self.send_error(400, "Incomplete frame")
                return
            width, height = struct.unpack_from("!HH", frame)
            if not (16 <= width <= 640 and 16 <= height <= 640 and length == 4 + width * height * 4):
                self.send_error(400, "Invalid frame dimensions")
                return
            detections = detector.detect(frame)
        except TimeoutError:
            self.send_error(504, "Frame timed out")
            return
        except (OSError, ValueError):
            self.send_error(503, "NanoDet unavailable")
            return
        finally:
            detector.lock.release()
        response = json.dumps(detections).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(response)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(response)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def log_request(self, code="-", size="-"):
        if self.path != DETECT or str(code) != "200":
            super().log_request(code, size)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", required=True, type=Path)
    parser.add_argument("--detector", default=ROOT / "data/detect_frames", type=Path)
    parser.add_argument("--port", default=8766, type=int)
    options = parser.parse_args()
    if not options.model.is_file() or not options.detector.is_file():
        parser.error("Supply the NanoDet model and run sh scripts/build_detector.sh first")
    detector = Detector(options.detector.resolve(), options.model.resolve())
    handler = partial(CityHandler, directory=str(ROOT / "camera-study"))
    signal.signal(signal.SIGTERM, lambda *_: signal.raise_signal(signal.SIGINT))
    try:
        with ThreadingHTTPServer(("127.0.0.1", options.port), handler) as server:
            server.detector = detector
            print(f"http://127.0.0.1:{server.server_port}/City.html", flush=True)
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        with detector.lock:
            detector.close()


if __name__ == "__main__":
    main()
