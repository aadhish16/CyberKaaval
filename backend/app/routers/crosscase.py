"""Cross-case matches, limited to cases the signed-in officer may open."""
from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..audit import audit
from ..db import get_db
from ..models import Case, User
from ..security import can_view_case, get_case_for, require_role
from ..services.crosscase import NOTICE, find_matches

router = APIRouter(prefix="/api", tags=["cross-case"])
staff = require_role("investigator", "reviewer")


def _visible(db: Session, user: User) -> list[Case]:
    return [c for c in db.scalars(select(Case).order_by(Case.id)) if can_view_case(user, c)]


@router.get("/cross-case")
def all_matches(user: User = Depends(staff), db: Session = Depends(get_db)):
    cases = _visible(db, user)
    matches = find_matches(db, cases)
    audit(db, user.id, "view_cross_case", None, f"{len(cases)} cases")
    db.commit()
    return {"cases_checked": len(cases), "matches": matches, "notice": NOTICE}


@router.get("/cases/{ref}/cross-case")
def case_matches(ref: str, user: User = Depends(staff), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    cases = _visible(db, user)
    matches = find_matches(db, cases, focus=case)
    audit(db, user.id, "view_cross_case", case.id, f"{len(cases)} cases")
    db.commit()
    return {"cases_checked": len(cases), "matches": matches, "notice": NOTICE}
