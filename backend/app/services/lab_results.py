"""The numbers on a lab report: reading them, and making them safe to compare.

The model copies each line off the page. Everything a graph depends on (what
the number is, what the printed normal range is) is then worked out here from
the text it copied, not by the model, so a comma or a "<" cannot quietly turn
into a different value. Anything unclear is kept as words and never graphed.
"""
import re
from typing import Optional

MAX_RESULTS = 80

_NUMBER = r"\d+(?:\.\d+)?"
_RANGE = re.compile(rf"({_NUMBER})\s*(?:-|–|—|to)\s*({_NUMBER})", re.I)
_BELOW = re.compile(rf"(?:<=?|≤|up\s*to|upto|less\s+than|below)\s*({_NUMBER})", re.I)
_ABOVE = re.compile(rf"(?:>=?|≥|more\s+than|greater\s+than|above)\s*({_NUMBER})", re.I)


def _plain(text) -> str:
    """Commas inside numbers removed: 4,000 and the Indian 1,50,000 alike."""
    return re.sub(r"(?<=\d),(?=\d)", "", str(text or "")).strip()


def number(text) -> Optional[float]:
    """The value, only when the result is one plain number.

    "13.4" and "13.4 H" are. "<0.5", "2-4", "1:80" and "Negative" are not:
    drawing any of those as a point would be inventing a measurement.
    """
    m = re.fullmatch(rf"({_NUMBER})\s*(?:[HL*]|high|low)?", _plain(text), re.I)
    return float(m.group(1)) if m else None


def limits(text) -> tuple:
    """(low, high) from a printed normal range. Either can be None.

    Only when the report prints ONE range. Many print several: men and women,
    or "desirable below 200, borderline 200 to 239". Picking one would mark a
    healthy result as high, or worse the other way, so those give no range and
    the graph is drawn without one.
    """
    text = _plain(text)
    found = [(float(m.group(1)), float(m.group(2))) for m in _RANGE.finditer(text)]
    rest = _RANGE.sub(" ", text)
    found += [(None, float(m.group(1))) for m in _BELOW.finditer(rest)]
    found += [(float(m.group(1)), None) for m in _ABOVE.finditer(rest)]
    if len(found) != 1:
        return None, None
    low, high = found[0]
    if low is not None and high is not None and low >= high:
        return None, None
    return low, high


def _short(value, size: int) -> Optional[str]:
    text = re.sub(r"\s+", " ", str(value)).strip() if value is not None else ""
    return text[:size] or None


def clean(rows) -> list:
    """The model's lines as stored results. Lines with no test or no result are
    dropped, and a line repeated exactly is kept once."""
    results, seen = [], set()
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        name, text = _short(row.get("test"), 120), _short(row.get("result"), 120)
        if not name or not text:
            continue
        key = (name.lower(), text.lower())
        if key in seen:
            continue
        seen.add(key)
        low, high = limits(row.get("normal_range"))
        results.append({"name": name, "value": number(text), "text": text,
                        "unit": _short(row.get("unit"), 40), "low": low, "high": high})
        if len(results) >= MAX_RESULTS:
            break
    return results


def add_missing(existing: list, new: list) -> list:
    """Results from a page added later: only tests the record does not have."""
    have = {r.get("name", "").lower() for r in existing or []}
    return list(existing or []) + [r for r in new if r["name"].lower() not in have]
