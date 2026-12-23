"""Fill in the related data a record needs before it goes back to the client.

Shared by the records and search endpoints so both return the same shape, including
particular, both must hand out freshly signed document URLs rather than
anything stored in the database.
"""
from concurrent.futures import ThreadPoolExecutor

from app.database import supabase
from app.logger import logger
from app.services.document_files import thumbnail_path
from app.services.storage import signed_urls, signed_urls_if_present

BASE_RECORD_COLUMNS = (
    "id, profile_id, document_type, status, file_path, doctor_name, "
    "hospital_name, document_date, specialty, diagnosis, recommendations, "
    "document_category, bill_amount, insurance_claimed, visit_group, "
    "created_at, updated_at"
)
BILL_DETAIL_COLUMNS = "bill_title, bill_category, bill_number"
# Migration 008. Like the bill columns, optional so the app behaves the same
# before and after the migration is applied.
FAILURE_REASON_COLUMN = "failure_reason"
# Migration 010: when a person saved the review card. Optional in the same way.
CHECKED_COLUMN = "checked_at"
# Migration 012: the values on a lab report. Optional in the same way.
LAB_COLUMN = "lab_results"
# Migration 013: the visit a document came from, with the visit itself.
VISIT_COLUMNS = "visit_id, visit:visits(id, doctor_name, visit_date, hospital_name)"

_FILE_COLUMNS = "id, record_id, file_path, page_number, created_at"

# None = not known yet. Only a definite "column does not exist" answer is
# remembered; a network error is not a reason to stop asking.
_bill_columns = None
_failure_reason_column = None
_checked_column = None
_lab_column = None
_visit_column = None


def has_bill_columns() -> bool:
    """Whether migration 005 (bill title, category and number) has been applied.

    The editor has always let people type these, but no migration ever created
    the columns, so the value was dropped and the list never returned it: a bill
    title vanished on the next refresh. Asked once, so the app works the same
    before and after the migration is run.
    """
    global _bill_columns
    if _bill_columns is not None:
        return _bill_columns
    try:
        supabase.table("records").select(BILL_DETAIL_COLUMNS).limit(1).execute()
        _bill_columns = True
    except Exception as e:
        message = str(e).lower()
        if "does not exist" in message or "42703" in message or "column" in message:
            _bill_columns = False
            logger.info("Bill detail columns missing; apply migration 005 to store them")
        else:
            return False
    return _bill_columns


def has_failure_reason_column() -> bool:
    """Whether migration 008 (why a document could not be read) has been applied."""
    global _failure_reason_column
    if _failure_reason_column is not None:
        return _failure_reason_column
    try:
        supabase.table("records").select(FAILURE_REASON_COLUMN).limit(1).execute()
        _failure_reason_column = True
    except Exception as e:
        message = str(e).lower()
        if "does not exist" in message or "42703" in message or "column" in message:
            _failure_reason_column = False
            logger.info("No failure_reason column; apply migration 008 to explain read failures")
        else:
            return False
    return _failure_reason_column


def has_checked_column() -> bool:
    """Whether migration 010 (when a record was checked) has been applied."""
    global _checked_column
    if _checked_column is not None:
        return _checked_column
    try:
        supabase.table("records").select(CHECKED_COLUMN).limit(1).execute()
        _checked_column = True
    except Exception as e:
        message = str(e).lower()
        if "does not exist" in message or "42703" in message or "column" in message:
            _checked_column = False
            logger.info("No checked_at column; apply migration 010 to track checked records")
        else:
            return False
    return _checked_column


def has_lab_column() -> bool:
    """Whether migration 012 (lab report values) has been applied."""
    global _lab_column
    if _lab_column is not None:
        return _lab_column
    try:
        supabase.table("records").select(LAB_COLUMN).limit(1).execute()
        _lab_column = True
    except Exception as e:
        message = str(e).lower()
        if "does not exist" in message or "42703" in message or "column" in message:
            _lab_column = False
            logger.info("No lab_results column; apply migration 012 to store lab report values")
        else:
            return False
    return _lab_column


def has_visit_column() -> bool:
    """Whether migration 013 (visits) has been applied."""
    global _visit_column
    if _visit_column is not None:
        return _visit_column
    try:
        supabase.table("records").select(VISIT_COLUMNS).limit(1).execute()
        _visit_column = True
    except Exception as e:
        message = str(e).lower()
        if any(w in message for w in ("does not exist", "42703", "column", "relationship", "pgrst200")):
            _visit_column = False
            logger.info("No visits table; apply migration 013 to keep visits")
        else:
            return False
    return _visit_column


def record_columns() -> str:
    columns = BASE_RECORD_COLUMNS
    if has_bill_columns():
        columns += ", " + BILL_DETAIL_COLUMNS
    if has_failure_reason_column():
        columns += ", " + FAILURE_REASON_COLUMN
    if has_checked_column():
        columns += ", " + CHECKED_COLUMN
    if has_lab_column():
        columns += ", " + LAB_COLUMN
    if has_visit_column():
        columns += ", " + VISIT_COLUMNS
    return columns


def attach_related(records: list) -> list:
    """Attach medicines and pages, fetching both at the same time.

    Each is a separate HTTPS round-trip to Supabase, and they do not depend on
    each other, so waiting for the first before starting the second added a
    whole round-trip to every records list and every search. Both still run on
    the same records; the result is identical, it just arrives sooner.
    """
    if not records:
        return records
    with ThreadPoolExecutor(max_workers=2) as pool:
        medicines = pool.submit(attach_medicines, records)
        files = pool.submit(attach_files, records)
        # Both write into the same record dicts, under different keys. Results
        # are read so that a failure in either is raised here, as it would be
        # if they had run one after the other.
        medicines.result()
        files.result()
    return records


def attach_medicines(records: list) -> list:
    if not records:
        return records
    record_ids = [r["id"] for r in records]
    result = supabase.table("medicines").select("*").in_("record_id", record_ids).execute()
    by_record: dict = {}
    for medicine in result.data:
        by_record.setdefault(medicine["record_id"], []).append(medicine)
    for record in records:
        record["medicines"] = by_record.get(record["id"], [])
    return records


def _file_rows(record_ids: list) -> list:
    return (
        supabase.table("record_files")
        .select(_FILE_COLUMNS)
        .in_("record_id", record_ids)
        .order("page_number")
        .execute()
        .data or []
    )


def attach_files(records: list) -> list:
    """Attach each record's pages with short-lived signed URLs."""
    if not records:
        return records
    return _attach_file_rows(records, _file_rows([r["id"] for r in records]))


def _attach_file_rows(records: list, file_rows: list) -> list:
    """Sign the pages already fetched and put them on their records.

    Every path is signed in a single batch request; signing them one at a time
    cost one HTTPS round-trip per page and dominated list latency.
    """
    paths = [f["file_path"] for f in file_rows if f.get("file_path")]
    paths += [r["file_path"] for r in records if r.get("file_path")]

    # Lists show each page at about forty pixels across; they used the stored
    # original, which on a phone meant downloading megabytes to draw a
    # thumbnail. The small copies are signed in a SEPARATE batch: many of them
    # do not exist yet, Supabase rejects a batch containing a missing path,
    # and putting them in with the originals made one bad batch fall back to
    # signing every object one at a time, which took a 2 second record list
    # to 27 seconds. A page with no small copy falls back to the original.
    # The two batches do not depend on each other, so they go out together.
    if paths:
        with ThreadPoolExecutor(max_workers=2) as pool:
            originals = pool.submit(signed_urls, paths)
            thumbnails = pool.submit(signed_urls_if_present, [thumbnail_path(p) for p in paths])
            url_by_path, thumb_urls = originals.result(), thumbnails.result()
    else:
        url_by_path, thumb_urls = {}, {}

    def thumb_for(path):
        if not path:
            return None
        return thumb_urls.get(thumbnail_path(path)) or url_by_path.get(path)

    # Anything stored before thumbnails existed has none, which is every
    # document people already had. A few are queued to be made in the
    # background on each list, so an existing account catches up on its own
    # instead of someone having to run a migration by hand. Best-effort and
    # non-blocking: the list is already being returned from the originals.
    missing = [p for p in paths if p and not thumb_urls.get(thumbnail_path(p))]
    if missing:
        try:
            from app.services.thumbnail_backfill import queue_missing
            queue_missing(missing)
        except Exception as e:  # never let catching up break a read
            logger.info("Could not queue thumbnail backfill: %s", type(e).__name__)

    by_record: dict = {}
    for file_row in file_rows:
        file_row["file_url"] = url_by_path.get(file_row.get("file_path"))
        file_row["thumb_url"] = thumb_for(file_row.get("file_path"))
        by_record.setdefault(file_row["record_id"], []).append(file_row)
    for record in records:
        record["files"] = by_record.get(record["id"], [])
        record["file_url"] = url_by_path.get(record.get("file_path"))
        record["thumb_url"] = thumb_for(record.get("file_path"))
    return records


# ── everything in one query ─────────────────────────────────────────────────

def fetch_owned_records(profile_id: str, user_id: str, columns: str,
                        record_id: str = None, category: str = None):
    """A member's records with their medicines and pages, in ONE database call.

    This used to be four calls one after another: does this member belong to
    you, the records, their medicines, their pages. The server and the database
    are on different continents, so each cost about 200 ms before any work was
    done. The database can join them itself.

    Ownership is part of the query (profiles!inner with the caller's id), so a
    record that is not yours is simply not returned. An empty list therefore
    means "no records" OR "not your member": the caller tells them apart.

    Returns records with "medicines" and raw "_files" still to be signed by
    finish_records, or None if the joined query could not be run, in which case
    the caller uses the separate queries.
    """
    try:
        query = (
            supabase.table("records")
            .select(f"{columns}, profiles!inner(user_id), medicines(*), record_files({_FILE_COLUMNS})")
            .eq("profile_id", profile_id)
            .eq("profiles.user_id", user_id)
        )
        if record_id:
            query = query.eq("id", record_id)
        if category:
            query = query.eq("document_category", category)
        rows = query.order("created_at", desc=True).execute().data or []
    except Exception as e:
        logger.warning("Joined records query unavailable, using separate ones: %s", str(e)[:200])
        return None
    for row in rows:
        row.pop("profiles", None)
        row["medicines"] = row.get("medicines") or []
        row["_files"] = sorted(row.pop("record_files", None) or [], key=lambda f: f.get("page_number") or 0)
    return rows


def finish_records(records: list) -> list:
    """Sign the pages of records that came from fetch_owned_records."""
    file_rows = [f for r in records for f in r.pop("_files", [])]
    return _attach_file_rows(records, file_rows) if records else records
