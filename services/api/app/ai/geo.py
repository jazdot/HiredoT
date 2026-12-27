"""Phase 16 Normalized Geography Alias Engine & Staffing-Agency Detector."""
from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
import re

# Map (country, region_code) -> canonical cities and all aliases/state abbreviations
_CITY_ALIASES: list[tuple[str, str, str, tuple[str, ...]]] = [
    ("india", "ka", "bengaluru", ("bengaluru", "bangalore", "india-bengaluru", "blr", "ka, india", "karnataka", "electronic city", "whitefield", "mysuru", "mysore")),
    ("india", "ts", "hyderabad", ("hyderabad", "telangana", "ts, india", "secunderabad", "hyd")),
    ("india", "mh", "pune", ("pune", "hinjewadi", "pimpri")),
    ("india", "mh", "mumbai", ("mumbai", "navi mumbai", "thane", "maharashtra", "mh, india", "bombay")),
    ("india", "tn", "chennai", ("chennai", "tamil nadu", "tn, india", "coimbatore", "madras")),
    ("india", "ncr", "delhi_ncr", ("delhi", "new delhi", "noida", "gurgaon", "gurugram", "faridabad", "ghaziabad", "ncr", "dl, india", "hr, india", "up, india", "haryana")),
    ("india", "kl", "kochi", ("kochi", "cochin", "trivandrum", "thiruvananthapuram", "kerala", "kl, india")),
    ("india", "gj", "ahmedabad", ("ahmedabad", "gujarat", "gandhinagar", "gj, india")),
    ("india", "wb", "kolkata", ("kolkata", "west bengal", "wb, india")),
    ("uae", "du", "dubai", ("dubai", "uae-dubai")),
    ("uae", "ad", "abu_dhabi", ("abu dhabi", "sharjah", "uae", "united arab emirates")),
    ("saudi", "ry", "riyadh", ("riyadh", "jeddah", "saudi arabia", "saudi", "ksa")),
    ("qatar", "dh", "doha", ("doha", "qatar")),
    ("uk", "ldn", "london", ("london", "manchester", "edinburgh", "cambridge, uk", "bristol", "oxford", "united kingdom", "great britain")),
    ("germany", "de", "munich", ("munich", "muenchen", "münchen", "stuttgart", "berlin", "hamburg", "frankfurt", "karlsruhe", "wolfsburg", "ingolstadt", "germany")),
    ("sweden", "se", "gothenburg", ("gothenburg", "stockholm", "sweden")),
    ("netherlands", "nl", "amsterdam", ("amsterdam", "eindhoven", "netherlands")),
    ("france", "fr", "paris", ("paris", "lyon", "toulouse", "france")),
    ("ireland", "ie", "dublin", ("dublin", "ireland")),
    ("switzerland", "ch", "zurich", ("zurich", "geneva", "switzerland")),
    ("singapore", "sg", "singapore", ("singapore",)),
    ("canada", "ca", "toronto", ("toronto", "vancouver", "montreal", "waterloo", "ottawa", "canada")),
    ("usa", "ca", "sf_bay", ("san francisco", "sf", "bay area", "palo alto", "mountain view", "sunnyvale", "san jose", "santa clara", "cupertino", "menlo park", "california")),
    ("usa", "ny", "nyc", ("new york", "nyc", "manhattan", "brooklyn")),
    ("usa", "wa", "seattle", ("seattle", "bellevue", "redmond", "washington")),
    ("usa", "tx", "austin", ("austin", "dallas", "houston", "texas")),
    ("usa", "ma", "boston", ("boston", "cambridge, ma", "massachusetts")),
    ("usa", "mi", "detroit", ("detroit", "dearborn", "ann arbor", "michigan")),
    ("usa", "nj", "new_jersey", ("new jersey", "newark", "jersey city")),
    ("usa", "il", "chicago", ("chicago", "illinois")),
    ("usa", "co", "denver", ("denver", "boulder", "colorado")),
    ("usa", "nv", "las_vegas", ("las vegas", "reno", "nevada")),
    ("usa", "az", "phoenix", ("phoenix", "scottsdale", "arizona")),
    ("usa", "ga", "atlanta", ("atlanta", "georgia")),
    ("usa", "nc", "raleigh", ("raleigh", "charlotte", "durham", "north carolina")),
    ("usa", "fl", "miami", ("miami", "tampa", "orlando", "florida")),
    ("usa", "or", "portland", ("portland", "oregon")),
    ("usa", "ut", "salt_lake", ("salt lake city", "utah")),
    ("usa", "pa", "philadelphia", ("philadelphia", "pittsburgh", "pennsylvania")),
    ("usa", "va", "virginia", ("virginia", "arlington", "mclean", "reston", "tysons")),
    ("usa", "mn", "minneapolis", ("minneapolis", "minnesota")),
    ("usa", "dc", "washington_dc", ("washington, dc", "washington dc")),
]

_COUNTRY_ALIASES: dict[str, tuple[str, ...]] = {
    "india": ("india", "in"),
    "uae": ("uae", "united arab emirates", "ae"),
    "saudi": ("saudi arabia", "saudi", "ksa", "sa"),
    "qatar": ("qatar", "qa"),
    "uk": ("uk", "united kingdom", "gb", "britain", "england"),
    "germany": ("germany", "de", "deutschland"),
    "sweden": ("sweden", "se"),
    "netherlands": ("netherlands", "nl"),
    "france": ("france", "fr"),
    "ireland": ("ireland", "ie"),
    "switzerland": ("switzerland", "ch"),
    "singapore": ("singapore", "sg"),
    "canada": ("canada", "ca"),
    "usa": ("usa", "united states", "us", "united states of america"),
}

_STATE_CODE_RE = [
    (re.compile(r"\bka\s*,?\s*india\b|\bindia\s*[-,]\s*ka\b|\bka\s*[-,]\s*in\b", re.I), ("india", "ka", "bengaluru")),
    (re.compile(r"\bts\s*,?\s*india\b|\btg\s*,?\s*india\b", re.I), ("india", "ts", "hyderabad")),
    (re.compile(r"\bmh\s*,?\s*india\b", re.I), ("india", "mh", "pune")),
    (re.compile(r"\btn\s*,?\s*india\b", re.I), ("india", "tn", "chennai")),
    (re.compile(r"\bdl\s*,?\s*india\b|\bhr\s*,?\s*india\b|\bup\s*,?\s*india\b", re.I), ("india", "ncr", "delhi_ncr")),
    (re.compile(r"\bkl\s*,?\s*india\b", re.I), ("india", "kl", "kochi")),
    (re.compile(r",\s*(?:al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy)\b", re.I), ("usa", "", "")),
]

_STAFFING_PATTERNS = re.compile(
    r"\b("
    r"2coms|ampcus|randstad|adecco|manpower|kelly services|robert half|teksystems|"
    r"insight global|collabera|hcltech staffing|quess|teamlease|allegis|experis|"
    r"talent acquisition agency|staffing agency|recruiting agency|placement agency|"
    r"manpower consultancy|hr consultancy|recruitment firm|executive search|"
    r"aliqan|hyr[e3]zy|a2a trading|talent500|jobot|cybercoders|revature"
    r")\b",
    re.I,
)


@dataclass
class GeoTokens:
    countries: set[str]
    regions: set[tuple[str, str]]  # (country, region)
    cities: set[str]
    is_remote: bool
    is_global_remote: bool = False


@lru_cache(maxsize=512)
def _compiled_word_re(term: str) -> re.Pattern[str]:
    return re.compile(rf"(?<![a-z0-9]){re.escape(term)}(?![a-z0-9])")


@lru_cache(maxsize=512)
def _compiled_iso_re(iso_upper: str) -> re.Pattern[str]:
    return re.compile(rf"(?:^|[,\s\-/]){re.escape(iso_upper)}(?:$|[,\s\-/])")


_REMOTE_RE = re.compile(r"\b(remote|work from home|wfh|anywhere)\b")
_GLOBAL_REMOTE_RE = re.compile(r"\b(global|worldwide|anywhere|international|emea\s*&\s*apac)\b")
_INDIA_KA_RE = re.compile(r"\bka\b")


def _match_word(term: str, text_lower: str) -> bool:
    if len(term) <= 3 or (term.isalpha() and len(term) <= 4):
        return bool(_compiled_word_re(term).search(text_lower))
    return term in text_lower


@lru_cache(maxsize=2048)
def _parse_location_tokens_cached(raw_text: str) -> GeoTokens:
    tl = (raw_text or "").strip().lower()
    countries: set[str] = set()
    regions: set[tuple[str, str]] = set()
    cities: set[str] = set()
    is_remote = bool(_REMOTE_RE.search(tl))

    for pat, (ctry, reg, city) in _STATE_CODE_RE:
        if pat.search(raw_text or ""):
            countries.add(ctry)
            if reg:
                regions.add((ctry, reg))
            if city:
                cities.add(city)

    for ctry, reg, city, aliases in _CITY_ALIASES:
        for al in aliases:
            if _match_word(al, tl):
                countries.add(ctry)
                regions.add((ctry, reg))
                cities.add(city)
                break

    for ctry, aliases in _COUNTRY_ALIASES.items():
        for al in aliases:
            if len(al) <= 2:
                # Only match 2-letter ISO codes as standalone uppercase token or suffix (", IN")
                if _compiled_iso_re(al.upper()).search(raw_text or ""):
                    countries.add(ctry)
                    break
            elif _match_word(al, tl):
                countries.add(ctry)
                break

    # "KA" alone paired with "India"
    if "india" in countries and _INDIA_KA_RE.search(tl):
        regions.add(("india", "ka"))
        cities.add("bengaluru")

    explicit_global = bool(_GLOBAL_REMOTE_RE.search(tl))
    is_global_remote = is_remote and (explicit_global or not countries)

    return GeoTokens(
        countries=countries,
        regions=regions,
        cities=cities,
        is_remote=is_remote,
        is_global_remote=is_global_remote,
    )


def parse_location_tokens(raw_text: str) -> GeoTokens:
    return _parse_location_tokens_cached((raw_text or "").strip())


def locations_compatible(
    user_locations: list[str] | None,
    job_location_raw: str | None,
    job_location_country: str | None,
    job_work_mode: str | None,
    *,
    wants_remote: bool = True,
    user_work_modes: list[str] | None = None,
) -> tuple[str, float, str]:
    """Return (status, score [-0.45..1.0], human_label).

    Distinguishes country-restricted remote (e.g. 'Remote, USA') from Global Remote so
    India-based users don't get flooded with US-only remote or foreign onsite roles.
    """
    user_blob = ", ".join(str(x).strip() for x in (user_locations or []) if str(x).strip())
    u = parse_location_tokens(user_blob)
    raw_toks = parse_location_tokens(job_location_raw or "")
    # Trust explicit city/state in location_raw over noisy scraped location_country (e.g. "Boston, MA" vs "India")
    if raw_toks.countries:
        j = raw_toks
    else:
        job_blob = ", ".join(x for x in [job_location_raw or "", job_location_country or ""] if x.strip())
        j = parse_location_tokens(job_blob)
        if raw_toks.is_remote and raw_toks.is_global_remote and j.countries:
            if re.search(r"\b(global|worldwide|anywhere)\b", (job_location_raw or "").lower()):
                j = raw_toks

    mode_l = (job_work_mode or "").lower()
    job_is_remote = mode_l == "remote" or j.is_remote
    job_is_onsite = mode_l == "onsite" and not j.is_remote
    norm_modes = {str(m).lower() for m in (user_work_modes or []) if str(m).strip()}
    excludes_onsite = bool(norm_modes) and "onsite" not in norm_modes

    if not user_blob or (not u.countries and not u.cities and not u.regions and not u.is_remote):
        return ("remote", 0.70, "Remote") if job_is_remote else ("unknown", 0.40, job_location_raw or "Flexible")

    # Region/city exact match (e.g. "Bengaluru" <-> "KA, India" / "India-Bengaluru" / "Bangalore")
    if u.cities and (u.cities & j.cities):
        if excludes_onsite and job_is_onsite:
            return "exact_city", 0.65, "Local onsite"
        return "exact_city", 1.0, "Location match"
    if u.regions and (u.regions & j.regions):
        if excludes_onsite and job_is_onsite:
            return "same_region", 0.60, "Local onsite"
        return "same_region", 0.96, "Location match"
    if u.countries and (u.countries & j.countries):
        if excludes_onsite and job_is_onsite:
            return "same_country", 0.45, "Same country (onsite)"
        return "same_country", 0.80, "Same country"

    # Country-restricted remote (e.g. "Remote, USA" or "Remote - TX") when user is in India (no USA target!)
    if job_is_remote and j.countries and u.countries and not (u.countries & j.countries):
        if not j.is_global_remote:
            return "mismatch", -0.40, f"Restricted remote: {job_location_raw or job_location_country}"

    if job_is_remote and (wants_remote or u.is_remote) and (not j.countries or not u.countries or j.is_global_remote):
        return "remote", 0.72, "Global remote" if j.is_global_remote else "Remote compatible"

    if u.countries and j.countries and not (u.countries & j.countries):
        return "mismatch", -0.45, f"Location mismatch: {job_location_raw or job_location_country}"

    if excludes_onsite and job_is_onsite:
        return "mismatch", -0.35, f"Onsite role: {job_location_raw or job_location_country}"

    return "unknown", 0.25, job_location_raw or "Location unspecified"


def is_staffing_agency(company_name: str | None, description: str = "") -> bool:
    name = (company_name or "").strip()
    if name and _STAFFING_PATTERNS.search(name):
        return True
    desc_head = (description or "")[:500]
    if re.search(r"\b(on behalf of our client|our client is a leading|leading staffing firm|placement consultancy)\b", desc_head, re.I):
        return True
    return False
