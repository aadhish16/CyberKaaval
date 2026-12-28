"""Durable, database-backed job queue with a single worker thread.

Jobs survive restarts: on startup any job left 'running' is put back to 'queued'.
Work is idempotent: analysis clears its own previous output; dedupe_key prevents duplicate jobs.
"""
from __future__ import annotations

import logging
import threading

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .. import db as dbmod
from ..models import Case, Evidence, Job, ReportVersion
from .gemini import GeminiError

log = logging.getLogger("cyberkaaval.jobs")
MAX_ATTEMPTS = 3


def enqueue(db: Session, case_id: int, kind: str, target_id: int | None, dedupe_key: str | None = None) -> Job:
    if dedupe_key:
        existing = db.scalar(select(Job).where(Job.dedupe_key == dedupe_key, Job.status.in_(("queued", "running"))))
        if existing:
            return existing
    job = Job(case_id=case_id, kind=kind, target_id=target_id, dedupe_key=dedupe_key, status="queued", message="Waiting for worker")
    db.add(job)
    db.flush()
    return job


def recover_interrupted(db: Session) -> int:
    res = db.execute(update(Job).where(Job.status == "running").values(status="queued", message="Resumed after restart"))
    db.execute(update(Evidence).where(Evidence.state == "processing").values(state="queued"))
    db.commit()
    return res.rowcount or 0


def _run_analysis(db: Session, job: Job) -> None:
    from .extraction import NeedsReview, analyze
    from .reconcile import reconcile

    ev = db.get(Evidence, job.target_id)
    case = db.get(Case, job.case_id)
    if not ev or not case:
        job.status, job.error = "failed", "Evidence no longer exists."
        return
    ev.state, ev.error = "processing", None
    job.progress, job.message = 30, f"Reading {ev.code}"
    db.commit()
    try:
        msg = analyze(db, ev)
        ev.state = "done"
        job.status, job.progress, job.message = "done", 100, msg
    except NeedsReview as nr:
        ev.state, ev.error = "needs_review", str(nr)
        job.status, job.progress, job.message = "done", 100, str(nr)
    except GeminiError as ge:
        db.rollback()
        ev = db.get(Evidence, job.target_id)
        job = db.get(Job, job.id)
        retriable = ge.kind in ("timeout", "rate_limited", "unavailable") and job.attempts < MAX_ATTEMPTS
        ev.state = "queued" if retriable else "failed"
        ev.error = ge.message
        job.status = "queued" if retriable else "failed"
        job.error, job.message = ge.message, ("Will retry: " if retriable else "Failed: ") + ge.message
        db.commit()
        return
    reconcile(db, case)
    db.commit()


def _run_report(db: Session, job: Job) -> None:
    from .reports import render_pdf

    rv = db.get(ReportVersion, job.target_id)
    if not rv:
        job.status, job.error = "failed", "Report version missing."
        return
    job.progress, job.message = 40, "Rendering PDF"
    db.commit()
    try:
        render_pdf(db, rv)
        rv.pdf_status = "ready"
        job.status, job.progress, job.message = "done", 100, "PDF ready"
    except Exception as exc:  # renderer unavailable etc.
        log.exception("report render failed")
        rv.pdf_status = "failed"
        job.status, job.error, job.message = "failed", f"{type(exc).__name__}: {exc}"[:400], "PDF rendering failed"
    db.commit()


def run_one(db: Session) -> bool:
    job = db.scalar(select(Job).where(Job.status == "queued").order_by(Job.id).limit(1))
    if not job:
        return False
    job.status, job.attempts = "running", job.attempts + 1
    db.commit()
    try:
        if job.kind == "analyze_evidence":
            _run_analysis(db, job)
        elif job.kind == "render_report":
            _run_report(db, job)
        else:
            job.status, job.error = "failed", f"Unknown job kind {job.kind}"
        db.commit()
    except Exception as exc:  # never kill the worker
        log.exception("job %s crashed", job.id)
        db.rollback()
        j = db.get(Job, job.id)
        if j:
            j.status, j.error, j.message = "failed", f"{type(exc).__name__}: {exc}"[:400], "Unexpected error"
            if j.kind == "analyze_evidence" and (ev := db.get(Evidence, j.target_id)):
                ev.state, ev.error = "failed", j.error
            db.commit()
    return True


def run_pending(max_jobs: int = 100) -> int:
    """Synchronously drain the queue (used by tests and the seed script)."""
    n = 0
    with dbmod.SessionLocal() as db:
        while n < max_jobs and run_one(db):
            n += 1
    return n


class Worker:
    def __init__(self) -> None:
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        with dbmod.SessionLocal() as db:
            recover_interrupted(db)
        self._thread = threading.Thread(target=self._loop, name="ck-worker", daemon=True)
        self._thread.start()

    def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                with dbmod.SessionLocal() as db:
                    worked = run_one(db)
            except Exception:  # pragma: no cover
                log.exception("worker loop error")
                worked = False
            if not worked:
                self._stop.wait(0.5)

    def stop(self) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=5)


worker = Worker()
