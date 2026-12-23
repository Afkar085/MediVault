"""Which visit a document came from.

One rule, kept here and nowhere else:

* a person's choice always wins, and reading a document never changes it;
* otherwise a document naming a doctor joins that doctor's visit if there is
  one within three days (a report or a bill often comes a day or two later),
  and starts a new visit if there is not;
* a document naming no doctor joins nothing by itself. The app asks.

A document always keeps its own date. Everything here is best-effort when
called from the reader: a visit that cannot be worked out must never stop a
document from being saved.
"""
import re
from datetime import date, datetime, timedelta, timezone
from typing import Optional

from app.database import supabase
from app.logger import logger

JOIN_WITHIN = timedelta(days=3)


def doctor_key(name) -> str:
    """The name as compared. The same rule as normalizeDrKey in the app."""
    text = str(name or "").lower()
    if text.strip() in ("", "null"):
        return ""
    text = re.sub(r"^dr\.?\s*", "", text.strip())
    text = re.sub(r"\s*\(.*?\)\s*", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def _day(value) -> date:
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return datetime.now(timezone.utc).date()


def find_or_create(profile_id: str, doctor_name: str, day, hospital: str = None) -> Optional[str]:
    """The id of the visit for this doctor around this day."""
    key = doctor_key(doctor_name)
    if not key:
        return None
    day = _day(day)
    nearby = (
        supabase.table("visits").select("id, visit_date")
        .eq("profile_id", profile_id).eq("doctor_key", key)
        .gte("visit_date", (day - JOIN_WITHIN).isoformat())
        .lte("visit_date", (day + JOIN_WITHIN).isoformat())
        .execute().data or []
    )
    if nearby:
        return min(nearby, key=lambda v: abs(_day(v["visit_date"]) - day))["id"]
    row = {"profile_id": profile_id, "doctor_name": doctor_name.strip()[:200], "doctor_key": key[:200],
           "visit_date": day.isoformat(), "hospital_name": hospital}
    try:
        return supabase.table("visits").insert(row).execute().data[0]["id"]
    except Exception:
        # Two documents of one visit being read at the same moment: the other
        # one made it first, and the unique index refused ours.
        made = (supabase.table("visits").select("id").eq("profile_id", profile_id).eq("doctor_key", key)
                .eq("visit_date", day.isoformat()).execute().data)
        if made:
            return made[0]["id"]
        raise


def for_read_document(record: dict) -> dict:
    """{"visit_id": ...} to store on a document that was just read, or {}."""
    from app.services.record_assembly import has_visit_column

    if not has_visit_column() or record.get("visit_id") or not doctor_key(record.get("doctor_name")):
        return {}
    try:
        hospital = None if record.get("document_category") == "bill" else record.get("hospital_name")
        visit_id = find_or_create(record["profile_id"], record["doctor_name"],
                                  record.get("document_date") or record.get("created_at"), hospital)
        return {"visit_id": visit_id} if visit_id else {}
    except Exception as e:
        logger.warning("Could not work out the visit for record %s: %s", record.get("id"), type(e).__name__)
        return {}


def owned(visit_id: str, profile_id: str) -> bool:
    return bool(supabase.table("visits").select("id").eq("id", visit_id).eq("profile_id", profile_id).execute().data)


def drop_if_empty(visit_id: Optional[str]) -> None:
    """A visit with no documents left is not a visit."""
    if not visit_id:
        return
    try:
        if not supabase.table("records").select("id").eq("visit_id", visit_id).limit(1).execute().data:
            supabase.table("visits").delete().eq("id", visit_id).execute()
    except Exception as e:
        logger.info("Could not tidy visit %s: %s", visit_id, type(e).__name__)


def after_edit(before: dict, after: dict) -> None:
    """Keep visits true after a person corrected a doctor's name or a date.

    * No visit yet, and now there is a doctor: file it.
    * The only document in its visit: the visit is corrected with it.
    * Others in the visit name the old doctor: this one was filed wrongly, so
      it goes to the right visit. Otherwise the visit's name is corrected.
    * A changed date with others in the visit moves nothing: a bill dated the
      day after is still from that visit.
    """
    from app.services.record_assembly import has_visit_column

    old_key, new_key = doctor_key(before.get("doctor_name")), doctor_key(after.get("doctor_name"))
    renamed = (before.get("doctor_name") or "") != (after.get("doctor_name") or "")
    redated = str(before.get("document_date") or "") != str(after.get("document_date") or "")
    if not (renamed or redated) or not has_visit_column():
        return
    visit_id = before.get("visit_id")
    if not visit_id:
        if new_key:
            _set(after["id"], for_read_document({**after, "visit_id": None}).get("visit_id"))
        return
    others = [r for r in supabase.table("records").select("id, doctor_name").eq("visit_id", visit_id).execute().data or []
              if r["id"] != after["id"]]
    if not others:
        change = {}
        if renamed and new_key:
            change.update(doctor_name=after["doctor_name"].strip()[:200], doctor_key=new_key[:200])
        if redated and after.get("document_date"):
            change["visit_date"] = _day(after["document_date"]).isoformat()
        if change:
            _correct(visit_id, change, after)
    elif renamed and new_key and new_key != old_key:
        if any(doctor_key(r.get("doctor_name")) == old_key for r in others if old_key):
            _set(after["id"], find_or_create(after["profile_id"], after["doctor_name"],
                                             after.get("document_date") or after.get("created_at"),
                                             after.get("hospital_name")))
        else:
            _correct(visit_id, {"doctor_name": after["doctor_name"].strip()[:200], "doctor_key": new_key[:200]}, after)


def _set(record_id: str, visit_id: Optional[str]) -> None:
    if visit_id:
        supabase.table("records").update({"visit_id": visit_id}).eq("id", record_id).execute()


def _correct(visit_id: str, change: dict, record: dict) -> None:
    try:
        supabase.table("visits").update(change).eq("id", visit_id).execute()
    except Exception:
        # The corrected visit already exists: this is the same visit filed
        # twice, so its documents join the one that is there.
        target = find_or_create(record["profile_id"], change.get("doctor_name") or record["doctor_name"],
                                change.get("visit_date") or record.get("document_date"))
        if target and target != visit_id:
            supabase.table("records").update({"visit_id": target}).eq("visit_id", visit_id).execute()
            drop_if_empty(visit_id)
