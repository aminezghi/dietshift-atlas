"""
build_consumer_behavior_enrichment.py
=====================================
Generates open-licensed (Track A) empirical Section III Consumer Behavior
bundles & DuckDB Parquet table from official government portals:
  1. public/data/consumer_open_infodemiology.json
     - Open Wikimedia language trajectories & 8-country longitudinal attention
       indices (without Track B Qualigeo/HN/RSS payloads).
  2. public/data/consumer_behavior_deep_atlas.json
  3. public/data/parquet_national/mapa_spain_channels_lifecycle.parquet
     - MAPA Spain 2025 household retail channel shares, value, volume & penetration
     - MAPA Spain 2025 household lifecycle, age, socioeconomic & urbanicity kg/capita
     - Eurostat EHIS education-to-diet equity gradient (ED0-2 vs ED5-8 across 25 EU states)
     - Eurostat household vs supply-chain food waste across EU-27
     - ISTAT Italy longitudinal dietary habits & BMI trends (2018-2025)
     - UK DEFRA income deciles (D1-D10, 2024-25)

Does NOT alter any existing file inside `public/data/parquet/`.
"""

from __future__ import annotations

import json
import re
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

import duckdb
import openpyxl
import pyarrow.parquet as pq

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "public" / "data"
NAT_PQ_DIR = DATA_DIR / "parquet_national"
MAPA_XLSX = ROOT / "scripts" / ".raw_cache" / "national_portals" / "mapa_annual_2025.xlsx"

OUT_INFODEM = DATA_DIR / "consumer_open_infodemiology.json"
OUT_DEEP_JSON = DATA_DIR / "consumer_behavior_deep_atlas.json"
OUT_PQ = NAT_PQ_DIR / "mapa_spain_channels_lifecycle.parquet"

MAPA_FOOD_CATS: dict[str, str] = {
    ".TOTAL ALIMENTACION": "Total Household Food & Drink",
    ".T.ALIMENT.ECOLOGICOS": "Organic Food Total (Eco)",
    ".T.ALIMENT.SIN GLUTEN": "Gluten-Free Food Total",
    "T.HORTALIZAS FRESCAS": "Fresh Vegetables",
    "T.FRUTAS FRESCAS": "Fresh Fruit",
    "LEGUMBRES": "Pulses & Legumes",
    "TOTAL ACEITES OLIVA": "Olive Oil",
    "TOTAL CARNE": "Meat & Charcuterie",
    "TOTAL PESCA": "Fish & Seafood",
}

CHANNEL_LABELS: dict[str, str] = {
    "SUPERMERCADO": "Supermarket",
    "HIPERMERCADO": "Hypermarket",
    "TIENDA TRADICIONAL": "Traditional Store (All)",
    "CARNICERIA/CHARCUT": "Butcher & Charcuterie",
    "PESCADERIAS": "Fishmonger",
    "VERDULERIA/FRUTERIA": "Greengrocer / Fruit Shop",
    "PANADERIAS": "Bakery",
    "MERCADOS & PLAZAS": "Municipal Market Hall",
    "HERBORISTERIAS": "Herboristería / Health Shop",
    "E-COMMERCE": "E-Commerce (Online Grocery)",
    "COMPRA DIRECTA PRODUCTOR": "Direct from Producer",
    "AUTOCONSUMO (C.PROPIA)": "Self-Consumption / Own Garden",
    "ECONOMATO/COOPERATIVA": "Food Cooperative",
    "MERCADILLOS/AMBULANTES": "Street / Farmers Market",
}

SEGMENT_GROUPS: dict[str, tuple[str, str]] = {
    "NIVEL ALTO": ("socioeconomic_class", "High Income / Upper Class"),
    "NIVEL MEDIO-ALTO": ("socioeconomic_class", "Upper-Middle Class"),
    "NIVEL MEDIO": ("socioeconomic_class", "Middle Class"),
    "NIVEL MEDIO-BAJO": ("socioeconomic_class", "Lower-Middle Class"),
    "NIVEL BAJO": ("socioeconomic_class", "Low Income / Lower Class"),
    "- 35 AÑOS": ("buyer_age", "Age < 35"),
    "35 A 49 AÑOS": ("buyer_age", "Age 35–49"),
    "50 A 64 AÑOS": ("buyer_age", "Age 50–64"),
    "65 Y MAS AÑOS": ("buyer_age", "Age 65+"),
    "JOVENES INDEPENDIENTES": ("household_lifecycle", "Young Independent Households"),
    "PAREJ.JOVENES SIN HIJOS": ("household_lifecycle", "Young Couples Without Children"),
    "PAREJ.CON HIJOS PEQUEÑOS": ("household_lifecycle", "Couples w/ Young Children"),
    "PAREJ.CON HIJOS EDAD MEDIA": ("household_lifecycle", "Couples w/ School-Age Children"),
    "PAREJ.CON HIJOS MAYORES": ("household_lifecycle", "Couples w/ Adult Children"),
    "HOGARES MONOPARENTALES": ("household_lifecycle", "Single-Parent Households"),
    "PAREJAS ADULTAS SIN HIJOS": ("household_lifecycle", "Older Couples Without Children"),
    "ADULTOS INDEPENDIENTES": ("household_lifecycle", "Independent Adult Singles"),
    "RETIRADOS": ("household_lifecycle", "Retired Households"),
    "< 2000 HABIT.": ("urbanicity", "Rural (< 2k inhabitants)"),
    "2000 A 10000": ("urbanicity", "Small Town (2k–10k)"),
    "10001 A 100000": ("urbanicity", "Medium City (10k–100k)"),
    "100001 A 500000": ("urbanicity", "Large City (100k–500k)"),
    "+ DE 500000": ("urbanicity", "Metropolis (> 500k)"),
}


def _clean(val: Any) -> str:
    return re.sub(r"\s+", " ", str(val or "").replace("\xa0", " ")).strip()


def _num(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        return float(val)
    except (TypeError, ValueError):
        return None


def build_open_infodemiology() -> dict[str, Any]:
    pulse_path = DATA_DIR / "consumer_behavior_pulse.json"
    pulse = json.loads(pulse_path.read_text(encoding="utf-8"))
    payload = {
        "generated_at": pulse.get("generated_at", "2026-11-09"),
        "license": "CC-BY 4.0 / Wikimedia CC-BY-SA / Eurostat CC-BY 4.0",
        "wikimedia_annual_views": pulse.get("wikimedia_annual_views", {}),
        "wikimedia_language_totals": pulse.get("wikimedia_language_totals", {}),
        "longitudinal_pulse": pulse.get("longitudinal_pulse", []),
    }
    OUT_INFODEM.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    print(
        f"  [JSON] {OUT_INFODEM.name}: {OUT_INFODEM.stat().st_size:,d} B "
        f"(langs={len(payload['wikimedia_language_totals'])}, pulse={len(payload['longitudinal_pulse'])})"
    )
    return payload


def parse_mapa_channels_and_lifecycle() -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    wb = openpyxl.load_workbook(MAPA_XLSX, read_only=True, data_only=True)

    # 1. Channels
    chan_sheets: dict[str, dict[str, dict[str, float | None]]] = {}
    for sh in ("CANALES VALOR", "CANALES VOLUMEN", "CANALES PENETRACION"):
        rows = list(wb[sh].iter_rows(values_only=True))
        hdr = [_clean(c) for c in rows[2]]
        by_cat: dict[str, dict[str, float | None]] = {}
        for r in rows[3:]:
            cat_raw = _clean(r[0])
            if cat_raw not in MAPA_FOOD_CATS:
                continue
            by_cat[cat_raw] = {hdr[i]: _num(r[i]) for i in range(1, min(len(hdr), len(r))) if hdr[i]}
        chan_sheets[sh] = by_cat

    val_map = chan_sheets["CANALES VALOR"]
    vol_map = chan_sheets["CANALES VOLUMEN"]
    pen_map = chan_sheets["CANALES PENETRACION"]

    channel_rows: list[dict[str, Any]] = []
    pq_rows: list[dict[str, Any]] = []

    for cat_raw, cat_en in MAPA_FOOD_CATS.items():
        tot_val = val_map.get(cat_raw, {}).get("T.ESPAÑA")
        tot_vol = vol_map.get(cat_raw, {}).get("T.ESPAÑA")
        for ch_es, ch_en in CHANNEL_LABELS.items():
            v_eur_k = val_map.get(cat_raw, {}).get(ch_es)
            v_vol_k = vol_map.get(cat_raw, {}).get(ch_es)
            pen = pen_map.get(cat_raw, {}).get(ch_es)
            if v_eur_k is None and pen is None:
                continue
            val_share = round((v_eur_k / tot_val) * 100.0, 2) if (v_eur_k is not None and tot_val) else None
            vol_share = round((v_vol_k / tot_vol) * 100.0, 2) if (v_vol_k is not None and tot_vol) else None
            rec = {
                "record_type": "channel",
                "dimension": "retail_channel",
                "segment_code": ch_es,
                "segment_label": ch_en,
                "food_category": cat_en,
                "value_eur_million": round(v_eur_k / 1000.0, 2) if v_eur_k is not None else None,
                "value_share_pct": val_share,
                "volume_tonnes": round(v_vol_k, 1) if v_vol_k is not None else None,
                "volume_share_pct": vol_share,
                "penetration_pct": round(pen, 2) if pen is not None else None,
                "kg_per_capita_yr": None,
                "source_year": 2025,
            }
            channel_rows.append(rec)
            pq_rows.append(rec)

    # 2. Lifecycle, Age, Socioeconomic & Urbanicity
    sc_rows = list(wb["SOCIOECONÓMICO CONSUMOXCÁPITA"].iter_rows(values_only=True))
    wb.close()
    sc_hdr = [_clean(c) for c in sc_rows[2]]
    lifecycle_rows: list[dict[str, Any]] = []

    for r in sc_rows[3:]:
        cat_raw = _clean(r[0])
        if cat_raw not in MAPA_FOOD_CATS:
            continue
        cat_en = MAPA_FOOD_CATS[cat_raw]
        nat_kg = _num(r[1])
        for idx in range(2, min(len(sc_hdr), len(r))):
            seg_es = sc_hdr[idx]
            if seg_es not in SEGMENT_GROUPS:
                continue
            kg_yr = _num(r[idx])
            if kg_yr is None:
                continue
            dim, seg_en = SEGMENT_GROUPS[seg_es]
            idx_vs_spain = round((kg_yr / nat_kg) * 100.0, 1) if nat_kg else None
            rec = {
                "record_type": "lifecycle_segment",
                "dimension": dim,
                "segment_code": seg_es,
                "segment_label": seg_en,
                "food_category": cat_en,
                "value_eur_million": None,
                "value_share_pct": idx_vs_spain,
                "volume_tonnes": None,
                "volume_share_pct": None,
                "penetration_pct": None,
                "kg_per_capita_yr": round(kg_yr, 3),
                "source_year": 2025,
            }
            lifecycle_rows.append(rec)
            pq_rows.append(rec)

    return channel_rows, lifecycle_rows, pq_rows


def extract_eurostat_and_istat_slices() -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    eur_rows = pq.read_table(NAT_PQ_DIR / "europe_organic_food_waste.parquet").to_pylist()
    istat_rows = pq.read_table(NAT_PQ_DIR / "istat_italy_diet_quality.parquet").to_pylist()

    # 1. Eurostat EHIS 5+ daily portions & 0 portions by education ISCED 0-2, 3-4, 5-8
    ehis_by_cc: dict[str, dict[str, float]] = defaultdict(dict)
    for r in eur_rows:
        if r["domain"] != "fruit_veg_intake" or r["year"] != 2019:
            continue
        cat = r["category"]
        cc = r["country_code"]
        m_isced = re.search(r"\[(TOTAL|ED0-2|ED3_4|ED5-8)\]$", cat)
        if not m_isced:
            continue
        lvl = m_isced.group(1)
        if cat.startswith("5+ daily"):
            ehis_by_cc[cc][f"ge5_{lvl}"] = r["value"]
        elif cat.startswith("0 daily"):
            ehis_by_cc[cc][f"zero_{lvl}"] = r["value"]

    ehis_list: list[dict[str, Any]] = []
    for cc, vals in sorted(ehis_by_cc.items()):
        ge5_low = vals.get("ge5_ED0-2")
        ge5_mid = vals.get("ge5_ED3_4")
        ge5_high = vals.get("ge5_ED5-8")
        gap = round(ge5_high - ge5_low, 1) if (ge5_high is not None and ge5_low is not None) else None
        ehis_list.append(
            {
                "country_code": cc,
                "year": 2019,
                "ge5_total_pct": vals.get("ge5_TOTAL"),
                "ge5_ed0_2_pct": ge5_low,
                "ge5_ed3_4_pct": ge5_mid,
                "ge5_ed5_8_pct": ge5_high,
                "zero_portions_total_pct": vals.get("zero_TOTAL"),
                "zero_ed0_2_pct": vals.get("zero_ED0-2"),
                "zero_ed5_8_pct": vals.get("zero_ED5-8"),
                "education_equity_gap_pts": gap,
            }
        )

    # 2. Eurostat Food Waste (Households vs Total) latest year per country
    waste_latest: dict[tuple[str, str], tuple[int, float]] = {}
    for r in eur_rows:
        if r["domain"] != "food_waste":
            continue
        k = (r["country_code"], r["category"])
        if k not in waste_latest or r["year"] > waste_latest[k][0]:
            waste_latest[k] = (r["year"], r["value"])

    waste_by_cc: dict[str, dict[str, Any]] = defaultdict(dict)
    for (cc, cat), (yr, val) in waste_latest.items():
        waste_by_cc[cc]["country_code"] = cc
        waste_by_cc[cc]["year"] = yr
        if cat in {"Households", "HH", "EP_HH"}:
            waste_by_cc[cc]["households_kg_capita"] = val
        elif cat == "Total food waste":
            waste_by_cc[cc]["total_kg_capita"] = val
        elif cat == "Restaurants & food services":
            waste_by_cc[cc]["restaurants_kg_capita"] = val
        elif cat == "Retail & distribution":
            waste_by_cc[cc]["retail_kg_capita"] = val

    waste_timeseries: list[dict[str, Any]] = []
    waste_by_cc_yr: dict[tuple[str, int], dict[str, Any]] = {}
    for r in eur_rows:
        if r["domain"] != "food_waste":
            continue
        key = (r["country_code"], int(r["year"]))
        rec = waste_by_cc_yr.setdefault(key, {"country_code": r["country_code"], "year": int(r["year"])})
        cat = r["category"]
        if cat in {"Households", "HH", "EP_HH"}:
            rec["households_kg_capita"] = r["value"]
        elif cat == "Total food waste":
            rec["total_kg_capita"] = r["value"]
        elif cat == "Restaurants & food services":
            rec["restaurants_kg_capita"] = r["value"]
        elif cat == "Retail & distribution":
            rec["retail_kg_capita"] = r["value"]
    for rec in waste_by_cc_yr.values():
        hh = rec.get("households_kg_capita")
        tot = rec.get("total_kg_capita")
        rec["household_share_pct"] = round((hh / tot) * 100.0, 1) if (hh is not None and tot) else None
        waste_timeseries.append(rec)
    waste_timeseries.sort(key=lambda x: (x["country_code"], x["year"]))

    waste_list: list[dict[str, Any]] = []
    for cc, obj in sorted(waste_by_cc.items()):
        hh = obj.get("households_kg_capita")
        tot = obj.get("total_kg_capita")
        obj["household_share_pct"] = round((hh / tot) * 100.0, 1) if (hh is not None and tot) else None
        waste_list.append(obj)
    waste_list.sort(key=lambda x: -(x.get("households_kg_capita") or 0.0))

    # 3. ISTAT longitudinal national dietary habits & BMI (2018-2025)
    istat_trends = [
        r
        for r in istat_rows
        if r["ref_area"] == "Italy (National)"
        and r["domain"] in {"avq_dietary_habits", "avq_fruit_veg", "avq_bmi"}
        and (
            r["domain"] != "avq_fruit_veg"
            or r["demographic_or_sector"] in {"Age: Y_GE3", "Age: Y25-34", "Age: Y65-74"}
        )
        and (r["domain"] != "avq_bmi" or r["demographic_or_sector"] == "Total Adults >= 18")
    ]

    return ehis_list, waste_list, waste_timeseries, istat_trends


def _write_parquet(rows: list[dict[str, Any]], path: Path) -> None:
    tmp = path.parent / f"_tmp_{path.name}.json"
    tmp.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
    con = duckdb.connect()
    try:
        con.execute(f"CREATE TABLE t AS SELECT * FROM read_json_auto('{tmp.as_posix()}', sample_size=-1)")
        con.execute(f"COPY t TO '{path.as_posix()}' (FORMAT PARQUET, COMPRESSION ZSTD)")
    finally:
        con.close()
        if tmp.exists():
            tmp.unlink()
    pf = pq.ParquetFile(path)
    print(f"  [PQ] {path.name}: {pf.metadata.num_rows:,d} rows, {pf.metadata.num_columns} cols ({path.stat().st_size:,d} B)")


def main() -> None:
    print("=== BUILDING TRACK A CONSUMER BEHAVIOR ENRICHMENT (SECTION III) ===")
    build_open_infodemiology()
    channels, lifecycle, pq_rows = parse_mapa_channels_and_lifecycle()
    _write_parquet(pq_rows, OUT_PQ)

    ehis_list, waste_list, waste_timeseries, istat_trends = extract_eurostat_and_istat_slices()
    nat_atlas = json.loads((DATA_DIR / "national_portals_atlas.json").read_text(encoding="utf-8"))

    deep_bundle = {
        "metadata": {
            "title": "Observed European Consumer Behavior: Channels, Lifecycles, Education Gradient & Food Waste",
            "license": "Open Government Track A (MAPA Ley 37/2007, Eurostat CC-BY 4.0, ISTAT CC-BY 4.0, DEFRA OGL v3.0)",
            "counts": {
                "mapa_channel_records": len(channels),
                "mapa_lifecycle_records": len(lifecycle),
                "eurostat_ehis_countries": len(ehis_list),
                "eurostat_waste_countries": len(waste_list),
                "eurostat_waste_timeseries_rows": len(waste_timeseries),
                "istat_habit_trend_points": len(istat_trends),
                "defra_income_deciles": len(nat_atlas.get("uk_defra_income_deciles", [])),
            },
        },
        "mapa_channels_2025": channels,
        "mapa_lifecycle_2025": lifecycle,
        "eurostat_ehis_education_2019": ehis_list,
        "eurostat_food_waste_latest": waste_list,
        "eurostat_food_waste_timeseries": waste_timeseries,
        "istat_national_habit_trends": istat_trends,
        "uk_defra_income_deciles": nat_atlas.get("uk_defra_income_deciles", []),
    }
    OUT_DEEP_JSON.write_text(json.dumps(deep_bundle, ensure_ascii=False), encoding="utf-8")
    print(f"  [JSON] {OUT_DEEP_JSON.name}: {OUT_DEEP_JSON.stat().st_size:,d} B")


if __name__ == "__main__":
    main()
