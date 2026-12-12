"""
One-time importer: parses the user's exported Apple Notes RTF files into
data/seed-data.json, matching the schema used by the PWA's IndexedDB stores.

Run once (or again if the source notes change):
    cd ~/PycharmProjects/fitness-tracker
    source .venv/bin/activate
    python tools/parse_notes.py

This script is NOT part of the running app - it is never fetched by index.html
or service-worker.js. It only produces data/seed-data.json.
"""
import json
import os
import re
import sys

from striprtf.striprtf import rtf_to_text

NOTES_DIR = (
    "/Users/dixshant/Library/CloudStorage/OneDrive-UniversityofIllinois-Urbana/"
    "Documents/Side_Coding_Projects/Fitness tracker"
)
CALORIE_TRACKER_PATH = os.path.join(NOTES_DIR, "calory tracker.rtf")
DAY_WISE_PATH = os.path.join(NOTES_DIR, "Day wise calories tracker.rtf")
GYM_PROGRESS_PATH = os.path.join(NOTES_DIR, "Gym Progress.rtf")

OUTPUT_PATH = os.path.join(os.path.dirname(__file__), "..", "data", "seed-data.json")

MONTHS = {
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
    "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12,
}
YEAR = 2026  # the notes' Nov/Dec entries fall in this year, per the export date


def slugify(name):
    s = re.sub(r"[^a-z0-9]+", "_", name.strip().lower()).strip("_")
    return s or "item"


def parse_number(s):
    s = s.strip().replace(",", "")
    try:
        if "." in s:
            return float(s)
        return int(s)
    except ValueError:
        return None


# The user's notes record the calories of a SERVING for these items (e.g. "1
# avocado: 240 cal") rather than a weight, because that's how they appeared in
# Apple Notes. But calories-per-gram is the more durable number (it doesn't
# drift with brand/serving-size the way a per-serving number does), so every
# ingredient in the app is per-gram - the user weighs what they eat and edits
# these estimates in Settings once they check an actual label.
#
# These are reasonable generic estimates (Cal per 100g), NOT derived from the
# user's notes - flagged to the user as a starting point to verify/edit.
NAME_ALIASES = {
    "onion": "Onion", "onions": "Onion", "medium onion": "Onion",
    "tomato": "Tomato", "tomatoes": "Tomato",
    "green bell peppers": "Bell pepper", "bell pepper": "Bell pepper",
    "brocoli": "Broccoli", "broccoli": "Broccoli",
    "cheese slices": "Cheese", "cheese slice": "Cheese",
    "bread slices": "Bread", "bread slice": "Bread",
    "scoop": "Protein powder",
    "milk/water half": "Milk", "milk": "Milk",
    "mandarin": "Mandarin",
    "flavoured oats": "Flavoured oats",
    "rolled oats quaker": "Rolled oats (Quaker)",
    "chia seeds": "Chia seeds",
    "fruits": "Mixed fruit",
    "mushroom": "Mushroom",
    "oil": "Cooking oil",
    "tofu": "Tofu",
    "basil paste": "Basil paste / pesto",
    "roti": "Roti",
    "avocado": "Avocado",
}

NUTRITION_PER_100G = {
    "onion": 40, "tomato": 18, "bell pepper": 20, "broccoli": 34,
    "cheese": 400, "bread": 265, "protein powder": 380, "milk": 60,
    "mandarin": 47, "flavoured oats": 390, "rolled oats (quaker)": 389,
    "chia seeds": 486, "mixed fruit": 50, "mushroom": 22, "cooking oil": 884,
    "tofu": 76, "basil paste / pesto": 450, "roti": 300, "avocado": 160,
}
GENERIC_FALLBACK_PER_100G = 150  # unknown food with no recorded weight - very rough, edit in Settings

# Protein (g) per 100g - also generic reference estimates, covering every
# ingredient the parser produces (both the real-weight ones like chickpeas and
# the estimated ones like avocado above). Edit in Settings to match real labels.
PROTEIN_PER_100G = {
    "chickpeas": 7, "potato": 2, "yogurt": 3.5, "onion": 1.1, "coriander": 2.1,
    "cheese": 25, "bread": 9, "avocado": 2, "protein powder": 70, "milk": 3.4,
    "mandarin": 0.8, "flavoured oats": 10, "rolled oats (quaker)": 13,
    "chia seeds": 17, "mixed fruit": 0.7, "pasta": 13, "mushroom": 3.1,
    "broccoli": 2.8, "cooking oil": 0, "tofu": 8, "basil paste / pesto": 4,
    "tomato": 0.9, "bell pepper": 1, "paneer": 18, "greek yogurt oikos pro": 15,
    "roti": 8,
}
GENERIC_FALLBACK_PROTEIN_PER_100G = 3


def canonical_ingredient_name(raw_name):
    return NAME_ALIASES.get(raw_name.strip().lower(), raw_name.strip().title())


def estimate_cal_per_gram(canonical_name):
    per_100g = NUTRITION_PER_100G.get(canonical_name.lower(), GENERIC_FALLBACK_PER_100G)
    return per_100g / 100.0


def estimate_protein_per_gram(canonical_name):
    per_100g = PROTEIN_PER_100G.get(canonical_name.lower(), GENERIC_FALLBACK_PROTEIN_PER_100G)
    return per_100g / 100.0


def read_rtf_text(path):
    with open(path, encoding="utf-8", errors="ignore") as f:
        raw = f.read()
    return raw, rtf_to_text(raw)


# ---------------------------------------------------------------------------
# calory tracker.rtf -> ingredients[] + mealTemplates[]
# ---------------------------------------------------------------------------

COMPONENT_PATTERNS = [
    # "227g chickpeas: 778 Cal"
    ("grams_prefix", re.compile(
        r"^(?P<grams>\d+(?:\.\d+)?)\s*g\s+(?P<name>.+?):\s*(?P<cal>\d+(?:\.\d+)?)\s*cal", re.I)),
    # "Coriander 20g (5cals)"
    ("grams_paren_name_first", re.compile(
        r"^(?P<name>.+?)\s+(?P<grams>\d+(?:\.\d+)?)\s*g\s*\((?P<cal>\d+(?:\.\d+)?)\s*cal", re.I)),
    # "200g: 714 Cals"  (no ingredient name -> refers to the meal itself)
    ("grams_only_no_name", re.compile(
        r"^(?P<grams>\d+(?:\.\d+)?)\s*g\s*:\s*(?P<cal>\d+(?:\.\d+)?)\s*cal", re.I)),
    # "Potato: 150 (150g)" / "Yogurt: 80cal (90g)"
    ("name_cal_paren_grams", re.compile(
        r"^(?P<name>.+?):\s*(?P<cal>\d+(?:\.\d+)?)\s*(?:cal\w*)?\s*\((?P<grams>\d+(?:\.\d+)?)\s*g\)", re.I)),
    # "2 cheese slices: 160" / "3.5 onions: 154" / "1 medium onion: 45 Cals"
    ("count_name_cal", re.compile(
        r"^(?P<count>\d+(?:\.\d+)?)\s+(?P<name>.+?):\s*(?P<cal>\d+(?:\.\d+)?)\s*(?:cals?)?\s*$", re.I)),
    # "Mandarin: 40 per piece"
    ("name_cal_per_piece", re.compile(
        r"^(?P<name>.+?):\s*(?P<cal>\d+(?:\.\d+)?)\s*per\s*piece", re.I)),
    # "Lemon juice: 3spoons"  (no calorie number at all)
    ("name_count_unit_no_cal", re.compile(
        r"^(?P<name>.+?):\s*(?P<count>\d+(?:\.\d+)?)\s*(?P<unit>spoons?|tsp|tbsp)", re.I)),
    # "Onion: 45 cal" / "Milk: 90 Cals" / "Oil: 120 Cals" / "milk/water half: 65"
    ("name_cal_no_count", re.compile(
        r"^(?P<name>.+?):\s*(?P<cal>\d+(?:\.\d+)?)\s*(?:cals?)?\s*$", re.I)),
]


def get_or_create_ingredient(registry, order, name, calorie_type, cal_per_gram=None):
    key = name.strip().lower()
    if key in registry:
        return registry[key]["id"], registry[key]
    ing_id = "ing_" + slugify(name)
    # avoid id collisions if two different display names slugify the same
    base_id = ing_id
    n = 2
    existing_ids = {v["id"] for v in registry.values()}
    while ing_id in existing_ids:
        ing_id = f"{base_id}_{n}"
        n += 1
    ing = {
        "id": ing_id,
        "name": name.strip(),
        "calorieType": calorie_type,
    }
    if calorie_type == "perGram":
        ing["calPerGram"] = round(cal_per_gram, 4)
        ing["proteinPerGram"] = round(estimate_protein_per_gram(name), 4)
    registry[key] = ing
    order.append(key)
    return ing_id, ing


def parse_component_line(line, meal_name, registry, order):
    """Returns a component dict {ingredientId, name, quantity, qtyType, fixedCal} or None."""
    line = line.strip()
    if not line:
        return None
    line = re.sub(r"^\+\s*", "", line)  # strip leading "+ " (e.g. "+ chia seeds: 40 cals")

    for kind, pattern in COMPONENT_PATTERNS:
        m = pattern.match(line)
        if not m:
            continue
        g = m.groupdict()

        if kind in ("grams_prefix", "grams_paren_name_first", "name_cal_paren_grams"):
            name = g.get("name") or meal_name
            grams = parse_number(g["grams"])
            cal = parse_number(g["cal"])
            if not grams:
                continue
            cal_per_gram = cal / grams if cal is not None else 0
            ing_id, ing = get_or_create_ingredient(registry, order, name.strip(), "perGram",
                                                     cal_per_gram=cal_per_gram)
            return {"ingredientId": ing_id, "name": name.strip(), "quantity": grams,
                    "qtyType": "grams", "fixedCal": cal, "proteinG": round(grams * ing["proteinPerGram"], 2)}

        if kind == "grams_only_no_name":
            name = meal_name
            grams = parse_number(g["grams"])
            cal = parse_number(g["cal"])
            cal_per_gram = cal / grams if (cal is not None and grams) else 0
            ing_id, ing = get_or_create_ingredient(registry, order, name, "perGram",
                                                     cal_per_gram=cal_per_gram)
            return {"ingredientId": ing_id, "name": name, "quantity": grams,
                    "qtyType": "grams", "fixedCal": cal, "proteinG": round(grams * ing["proteinPerGram"], 2)}

        if kind == "count_name_cal":
            name = g["name"].strip()
            count = parse_number(g["count"])
            cal = parse_number(g["cal"])
            canon = canonical_ingredient_name(name)
            ing_id, ing = get_or_create_ingredient(registry, order, canon, "perGram",
                                                     cal_per_gram=estimate_cal_per_gram(canon))
            implied_grams = (cal / ing["calPerGram"]) if (cal and ing["calPerGram"]) else 0
            return {"ingredientId": ing_id, "name": canon, "quantity": count,
                    "qtyType": "units", "fixedCal": cal, "proteinG": round(implied_grams * ing["proteinPerGram"], 2)}

        if kind == "name_cal_per_piece":
            name = g["name"].strip()
            cal = parse_number(g["cal"])
            canon = canonical_ingredient_name(name)
            ing_id, ing = get_or_create_ingredient(registry, order, canon, "perGram",
                                                     cal_per_gram=estimate_cal_per_gram(canon))
            implied_grams = (cal / ing["calPerGram"]) if (cal and ing["calPerGram"]) else 0
            return {"ingredientId": ing_id, "name": canon, "quantity": 1,
                    "qtyType": "units", "fixedCal": cal, "proteinG": round(implied_grams * ing["proteinPerGram"], 2)}

        if kind == "name_count_unit_no_cal":
            name = g["name"].strip()
            count = parse_number(g["count"])
            ing_id, _ = get_or_create_ingredient(registry, order, name, "none")
            return {"ingredientId": ing_id, "name": name, "quantity": count,
                    "qtyType": "units", "fixedCal": 0, "proteinG": 0}

        if kind == "name_cal_no_count":
            name = g["name"].strip()
            cal = parse_number(g["cal"])
            canon = canonical_ingredient_name(name)
            ing_id, ing = get_or_create_ingredient(registry, order, canon, "perGram",
                                                     cal_per_gram=estimate_cal_per_gram(canon))
            implied_grams = (cal / ing["calPerGram"]) if (cal and ing["calPerGram"]) else 0
            return {"ingredientId": ing_id, "name": canon, "quantity": 1,
                    "qtyType": "units", "fixedCal": cal, "proteinG": round(implied_grams * ing["proteinPerGram"], 2)}

    return None


def extract_total_calories(total_line):
    """'Total: 1078 cals for maybe 3 servings?' -> (1078, 3)
       'Total: 714+50+45+40+120+360+240 = 1,569' -> (1569, None)"""
    body = re.sub(r"^total:?\s*", "", total_line.strip(), flags=re.I)
    servings = None
    sm = re.search(r"(\d+)\s*servings?", body, re.I)
    if sm:
        servings = int(sm.group(1))
    if "=" in body:
        after_eq = body.rsplit("=", 1)[1]
        nm = re.search(r"[\d,]+(?:\.\d+)?", after_eq)
    else:
        nm = re.search(r"[\d,]+(?:\.\d+)?", body)
    cal = parse_number(nm.group(0)) if nm else None
    return cal, servings


def parse_calorie_tracker(path):
    _, text = read_rtf_text(path)
    lines = [l.rstrip() for l in text.split("\n")]
    lines = lines[1:]  # skip "Calorie tracker" title

    registry = {}
    order = []
    meals = []

    i = 0
    n = len(lines)
    while i < n:
        line = lines[i].strip()
        if not line:
            i += 1
            continue

        is_header = line.endswith(":") and not re.match(r"^\+?\s*total\s*:", line, re.I)
        if is_header:
            meal_name = line[:-1].strip()
            i += 1
            components = []
            total_cal = None
            servings = 1
            # consume lines until next header or EOF
            while i < n:
                nxt = lines[i].strip()
                if not nxt:
                    i += 1
                    # a blank line only ends the block if we've already seen Total
                    if total_cal is not None:
                        break
                    continue
                if nxt.endswith(":") and not re.match(r"^\+?\s*total\s*:", nxt, re.I):
                    break  # next meal header
                if re.match(r"^total\s*:", nxt, re.I):
                    total_cal, servings_found = extract_total_calories(nxt)
                    if servings_found:
                        servings = servings_found
                    i += 1
                    continue
                comp = parse_component_line(nxt, meal_name, registry, order)
                if comp:
                    components.append(comp)
                i += 1

            if total_cal is None:
                total_cal = sum(c["fixedCal"] or 0 for c in components)
            total_protein = round(sum(c.get("proteinG") or 0 for c in components), 1)

            meals.append({
                "id": "meal_" + slugify(meal_name),
                "name": meal_name,
                "servings": servings,
                "components": components,
                "totalCalories": total_cal,
                "totalProtein": total_protein,
            })
        else:
            # standalone ingredient-only line (e.g. "Mandarin: 40 per piece", "Roti: 150 Cals")
            comp = parse_component_line(line, line.split(":")[0].strip(), registry, order)
            i += 1

    ingredients = [registry[k] for k in order]
    return ingredients, meals


# ---------------------------------------------------------------------------
# Day wise calories tracker.rtf -> foodLogEntries[] + calorieGoal
# ---------------------------------------------------------------------------

DATE_START_RE = re.compile(r"^(\d{1,2})(?:st|nd|rd|th)\s+([A-Za-z]+)", re.I)


def extract_day_total(line):
    total_matches = list(re.finditer(r"total", line, re.I))
    if total_matches:
        idx = total_matches[-1].start()
        window = line[max(0, idx - 15): idx + 20]
        nums = re.findall(r"[\d,]+(?:\.\d+)?", window)
        if nums:
            return parse_number(nums[-1])
    eq_matches = list(re.finditer(r"=\s*\(?\s*([\d,]+(?:\.\d+)?)", line))
    if eq_matches:
        return parse_number(eq_matches[-1].group(1))
    nums = re.findall(r"[\d,]+(?:\.\d+)?", line)
    if nums:
        return parse_number(nums[-1])
    return None


def parse_day_wise(path):
    _, text = read_rtf_text(path)
    lines = [l.strip() for l in text.split("\n") if l.strip()]
    lines = lines[1:]  # skip "Day wise calories tracked" title

    calorie_goal = 1900
    entries = []
    current = None  # (date_iso, label)

    for line in lines:
        gm = re.match(r"^goal:\s*(\d+)", line, re.I)
        if gm:
            calorie_goal = int(gm.group(1))
            continue

        dm = DATE_START_RE.match(line)
        if dm:
            day = int(dm.group(1))
            month_abbr = dm.group(2)[:3].lower()
            month = MONTHS.get(month_abbr)
            if not month:
                continue
            date_iso = f"{YEAR}-{month:02d}-{day:02d}"
            total = extract_day_total(line)
            entries.append({
                "id": f"log_{date_iso}_import",
                "date": date_iso,
                "type": "note-import",
                "refId": None,
                "label": "Imported from notes",
                "servingsOrWeight": None,
                "calories": total,
                "protein": None,
            })
            current = entries[-1]
            continue

        # standalone "Total: NNNN" line continuing the previous date's entry
        tm = re.match(r"^total:?\s*([\d,]+)", line, re.I)
        if tm and current is not None:
            current["calories"] = parse_number(tm.group(1))
            continue

    entries = [e for e in entries if e["calories"] is not None]
    return entries, calorie_goal


# ---------------------------------------------------------------------------
# Gym Progress.rtf -> workoutSplits[] + exercises[] + gymSessions[]
# ---------------------------------------------------------------------------

SPLIT_NAMES = {"legs", "pull", "push", "abs"}
WEEK_RE = re.compile(r"^week\s*(\d+)$", re.I)
BULLET_RE = re.compile(r"^[•‣◦⁃∙\-]\s*")

WEIGHT_UNIT_RE = re.compile(
    r"(?P<w1>\(?\d+(?:\.\d+)?(?:\+\d+(?:\.\d+)?)?\)?)(?:\s*/\s*(?P<w2>\d+(?:\.\d+)?))?\s*"
    r"(?P<unit>lbs?|pounds?|kgs?|kg|bs)\b", re.I)  # "bs" covers a recurring "lbs" typo in the source notes
REPS_SETS_RE = re.compile(r"[xX]?\s*(\d+)\s*[xX]\s*(\d+)(?:\s*[xX]\s*(\d+))?")
SINGLE_COUNT_RE = re.compile(r"[xX]\s*(\d+)")


def find_strike_spans(raw_rtf):
    """Returns list of (offset_fraction, plain_text) for struck-through spans."""
    spans = []
    total_len = len(raw_rtf)
    for m in re.finditer(r"\\strike\s+\\strikec0\s*(.+?)\\strike0", raw_rtf):
        text = m.group(1).strip()
        text = re.sub(r"\\'\w\w", "", text)  # drop stray escaped bytes, if any
        spans.append((m.start() / total_len, text))
    return spans


def mark_skipped_lines(exercise_lines_in_order, strike_spans):
    """exercise_lines_in_order: list of dicts with 'text' and will get 'skip' flag set.
       Matches each strike span's text to the occurrence whose position fraction is closest."""
    total = len(exercise_lines_in_order)
    if total == 0:
        return
    for frac, text in strike_spans:
        candidates = [idx for idx, e in enumerate(exercise_lines_in_order) if e["text"] == text]
        if not candidates:
            continue
        best = min(candidates, key=lambda idx: abs(idx / total - frac))
        exercise_lines_in_order[best]["skip"] = True


def parse_exercise_line(raw_line):
    """Returns (name, weight, weight_secondary, unit, reps, sets, note)."""
    line = BULLET_RE.sub("", raw_line).strip()
    has_colon = ":" in line
    if has_colon:
        name, rest = line.split(":", 1)
        name = name.strip()
        rest = rest.strip()
    else:
        # no colon: the weight/reps are embedded directly after the exercise
        # name in the same run of text (e.g. "Bicep curl machine 50lbs") -
        # search the whole line for weight, and treat whatever precedes the
        # match as the name instead of swallowing the weight into the name.
        name, rest = line, line

    weight = weight_secondary = unit = reps = sets = None
    remainder = rest

    wm = WEIGHT_UNIT_RE.search(rest)
    if wm:
        w1_raw = wm.group("w1").strip("()")
        if "+" in w1_raw:
            parts = [parse_number(p) for p in w1_raw.split("+")]
            weight = sum(p for p in parts if p is not None)
        else:
            weight = parse_number(w1_raw)
        if wm.group("w2"):
            weight_secondary = parse_number(wm.group("w2"))
        unit = wm.group("unit").lower()
        if unit == "bs":
            unit = "lbs"
        remainder = rest[:wm.start()] + " " + rest[wm.end():]
        if not has_colon:
            prefix = line[:wm.start()].strip()
            if prefix:
                name = prefix

    rsm = REPS_SETS_RE.search(remainder)
    if rsm:
        reps = parse_number(rsm.group(1))
        sets = parse_number(rsm.group(2))
    else:
        scm = SINGLE_COUNT_RE.search(remainder)
        if scm:
            sets = parse_number(scm.group(1))

    return {
        "name": name,
        "weight": weight,
        "weightSecondary": weight_secondary,
        "weightUnit": unit,
        "reps": reps,
        "sets": sets,
        "note": rest if rest else None,
    }


def parse_gym_progress(path):
    raw_rtf, text = read_rtf_text(path)
    strike_spans = find_strike_spans(raw_rtf)

    lines = [l.strip() for l in text.split("\n")]
    lines = lines[1:]  # skip "Gym progress" title

    exercises = {}  # normalized name -> {id, name, defaultSplitId}
    splits = {}
    for order_idx, s in enumerate(["Legs", "Pull", "Push", "Abs"]):
        splits[s.lower()] = {"id": "split_" + s.lower(), "name": s, "order": order_idx + 1}

    sessions = []
    current_week = "Week 1"
    current_session = None
    split_counters = {}
    order_counter = {"n": 0}

    # first pass: build flat list of raw exercise-line strings in document order,
    # annotated with which session they belong to, so strike-through matching
    # (which only has raw text to go on) can disambiguate duplicate lines by position.
    flat_exercise_lines = []

    def new_session(split_key):
        nonlocal current_session
        split_counters[(current_week, split_key)] = split_counters.get((current_week, split_key), 0) + 1
        idx = split_counters[(current_week, split_key)]
        session_id = f"session_{slugify(current_week)}_{split_key}_{idx}"
        order_counter["n"] += 1
        current_session = {
            "id": session_id,
            "date": None,
            "orderIndex": order_counter["n"],
            "splitId": splits[split_key]["id"],
            "weekLabel": current_week,
            "entries": [],
        }
        sessions.append(current_session)

    for raw_line in lines:
        bare = BULLET_RE.sub("", raw_line).strip()
        if not bare:
            continue

        wm = WEEK_RE.match(bare)
        if wm:
            current_week = f"Week {wm.group(1)}"
            current_session = None
            continue

        if bare.lower() in SPLIT_NAMES:
            new_session(bare.lower())
            continue

        # exercise line - if we haven't seen a split header yet this is stray content, skip
        if current_session is None:
            continue

        parsed = parse_exercise_line(raw_line)
        exercise_key = parsed["name"].strip().lower()
        if not exercise_key:
            continue
        if exercise_key not in exercises:
            exercises[exercise_key] = {
                "id": "ex_" + slugify(parsed["name"]),
                "name": parsed["name"],
                "defaultSplitId": current_session["splitId"],
            }

        entry = {
            "exerciseId": exercises[exercise_key]["id"],
            "weight": parsed["weight"],
            "weightUnit": parsed["weightUnit"],
            "weightSecondary": parsed["weightSecondary"],
            "reps": parsed["reps"],
            "sets": parsed["sets"],
            "status": "completed",
            "note": parsed["note"],
        }
        current_session["entries"].append(entry)
        flat_exercise_lines.append({"text": bare, "entry": entry})

    mark_skipped_lines(flat_exercise_lines, strike_spans)
    for item in flat_exercise_lines:
        if item.get("skip"):
            item["entry"]["status"] = "skipped"

    sessions = [s for s in sessions if s["entries"]]
    return list(splits.values()), list(exercises.values()), sessions


# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------

def main():
    ingredients, meals = parse_calorie_tracker(CALORIE_TRACKER_PATH)
    food_log_entries, calorie_goal = parse_day_wise(DAY_WISE_PATH)
    workout_splits, exercises, gym_sessions = parse_gym_progress(GYM_PROGRESS_PATH)

    seed_data = {
        "ingredients": ingredients,
        "mealTemplates": meals,
        "foodLogEntries": food_log_entries,
        "workoutSplits": workout_splits,
        "exercises": exercises,
        "gymSessions": gym_sessions,
        "settings": {"calorieGoal": calorie_goal},
    }

    os.makedirs(os.path.dirname(OUTPUT_PATH), exist_ok=True)
    with open(OUTPUT_PATH, "w") as f:
        json.dump(seed_data, f, indent=2)

    skipped = sum(1 for s in gym_sessions for e in s["entries"] if e["status"] == "skipped")
    print(f"Wrote {OUTPUT_PATH}")
    print(f"  ingredients:      {len(ingredients)}")
    print(f"  mealTemplates:    {len(meals)}")
    print(f"  foodLogEntries:   {len(food_log_entries)}  (goal={calorie_goal})")
    print(f"  workoutSplits:    {len(workout_splits)}")
    print(f"  exercises:        {len(exercises)}")
    print(f"  gymSessions:      {len(gym_sessions)}  ({skipped} skipped exercise entries)")


if __name__ == "__main__":
    sys.exit(main())
