import logging

from fastapi import APIRouter, File, HTTPException, UploadFile, status
from starlette.concurrency import run_in_threadpool

from app.core.config import settings
from app.services.material_label import MAX_IMAGE_BYTES, LabelImageError, LabelUnreadableError, read_label

router = APIRouter(prefix="/api/ai/material-recognition", tags=["Material Recognition"])
logger = logging.getLogger(__name__)


@router.post("/label")
async def recognize_label(image: UploadFile = File(...)) -> dict:
    if not settings.gemini_api_key:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Dịch vụ đọc nhãn chưa được cấu hình.")
    data = await image.read(MAX_IMAGE_BYTES + 1)
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Ảnh lớn hơn 10 MB.")
    try:
        return await run_in_threadpool(read_label, settings, data)
    except (LabelImageError, LabelUnreadableError) as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(error)) from error
    except Exception as error:
        logger.warning("Label recognition failed: %s", type(error).__name__)
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Dịch vụ đọc nhãn đang bận. Vui lòng thử lại.") from error
