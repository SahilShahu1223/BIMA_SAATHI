"""Server-side text-to-speech endpoint."""
from __future__ import annotations

import asyncio
import logging
from io import BytesIO
from typing import Literal

from fastapi import APIRouter
from fastapi.responses import JSONResponse, Response
from gtts import gTTS
from pydantic import BaseModel, ConfigDict, Field, field_validator

router = APIRouter(prefix="/api", tags=["tts"])
logger = logging.getLogger(__name__)


class TTSRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str = Field(min_length=1, max_length=1500)
    lang: Literal["en", "hi", "mr"]

    @field_validator("text")
    @classmethod
    def reject_blank_text(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Text must not be blank")
        return value


def generate_mp3(text: str, lang: str) -> bytes:
    audio = BytesIO()
    gTTS(text=text, lang=lang, tld="co.in" if lang == "en" else "com").write_to_fp(audio)
    return audio.getvalue()


@router.post("/tts")
async def text_to_speech(request: TTSRequest) -> Response:
    try:
        audio = await asyncio.to_thread(generate_mp3, request.text, request.lang)
    except Exception:  # noqa: BLE001
        logger.exception("Server-side TTS generation failed")
        return JSONResponse(
            status_code=503,
            content={
                "error_code": "tts_unavailable",
                "message": "Text-to-speech is temporarily unavailable.",
            },
        )
    return Response(
        content=audio,
        media_type="audio/mpeg",
        headers={"Cache-Control": "no-store"},
    )
