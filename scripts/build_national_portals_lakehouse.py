"""
build_national_portals_lakehouse.py
===================================
Stage 2 Lakehouse & UI Bundle Builder for scraped official European national
food, nutrition, expenditure, organic farming, and food-waste portals.

Reads raw downloaded payloads from `scripts/.raw_cache/national_portals/` and
writes 5 ZSTD Parquet tables in `public/data/parquet_national/` plus
`public/data/national_portals_atlas.json`.

Does NOT modify any file inside `public/data/parquet/`.
"""

from __future__ import annotations

import csv
import json
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from collections import defaultdict
from pathlib import Path
from typing import Any

import duckdb
import openpyxl
import pyarrow as pa
import pyarrow.parquet as pq

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / "scripts" / ".raw_cache" / "national_portals"
MANIFEST_PATH = CACHE_DIR / "harvest_manifest.json"
OUT_PQ_DIR = ROOT / "public" / "data" / "parquet_national"
OUT_JSON = ROOT / "public" / "data" / "national_portals_atlas.json"

OUT_PQ_DIR.mkdir(parents=True, exist_ok=True)


def _to_float(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        return float(val)
    s = str(val).strip().replace("\xa0", "").replace(",", ".")
    if not s or s in {".", "..", "...", "-", "S.E.", "N/A", "n/a", ":"}:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def _clean_text(val: Any) -> str:
    return re.sub(r"\s+", " ", str(val or "").replace("\xa0", " ")).strip()


# ---------------------------------------------------------------------------
# 1. PARSE SPAIN MAPA (Annual 2024–2025, CCAA 2025–2026, Sociodem, Organic)
# ---------------------------------------------------------------------------
MAPA_CATEGORY_HARMONIZED: dict[str, str] = {
    "TOTAL CARNE": "Meat & Charcuterie",
    "TOTAL PESCA": "Fish & Seafood",
    "T.HUEVOS KGS": "Eggs",
    "TOTAL LECHE LIQUIDA": "Liquid Milk & Dairy Drinks",
    "DERIVADOS LACTEOS": "Cheese, Yoghurt & Dairy Products",
    "QUESO": "Cheese",
    "PAN": "Bread & Bakery",
    "ARROZ": "Rice & Grains",
    "TOTAL PASTAS": "Pasta",
    "LEGUMBRES": "Pulses & Legumes",
    "TOTAL ACEITE": "Fats & Oils",
    "TOTAL ACEITES OLIVA": "Olive Oil (Subtype)",
    "TOTAL PATATAS": "Potatoes & Tubers",
    "T.HORTALIZAS FRESCAS": "Fresh Vegetables",
    "T.FRUTAS FRESCAS": "Fresh Fruit",
    "AZUCAR": "Sugar & Confectionery",
    "TOTAL VINOS": "Wine & Viticulture",
    ".TOTAL ALIMENTACION": "Total Household Food & Drink",
    ".T.ALIMENT.ECOLOGICOS": "Organic Food Total (MAPA Panel)",
    ".T.ALIMENT.SIN GLUTEN": "Gluten-Free Food Total (MAPA Panel)",
}


def parse_mapa_annual() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Return national consumption rows (ES + CCAA annual 2024 & 2025)."""
    national_rows: list[dict[str, Any]] = []
    subnat_annual_rows: list[dict[str, Any]] = []

    for year, fname in [(2025, "mapa_annual_2025.xlsx"), (2024, "mapa_annual_2024.xlsx")]:
        path = CACHE_DIR / fname
        if not path.exists():
            continue
        wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
        sheets_data: dict[str, dict[str, dict[str, float | None]]] = {}
        regions: list[str] = []

        for sh in ["CONSUMOXCÁPITA", "GASTOXCÁPITA", "PRECIO", "PENETRACIÓN"]:
            if sh not in wb.sheetnames:
                continue
            ws = wb[sh]
            rows = list(ws.iter_rows(values_only=True))
            hdr = next((r for r in rows[:5] if r and any("ESPA" in str(c or "").upper() for c in r)), None)
            if not hdr:
                continue
            cols = [_clean_text(c) for c in hdr if _clean_text(c)]
            if not regions:
                regions = cols
            per_cat: dict[str, dict[str, float | None]] = {}
            for r in rows[3:]:
                cat = _clean_text(r[0])
                if not cat:
                    continue
                vals = {_clean_text(hdr[idx]): _to_float(r[idx]) for idx in range(1, min(len(r), len(hdr))) if _clean_text(hdr[idx])}
                per_cat[cat] = vals
            sheets_data[sh] = per_cat
        wb.close()

        cons_map = sheets_data.get("CONSUMOXCÁPITA", {})
        exp_map = sheets_data.get("GASTOXCÁPITA", {})
        prc_map = sheets_data.get("PRECIO", {})
        pen_map = sheets_data.get("PENETRACIÓN", {})

        for native_cat, harm in MAPA_CATEGORY_HARMONIZED.items():
            if native_cat not in cons_map:
                continue
            kg_es = cons_map[native_cat].get("T.ESPAÑA")
            eur_es = exp_map.get(native_cat, {}).get("T.ESPAÑA")
            if kg_es is not None:
                national_rows.append(
                    {
                        "country_code": "ES",
                        "source_org": "MAPA Spain (Panel de Consumo Alimentario)",
                        "year": year,
                        "food_group_harmonized": harm,
                        "food_item_native": native_cat,
                        "consumption_kg_per_capita_yr": round(kg_es, 3),
                        "expenditure_per_capita": round(eur_es, 2) if eur_es is not None else None,
                        "expenditure_currency": "EUR",
                        "kcal_per_capita_day": None,
                        "unit_native": "kg or L / capita / year",
                        "data_nature": "Observed",
                    }
                )
            # Also store annual CCAA snapshot for year 2025
            if year == 2025:
                for reg in regions:
                    if reg == "T.ESPAÑA":
                        continue
                    v_kg = cons_map[native_cat].get(reg)
                    if v_kg is None:
                        continue
                    subnat_annual_rows.append(
                        {
                            "period": "2025 (Full Year)",
                            "scope_type": "ccaa",
                            "segment_label": reg.title(),
                            "food_category": harm,
                            "volume_kg_per_capita": round(v_kg, 3),
                            "expenditure_eur_per_capita": round(exp_map.get(native_cat, {}).get(reg) or 0.0, 2)
                            if exp_map.get(native_cat, {}).get(reg) is not None
                            else None,
                            "avg_price_eur_per_kg": round(prc_map.get(native_cat, {}).get(reg) or 0.0, 2)
                            if prc_map.get(native_cat, {}).get(reg) is not None
                            else None,
                            "penetration_pct": round(pen_map.get(native_cat, {}).get(reg) or 0.0, 1)
                            if pen_map.get(native_cat, {}).get(reg) is not None
                            else None,
                            "source_url": "https://www.mapa.gob.es/es/alimentacion/temas/consumo-tendencias/panel-de-consumo-alimentario/series-anuales/",
                        }
                    )
    return national_rows, subnat_annual_rows


def parse_mapa_sociodem_latest() -> list[dict[str, Any]]:
    """Parse latest monthly socio-demographic breakdown (Septiembre 2026) into subnational table."""
    path = CACHE_DIR / "mapa_sociodem_2026sep.xlsx"
    if not path.exists():
        return []
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    sh_name = wb.sheetnames[-1]
    ws = wb[sh_name]
    rows = list(ws.iter_rows(values_only=True))
    wb.close()
    if len(rows) < 5:
        return []

    r_metric = rows[1]
    r_group = rows[2]
    r_sub = rows[3]

    # Locate first CONSUMO X CAPITA block + GASTO X CAPITA block across segments
    col_defs: list[tuple[int, str, str]] = []  # (col_idx, metric_type, segment_label)
    cur_metric = ""
    cur_group = ""
    for c_idx in range(1, len(r_sub)):
        m_txt = _clean_text(r_metric[c_idx]) if c_idx < len(r_metric) else ""
        if m_txt:
            cur_metric = m_txt
        g_txt = _clean_text(r_group[c_idx]) if c_idx < len(r_group) else ""
        if g_txt:
            cur_group = g_txt
        s_txt = _clean_text(r_sub[c_idx]) if c_idx < len(r_sub) else ""
        label = f"{cur_group}: {s_txt}" if s_txt and cur_group and cur_group != "T.ESPAÑA" else (cur_group or s_txt)
        if cur_metric in {"CONSUMO X CAPITA", "GASTO X CAPITA", "PENETRACION (%)", "PRECIO MEDIO kg ó litros"} and label:
            col_defs.append((c_idx, cur_metric, label))

    target_cats = {
        ".TOTAL ALIMENTACION": "Total Household Food & Drink",
        "TOTAL CARNE": "Meat & Charcuterie",
        "TOTAL PESCA": "Fish & Seafood",
        "T.HORTALIZAS FRESCAS": "Fresh Vegetables",
        "T.FRUTAS FRESCAS": "Fresh Fruit",
        "LEGUMBRES": "Pulses & Legumes",
        "TOTAL ACEITES OLIVA": "Olive Oil",
        "TOTAL LECHE LIQUIDA": "Liquid Milk",
        "PAN": "Bread",
    }

    by_seg_cat: dict[tuple[str, str], dict[str, float | None]] = defaultdict(dict)
    for r in rows[4:]:
        cat = _clean_text(r[0])
        if cat not in target_cats:
            continue
        harm_cat = target_cats[cat]
        for c_idx, metric, seg in col_defs:
            if c_idx >= len(r):
                continue
            val = _to_float(r[c_idx])
            if val is not None:
                by_seg_cat[(seg, harm_cat)][metric] = val

    out: list[dict[str, Any]] = []
    for (seg, cat), metrics in sorted(by_seg_cat.items()):
        out.append(
            {
                "period": f"{sh_name} (Monthly)",
                "scope_type": "sociodem",
                "segment_label": seg,
                "food_category": cat,
                "volume_kg_per_capita": round(metrics["CONSUMO X CAPITA"], 3) if metrics.get("CONSUMO X CAPITA") is not None else None,
                "expenditure_eur_per_capita": round(metrics["GASTO X CAPITA"], 2) if metrics.get("GASTO X CAPITA") is not None else None,
                "avg_price_eur_per_kg": round(metrics["PRECIO MEDIO kg ó litros"], 2)
                if metrics.get("PRECIO MEDIO kg ó litros") is not None
                else None,
                "penetration_pct": round(metrics["PENETRACION (%)"], 1) if metrics.get("PENETRACION (%)") is not None else None,
                "source_url": "https://www.mapa.gob.es/es/alimentacion/temas/consumo-tendencias/panel-de-consumo-alimentario/series-anuales/",
            }
        )
    return out


def parse_mapa_organic() -> list[dict[str, Any]]:
    path = CACHE_DIR / "mapa_organic_2025.xlsx"
    if not path.exists():
        return []
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    ws = wb["SUPERFICIE"]
    rows = list(ws.iter_rows(values_only=True))
    wb.close()

    out: list[dict[str, Any]] = []
    for r in rows[7:25]:
        ccaa = _clean_text(r[0])
        total_ha = _to_float(r[4]) if len(r) > 4 else None
        if not ccaa or total_ha is None or "Nota" in ccaa or ccaa.startswith("("):
            continue
        out.append(
            {
                "country_code": "ES",
                "source_org": "MAPA Spain (Producción Ecológica 2025)",
                "domain": "organic_farming",
                "category": f"Spain Organic Area — {ccaa.title()}",
                "year": 2025,
                "value": round(total_ha, 1),
                "unit": "hectares",
                "source_url": "https://www.mapa.gob.es/es/alimentacion/temas/produccion-eco/",
            }
        )
    return out


# ---------------------------------------------------------------------------
# 2. PARSE GERMANY BMEL (4010500 & 4010100)
# ---------------------------------------------------------------------------
def _parse_bmel_year(txt: Any) -> int | None:
    s = _clean_text(txt)
    m = re.match(r"^(19\d{2}|20\d{2})", s)
    return int(m.group(1)) if m else None


def parse_bmel_germany() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    cons_rows: list[dict[str, Any]] = []
    self_suff_rows: list[dict[str, Any]] = []

    p500 = CACHE_DIR / "4010500-0000.xlsx"
    if p500.exists():
        wb = openpyxl.load_workbook(p500, read_only=True, data_only=True)
        # Map sheet row keys in exact contextual order
        for sh in wb.sheetnames[1:]:
            rows = list(wb[sh].iter_rows(values_only=True))
            cur_years: list[tuple[int, int]] = []
            cur_section = ""
            pending_prefix = ""
            for r in rows:
                lbl = _clean_text(" ".join(str(c).strip() for c in r[:2] if c is not None))
                if lbl.startswith("Erzeugnis") or any(_parse_bmel_year(c) for c in r[2:]):
                    yrs = [(ci, _parse_bmel_year(c)) for ci, c in enumerate(r) if ci >= 2 and _parse_bmel_year(c)]
                    if len(yrs) >= 3:
                        cur_years = [(ci, y) for ci, y in yrs if y is not None and y >= 2015]
                        pending_prefix = ""
                        continue
                if not cur_years or not lbl:
                    continue
                has_nums = any(_to_float(r[ci]) is not None for ci, _ in cur_years if ci < len(r))
                if not has_nums:
                    if lbl.lower() in {"(schalengewicht)", "(fanggewicht)", "dar. in produktgewicht"}:
                        continue
                    if any(k in lbl for k in ["Getreideerzeugnisse", "Fleisch und Fleischerzeugnisse", "Gemüse, Obst", "Milch und Milcherzeugnisse", "Öle und Fette", "Eier", "Reis,"]):
                        cur_section = lbl
                    else:
                        pending_prefix = lbl
                    continue

                full_lbl = f"{pending_prefix} {lbl}".strip() if pending_prefix and lbl.startswith("(") else lbl
                pending_prefix = ""

                harm = None
                if "Weizen" not in full_lbl and "Roggen" not in full_lbl and full_lbl.startswith("Insgesamt") and "Getreide" in cur_section:
                    harm = "Cereals & Flour"
                elif "Hülsenfrüchte" in full_lbl:
                    harm = "Pulses & Legumes"
                elif full_lbl.startswith("Kartoffeln"):
                    harm = "Potatoes & Tubers"
                elif full_lbl.startswith("Gemüse"):
                    harm = "Fresh Vegetables"
                elif full_lbl.startswith("Obst"):
                    harm = "Fresh Fruit"
                elif "Zitrusfrüchte" in full_lbl:
                    harm = "Citrus Fruit (Subtype)"
                elif "Schalenfrüchte" in full_lbl:
                    harm = "Nuts & Seeds"
                elif full_lbl.startswith("Zucker einschl") or full_lbl.startswith("(Weißzuckerwert)"):
                    harm = "Sugar & Confectionery"
                elif "Rind- und Kalbfleisch" in full_lbl:
                    harm = "Beef & Veal (Subtype)"
                elif "Schweinefleisch" in full_lbl:
                    harm = "Pork (Subtype)"
                elif "Geflügelfleisch" in full_lbl:
                    harm = "Poultry (Subtype)"
                elif full_lbl == "dar. menschlicher Verzehr":
                    harm = "Meat & Charcuterie"
                elif "(Fanggewicht)" in lbl or "Fische" in full_lbl:
                    harm = "Fish & Seafood"
                elif "Frischmilcherzeugnisse" in full_lbl:
                    harm = "Liquid Milk & Dairy Drinks"
                elif full_lbl.startswith("Käse") and "Frischkäse" not in full_lbl:
                    harm = "Cheese"
                elif "dar. Butter (Produktgewicht)" in full_lbl:
                    harm = "Butter (Subtype)"
                elif full_lbl.startswith("Insgesamt (Reinfett)"):
                    harm = "Fats & Oils"
                elif "(Schalengewicht)" in lbl:
                    harm = "Eggs"

                if not harm:
                    continue

                for ci, yr in cur_years:
                    if ci >= len(r):
                        continue
                    v = _to_float(r[ci])
                    if v is None:
                        continue
                    cons_rows.append(
                        {
                            "country_code": "DE",
                            "source_org": "BMEL-Statistik (Germany Versorgungsbilanzen)",
                            "year": yr,
                            "food_group_harmonized": harm,
                            "food_item_native": full_lbl,
                            "consumption_kg_per_capita_yr": round(v, 3),
                            "expenditure_per_capita": None,
                            "expenditure_currency": None,
                            "kcal_per_capita_day": None,
                            "unit_native": "kg / capita / year",
                            "data_nature": "Estimated",
                        }
                    )
        wb.close()

    p100 = CACHE_DIR / "4010100-0000.xlsx"
    if p100.exists():
        wb = openpyxl.load_workbook(p100, read_only=True, data_only=True)
        ws = wb[wb.sheetnames[1]]
        rows = list(ws.iter_rows(values_only=True))
        wb.close()
        hdr = rows[3]
        yr_cols = [(ci, _parse_bmel_year(c)) for ci, c in enumerate(hdr) if ci >= 2 and _parse_bmel_year(c)]
        for r in rows:
            lbl = _clean_text(" ".join(str(c).strip() for c in r[:2] if c is not None))
            if "Auslandsfutter" not in lbl:
                continue
            cat_name = "Self-sufficiency incl. imported feed" if "mit Erzeugung" in lbl or r == rows[7] else "Self-sufficiency excl. imported feed"
            for ci, yr in yr_cols:
                if yr is None or yr < 2010 or ci >= len(r):
                    continue
                v = _to_float(r[ci])
                if v is not None:
                    self_suff_rows.append(
                        {
                            "country_code": "DE",
                            "source_org": "BMEL-Statistik (Germany Supply Balances)",
                            "domain": "self_sufficiency",
                            "category": cat_name,
                            "year": yr,
                            "value": round(v, 1),
                            "unit": "%",
                            "source_url": "https://www.bmel-statistik.de/fileadmin/daten/4010100-0000.xlsx",
                        }
                    )
    return cons_rows, self_suff_rows


# ---------------------------------------------------------------------------
# 3. PARSE SWEDEN SJV PXWEB (JO1301K1.px & JO1301N1.px)
# ---------------------------------------------------------------------------
SJV_KG_GROUPS: list[tuple[str, str]] = [
    ("6 SUMMA MJÖL OCH GRYN", "Cereals & Flour"),
    ("18 SUMMA BRÖD OCH KONDITORIVAROR", "Bread & Bakery"),
    ("28 SUMMA KÖTT, FÄRSKT OCH FRYST", "Meat & Charcuterie"),
    ("33 SUMMA CHARKUTERIVAROR OCH KONSERVER", "Processed Meat (Subtype)"),
    ("44 SUMMA FÄRSK FISK", "Fish & Seafood"),
    ("69 SUMMA MJÖLK, liter", "Liquid Milk & Dairy Drinks"),
    ("79 SUMMA OST", "Cheese"),
    ("80 Ägg", "Eggs"),
    ("88 MATFETT", "Fats & Oils"),
    ("100 SUMMA KÖKSVÄXTER, FÄRSKA", "Fresh Vegetables"),
    ("109 Äpplen och päron", "Apples & Pears (Subtype)"),
    ("106 Apelsiner, citroner", "Citrus Fruit (Subtype)"),
    ("111 Bananer, meloner", "Bananas & Tropical Fruit (Subtype)"),
    ("122 Potatis färsk", "Potatoes & Tubers"),
    ("130 Strö-, farin-, flor- och pärlsocker", "Sugar & Confectionery"),
]

SJV_KCAL_TO_GROUP: dict[str, str] = {
    "Bröd och spannmålsprodukter": "Bread & Bakery",
    "Kött och köttvaror": "Meat & Charcuterie",
    "Fisk, kräft- och blötdjur": "Fish & Seafood",
    "Mjölk": "Liquid Milk & Dairy Drinks",
    "Ost": "Cheese",
    "Ägg": "Eggs",
    "Matfett": "Fats & Oils",
    "Köksväxter": "Fresh Vegetables",
    "Frukt och bär": "Fresh Fruit",
    "Potatis och potatisprodukter": "Potatoes & Tubers",
    "Socker och sirap": "Sugar & Confectionery",
    "Totalt livsmedel": "Total Food & Drink",
}


def parse_sjv_sweden() -> list[dict[str, Any]]:
    meta_k = json.loads((CACHE_DIR / "sjv_se_food_consumption_kg_meta.json").read_text(encoding="utf-8"))
    data_k = json.loads((CACHE_DIR / "sjv_se_food_consumption_kg.json").read_text(encoding="utf-8"))
    vara_map = dict(zip(meta_k["variables"][0]["values"], meta_k["variables"][0]["valueTexts"]))
    yr_map = dict(zip(meta_k["variables"][2]["values"], meta_k["variables"][2]["valueTexts"]))

    meta_n = json.loads((CACHE_DIR / "sjv_se_energy_supply_kcal_meta.json").read_text(encoding="utf-8"))
    data_n = json.loads((CACHE_DIR / "sjv_se_energy_supply_kcal.json").read_text(encoding="utf-8"))
    vara_n_map = dict(zip(meta_n["variables"][0]["values"], meta_n["variables"][0]["valueTexts"]))
    yr_n_map = dict(zip(meta_n["variables"][2]["values"], meta_n["variables"][2]["valueTexts"]))

    kcal_lookup: dict[tuple[str, int], float] = {}
    for row in data_n.get("data", []):
        vname = vara_n_map.get(row["key"][0], "")
        yr = int(yr_n_map[row["key"][1]])
        harm = SJV_KCAL_TO_GROUP.get(vname)
        val = _to_float(row["values"][0])
        if harm and val is not None:
            kcal_lookup[(harm, yr)] = round(val, 1)

    out: list[dict[str, Any]] = []
    # Also compute Fresh Fruit aggregate for SJV across items 106, 107, 109, 110, 111, 112
    fruit_sum: dict[int, float] = defaultdict(float)

    for row in data_k.get("data", []):
        vname = vara_map.get(row["key"][0], "")
        yr = int(yr_map[row["key"][1]])
        val = _to_float(row["values"][0])
        if val is None:
            continue
        if vname.startswith(("106 ", "107 ", "109 ", "110 ", "111 ", "112 ")):
            fruit_sum[yr] += val
        harm = next((h for prefix, h in SJV_KG_GROUPS if vname.startswith(prefix)), None)
        if not harm:
            continue
        out.append(
            {
                "country_code": "SE",
                "source_org": "Jordbruksverket (Sweden Food Consumption)",
                "year": yr,
                "food_group_harmonized": harm,
                "food_item_native": vname,
                "consumption_kg_per_capita_yr": round(val, 3),
                "expenditure_per_capita": None,
                "expenditure_currency": None,
                "kcal_per_capita_day": kcal_lookup.get((harm, yr)),
                "unit_native": "kg or L / capita / year",
                "data_nature": "Estimated",
            }
        )

    for yr, fval in sorted(fruit_sum.items()):
        out.append(
            {
                "country_code": "SE",
                "source_org": "Jordbruksverket (Sweden Food Consumption)",
                "year": yr,
                "food_group_harmonized": "Fresh Fruit",
                "food_item_native": "Sum 106–112 Fresh fruit, citrus & berries",
                "consumption_kg_per_capita_yr": round(fval, 3),
                "expenditure_per_capita": None,
                "expenditure_currency": None,
                "kcal_per_capita_day": kcal_lookup.get(("Fresh Fruit", yr)),
                "unit_native": "kg / capita / year",
                "data_nature": "Estimated",
            }
        )
    return out


# ---------------------------------------------------------------------------
# 4. PARSE UK DEFRA FAMILY FOOD ODS WORKBOOKS (2015-16 .. 2024-25 + Income Deciles)
# ---------------------------------------------------------------------------
DEFRA_GROUP_MAP: dict[str, tuple[str, float]] = {
    # (harmonized_group, conversion_to_kg_or_L_per_year from weekly units)
    "cat520": ("Liquid Milk & Dairy Drinks", 52.1429 / 1000.0),
    "22023": ("Cheese", 52.1429 / 1000.0),
    "31041": ("Carcase Meat (Subtype)", 52.1429 / 1000.0),
    "46095": ("Non-Carcase & Poultry Meat (Subtype)", 52.1429 / 1000.0),
    "100123": ("Fish & Seafood", 52.1429 / 1000.0),
    "129129": ("Eggs", 52.1429 * 0.060),  # ~60g per egg -> kg/yr
    "135148": ("Fats & Oils", 52.1429 / 1000.0),
    "150154": ("Sugar & Confectionery", 52.1429 / 1000.0),
    "cat701": ("Potatoes & Tubers", 52.1429 / 1000.0),
    "cat720": ("Fresh Vegetables", 52.1429 / 1000.0),
    "cat810": ("Fresh Fruit", 52.1429 / 1000.0),
    "251263": ("Bread & Bakery", 52.1429 / 1000.0),
    "281301": ("Cereals & Pasta", 52.1429 / 1000.0),
}


def _read_ods_table(path: Path, sheet_idx: int = 2) -> list[list[str]]:
    ns_t = "{urn:oasis:names:tc:opendocument:xmlns:table:1.0}"
    ns_x = "{urn:oasis:names:tc:opendocument:xmlns:text:1.0}"
    ns_o = "{urn:oasis:names:tc:opendocument:xmlns:office:1.0}"
    with zipfile.ZipFile(path) as z:
        root = ET.fromstring(z.read("content.xml"))
    tbl = root.findall(f".//{ns_t}table")[sheet_idx]
    out: list[list[str]] = []
    for row in tbl.findall(f"{ns_t}table-row"):
        vals: list[str] = []
        for cell in row.findall(f"{ns_t}table-cell"):
            rep = int(cell.get(ns_t + "number-columns-repeated", "1"))
            txt = "".join(p.text or "" for p in cell.findall(f".//{ns_x}p")).strip()
            val = cell.get(f"{ns_o}value") or txt
            for _ in range(min(rep, 75 - len(vals))):
                vals.append(val)
            if len(vals) >= 75:
                break
        if any(vals):
            out.append(vals)
    return out


def _defra_year_to_int(label: str) -> int | None:
    s = label.strip()
    if re.fullmatch(r"\d{4}", s):
        return int(s)
    m = re.fullmatch(r"(\d{4})[-]?(\d{2})", s)
    if m:
        return int(m.group(1))
    return None


def parse_defra_uk() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    cons_rows = _read_ods_table(CACHE_DIR / "defra_uk_hh_cons.ods", 2)
    exp_rows = _read_ods_table(CACHE_DIR / "defra_uk_hh_exp.ods", 2)

    hdr_c = next(r for r in cons_rows if r[0] == "Code")
    hdr_e = next(r for r in exp_rows if r[0] == "Code")

    exp_lookup: dict[tuple[str, int], float] = {}
    yr_cols_e = [(i, _defra_year_to_int(h)) for i, h in enumerate(hdr_e) if _defra_year_to_int(h)]
    for r in exp_rows:
        code = r[0]
        if code not in DEFRA_GROUP_MAP and code != "t1":
            continue
        for ci, yr in yr_cols_e:
            if yr and yr >= 2015 and ci < len(r):
                v = _to_float(r[ci])
                if v is not None:
                    # pence/person/week -> GBP/person/year
                    exp_lookup[(code, yr)] = round(v * 52.1429 / 100.0, 2)

    yr_cols_c = [(i, _defra_year_to_int(h)) for i, h in enumerate(hdr_c) if _defra_year_to_int(h)]
    out: list[dict[str, Any]] = []
    meat_by_yr: dict[int, float] = defaultdict(float)
    meat_exp_by_yr: dict[int, float] = defaultdict(float)

    for r in cons_rows:
        code = r[0]
        if code not in DEFRA_GROUP_MAP:
            continue
        harm, mult = DEFRA_GROUP_MAP[code]
        lbl = _clean_text(r[2] or r[3])
        unit_orig = _clean_text(r[6])
        for ci, yr in yr_cols_c:
            if not yr or yr < 2015 or ci >= len(r):
                continue
            v = _to_float(r[ci])
            if v is None:
                continue
            kg_yr = round(v * mult, 3)
            exp_yr = exp_lookup.get((code, yr))
            if code in {"31041", "46095"}:
                meat_by_yr[yr] += kg_yr
                if exp_yr is not None:
                    meat_exp_by_yr[yr] += exp_yr
            out.append(
                {
                    "country_code": "GBR",
                    "source_org": "DEFRA UK (Family Food Survey)",
                    "year": yr,
                    "food_group_harmonized": harm,
                    "food_item_native": lbl,
                    "consumption_kg_per_capita_yr": kg_yr,
                    "expenditure_per_capita": exp_yr,
                    "expenditure_currency": "GBP",
                    "kcal_per_capita_day": None,
                    "unit_native": f"{unit_orig}/week -> kg or L/yr",
                    "data_nature": "Observed",
                }
            )

    for yr, m_kg in sorted(meat_by_yr.items()):
        out.append(
            {
                "country_code": "GBR",
                "source_org": "DEFRA UK (Family Food Survey)",
                "year": yr,
                "food_group_harmonized": "Meat & Charcuterie",
                "food_item_native": "Carcase + Non-carcase & Poultry Meat",
                "consumption_kg_per_capita_yr": round(m_kg, 3),
                "expenditure_per_capita": round(meat_exp_by_yr[yr], 2) if yr in meat_exp_by_yr else None,
                "expenditure_currency": "GBP",
                "kcal_per_capita_day": None,
                "unit_native": "g/week -> kg/yr",
                "data_nature": "Observed",
            }
        )

    # Also extract Decile 1 vs Decile 5 vs Decile 10 summary for latest 2024-25 from defra_uk_eid_cons.ods
    decile_summary: list[dict[str, Any]] = []
    ns_t = "{urn:oasis:names:tc:opendocument:xmlns:table:1.0}"
    with zipfile.ZipFile(CACHE_DIR / "defra_uk_eid_cons.ods") as z:
        root = ET.fromstring(z.read("content.xml"))
    sheet_names = [t.get(ns_t + "name") for t in root.findall(f".//{ns_t}table")]
    for dec_idx in range(1, 11):
        target_name = f"Decile_{dec_idx}"
        if target_name not in sheet_names:
            continue
        sh_pos = sheet_names.index(target_name)
        drows = _read_ods_table(CACHE_DIR / "defra_uk_eid_cons.ods", sh_pos)
        dhdr = next((r for r in drows if r[0] == "Code"), None)
        if not dhdr or "2024-25" not in dhdr and "202425" not in dhdr:
            continue
        y_col = dhdr.index("2024-25") if "2024-25" in dhdr else dhdr.index("202425")
        entry: dict[str, Any] = {"decile": dec_idx, "period": "2024-25"}
        for dr in drows:
            if dr[0] in {"cat720", "cat810", "cat520", "22023", "31041", "46095", "100123", "251263"} and y_col < len(dr):
                val = _to_float(dr[y_col])
                if val is not None:
                    entry[dr[0]] = round(val * 52.1429 / 1000.0, 2)
        if "31041" in entry and "46095" in entry:
            entry["meat_kg_yr"] = round(entry.pop("31041") + entry.pop("46095"), 2)
        entry["veg_kg_yr"] = entry.pop("cat720", None)
        entry["fruit_kg_yr"] = entry.pop("cat810", None)
        entry["milk_l_yr"] = entry.pop("cat520", None)
        entry["cheese_kg_yr"] = entry.pop("22023", None)
        entry["fish_kg_yr"] = entry.pop("100123", None)
        entry["bread_kg_yr"] = entry.pop("251263", None)
        decile_summary.append(entry)

    return out, decile_summary


# ---------------------------------------------------------------------------
# 5. PARSE FRANCE ANSES INCA3 (Weighted Adult Population Pop3 -> kg/capita/yr + kcal/d)
# ---------------------------------------------------------------------------
INCA3_HARMONIZED_GROUPS: list[tuple[str, list[int], str]] = [
    ("Meat & Charcuterie", [15, 16, 17, 20], "Beef/pork/poultry, game & charcuterie (gpe 15-17, 20)"),
    ("Fish & Seafood", [18, 19], "Fish, crustaceans & molluscs (gpe 18-19)"),
    ("Eggs", [14], "Eggs & egg products (gpe 14)"),
    ("Liquid Milk & Dairy Drinks", [7, 8], "Milk, yoghurts & fromage blanc (gpe 7-8)"),
    ("Cheese", [9], "Ripened & fresh cheeses (gpe 9)"),
    ("Bread & Bakery", [1, 2, 6], "Bread, rusks & pastries (gpe 1, 2, 6)"),
    ("Cereals & Pasta", [3, 4, 5], "Breakfast cereals, rice/grains & pasta (gpe 3-5)"),
    ("Potatoes & Tubers", [23], "Potatoes & starchy tubers (gpe 23)"),
    ("Fresh Vegetables", [21], "Vegetables excluding potatoes (gpe 21)"),
    ("Pulses & Legumes", [22], "Dry legumes & pulses (gpe 22)"),
    ("Fresh Fruit", [24, 25], "Fresh & processed fruit (gpe 24-25)"),
    ("Nuts & Seeds", [26], "Nuts, almonds & oilseeds (gpe 26)"),
    ("Fats & Oils", [12, 13], "Butter, vegetable oils & margarine (gpe 12-13)"),
    ("Sugar & Confectionery", [27], "Sugars, honey, jam & chocolate confectionery (gpe 27)"),
]


def parse_anses_france() -> list[dict[str, Any]]:
    weights: dict[str, float] = {}
    with open(CACHE_DIR / "description-indiv.csv", encoding="utf-8", errors="ignore") as f:
        for row in csv.DictReader(f, delimiter=";"):
            w = _to_float(row.get("pond_indiv_adu_pop3"))
            if w and w > 0:
                weights[row["NOIND"]] = w

    kcal_by_ind: dict[str, float] = {}
    with open(CACHE_DIR / "apports-nut-alim.csv", encoding="utf-8", errors="ignore") as f:
        for row in csv.DictReader(f, delimiter=";"):
            ind = row.get("NOIND")
            k = _to_float(row.get("nutriment2") or row.get("nutriment1"))
            if ind in weights and k is not None:
                kcal_by_ind[ind] = k

    w_sum = 0.0
    kcal_w_sum = 0.0
    kcal_w_tot = 0.0
    grp_w_sums: dict[int, float] = defaultdict(float)

    with open(CACHE_DIR / "conso-gpe-inca3.csv", encoding="utf-8", errors="ignore") as f:
        for row in csv.DictReader(f, delimiter=";"):
            ind = row.get("NOIND")
            w = weights.get(ind or "")
            if not w:
                continue
            w_sum += w
            if ind in kcal_by_ind:
                kcal_w_sum += w * kcal_by_ind[ind]
                kcal_w_tot += w
            for g_idx in range(1, 45):
                val = _to_float(row.get(f"conso_gpe{g_idx}"))
                if val is not None:
                    grp_w_sums[g_idx] += w * val

    if w_sum <= 0:
        return []

    out: list[dict[str, Any]] = []
    for harm, g_list, native_desc in INCA3_HARMONIZED_GROUPS:
        mean_g_day = sum(grp_w_sums[g] for g in g_list) / w_sum
        kg_yr = round(mean_g_day * 365.25 / 1000.0, 3)
        out.append(
            {
                "country_code": "FR",
                "source_org": "ANSES / data.gouv.fr (INCA3 Weighted Adult Survey)",
                "year": 2015,
                "food_group_harmonized": harm,
                "food_item_native": native_desc,
                "consumption_kg_per_capita_yr": kg_yr,
                "expenditure_per_capita": None,
                "expenditure_currency": None,
                "kcal_per_capita_day": round(kcal_w_sum / kcal_w_tot, 1) if harm == "Total Food & Drink" and kcal_w_tot else None,
                "unit_native": "g/day (survey-weighted) -> kg/yr",
                "data_nature": "Observed",
            }
        )

    if kcal_w_tot > 0:
        out.append(
            {
                "country_code": "FR",
                "source_org": "ANSES / data.gouv.fr (INCA3 Weighted Adult Survey)",
                "year": 2015,
                "food_group_harmonized": "Total Diet Energy Intake",
                "food_item_native": "Total food & drink intake incl. alcohol (apports-nut-alim)",
                "consumption_kg_per_capita_yr": None,
                "expenditure_per_capita": None,
                "expenditure_currency": None,
                "kcal_per_capita_day": round(kcal_w_sum / kcal_w_tot, 1),
                "unit_native": "kcal / adult / day",
                "data_nature": "Observed",
            }
        )
    return out


# ---------------------------------------------------------------------------
# 6. PARSE ITALY ISTAT SDMX CSVs (101_1030, AVQ 243/248/227, QNA COICOP)
# ---------------------------------------------------------------------------
ISTAT_AREA_LABELS: dict[str, str] = {
    "IT": "Italy (National)",
    "ITC": "North-West Italy",
    "ITD": "North-East Italy",
    "ITE": "Central Italy",
    "ITF": "South Italy",
    "ITG": "Islands (Sicily & Sardinia)",
    "ITC1": "Piemonte",
    "ITC2": "Valle d'Aosta",
    "ITC3": "Liguria",
    "ITC4": "Lombardia",
    "ITD1": "Provincia Autonoma Bolzano",
    "ITD2": "Provincia Autonoma Trento",
    "ITD3": "Veneto",
    "ITD4": "Friuli-Venezia Giulia",
    "ITD5": "Emilia-Romagna",
    "ITE1": "Toscana",
    "ITE2": "Umbria",
    "ITE3": "Marche",
    "ITE4": "Lazio",
    "ITF1": "Abruzzo",
    "ITF2": "Molise",
    "ITF3": "Campania",
    "ITF4": "Puglia",
    "ITF5": "Basilicata",
    "ITF6": "Calabria",
    "ITG1": "Sicilia",
    "ITG2": "Sardegna",
}

ISTAT_DATA_LABELS: dict[str, str] = {
    "3_BEEF": "Beef consumed at least a few times/week (%)",
    "3_PORK": "Pork consumed at least a few times/week (%)",
    "3_WH_MEAT": "Poultry / white meat at least a few times/week (%)",
    "3_CCUT": "Cold cuts & cured meats daily / few times/week (%)",
    "3_FISH": "Fish consumed at least a few times/week (%)",
    "3_EGG": "Eggs consumed at least a few times/week (%)",
    "3_VEG": "Vegetables consumed daily (%)",
    "3_FRUIT": "Fruit consumed daily (%)",
    "3_GREN": "Leafy greens daily (%)",
    "3_VEG_FRUIT": "Vegetables, greens & fruit daily (%)",
    "3_GE5_PORTION": "5+ daily portions of fruit & vegetables (%)",
    "3_2-4PORTION": "2–4 daily portions of fruit & vegetables (%)",
    "3_1PORTION": "Up to 1 daily portion of fruit & vegetables (%)",
    "OPERATORS_PDOPGITSG": "Certified PDO/PGI/TSG Operators (count)",
    "PROD_PDOPGI": "Certified PDO/PGI Producers (count)",
    "PROCES_PDOPGITSG": "Certified PDO/PGI/TSG Processors (count)",
    "18_BMI_OBESI_1ANNO": "Adult Obesity BMI >= 30 (%)",
    "18_BMI_SOVRA_1ANNO": "Adult Overweight (%)",
    "18_BMI_NORM_1ANNO": "Adult Normal Weight (%)",
}


def parse_istat_italy() -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []

    # 6A. DOP / IGP quality products by NUTS-2 & sector (latest years)
    with open(CACHE_DIR / "istat_it_dop_igp.csv", encoding="utf-8", errors="ignore") as f:
        for row in csv.DictReader(f):
            dt = row.get("DATA_TYPE", "")
            if dt not in {"OPERATORS_PDOPGITSG", "PROD_PDOPGI", "PROCES_PDOPGITSG"}:
                continue
            area = row.get("REF_AREA", "")
            if area not in ISTAT_AREA_LABELS:
                continue
            if row.get("ALTIMETRIC_ZONE", "9") not in {"9", ""}:
                continue
            if row.get("DYNAMIC_OPERATORS", "9") not in {"9", ""}:
                continue
            if row.get("PDO_PGI_TSG_PROD_STATUS", "9") not in {"9", ""}:
                continue
            if row.get("WORKING_PROCESS", "9") not in {"9", ""}:
                continue
            if row.get("SEX", "9") not in {"9", ""}:
                continue
            val = _to_float(row.get("OBS_VALUE"))
            yr = _to_float(row.get("TIME_PERIOD"))
            if val is None or yr is None:
                continue
            out.append(
                {
                    "dataset_code": "101_1030",
                    "domain": "pdo_pgi_operators",
                    "ref_area": ISTAT_AREA_LABELS[area],
                    "indicator_label": ISTAT_DATA_LABELS[dt],
                    "demographic_or_sector": row.get("PDO_PGI_TSG_SECT_PROD", "ALL"),
                    "year": int(yr),
                    "value": round(val, 1),
                    "unit": "operators / count",
                    "source_url": "https://esploradati.istat.it/SDMXWS/rest/data/101_1030/?startPeriod=2018",
                }
            )

    # 6B. AVQ Meat / Fish / Eggs by NUTS-2 region (MEASURE == 'HSC' per 100 people)
    with open(CACHE_DIR / "istat_it_meat_fish_avq.csv", encoding="utf-8", errors="ignore") as f:
        for row in csv.DictReader(f):
            if row.get("MEASURE") != "HSC" or row.get("SEX") != "9" or row.get("EDU_LEV_HIGHEST") != "99" or row.get("LABOUR_PROFESS_STATUS_B") != "99":
                continue
            area = row.get("REF_AREA", "")
            dt = row.get("DATA_TYPE", "")
            if area not in ISTAT_AREA_LABELS or dt not in ISTAT_DATA_LABELS:
                continue
            val = _to_float(row.get("OBS_VALUE"))
            yr = _to_float(row.get("TIME_PERIOD"))
            if val is None or yr is None:
                continue
            out.append(
                {
                    "dataset_code": "83_85_DF_DCCV_AVQ_PERSONE1_243",
                    "domain": "avq_dietary_habits",
                    "ref_area": ISTAT_AREA_LABELS[area],
                    "indicator_label": ISTAT_DATA_LABELS[dt],
                    "demographic_or_sector": "Population age >= 3 (Total)",
                    "year": int(yr),
                    "value": round(val, 2),
                    "unit": "% of population",
                    "source_url": "https://esploradati.istat.it/SDMXWS/rest/data/83_85_DF_DCCV_AVQ_PERSONE1_243/?startPeriod=2018",
                }
            )

    # 6C. AVQ Vegetables & Fruit daily intake by Age (MEASURE == 'HSC')
    with open(CACHE_DIR / "istat_it_veg_fruit_avq.csv", encoding="utf-8", errors="ignore") as f:
        for row in csv.DictReader(f):
            if row.get("MEASURE") != "HSC" or row.get("SEX") != "9" or row.get("EDU_LEV_HIGHEST") != "99" or row.get("LABOUR_PROFESS_STATUS_B") != "99":
                continue
            dt = row.get("DATA_TYPE", "")
            age = row.get("AGE", "")
            if dt not in ISTAT_DATA_LABELS or not age:
                continue
            val = _to_float(row.get("OBS_VALUE"))
            yr = _to_float(row.get("TIME_PERIOD"))
            if val is None or yr is None:
                continue
            out.append(
                {
                    "dataset_code": "83_85_DF_DCCV_AVQ_PERSONE1_248",
                    "domain": "avq_fruit_veg",
                    "ref_area": "Italy (National)",
                    "indicator_label": ISTAT_DATA_LABELS[dt],
                    "demographic_or_sector": f"Age: {age}",
                    "year": int(yr),
                    "value": round(val, 2),
                    "unit": "% of population",
                    "source_url": "https://esploradati.istat.it/SDMXWS/rest/data/83_85_DF_DCCV_AVQ_PERSONE1_248/?startPeriod=2018",
                }
            )

    # 6D. AVQ BMI & Weight (sum THV across mutually exclusive weighing-frequency buckets / total THV)
    bmi_thv: dict[tuple[int, str, str], float] = defaultdict(float)
    with open(CACHE_DIR / "istat_it_bmi_avq.csv", encoding="utf-8", errors="ignore") as f:
        for row in csv.DictReader(f):
            if (
                row.get("MEASURE") != "THV"
                or row.get("REF_AREA") != "IT"
                or row.get("AGE") != "Y_GE18"
                or row.get("EDU_LEV_HIGHEST") != "99"
                or row.get("LABOUR_PROFESS_STATUS_B") != "99"
            ):
                continue
            dt = row.get("DATA_TYPE", "")
            sex = row.get("SEX", "")
            val = _to_float(row.get("OBS_VALUE"))
            yr = _to_float(row.get("TIME_PERIOD"))
            if val is None or yr is None or sex not in {"1", "2", "9"}:
                continue
            yr_int = int(yr)
            if dt.startswith("18_BMI_OBESI_"):
                bmi_thv[(yr_int, sex, "OBESI")] += val
            elif dt.startswith("18_BMI_SOVRA_"):
                bmi_thv[(yr_int, sex, "SOVRA")] += val
            elif dt.startswith("18_BMI_NORM"):
                bmi_thv[(yr_int, sex, "NORM")] += val
            elif dt.startswith("18_FREQ_PESO_"):
                bmi_thv[(yr_int, sex, "TOTAL")] += val

    bmi_labels = {
        "OBESI": "Adult Obesity BMI >= 30 (%)",
        "SOVRA": "Adult Overweight (%)",
        "NORM": "Adult Normal Weight (%)",
    }
    sex_labels = {"1": "Males", "2": "Females", "9": "Total Adults >= 18"}
    for (yr_int, sex, grp_key), tot_val in sorted(
        ((k[0], k[1], k[2]), v) for k, v in bmi_thv.items() if k[2] == "TOTAL" and v > 0
    ):
        sex_lbl = sex_labels[sex]
        for bmi_code, bmi_lbl in bmi_labels.items():
            grp_val = bmi_thv.get((yr_int, sex, bmi_code), 0.0)
            if grp_val <= 0:
                continue
            out.append(
                {
                    "dataset_code": "83_85_DF_DCCV_AVQ_PERSONE1_227",
                    "domain": "avq_bmi",
                    "ref_area": "Italy (National)",
                    "indicator_label": bmi_lbl,
                    "demographic_or_sector": sex_lbl,
                    "year": yr_int,
                    "value": round((grp_val / tot_val) * 100.0, 2),
                    "unit": "% of adults >= 18",
                    "source_url": "https://esploradati.istat.it/SDMXWS/rest/data/83_85_DF_DCCV_AVQ_PERSONE1_227/?startPeriod=2018",
                }
            )

    # 6E. Household Final Consumption Expenditure COICOP 2018 (CP01 Food vs TOT) aggregated annually from latest vintage
    coicop_latest_q: dict[tuple[str, int, int], tuple[tuple[int, int], float]] = {}
    with open(CACHE_DIR / "istat_it_coicop_qna.csv", encoding="utf-8", errors="ignore") as f:
        for row in csv.DictReader(f):
            if row.get("VALUATION") != "V" or row.get("ADJUSTMENT") != "Y":
                continue
            purpose = row.get("EXPEND_PURPOSE_COICOPCOFOG", "")
            if purpose not in {"CP01", "CP02", "CP01_13", "CP11"}:
                continue
            tp = row.get("TIME_PERIOD", "")
            m = re.match(r"^(\d{4})-Q(\d)$", tp)
            ed_m = re.match(r"^(\d{4})M(\d{1,2})$", row.get("EDITION", ""))
            val = _to_float(row.get("OBS_VALUE"))
            if m and ed_m and val is not None:
                yr, qtr = int(m.group(1)), int(m.group(2))
                ed_key = (int(ed_m.group(1)), int(ed_m.group(2)))
                q_key = (purpose, yr, qtr)
                if q_key not in coicop_latest_q or ed_key > coicop_latest_q[q_key][0]:
                    coicop_latest_q[q_key] = (ed_key, val)

    coicop_by_yr: dict[tuple[str, int], list[float]] = defaultdict(list)
    for (purpose, yr, _qtr), (_ed, val) in coicop_latest_q.items():
        coicop_by_yr[(purpose, yr)].append(val)

    coicop_names = {
        "CP01": "CP01 Food & non-alcoholic beverages",
        "CP02": "CP02 Alcoholic beverages & tobacco",
        "CP01_13": "CP01–CP13 Total Household Final Consumption",
        "CP11": "CP11 Restaurants & hotels",
    }
    for (purpose, yr), vals in sorted(coicop_by_yr.items()):
        if len(vals) == 4:
            out.append(
                {
                    "dataset_code": "163_1226_DF_DCCN_QNA1_4",
                    "domain": "coicop_expenditure",
                    "ref_area": "Italy (National Accounts)",
                    "indicator_label": coicop_names[purpose],
                    "demographic_or_sector": "Seasonally Adjusted Current Prices",
                    "year": yr,
                    "value": round(sum(vals), 1),
                    "unit": "EUR million",
                    "source_url": "https://esploradati.istat.it/SDMXWS/rest/data/163_1226_DF_DCCN_QNA1_4/?startPeriod=2019",
                }
            )
    return out


# ---------------------------------------------------------------------------
# 7. PARSE CBS NETHERLANDS & EUROSTAT PAN-EUROPEAN BENCHMARKS
# ---------------------------------------------------------------------------
def _decode_eurostat_json(path: Path) -> list[tuple[dict[str, str], float]]:
    d = json.loads(path.read_text(encoding="utf-8"))
    dims = d["id"]
    sizes = d["size"]
    idx_to_codes: list[list[str]] = []
    for dim in dims:
        cat_idx = d["dimension"][dim]["category"]["index"]
        pairs = sorted(cat_idx.items(), key=lambda x: x[1])
        idx_to_codes.append([k for k, _ in pairs])

    strides = [1] * len(sizes)
    for i in range(len(sizes) - 2, -1, -1):
        strides[i] = strides[i + 1] * sizes[i + 1]

    out: list[tuple[dict[str, str], float]] = []
    for flat_str, raw_val in d.get("value", {}).items():
        val = _to_float(raw_val)
        if val is None:
            continue
        rem = int(flat_str)
        coords: dict[str, str] = {}
        for dim, stride, codes in zip(dims, strides, idx_to_codes):
            pos = rem // stride
            rem = rem % stride
            coords[dim] = codes[pos]
        out.append((coords, val))
    return out


def parse_europe_organic_and_waste(
    mapa_org_rows: list[dict[str, Any]],
    bmel_ss_rows: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    out.extend(mapa_org_rows)
    out.extend(bmel_ss_rows)

    def norm_geo(g: str) -> str:
        if g == "EL":
            return "GR"
        if g == "EU27_2020":
            return "EU27"
        return g

    # Eurostat org_cropar (UAAXK0000 TOTAL organic % of UAA & total HA)
    for coords, val in _decode_eurostat_json(CACHE_DIR / "eurostat_org_cropar.json"):
        if coords.get("crops") != "UAAXK0000" or coords.get("agprdmet") != "TOTAL":
            continue
        unit = coords.get("unit")
        if unit not in {"PC_UAA", "HA"}:
            continue
        yr = int(coords["time"])
        if yr < 2015:
            continue
        out.append(
            {
                "country_code": norm_geo(coords["geo"]),
                "source_org": "Eurostat (org_cropar)",
                "domain": "organic_farming",
                "category": "Total Organic Utilised Agricultural Area Share" if unit == "PC_UAA" else "Total Organic Utilised Agricultural Area",
                "year": yr,
                "value": round(val, 2),
                "unit": "% of UAA" if unit == "PC_UAA" else "hectares",
                "source_url": "https://ec.europa.eu/eurostat/databrowser/view/org_cropar/",
            }
        )

    # Eurostat env_wasfw (KG_HAB across food chain stages)
    nace_labels = {
        "TOT": "Total food waste",
        "EP_HH": "Households",
        "HH": "Households",
        "A01_A03_FOOD": "Primary production (agriculture & fisheries)",
        "C10_C11": "Food & beverage manufacturing",
        "G46_G47_FOOD": "Retail & distribution",
        "I55_I56_N-S_FOOD": "Restaurants & food services",
    }
    for coords, val in _decode_eurostat_json(CACHE_DIR / "eurostat_env_wasfw.json"):
        if coords.get("unit") != "KG_HAB":
            continue
        nace = coords.get("nace_r2", "")
        out.append(
            {
                "country_code": norm_geo(coords["geo"]),
                "source_org": "Eurostat (env_wasfw)",
                "domain": "food_waste",
                "category": nace_labels.get(nace, nace),
                "year": int(coords["time"]),
                "value": round(val, 1),
                "unit": "kg / inhabitant / year",
                "source_url": "https://ec.europa.eu/eurostat/databrowser/view/env_wasfw/",
            }
        )

    # Eurostat hlth_ehis_fv3e (Daily fruit & veg intake total / by education ISCED11)
    portion_labels = {
        "0": "0 daily portions of fruit & vegetables (%)",
        "1-4": "1 to 4 daily portions (%)",
        "GE5": "5+ daily portions (WHO target) (%)",
    }
    for coords, val in _decode_eurostat_json(CACHE_DIR / "eurostat_hlth_ehis_fv3e.json"):
        if coords.get("sex") != "T" or coords.get("age") != "TOTAL":
            continue
        isced = coords.get("isced11", "TOTAL")
        out.append(
            {
                "country_code": norm_geo(coords["geo"]),
                "source_org": "Eurostat EHIS (hlth_ehis_fv3e)",
                "domain": "fruit_veg_intake",
                "category": f"{portion_labels.get(coords['n_portion'], coords['n_portion'])} [{isced}]",
                "year": int(coords["time"]),
                "value": round(val, 1),
                "unit": "% of population",
                "source_url": "https://ec.europa.eu/eurostat/databrowser/view/hlth_ehis_fv3e/",
            }
        )

    # Netherlands CBS 85853NED Organic Agriculture
    cbs_org = json.loads((CACHE_DIR / "cbs_nl_organic_agri.json").read_text(encoding="utf-8")).get("value", [])
    for row in cbs_org:
        m = re.match(r"^(\d{4})", str(row.get("Perioden", "")))
        ha = _to_float(row.get("CultuurgrondTotaal_3"))
        farms = _to_float(row.get("AantalLandbouwbedrijvenTotaal_1"))
        if not m or ha is None:
            continue
        yr = int(m.group(1))
        out.append(
            {
                "country_code": "NL",
                "source_org": "CBS OpenData Netherlands (85853NED)",
                "domain": "organic_farming",
                "category": "Certified Organic Cultivated Land (NL)",
                "year": yr,
                "value": round(ha, 1),
                "unit": "hectares",
                "source_url": "https://opendata.cbs.nl/ODataApi/OData/85853NED/TypedDataSet",
            }
        )
        if farms is not None:
            out.append(
                {
                    "country_code": "NL",
                    "source_org": "CBS OpenData Netherlands (85853NED)",
                    "domain": "organic_farming",
                    "category": "Certified Organic Farms (NL)",
                    "year": yr,
                    "value": round(farms, 0),
                    "unit": "farms",
                    "source_url": "https://opendata.cbs.nl/ODataApi/OData/85853NED/TypedDataSet",
                }
            )

    # Netherlands CBS 85937NED Consumption Price & Volume Index (A047875 Food, drinks & tobacco)
    cbs_con = json.loads((CACHE_DIR / "cbs_nl_consumption_idx.json").read_text(encoding="utf-8")).get("value", [])
    for row in cbs_con:
        if row.get("ConsumptieveBestedingen") != "A047875":
            continue
        m = re.fullmatch(r"(\d{4})JJ00", str(row.get("Perioden", "")))
        vol_idx = _to_float(row.get("Indexcijfer_1"))
        val_idx = _to_float(row.get("Indexcijfers_4"))
        if not m or int(m.group(1)) < 2015:
            continue
        yr = int(m.group(1))
        if vol_idx is not None:
            out.append(
                {
                    "country_code": "NL",
                    "source_org": "CBS OpenData Netherlands (85937NED)",
                    "domain": "household_consumption_index",
                    "category": "Food, Beverages & Tobacco Volume Index (2021=100)",
                    "year": yr,
                    "value": round(vol_idx, 1),
                    "unit": "index 2021=100",
                    "source_url": "https://opendata.cbs.nl/ODataApi/OData/85937NED/TypedDataSet",
                }
            )
        if val_idx is not None:
            out.append(
                {
                    "country_code": "NL",
                    "source_org": "CBS OpenData Netherlands (85937NED)",
                    "domain": "household_consumption_index",
                    "category": "Food, Beverages & Tobacco Value Index (2021=100)",
                    "year": yr,
                    "value": round(val_idx, 1),
                    "unit": "index 2021=100",
                    "source_url": "https://opendata.cbs.nl/ODataApi/OData/85937NED/TypedDataSet",
                }
            )
    return out


# ---------------------------------------------------------------------------
# 8. WRITE PARQUET TABLES & COMPACT ATLAS JSON BUNDLE
# ---------------------------------------------------------------------------
def _write_parquet(rows: list[dict[str, Any]], filename: str) -> tuple[Path, int]:
    out_path = OUT_PQ_DIR / filename
    tmp_json = CACHE_DIR / f"_tmp_{filename}.json"
    tmp_json.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
    con = duckdb.connect()
    try:
        con.execute(f"CREATE TABLE t AS SELECT * FROM read_json_auto('{tmp_json.as_posix()}', sample_size=-1)")
        con.execute(f"COPY t TO '{out_path.as_posix()}' (FORMAT PARQUET, COMPRESSION ZSTD)")
    finally:
        con.close()
        if tmp_json.exists():
            tmp_json.unlink()
    return out_path, len(rows)


def main() -> None:
    print("=== DIETSHIFT ATLAS: STAGE 2 NATIONAL PORTALS LAKEHOUSE BUILDER ===")

    es_nat, es_ccaa = parse_mapa_annual()
    es_sociodem = parse_mapa_sociodem_latest()
    es_subnat = es_ccaa + es_sociodem
    mapa_org = parse_mapa_organic()
    de_cons, bmel_ss = parse_bmel_germany()
    se_cons = parse_sjv_sweden()
    uk_cons, uk_deciles = parse_defra_uk()
    fr_cons = parse_anses_france()
    all_cons = es_nat + de_cons + se_cons + uk_cons + fr_cons

    istat_rows = parse_istat_italy()
    eur_org_waste = parse_europe_organic_and_waste(mapa_org, bmel_ss)

    # Enrich Scrapling harvest manifest into national_portals_catalog.parquet
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    source_meta_stats: dict[str, tuple[str, int, int]] = {
        "mapa_es_annual_2025": ("national_food_consumption_kg", sum(1 for r in es_nat if r["year"] == 2025) + len(es_ccaa), 2025),
        "mapa_es_annual_2024": ("national_food_consumption_kg", sum(1 for r in es_nat if r["year"] == 2024), 2024),
        "mapa_es_ccaa_latest": ("mapa_spain_subnational_food", len(es_ccaa), 2026),
        "mapa_es_sociodem_latest": ("mapa_spain_subnational_food", len(es_sociodem), 2026),
        "mapa_es_organic_2025": ("europe_organic_food_waste", len(mapa_org), 2025),
        "bmel_de_per_capita_kg": ("national_food_consumption_kg", len(de_cons), 2024),
        "bmel_de_self_sufficiency": ("europe_organic_food_waste", len(bmel_ss), 2024),
        "sjv_se_food_consumption_kg": ("national_food_consumption_kg", len(se_cons), 2024),
        "defra_uk_hh_consumption": ("national_food_consumption_kg", len(uk_cons), 2024),
        "defra_uk_eid_consumption": ("national_portals_atlas.json", len(uk_deciles), 2024),
        "anses_fr_inca3_groups": ("national_food_consumption_kg", len(fr_cons), 2015),
        "istat_it_dop_igp": ("istat_italy_diet_quality", sum(1 for r in istat_rows if r["dataset_code"] == "101_1030"), 2022),
        "istat_it_meat_fish_avq": ("istat_italy_diet_quality", sum(1 for r in istat_rows if r["dataset_code"] == "83_85_DF_DCCV_AVQ_PERSONE1_243"), 2025),
        "istat_it_veg_fruit_avq": ("istat_italy_diet_quality", sum(1 for r in istat_rows if r["dataset_code"] == "83_85_DF_DCCV_AVQ_PERSONE1_248"), 2025),
        "istat_it_bmi_avq": ("istat_italy_diet_quality", sum(1 for r in istat_rows if r["dataset_code"] == "83_85_DF_DCCV_AVQ_PERSONE1_227"), 2025),
        "istat_it_coicop_qna": ("istat_italy_diet_quality", sum(1 for r in istat_rows if r["dataset_code"] == "163_1226_DF_DCCN_QNA1_4"), 2025),
        "cbs_nl_organic_agri": ("europe_organic_food_waste", sum(1 for r in eur_org_waste if r["country_code"] == "NL" and r["domain"] == "organic_farming"), 2025),
        "cbs_nl_consumption_idx": ("europe_organic_food_waste", sum(1 for r in eur_org_waste if r["country_code"] == "NL" and r["domain"] == "household_consumption_index"), 2025),
        "eurostat_org_cropar": ("europe_organic_food_waste", sum(1 for r in eur_org_waste if "org_cropar" in r["source_org"]), 2024),
        "eurostat_env_wasfw": ("europe_organic_food_waste", sum(1 for r in eur_org_waste if "env_wasfw" in r["source_org"]), 2024),
        "eurostat_hlth_ehis_fv3e": ("europe_organic_food_waste", sum(1 for r in eur_org_waste if "hlth_ehis_fv3e" in r["source_org"]), 2019),
    }

    catalog_rows: list[dict[str, Any]] = []
    for rec in manifest:
        sid = rec["source_id"]
        target_pq, row_cnt, max_yr = source_meta_stats.get(sid, ("raw_cache_reference", 0, 2025))
        catalog_rows.append(
            {
                "source_id": sid,
                "country_code": rec["country_code"],
                "source_org": rec["source_org"],
                "dataset_title": rec["dataset_title"],
                "url": rec["url"],
                "format": rec["format"],
                "http_status": rec["http_status"],
                "bytes": rec["bytes"],
                "sha256": rec["sha256"],
                "fetched_at_utc": rec["fetched_at_utc"],
                "license": rec["license"],
                "row_count": row_cnt,
                "latest_year": max_yr,
                "target_parquet": target_pq,
            }
        )

    outputs = [
        _write_parquet(all_cons, "national_food_consumption_kg.parquet"),
        _write_parquet(istat_rows, "istat_italy_diet_quality.parquet"),
        _write_parquet(es_subnat, "mapa_spain_subnational_food.parquet"),
        _write_parquet(eur_org_waste, "europe_organic_food_waste.parquet"),
        _write_parquet(catalog_rows, "national_portals_catalog.parquet"),
    ]
    for p, n in outputs:
        pf = pq.ParquetFile(p)
        print(f"  [PQ] {p.name:40s} | {pf.metadata.num_rows:6,d} rows | {pf.metadata.num_columns:2d} cols | {p.stat().st_size:9,d} B")

    # Build UI JSON bundle: latest values + multi-year highlights for fast zero-latency client rendering
    latest_cons_by_country_group: dict[tuple[str, str], dict[str, Any]] = {}
    for r in all_cons:
        if r["consumption_kg_per_capita_yr"] is None:
            continue
        k = (r["country_code"], r["food_group_harmonized"])
        if k not in latest_cons_by_country_group or r["year"] > latest_cons_by_country_group[k]["year"]:
            latest_cons_by_country_group[k] = r

    # Multi-year consumption trajectories (2015..2025) for core harmonized groups
    core_groups = {
        "Meat & Charcuterie", "Fish & Seafood", "Eggs", "Cheese",
        "Liquid Milk & Dairy Drinks", "Fresh Vegetables", "Fresh Fruit",
        "Pulses & Legumes", "Potatoes & Tubers", "Bread & Bakery", "Fats & Oils",
    }
    cons_series = [r for r in all_cons if r["food_group_harmonized"] in core_groups and r["year"] >= 2015]

    # Latest ISTAT summary slices (National trends 2018-2025 + latest NUTS-2 regional meat/fish + PDO/PGI operators)
    istat_regional_avq = [
        r for r in istat_rows
        if r["domain"] == "avq_dietary_habits" and r["year"] >= 2024
    ]
    istat_fv_bmi = [
        r for r in istat_rows
        if r["domain"] in {"avq_fruit_veg", "avq_bmi", "coicop_expenditure"}
        and (r["domain"] != "avq_fruit_veg" or r["demographic_or_sector"] in {"Age: Y_GE3", "Age: Y25-34", "Age: Y65-74"})
    ]
    istat_dop_summary = [
        r for r in istat_rows
        if r["domain"] == "pdo_pgi_operators" and r["year"] >= 2021 and r["indicator_label"] == "Certified PDO/PGI/TSG Operators (count)"
    ]

    # Eurostat latest EU comparison slices
    eur_latest_org: dict[str, dict[str, Any]] = {}
    eur_latest_waste: dict[tuple[str, str], dict[str, Any]] = {}
    eur_latest_fv: dict[tuple[str, str], dict[str, Any]] = {}
    for r in eur_org_waste:
        if r["domain"] == "organic_farming" and r["unit"] == "% of UAA":
            cc = r["country_code"]
            if cc not in eur_latest_org or r["year"] > eur_latest_org[cc]["year"]:
                eur_latest_org[cc] = r
        elif r["domain"] == "food_waste":
            k = (r["country_code"], r["category"])
            if k not in eur_latest_waste or r["year"] > eur_latest_waste[k]["year"]:
                eur_latest_waste[k] = r
        elif r["domain"] == "fruit_veg_intake" and "[TOTAL]" in r["category"]:
            k = (r["country_code"], r["category"])
            if k not in eur_latest_fv or r["year"] > eur_latest_fv[k]["year"]:
                eur_latest_fv[k] = r

    atlas_payload = {
        "metadata": {
            "title": "Official European National Food, Nutrition & Statistical Portals Lakehouse (D4Vinci Scrapling)",
            "harvester": "D4Vinci Scrapling 0.5.1",
            "countries_covered": sorted({r["country_code"] for r in catalog_rows}),
            "total_scraped_assets": len(catalog_rows),
            "http_200_assets": sum(1 for r in catalog_rows if r["http_status"] == 200),
            "total_parquet_rows": sum(n for _, n in outputs),
            "tables": {
                "national_food_consumption_kg": len(all_cons),
                "istat_italy_diet_quality": len(istat_rows),
                "mapa_spain_subnational_food": len(es_subnat),
                "europe_organic_food_waste": len(eur_org_waste),
                "national_portals_catalog": len(catalog_rows),
            },
        },
        "cross_country_latest": sorted(latest_cons_by_country_group.values(), key=lambda x: (x["food_group_harmonized"], x["country_code"])),
        "cross_country_series": cons_series,
        "mapa_spain_ccaa": es_ccaa,
        "mapa_spain_sociodem": es_sociodem,
        "mapa_spain_organic_2025": mapa_org,
        "istat_italy_regional_avq": istat_regional_avq,
        "istat_italy_fv_bmi_coicop": istat_fv_bmi,
        "istat_italy_pdo_operators": istat_dop_summary,
        "uk_defra_income_deciles": uk_deciles,
        "europe_organic_share_latest": sorted(eur_latest_org.values(), key=lambda x: -x["value"]),
        "europe_food_waste_latest": list(eur_latest_waste.values()),
        "europe_fruit_veg_latest": list(eur_latest_fv.values()),
        "bmel_de_self_sufficiency": bmel_ss,
        "nl_cbs_indices": [r for r in eur_org_waste if r["country_code"] == "NL"],
        "harvest_catalog": catalog_rows,
    }
    OUT_JSON.write_text(json.dumps(atlas_payload, ensure_ascii=False), encoding="utf-8")
    print(f"  [JSON] {OUT_JSON.name}: {OUT_JSON.stat().st_size:,d} bytes")


if __name__ == "__main__":
    main()
