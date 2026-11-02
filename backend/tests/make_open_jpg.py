# Generates /tmp/open.jpg: a sample opening-stock sheet with 3 TESTX rows (for photo-extract tests)
from PIL import Image, ImageDraw, ImageFont

img = Image.new("RGB", (900, 500), "white")
d = ImageDraw.Draw(img)
try:
    f = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 34)
except OSError:
    f = ImageFont.load_default()
rows = [("OPENING STOCK", "", "", ""), ("Size", "Grade", "Weight MT", "Category"),
        ("931x3", "TESTX", "10.5", "Main"), ("932x4", "TESTX", "2.25", "End Cutting"),
        ("933x5", "TESTX", "1.0", "Under/Over")]
for i, r in enumerate(rows):
    for j, c in enumerate(r):
        d.text((30 + j * 215, 30 + i * 85), c, fill="black", font=f)
    d.line((20, 105 + i * 85, 880, 105 + i * 85), fill="black", width=2)
img.save("/tmp/open.jpg", quality=90)
print("ok")
