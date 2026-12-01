from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel


class _Camel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class MetricSummary(_Camel):
    key: str = Field(max_length=40)
    label: str | None = Field(default=None, max_length=80)
    unit: str = Field(default="", max_length=10)
    avg: float | None = None
    min: float | None = None
    max: float | None = None
    first: float | None = None
    last: float | None = None
    count: int = Field(default=0, ge=0)
    simulated: bool = False


class SensorAnalysisRequest(_Camel):
    range_label: str = Field(default="Kỳ đang xem", max_length=80)
    device_name: str | None = Field(default=None, max_length=150)
    metrics: list[MetricSummary] = Field(min_length=1, max_length=8)
    soil_status_counts: dict[str, int] | None = None
    open_alerts: int | None = Field(default=None, ge=0)
    sample_count: int = Field(default=0, ge=0)
    synthetic_count: int = Field(default=0, ge=0)


class SensorAnalysisData(_Camel):
    summary: str
    level: Literal["good", "watch", "warn"]
    findings: list[str]
    recommendations: list[str]
    generated_by: Literal["gemini", "rules"]
    sources: list[str] = []


class SensorAnalysisResponse(_Camel):
    status: str
    data: SensorAnalysisData
