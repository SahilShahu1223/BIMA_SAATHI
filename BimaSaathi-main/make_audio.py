"""Generate local MP3s for Hindi and Marathi mock strings."""
import ast
import hashlib
import json
import re
from pathlib import Path

from gtts import gTTS


ROOT = Path(__file__).resolve().parent
MOCKS_PATH = ROOT / "frontend" / "lib" / "mocks.ts"
AUDIO_DIR = ROOT / "frontend" / "public" / "audio"
STRING_RE = re.compile(r"(?<![\w$])(?P<lang>hi|mr)\s*:\s*'(?P<text>(?:\\.|[^'\\])*)'")


def main() -> None:
    source = MOCKS_PATH.read_text(encoding="utf-8")
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    manifest: dict[str, str] = {}

    for match in STRING_RE.finditer(source):
        lang = match.group("lang")
        text = ast.literal_eval("'" + match.group("text") + "'")
        digest = hashlib.sha1(text.encode("utf-8")).hexdigest()[:10]
        filename = f"{lang}-{digest}.mp3"
        gTTS(text=text, lang=lang).save(str(AUDIO_DIR / filename))
        manifest[f"{lang}|{text}"] = f"/audio/{filename}"
        print(filename)

    (AUDIO_DIR / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
