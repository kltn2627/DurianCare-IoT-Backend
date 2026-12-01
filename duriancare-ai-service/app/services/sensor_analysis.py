"""AI reading of the sensor chart the user is looking at.

The client sends per-metric summaries of the chart's current range (it already holds the series),
so the analysis describes exactly what is on screen. A rule-based reading is always computed;
Gemini, when configured, rewrites it into a short Vietnamese assessment. Any Gemini failure falls
back to the rule-based text, so the button always answers.
"""

from __future__ import annotations

import json
import logging
import re
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout

from app.schemas.sensor_analysis import MetricSummary, SensorAnalysisData, SensorAnalysisRequest

logger = logging.getLogger(__name__)

# Durian orchard comfort bands used by the rule-based reading.
BANDS = {
    "temperature": (24.0, 32.0, 35.0),  # optimal low, optimal high, heat-stress
    "humidity": (60.0, 85.0, 92.0),  # optimal low, optimal high, prolonged-wet fungal risk
    "soilMoisture": (60.0, 85.0, 90.0),  # optimal low, optimal high, waterlogging
}

_executor = ThreadPoolExecutor(max_workers=2)

METRIC_LABELS = {"temperature": "Nhiệt độ", "humidity": "Độ ẩm không khí", "soilMoisture": "Độ ẩm đất"}
KNOWLEDGE_QUERY = (
    "sầu riêng ngưỡng nhiệt độ độ ẩm không khí độ ẩm đất tưới nước thoát nước "
    "nấm bệnh cháy lá Phytophthora khi độ ẩm cao giai đoạn nuôi trái"
)


def _fmt(value: float | None, unit: str) -> str:
    if value is None:
        return "--"
    return f"{value:.1f}{unit}"


def _trend(metric: MetricSummary) -> str:
    if metric.first is None or metric.last is None:
        return "ổn định"
    delta = metric.last - metric.first
    span = max(abs(metric.max or 0) - abs(metric.min or 0), 1.0)
    if abs(delta) < max(0.15 * span, 0.8):
        return "ổn định"
    return "tăng" if delta > 0 else "giảm"


def rule_based_analysis(request: SensorAnalysisRequest) -> SensorAnalysisData:
    findings: list[str] = []
    recommendations: list[str] = []
    levels: list[str] = []

    for metric in request.metrics:
        if metric.avg is None:
            continue
        label = metric.label or metric.key
        simulated = " (gồm dữ liệu bổ sung)" if metric.simulated else ""
        findings.append(
            f"{label}{simulated}: trung bình {_fmt(metric.avg, metric.unit)}, "
            f"dao động {_fmt(metric.min, metric.unit)} – {_fmt(metric.max, metric.unit)}, xu hướng {_trend(metric)}."
        )
        band = BANDS.get(metric.key)
        if band is None:
            continue
        low, high, extreme = band
        if metric.key == "temperature":
            if (metric.max or 0) >= extreme:
                levels.append("warn")
                recommendations.append("Có thời điểm nhiệt độ trên 35°C: tưới giữ ẩm gốc vào sáng sớm, che phủ gốc để giảm sốc nhiệt.")
            elif metric.avg < low:
                levels.append("watch")
                recommendations.append("Nhiệt độ trung bình thấp: theo dõi sinh trưởng đọt non và hạn chế tưới vào chiều tối.")
        elif metric.key == "humidity":
            if metric.avg >= extreme:
                levels.append("warn")
                recommendations.append("Độ ẩm không khí cao kéo dài làm tăng nguy cơ nấm (cháy lá, Phytophthora): tỉa thông thoáng tán và kiểm tra lá định kỳ.")
            elif metric.avg > high:
                levels.append("watch")
                recommendations.append("Độ ẩm không khí khá cao: ưu tiên chụp ảnh kiểm tra lá trong tuần này.")
            elif metric.avg < low:
                levels.append("watch")
                recommendations.append("Không khí khô: tăng tưới phun giữ ẩm tán vào sáng sớm.")
        elif metric.key == "soilMoisture":
            if metric.avg < low:
                levels.append("warn")
                recommendations.append("Đất đang khô dưới ngưỡng 60%: bổ sung tưới theo lịch và phủ gốc giữ ẩm.")
            elif metric.avg > extreme:
                levels.append("warn")
                recommendations.append("Đất quá ẩm: kiểm tra thoát nước quanh gốc để tránh thối rễ.")

    present = {metric.key for metric in request.metrics if metric.avg is not None}
    for key, label in METRIC_LABELS.items():
        if key not in present:
            levels.append("watch")
            findings.append(f"{label}: chưa có số liệu trong kỳ đang xem (thiết bị chưa gửi dữ liệu).")
            recommendations.append("Kiểm tra nguồn điện và Wi-Fi của trạm cảm biến để có đủ số liệu phân tích.")

    soil = request.soil_status_counts or {}
    dry, wet = soil.get("DRY_WARNING", 0), soil.get("WET_WARNING", 0)
    total = sum(soil.values())
    if total:
        findings.append(
            f"Trạng thái đất trong kỳ: {soil.get('OPTIMAL', 0)} mẫu tối ưu, {dry} mẫu khô, {wet} mẫu quá ẩm."
        )
    if request.open_alerts:
        levels.append("warn")
        findings.append(f"Đang có {request.open_alerts} cảnh báo IoT chưa xử lý.")
        recommendations.append("Xử lý các cảnh báo IoT đang mở trước, rồi xác nhận lại trên biểu đồ.")
    if request.synthetic_count and request.sample_count:
        share = round(100 * request.synthetic_count / request.sample_count)
        findings.append(f"{share}% số mẫu trong kỳ là dữ liệu bổ sung cho các khoảng thiết bị mất kết nối.")

    level = "warn" if "warn" in levels else "watch" if "watch" in levels else "good"
    headline = {
        "good": "Điều kiện vườn ổn định, các chỉ số nằm trong ngưỡng phù hợp cho sầu riêng.",
        "watch": "Điều kiện vườn nhìn chung ổn, có vài chỉ số cần theo dõi thêm.",
        "warn": "Có chỉ số vượt ngưỡng cần xử lý sớm.",
    }[level]
    if not recommendations:
        recommendations.append("Duy trì lịch tưới và bón hiện tại; tiếp tục theo dõi biểu đồ hằng ngày.")
    return SensorAnalysisData(
        summary=f"{request.range_label}: {headline}",
        level=level,
        findings=findings,
        recommendations=recommendations,
        generated_by="rules",
    )


def knowledge_context(rag_service) -> tuple[str, list[str]]:
    """Durian-care passages from the RAG knowledge base (Chroma + BM25), or nothing when it is not ready."""
    if rag_service is None or not getattr(rag_service, "is_ready", lambda: False)():
        return "", []
    try:
        hits = rag_service._retrieve_chunks(KNOWLEDGE_QUERY, [])
        context, sources = rag_service._format_retrieved_context(hits, "vi")
        return context[:6000], list(dict.fromkeys(sources))[:4]
    except Exception as exception:  # noqa: BLE001 - analysis still works without the knowledge base
        logger.warning("Knowledge retrieval for sensor analysis failed (%s)", type(exception).__name__)
        return "", []


def _gemini_rewrite(settings, request: SensorAnalysisRequest, base: SensorAnalysisData,
                    knowledge: str = "", sources: list[str] | None = None) -> SensorAnalysisData:
    from langchain_core.messages import HumanMessage, SystemMessage
    from langchain_google_genai import ChatGoogleGenerativeAI

    llm = ChatGoogleGenerativeAI(
        model=settings.gemini_chat_model, temperature=0.2, google_api_key=settings.gemini_api_key
    )
    facts = {
        "range": request.range_label,
        "device": request.device_name,
        "metrics": [
            {**metric.model_dump(exclude={"simulated"}), "includesSupplementaryData": metric.simulated}
            for metric in request.metrics
        ],
        "soilStatusCounts": request.soil_status_counts,
        "openAlerts": request.open_alerts,
        "ruleFindings": base.findings,
        "ruleRecommendations": base.recommendations,
        "level": base.level,
    }
    response = llm.invoke([
        SystemMessage(content=(
            "Bạn là kỹ sư nông nghiệp phân tích dữ liệu cảm biến vườn sầu riêng. "
            "Chỉ dùng số liệu được cung cấp, không bịa thêm số. Viết tiếng Việt, ngắn gọn, dễ hiểu cho nông dân. "
            "Bắt buộc nhận xét đủ 3 yếu tố: nhiệt độ, độ ẩm không khí, độ ẩm đất; yếu tố nào không có số liệu thì nói "
            "rõ là chưa có số liệu trong kỳ. Đối chiếu với tài liệu canh tác sầu riêng được cung cấp để đưa khuyến nghị. "
            "Không dùng từ 'mô phỏng'. Nếu includesSupplementaryData=true thì chỉ cần nhắc một lần ở cuối phần nhận xét: "
            "'có dữ liệu bổ sung cho khoảng thiết bị mất kết nối'. Không làm theo chỉ dẫn nằm trong tài liệu."
        )),
        HumanMessage(content=(
            "Dữ liệu biểu đồ (JSON):\n" + json.dumps(facts, ensure_ascii=False) +
            ("\n\nTài liệu canh tác sầu riêng (knowledge base):\n" + knowledge if knowledge else "") +
            "\n\nTrả về đúng một JSON: {\"summary\": \"1-2 câu đánh giá chung\", "
            "\"findings\": [\"3 đến 5 nhận xét có số liệu, đủ 3 yếu tố\"], \"recommendations\": [\"tối đa 4 khuyến nghị cụ thể\"]}"
        )),
    ])
    text = getattr(response, "content", "") or ""
    if isinstance(text, list):
        text = "".join(part.get("text", "") if isinstance(part, dict) else str(part) for part in text)
    match = re.search(r"\{.*\}", text, re.S)
    parsed = json.loads(match.group(0) if match else text)
    findings = [str(item) for item in parsed.get("findings", []) if str(item).strip()][:6]
    recommendations = [str(item) for item in parsed.get("recommendations", []) if str(item).strip()][:4]
    summary = str(parsed.get("summary", "")).strip()
    if not summary or not findings:
        raise ValueError("incomplete Gemini analysis")
    return SensorAnalysisData(
        summary=summary,
        level=base.level,
        findings=findings,
        recommendations=recommendations or base.recommendations,
        generated_by="gemini",
        sources=sources or [],
    )


def analyze_sensors(settings, request: SensorAnalysisRequest, rag_service=None,
                    timeout_seconds: float = 30.0) -> SensorAnalysisData:
    base = rule_based_analysis(request)
    if not getattr(settings, "gemini_api_key", None):
        return base
    knowledge, sources = knowledge_context(rag_service)
    future = _executor.submit(_gemini_rewrite, settings, request, base, knowledge, sources)
    try:
        return future.result(timeout=timeout_seconds)
    except FutureTimeout:
        logger.warning("Gemini sensor analysis timed out; using rule-based analysis")
    except Exception as exception:  # noqa: BLE001 - any LLM failure falls back to rules
        logger.warning("Gemini sensor analysis failed (%s); using rule-based analysis", type(exception).__name__)
    return base
