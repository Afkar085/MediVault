import json
import logging
import random
import re
import time
from datetime import date, timedelta
from groq import Groq
from app.config import settings
from app.services.model_finder import ask_text_model

logger = logging.getLogger(__name__)

client = Groq(api_key=settings.GROQ_API_KEY, timeout=90.0, max_retries=1)

# Reading the document and understanding it are two separate model calls. The
# second one failing used to mark the whole record unreadable, so a
# prescription whose text had been read perfectly was shown as "couldn't be
# read". A rate limit or a gateway error is waited out first; if it still will
# not answer, the caller keeps the text and leaves the details blank.
MAX_ATTEMPTS = 3

# The same list the app offers when a bill is edited.
BILL_CATEGORIES = (
    "Consultation Fee", "Pharmacy", "Lab Test", "Hospital Admission", "Surgery", "Scan/Imaging", "Emergency",
    "Physiotherapy", "Dental", "Eye Care", "Vaccination", "Insurance", "Other",
)
BACKOFF_SECONDS = (1.5, 4.0)


def _is_retryable(error: Exception) -> bool:
    status = getattr(error, "status_code", None)
    if status == 429 or (isinstance(status, int) and status >= 500):
        return True
    message = str(error).lower()
    return any(w in message for w in ("timeout", "timed out", "connection", "temporarily"))


def _ask(prompt: str):
    """The model's reply, or None if it could not be obtained."""
    for attempt in range(1, MAX_ATTEMPTS + 1):
        started = time.monotonic()
        try:
            return ask_text_model(
                client,
                messages=[{"role": "user", "content": prompt}],
                temperature=0.1,
                # gpt-oss-120b is a reasoning model: reasoning tokens count
                # against the completion budget, so keep this generous enough
                # to leave room for the actual JSON after internal reasoning.
                max_tokens=3000,
                # Guarantee the content channel is a JSON object (supported by
                # both gpt-oss and qwen text models). The prompt asks for JSON.
                response_format={"type": "json_object"},
            )
        except Exception as e:
            took = time.monotonic() - started
            if attempt < MAX_ATTEMPTS and _is_retryable(e):
                delay = BACKOFF_SECONDS[min(attempt - 1, len(BACKOFF_SECONDS) - 1)]
                delay += random.uniform(0, 0.5)
                logger.info(
                    "Extraction call failed (%s, attempt %d/%d, %.2fs); retrying in %.1fs",
                    type(e).__name__, attempt, MAX_ATTEMPTS, took, delay,
                )
                time.sleep(delay)
                continue
            logger.warning(
                "Extraction call failed after %d attempt(s), %.2fs: %s",
                attempt, took, str(e)[:200],
            )
            return None
    return None


_NUMERIC_DATE = re.compile(r"(?<!\d)(\d{1,2})\s*[/.\-]\s*(\d{1,2})\s*[/.\-]\s*(\d{4}|\d{2})(?!\d)")


def day_first(value, text: str):
    """The date as an Indian document means it.

    06/12/2026 is 6 December. The model sometimes reads it the American way and
    files a report six months out. If the date it gave is only on the page
    month-first, the day and month are put back; anything else is left alone.
    """
    try:
        read = date.fromisoformat(str(value))
    except ValueError:
        return value
    written = {(int(a), int(b), int(y) + (2000 if len(y) == 2 else 0)) for a, b, y in _NUMERIC_DATE.findall(text or "")}
    if (read.day, read.month, read.year) in written or (read.month, read.day, read.year) not in written:
        return value
    try:
        meant = date(read.year, read.day, read.month)
    except ValueError:  # 12/25/2026 really is month-first
        return value
    return value if meant > date.today() + timedelta(days=1) else meant.isoformat()


def extract_medical_data(ocr_text: str) -> dict:
    prompt = f"""
You are a medical document parser. Extract structured information from this OCR text of a medical document.

OCR Text:
{ocr_text}

Return ONLY a JSON object with these fields (use null if not found):
{{
    "document_type": "Prescription or Lab Report or Medical Certificate or Discharge Summary or Other",
    "document_category": "prescription or lab_report or bill or discharge_summary or other",
    "doctor_name": "name of the doctor, or null",
    "hospital_name": "name of the hospital, clinic, lab, pharmacy or business that issued it",
    "document_date": "date in YYYY-MM-DD format or null",
    "specialty": "medical specialty",
    "diagnosis": "diagnosis or condition",
    "recommendations": "doctor recommendations or instructions",
    "bill_amount": null,
    "bill_number": "bill, invoice or receipt number exactly as printed, or null",
    "bill_category": "one of the bill types below, or null",
    "medicines": [
        {{
            "name": "medicine name",
            "dosage": "dosage amount",
            "frequency": "how often",
            "duration": "how long"
        }}
    ]
}}

Rules for document_category:
- If it's a bill, invoice or receipt with prices or a total to pay: "bill". This includes a pharmacy bill that lists medicines.
- If a doctor wrote or printed which medicines to take: "prescription"
- If it's a lab report, blood test, urine test, scan or pathology report: "lab_report"
- If it's a discharge summary from hospital: "discharge_summary"
- Otherwise: "other"

Rules for doctor_name:
- Only a person identified as a doctor (for example "Dr.", "MBBS", "MD", "Consultant", or a doctor's signature block).
- Never a shop, restaurant, pharmacy, hospital or lab name. If no doctor is named, use null.

Rules for medicines:
- List every medicine written on the document, including brand names and abbreviations (e.g. "Azee 500mg BD x 5 days" gives name "Azee 500mg", frequency "BD", duration "5 days").
- Copy dosage, frequency and duration only as written. If one is not written, use null. Never guess them.
- Each entry is an object with name, dosage, frequency and duration.

Rules for document_date:
- The date printed or written on the document, converted to YYYY-MM-DD. These are Indian documents: the day comes first, so 06/12/2026 is 6 December 2026, "2026-12-06". If no date is written, use null. Never use today's date.

Rules for bill_amount:
- If this is a bill/invoice/receipt, extract the total amount as a number (no currency symbol)
- If not a bill, set to null

Rules for bill_number and bill_category:
- Only for a bill. bill_number is what follows "Bill No", "Invoice No", "Receipt No" or similar. Never a phone, GST, licence or patient number.
- bill_category is one of: {", ".join(BILL_CATEGORIES)}.

Return only the JSON, no explanation.
"""

    response = _ask(prompt)
    if response is None:
        return {}

    raw = (response.choices[0].message.content or "").strip()
    if not raw:
        logger.warning("Extraction returned an empty response; keeping the document text only")
        return {}

    try:
        if "```" in raw:
            raw = raw.split("```")[1]
            if raw.startswith("json"):
                raw = raw[4:]
        data = json.loads(raw)
        if isinstance(data, dict) and data.get("document_date"):
            data["document_date"] = day_first(data["document_date"], ocr_text)
        return data
    except (json.JSONDecodeError, IndexError, AttributeError) as e:
        # The model returned something that isn't valid JSON. Its output is the
        # patient's medical details, so only its shape is logged, never the text.
        logger.error(
            "Failed to parse extraction JSON (%s); %d characters returned", e, len(raw)
        )
        return {}


def group_pages(texts: list):
    """Which pages belong to the same document: [[0, 1], [2]], or None if it
    could not be worked out.

    Someone photographs a prescription, a bill and a two-page report and adds
    all four at once. Read as one document they came out as one muddled record.
    """
    pages = "\n\n".join(f"=== PAGE {i + 1} ===\n{(t or '').strip()[:1500] or '(nothing readable)'}" for i, t in enumerate(texts))
    prompt = f"""
These {len(texts)} pages were photographed together. Work out which pages are parts of the same document.

{pages}

Return ONLY a JSON object: {{"documents": [[1, 2], [3]]}}

Rules:
- Every page number from 1 to {len(texts)} appears exactly once.
- A prescription, a bill, a lab report and a discharge summary are always separate documents, even from the same hospital on the same day.
- Two bills with different numbers or different totals are separate documents.
- Put pages together only when one continues the other ("Page 2 of 2", the same bill or report number, a table that carries on) or when they are photos of the same page.
- Two prescriptions with different dates or different doctors are separate documents.
- A page with nothing readable goes with the page before it.
"""
    response = _ask(prompt)
    if response is None:
        return None
    try:
        groups = [[int(p) - 1 for p in g] for g in json.loads(response.choices[0].message.content or "{}")["documents"] if g]
    except (json.JSONDecodeError, KeyError, TypeError, ValueError) as e:
        logger.error("Failed to parse page groups (%s)", type(e).__name__)
        return None
    if sorted(p for g in groups for p in g) != list(range(len(texts))):
        logger.error("Page groups did not cover every page once")
        return None
    return sorted(sorted(g) for g in groups)


def extract_lab_rows(ocr_text: str):
    """Every test line on a lab report, copied as printed.

    [] means there are none (a scan report, say); None means it could not be
    asked, so it is worth trying again later.

    Asked separately, and only for lab reports: a full blood panel is long, and
    putting it in the main request would slow down every prescription.
    """
    prompt = f"""
Copy the test results from this lab report. OCR text:

{ocr_text}

Return ONLY a JSON object:
{{"results": [{{"test": "Haemoglobin", "result": "13.4", "unit": "g/dL", "normal_range": "12.0 - 15.5"}}]}}

Rules:
- One entry per test that has a result on this page, in the order printed.
- Copy result, unit and normal_range exactly as printed. Do not convert, round or calculate anything.
- "result" is only the measured value or word (for example "13.4", "<0.5", "Negative").
- normal_range is the reference range printed for that test. If none is printed, use null. Never add one yourself.
- Leave out headings, patient details, comments and tests with no result.
- If there are no results, return {{"results": []}}.
"""
    response = _ask(prompt)
    if response is None:
        return None
    try:
        rows = json.loads(response.choices[0].message.content or "{}").get("results")
        return rows if isinstance(rows, list) else None
    except (json.JSONDecodeError, AttributeError, TypeError) as e:
        logger.error("Failed to parse lab results (%s)", type(e).__name__)
        return None
