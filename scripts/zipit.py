import zipfile, base64, sys
from pathlib import Path
src, out = Path(sys.argv[1]), Path(sys.argv[2])
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for n in ("scenario.yaml", "sealed.yaml", "rubric.yaml"):
        z.write(src / n, n)
b = base64.b64encode(out.read_bytes()).decode()
print(len(b)); print(b)
