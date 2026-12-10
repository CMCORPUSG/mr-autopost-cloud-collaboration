"""Build a source-only, simulation-only candidate; no secrets, historical docs, or private channel seeds."""
from pathlib import Path
import hashlib
import os
import re
import zipfile

root = Path(__file__).resolve().parents[1]
out = root / "candidate"
out.mkdir(exist_ok=True)
revision = os.environ.get("GITHUB_SHA", "local")[:12]
files = ["package.json", "package-lock.json", "web/index.html", "web/styles.css",
         "web/connections-panel.css", "web/fonts.css", "scripts/local-demo.ps1", "INSTALAR.bat", "VERIFICAR.bat",
         "INICIAR.bat", "PRUEBA_OFICIAL.bat", "DETENER.bat", "docs/LOCAL-DEMO.md",
         "docs/API-SETUP-GUIDE.md", "docs/MUSE-AI-CONNECTIONS-CONTRACT.md", "contracts/connections.d.ts"]
for folder in ("src", "web/src", "web/assets"):
    for file in sorted((root / folder).rglob("*")):
        if file.is_file():
            if file.is_symlink():
                raise SystemExit("Symlink rejected")
            if file.suffix.lower() not in {".js", ".json", ".sql", ".svg", ".woff2"}:
                raise SystemExit(f"Unexpected file: {file.name}")
            if file.suffix.lower() == ".json" and "web/src/i18n/locales/" not in file.relative_to(root).as_posix():
                raise SystemExit(f"Unexpected JSON file: {file.name}")
            files.append(file.relative_to(root).as_posix())
payload = {}
for name in files:
    p = root / name
    if p.is_symlink():
        raise SystemExit("Symlink rejected")
    b = p.read_bytes()
    if re.search(rb"-----BEGIN .*PRIVATE KEY-----|ya29\.|sk-proj-|AIza[0-9A-Za-z_-]{20}|GOCSPX-", b):
        raise SystemExit(f"Sensitive token/key pattern detected: {name}")
    payload[name] = b
manifest = "".join(f"{hashlib.sha256(payload[n]).hexdigest()}  {n}\n" for n in sorted(payload))
archive = out / f"MR-AUTOPOST-CLOUD-SIMULATION-{revision}.zip"
with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for n, b in payload.items():
        z.writestr(n, b)
    z.writestr("MANIFEST.sha256", manifest)
with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None
    for n, b in payload.items():
        assert z.read(n) == b
digest = hashlib.sha256(archive.read_bytes()).hexdigest()
(out / (archive.name + ".sha256")).write_text(f"{digest}  {archive.name}\n", encoding="ascii")
print(f"{archive.name}: {archive.stat().st_size} bytes, SHA256 {digest}")
