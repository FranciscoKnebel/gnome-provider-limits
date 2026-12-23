import io
import sys

import zxingcpp
from PIL import Image

with Image.open(io.BytesIO(sys.stdin.buffer.read())) as image:
    result = zxingcpp.read_barcode(image, formats=zxingcpp.BarcodeFormat.QRCode)
if result is None or not result.valid:
    sys.exit("The reference decoder found no valid QR code")
sys.stdout.buffer.write(result.bytes)
