"""Pydantic response contracts for every Gemini call (also sent as response_schema)."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

# ---------- extraction ----------


class ExcerptOut(BaseModel):
    location_type: Literal["message", "page", "image", "line"]
    location_index: int = Field(ge=1)
    text: str = Field(description="Exact visible text in its original language")
    language: str | None = Field(default=None, description="ta, en, or ta-Latn for Tanglish")
    translation_en: str | None = None


class CandidateOut(BaseModel):
    field_type: Literal["payment_receipt", "payment_request", "offer", "payout_claim", "reported_loss", "other"]
    location_type: Literal["message", "page", "image", "line"]
    location_index: int = Field(ge=1)
    visible_text: str
    date: str | None = Field(default=None, description="YYYY-MM-DD only if visible")
    time: str | None = None
    amount: str | None = Field(default=None, description="Amount as printed, digits only e.g. 50000.00")
    currency: str | None = None
    reference: str | None = None
    direction: Literal["debit", "credit"] | None = None
    counterparty_alias: str | None = None
    uncertain_fields: list[str] = Field(default_factory=list)


class ExtractionOut(BaseModel):
    document_language: str | None = None
    excerpts: list[ExcerptOut]
    candidates: list[CandidateOut]


# ---------- investigator Q&A ----------


class CitationOut(BaseModel):
    evidence_id: str = Field(description="e.g. E03")
    location: str = Field(description="e.g. 'rows 4-5', 'message 8', 'page 1', 'image 1'")


class ClaimOut(BaseModel):
    text: str
    kind: Literal["reported", "record", "calculation", "association", "gap"]
    citations: list[CitationOut] = Field(default_factory=list)


class AnswerOut(BaseModel):
    language: str
    status: Literal["supported", "partial", "insufficient"]
    claims: list[ClaimOut]
    open_questions: list[str] = Field(default_factory=list)


# ---------- citizen intake ----------


class ProposedUpdates(BaseModel):
    category: Literal["investment_fraud", "job_scam", "impersonation", "payment_dispute", "harassment", "other"] | None = None
    incident_date: str | None = Field(default=None, description="YYYY-MM-DD, followed by a space and HH:MM (24-hour) only if the citizen gave a time")
    description: str | None = None
    amount: str | None = None
    currency: str | None = None
    platform: str | None = None


class HelpOut(BaseModel):
    reply: str
    language: str
    suggestions: list[str] = Field(default_factory=list)


class IntakeOut(BaseModel):
    reply: str
    language: str
    proposed_updates: ProposedUpdates
    missing_fields: list[str] = Field(default_factory=list)
    evidence_suggestions: list[str] = Field(default_factory=list)


# ---------- report narrative ----------


class NarrativeOut(BaseModel):
    summary_en: str
    summary_ta: str
