"""Which visit a document came from.

The rules, kept here and nowhere else:

* a person's choice always wins, and reading a document never changes it;
* a document naming a doctor joins that doctor's visit if there is one within
  three days, and starts a new visit if there is not;
* a bill or a lab report comes after a visit, so one naming a doctor joins the
  latest visit before it even when that was longer ago (a bill any time, a
  report within 45 days);
* a bill or report naming no doctor joins the visit whose prescription has the
  same medicines, or the one visit it was uploaded together with;
* anything else joins nothing by itself. The app asks.

A document always keeps its own date. Everything here is best-effort when
called from the reader: a visit that cannot be worked out must never stop a
document from being saved.
"""
import re
from datetime import date, datetime, timedelta, timezone
from difflib import SequenceMatcher
from typing import Optional

from app.database import supabase
from app.logger import logger

JOIN_WITHIN = timedelta(days=3)
REPORT_FOLLOWS_WITHIN = timedelta(days=45)
# How far back a pharmacy bill is matched to a prescription by its medicines.
MEDICINES_WITHIN = timedelta(days=120)
_FOLLOW_UPS = {"bill", "lab_report"}

_SHOP = re.compile(
    r"\b(medicals?|pharmac(y|ies|euticals?)|chemists?|druggists?|drug ?(store|house)|stores?|hospitals?|clinics?|"
    r"diagnostics?|labs?|laborator(y|ies)|pathology|enterprises|traders|opticals?|health ?care|nursing home|centre|center)\b", re.I)
_FORM_WORDS = {"tab", "tabs", "tablet", "tablets", "cap", "caps", "capsule", "capsules", "syp", "syrup", "inj",
               "injection", "oint", "ointment", "drops", "cream", "gel", "susp", "t", "c", "s"}


def doctor_key(name) -> str:
    """The name as compared. The same rule as normalizeDrKey in the app."""
    text = str(name or "").lower()
    if text.strip() in ("", "null"):
        return ""
    text = re.sub(r"^dr\.?\s*", "", text.strip())
    text = re.sub(r"\s*\(.*?\)\s*", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def is_business(name) -> bool:
    """Whether a "doctor" is really a shop, a lab or a hospital ("Radha medical")."""
    text = str(name or "").strip()
    return bool(_SHOP.search(text)) and not re.match(r"dr\b", text, re.I)


def same_name(name) -> str:
    """The name with everything a scan gets wrong taken out: spaces, dots and
    doubled letters. "ANUSHA S SHETTY" and "Anusha S Hetty" come out the same;
    "Ramesh" and "Rakesh" do not. The same rule as looseDrKey in the app."""
    letters = re.sub(r"[\W\d_]+", "", doctor_key(name))
    return re.sub(r"(.)\1+", r"\1", letters) or doctor_key(name)


def brand(name) -> str:
    """The word that identifies a medicine: "TAB. AZEE 500MG" gives "azee"."""
    for word in re.sub(r"[^a-z0-9]+", " ", str(name or "").lower()).split():
        if word not in _FORM_WORDS and not word[0].isdigit():
            return word
    return ""


def _day(value) -> date:
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return datetime.now(timezone.utc).date()


def find_or_create(profile_id: str, doctor_name: str, day, hospital: str = None, category: str = None) -> Optional[str]:
    """The id of the visit for this doctor that a document of this day is from."""
    key = doctor_key(doctor_name)
    if not key or is_business(doctor_name):
        return None
    day = _day(day)
    theirs = [
        (_day(v["visit_date"]), v["id"])
        for v in supabase.table("visits").select("id, doctor_name, visit_date")
        .eq("profile_id", profile_id).execute().data or []
        if same_name(v["doctor_name"]) == same_name(doctor_name)
    ]
    nearby = [v for v in theirs if abs(v[0] - day) <= JOIN_WITHIN]
    if nearby:
        return min(nearby, key=lambda v: abs(v[0] - day))[1]
    if category in _FOLLOW_UPS:
        before = [v for v in theirs if v[0] <= day]
        if before:
            latest = max(before)
            if category == "bill" or day - latest[0] <= REPORT_FOLLOWS_WITHIN:
                return latest[1]
        elif theirs and category == "bill":
            return min(theirs)[1]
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


def by_medicines(record: dict, names: list) -> Optional[str]:
    """The visit whose prescription this pharmacy bill was for, from the medicines on it.

    Needs at least half of what is on the bill to have been prescribed. Of two
    visits that fit equally well, the later one.
    """
    wanted = {brand(n) for n in names} - {""}
    if not wanted:
        return None
    day = _day(record.get("document_date") or record.get("created_at"))
    prescriptions = {
        r["id"]: r for r in supabase.table("records").select("id, visit_id, document_date, document_category")
        .eq("profile_id", record["profile_id"]).in_("document_category", ["prescription", "discharge_summary"])
        .execute().data or []
        if r.get("visit_id") and r.get("document_date")
        and day - MEDICINES_WITHIN <= _day(r["document_date"]) <= day + JOIN_WITHIN
    }
    if not prescriptions:
        return None
    prescribed = {}
    for m in supabase.table("medicines").select("record_id, name").in_("record_id", list(prescriptions)).execute().data or []:
        prescribed.setdefault(m["record_id"], set()).add(brand(m["name"]))

    def shared(have: set) -> int:
        return sum(1 for w in wanted if any(w == h or SequenceMatcher(None, w, h).ratio() >= 0.86 for h in have if h))

    fits = [(shared(have), prescriptions[rid]["document_date"], prescriptions[rid]["visit_id"])
            for rid, have in prescribed.items()]
    best = max(fits, default=(0, "", None))
    return best[2] if best[0] and best[0] * 2 >= len(wanted) else None


def _uploaded_with(record: dict, together: list) -> Optional[str]:
    """The visit of the other documents in the same upload, if there is just one
    and the dates allow it."""
    ids = {v for v in together or [] if v}
    if len(ids) != 1:
        return None
    visit_id = ids.pop()
    rows = supabase.table("visits").select("visit_date").eq("id", visit_id).execute().data
    if not rows:
        return None
    if record.get("document_date"):
        gap = _day(record["document_date"]) - _day(rows[0]["visit_date"])
        if not -JOIN_WITHIN <= gap <= REPORT_FOLLOWS_WITHIN:
            return None
    return visit_id


def for_read_document(record: dict, medicines: list = (), together: list = ()) -> dict:
    """{"visit_id": ...} to store on a document that was just read, or {}.

    `medicines` are the names read off it; `together` the visits of the other
    documents that were uploaded with it.
    """
    from app.services.record_assembly import has_visit_column

    if not has_visit_column() or record.get("visit_id"):
        return {}
    category = record.get("document_category")
    try:
        if doctor_key(record.get("doctor_name")) and not is_business(record["doctor_name"]):
            visit_id = find_or_create(record["profile_id"], record["doctor_name"],
                                      record.get("document_date") or record.get("created_at"),
                                      None if category in _FOLLOW_UPS else record.get("hospital_name"), category)
        else:
            visit_id = (by_medicines(record, medicines) if category == "bill" else None) or _uploaded_with(record, together)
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
                                             after.get("hospital_name"), after.get("document_category")))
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
        name = change.get("doctor_name") or record["doctor_name"]
        day = _day(change.get("visit_date") or record.get("document_date")).isoformat()
        same = (supabase.table("visits").select("id").eq("profile_id", record["profile_id"])
                .eq("doctor_key", doctor_key(name)[:200]).eq("visit_date", day).execute().data or [])
        target = next((v["id"] for v in same if v["id"] != visit_id), None)
        if target:
            supabase.table("records").update({"visit_id": target}).eq("visit_id", visit_id).execute()
            drop_if_empty(visit_id)


def rename_doctor(profile_id: str, names: list, to: str) -> int:
    """Give one doctor one name everywhere. Also how two spellings become one.

    Returns how many documents changed. Every change is in their edit history.
    """
    from app.services.record_assembly import has_visit_column

    keys = {doctor_key(n) for n in names} - {""}
    to = to.strip()[:200]
    changed = [r for r in supabase.table("records").select("id, doctor_name").eq("profile_id", profile_id).execute().data or []
               if doctor_key(r.get("doctor_name")) in keys and r["doctor_name"] != to]
    if changed:
        supabase.table("record_edits").insert([
            {"record_id": r["id"], "field_name": "doctor_name", "old_value": r["doctor_name"], "new_value": to} for r in changed
        ]).execute()
        supabase.table("records").update({"doctor_name": to}).eq("profile_id", profile_id).in_("id", [r["id"] for r in changed]).execute()
    if has_visit_column():
        for v in supabase.table("visits").select("id, doctor_name, visit_date").eq("profile_id", profile_id).execute().data or []:
            if doctor_key(v["doctor_name"]) in keys and v["doctor_name"] != to:
                _correct(v["id"], {"doctor_name": to, "doctor_key": doctor_key(to)[:200]},
                         {"profile_id": profile_id, "doctor_name": to, "document_date": v["visit_date"]})
    return len(changed)
