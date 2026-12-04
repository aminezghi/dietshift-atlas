"""
build_consumer_big_data_trends.py
=================================
Harvests 5 live, open-licensed (Track A) big-data consumer trend streams mapping
healthy & sustainable diet transitions across Europe:
  1. Open Food Facts & Open Prices Retail Telemetry (~5.1M SKUs, ~353k receipts) — ODbL 1.0
  2. Wikimedia Multilingual Monthly Attention Stream (2018-01..2026-10, 8 EU langs x 8 themes) — CC-BY-SA 4.0
  3. Eurostat Live SDMX Diet Equity (hlth_ehis_fv3i income quintiles, hlth_ehis_fv3u urbanisation)
     & 10-Year Monthly Food-Inflation Divergence (prc_hicp_midx, 2015=100) — CC-BY 4.0
  4. FAOSTAT via Our World in Data Protein & Meat Transition (1961..latest, 8 European countries) — CC-BY 4.0
  5. OpenAlex 250M+ Works Research & Consumer-Trend Velocity (2015-2026, via openalex_cli.py) — CC0 1.0

Outputs (Track A only; never touches public/data/parquet/*.parquet):
  - public/data/consumer_big_data_trends.json
  - public/data/parquet_national/consumer_open_retail_telemetry.parquet
  - public/data/parquet_national/consumer_wikimedia_monthly_trends.parquet
  - public/data/parquet_national/consumer_hicp_food_divergence.parquet
"""

from __future__ import annotations

import csv
import datetime as dt
import io
import json
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path
from typing import Any

import duckdb
import pyarrow as pa
import pyarrow.parquet as pq

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "public" / "data"
NAT_PQ_DIR = DATA_DIR / "parquet_national"
NAT_PQ_DIR.mkdir(parents=True, exist_ok=True)

OUT_JSON = DATA_DIR / "consumer_big_data_trends.json"
OUT_PQ_RETAIL = NAT_PQ_DIR / "consumer_open_retail_telemetry.parquet"
OUT_PQ_WIKI = NAT_PQ_DIR / "consumer_wikimedia_monthly_trends.parquet"
OUT_PQ_HICP = NAT_PQ_DIR / "consumer_hicp_food_divergence.parquet"

OPENALEX_CLI = (
    Path.home()
    / ".gemini"
    / "config"
    / "plugins"
    / "science"
    / "skills"
    / "literature_search_openalex"
    / "scripts"
    / "openalex_cli.py"
)

HEADERS = {
    "User-Agent": "DietShiftAtlas-BigDataHarvester/1.0 (https://github.com/aminezghi/dietshift-atlas)"
}


def fetch_url_text(url: str, retries: int = 4, timeout: int = 30) -> str:
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read().decode("utf-8")
        except urllib.error.HTTPError as exc:
            last_err = exc
            if exc.code == 404:
                raise
            time.sleep(0.6 * (2 ** attempt))
        except Exception as exc:
            last_err = exc
            time.sleep(0.6 * (2 ** attempt))
    raise RuntimeError(f"Failed fetching {url}: {last_err}")


def fetch_json(url: str, retries: int = 4, timeout: int = 30) -> Any:
    return json.loads(fetch_url_text(url, retries=retries, timeout=timeout))


# ---------------------------------------------------------------------------
# 1. Open Food Facts & Open Prices Real-World Retail Telemetry (ODbL 1.0)
# ---------------------------------------------------------------------------
def harvest_open_retail_telemetry() -> tuple[dict[str, Any], list[dict[str, Any]]]:
    print("[1/5] Harvesting Open Food Facts & Open Prices retail telemetry...")
    stats = fetch_json("https://prices.openfoodfacts.org/api/v1/stats")

    def op_product_total(extra_qs: str = "") -> int:
        qs = f"{extra_qs}&size=1" if extra_qs else "size=1"
        d = fetch_json(f"https://prices.openfoodfacts.org/api/v1/products?{qs}")
        return int(d["total"])

    def op_price_total(extra_qs: str = "") -> int:
        qs = f"{extra_qs}&size=1" if extra_qs else "size=1"
        d = fetch_json(f"https://prices.openfoodfacts.org/api/v1/prices?{qs}")
        return int(d["total"])

    all_products = op_product_total("")
    all_scan10 = op_product_total("unique_scans_n__gte=10")
    all_scan50 = op_product_total("unique_scans_n__gte=50")
    all_prices = op_price_total("")
    all_prices_disc = op_price_total("price_is_discounted=true")

    pq_rows: list[dict[str, Any]] = []

    def query_product_breakdown(dimension: str, param: str, pairs: list[tuple[str, str]]) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for key, label in pairs:
            enc = urllib.parse.quote(str(key))
            tot = op_product_total(f"{param}={enc}")
            s10 = op_product_total(f"{param}={enc}&unique_scans_n__gte=10")
            s50 = op_product_total(f"{param}={enc}&unique_scans_n__gte=50")
            cat_pct = round(100.0 * tot / all_products, 2) if all_products else 0.0
            scan10_pct = round(100.0 * s10 / all_scan10, 2) if all_scan10 else 0.0
            scan50_pct = round(100.0 * s50 / all_scan50, 2) if all_scan50 else 0.0
            over_idx = round(scan50_pct / cat_pct, 3) if cat_pct > 0 else 0.0
            row = {
                "dimension": dimension,
                "key": str(key),
                "label": label,
                "catalog_total": tot,
                "scan10_total": s10,
                "scan50_total": s50,
                "catalog_share_pct": cat_pct,
                "scan10_share_pct": scan10_pct,
                "scan50_share_pct": scan50_pct,
                "consumer_scan_over_index": over_idx,
            }
            out.append(row)
            pq_rows.append(
                {
                    "record_type": "product_supply_vs_scan",
                    "dimension": dimension,
                    "segment_key": str(key),
                    "segment_label": label,
                    "catalog_or_price_total": tot,
                    "scan10_or_discounted_total": s10,
                    "scan50_count": s50,
                    "catalog_share_pct": cat_pct,
                    "high_scan_or_discount_pct": scan50_pct,
                    "over_index_ratio": over_idx,
                }
            )
            time.sleep(0.05)
        return out

    nova_breakdown = query_product_breakdown(
        "nova_group",
        "nova_group",
        [
            ("1", "NOVA 1 — Unprocessed / Minimally Processed"),
            ("2", "NOVA 2 — Culinary Ingredients"),
            ("3", "NOVA 3 — Processed Foods"),
            ("4", "NOVA 4 — Ultra-Processed Foods (UPF)"),
        ],
    )
    nutriscore_breakdown = query_product_breakdown(
        "nutriscore_grade",
        "nutriscore_grade",
        [
            ("a", "Nutri-Score A (Highest Nutritional Quality)"),
            ("b", "Nutri-Score B"),
            ("c", "Nutri-Score C"),
            ("d", "Nutri-Score D"),
            ("e", "Nutri-Score E (Lowest Nutritional Quality)"),
        ],
    )
    ecoscore_breakdown = query_product_breakdown(
        "ecoscore_grade",
        "ecoscore_grade",
        [
            ("a", "Eco-Score / Green-Score A (Lowest Footprint)"),
            ("b", "Eco-Score B"),
            ("c", "Eco-Score C"),
            ("d", "Eco-Score D"),
            ("e", "Eco-Score E (Highest Footprint)"),
        ],
    )
    label_breakdown = query_product_breakdown(
        "sustainability_label",
        "labels_tags__contains",
        [
            ("en:organic", "Organic (EU Bio)"),
            ("en:vegan", "Vegan"),
            ("en:vegetarian", "Vegetarian"),
            ("en:gluten-free", "Gluten-Free"),
            ("en:no-added-sugar", "No Added Sugar"),
            ("en:fair-trade", "Fair Trade"),
            ("en:no-preservatives", "No Preservatives"),
            ("en:pdo", "PDO Protected Origin"),
            ("en:pgi", "PGI Protected Indication"),
        ],
    )

    # Receipt countries (/api/v1/prices — strictly verified parameters)
    receipt_countries: list[dict[str, Any]] = []
    country_specs = [
        ("FR", "France"),
        ("DE", "Germany"),
        ("SE", "Sweden"),
        ("BE", "Belgium"),
        ("PL", "Poland"),
        ("GB", "United Kingdom"),
        ("IT", "Italy"),
        ("ES", "Spain"),
        ("CH", "Switzerland"),
        ("NL", "Netherlands"),
    ]
    for cc, cname in country_specs:
        tot = op_price_total(f"location__osm_address_country_code={cc}")
        assert tot < all_prices, f"Unexpected unfiltered total for price country {cc}: {tot}"
        disc = op_price_total(f"location__osm_address_country_code={cc}&price_is_discounted=true")
        drate = round(100.0 * disc / tot, 2) if tot else 0.0
        share_pct = round(100.0 * tot / all_prices, 2) if all_prices else 0.0
        receipt_countries.append(
            {
                "country_code": "GBR" if cc == "GB" else cc,
                "iso2": cc,
                "country_name": cname,
                "receipt_prices": tot,
                "discounted_prices": disc,
                "discount_rate_pct": drate,
                "share_of_global_prices_pct": share_pct,
            }
        )
        pq_rows.append(
            {
                "record_type": "receipt_country",
                "dimension": "country",
                "segment_key": cc,
                "segment_label": cname,
                "catalog_or_price_total": tot,
                "scan10_or_discounted_total": disc,
                "scan50_count": 0,
                "catalog_share_pct": share_pct,
                "high_scan_or_discount_pct": drate,
                "over_index_ratio": 0.0,
            }
        )
        time.sleep(0.05)

    receipt_years: list[dict[str, Any]] = []
    for yr in [2024, 2025, 2026]:
        tot = op_price_total(f"date__year={yr}")
        assert tot < all_prices, f"Unexpected unfiltered total for price year {yr}: {tot}"
        disc = op_price_total(f"date__year={yr}&price_is_discounted=true")
        drate = round(100.0 * disc / tot, 2) if tot else 0.0
        receipt_years.append({"year": yr, "receipt_prices": tot, "discounted_prices": disc, "discount_rate_pct": drate})

    # Category promotional discount rates
    category_discounts: list[dict[str, Any]] = []
    cat_specs = [
        ("en:snacks", "Packaged Snacks"),
        ("en:sweet-snacks", "Sweet Snacks & Biscuits"),
        ("en:dairies", "Dairy Milk, Cheese & Yogurt"),
        ("en:plant-based-beverages", "Plant-Based Milk & Beverages"),
        ("en:sweetened-beverages", "Sweetened Beverages"),
        ("en:plant-based-foods", "Plant-Based Foods & Drinks"),
        ("en:meats", "Meats & Charcuterie"),
        ("en:legumes", "Legumes & Pulses"),
        ("en:cereals-and-potatoes", "Cereals & Potatoes"),
        ("en:seafood", "Fish & Seafood"),
    ]
    for tag, label in cat_specs:
        enc = urllib.parse.quote(tag)
        tot = op_price_total(f"product__categories_tags__contains={enc}")
        assert tot < all_prices, f"Unexpected unfiltered total for category {tag}: {tot}"
        disc = op_price_total(f"product__categories_tags__contains={enc}&price_is_discounted=true")
        drate = round(100.0 * disc / tot, 2) if tot else 0.0
        category_discounts.append(
            {
                "segment_type": "category",
                "tag": tag,
                "label": label,
                "receipt_prices": tot,
                "discounted_prices": disc,
                "discount_rate_pct": drate,
            }
        )
        pq_rows.append(
            {
                "record_type": "promo_discount",
                "dimension": "food_category",
                "segment_key": tag,
                "segment_label": label,
                "catalog_or_price_total": tot,
                "scan10_or_discounted_total": disc,
                "scan50_count": 0,
                "catalog_share_pct": 0.0,
                "high_scan_or_discount_pct": drate,
                "over_index_ratio": 0.0,
            }
        )
        time.sleep(0.05)

    label_discounts: list[dict[str, Any]] = []
    for tag, label in [
        ("en:vegan", "Vegan Label"),
        ("en:vegetarian", "Vegetarian Label"),
        ("en:organic", "Organic Label"),
        ("en:fair-trade", "Fair Trade Label"),
        ("en:gluten-free", "Gluten-Free Label"),
        ("en:no-added-sugar", "No Added Sugar Label"),
    ]:
        enc = urllib.parse.quote(tag)
        tot = op_price_total(f"product__labels_tags__contains={enc}")
        assert tot < all_prices, f"Unexpected unfiltered total for label {tag}: {tot}"
        disc = op_price_total(f"product__labels_tags__contains={enc}&price_is_discounted=true")
        drate = round(100.0 * disc / tot, 2) if tot else 0.0
        label_discounts.append(
            {
                "segment_type": "label",
                "tag": tag,
                "label": label,
                "receipt_prices": tot,
                "discounted_prices": disc,
                "discount_rate_pct": drate,
            }
        )
        pq_rows.append(
            {
                "record_type": "promo_discount",
                "dimension": "sustainability_label",
                "segment_key": tag,
                "segment_label": label,
                "catalog_or_price_total": tot,
                "scan10_or_discounted_total": disc,
                "scan50_count": 0,
                "catalog_share_pct": 0.0,
                "high_scan_or_discount_pct": drate,
                "over_index_ratio": 0.0,
            }
        )
        time.sleep(0.05)

    retail_bundle = {
        "stats": {
            "product_count": int(stats.get("product_count", all_products)),
            "price_count": int(stats.get("price_count", all_prices)),
            "price_with_discount_count": int(stats.get("price_with_discount_count", all_prices_disc)),
            "global_discount_rate_pct": round(100.0 * all_prices_disc / all_prices, 2) if all_prices else 0.0,
            "price_location_country_count": int(stats.get("price_location_country_count", 0)),
            "price_currency_count": int(stats.get("price_currency_count", 0)),
            "high_scan10_products": all_scan10,
            "high_scan50_products": all_scan50,
        },
        "supply_vs_demand": {
            "nova_group": nova_breakdown,
            "nutriscore_grade": nutriscore_breakdown,
            "ecoscore_grade": ecoscore_breakdown,
            "sustainability_label": label_breakdown,
        },
        "receipt_countries": receipt_countries,
        "receipt_years": receipt_years,
        "category_discounts": sorted(category_discounts, key=lambda r: r["discount_rate_pct"], reverse=True),
        "label_discounts": sorted(label_discounts, key=lambda r: r["discount_rate_pct"], reverse=True),
    }
    print(
        f"      products={retail_bundle['stats']['product_count']:,} prices={retail_bundle['stats']['price_count']:,} "
        f"scan50={all_scan50:,}"
    )
    return retail_bundle, pq_rows


# ---------------------------------------------------------------------------
# 2. Wikimedia Multilingual Monthly Attention Stream (2018-01..2026-10)
# ---------------------------------------------------------------------------
def harvest_wikimedia_monthly_trends() -> tuple[dict[str, Any], list[dict[str, Any]]]:
    print("[2/5] Harvesting Wikimedia multilingual monthly trends (2018-01..2026-10)...")
    target_langs = ["en", "fr", "de", "it", "es", "nl", "sv", "pl"]
    theme_seeds: list[tuple[str, list[str]]] = [
        ("Ultra-Processed Food & NOVA", ["Ultra-processed_food"]),
        ("Mediterranean Diet", ["Mediterranean_diet"]),
        ("Veganism & Plant-Based Diet", ["Veganism", "Plant-based_diet"]),
        ("Flexitarianism & Vegetarianism", ["Flexitarianism", "Vegetarianism"]),
        ("Nutri-Score & Front-of-Pack", ["Nutri-Score"]),
        ("Organic Food", ["Organic_food"]),
        ("Food Waste & Circular Diet", ["Food_loss_and_waste"]),
        ("Alternative Proteins & Plant Milk", ["Oat_milk", "Tofu", "Meat_alternative"]),
    ]

    # Resolve canonical language-edition titles via en.wikipedia langlinks API
    all_seed_titles = [t for _, seeds in theme_seeds for t in seeds]
    resolved_titles: dict[str, dict[str, str]] = {}
    for seed in all_seed_titles:
        resolved_titles[seed] = {"en": seed}
        api_url = (
            "https://en.wikipedia.org/w/api.php?action=query&titles="
            + urllib.parse.quote(seed.replace("_", " "))
            + "&prop=langlinks&lllimit=500&format=json&redirects=1"
        )
        try:
            d = fetch_json(api_url)
            pages = d.get("query", {}).get("pages", {})
            for page_obj in pages.values():
                for ll in page_obj.get("langlinks", []):
                    lg = ll.get("lang")
                    if lg in target_langs:
                        resolved_titles[seed][lg] = ll["*"].replace(" ", "_")
        except Exception:
            pass
        time.sleep(0.05)

    # Deduplicate (theme, lang, title) to avoid double counting redirects
    monthly_by_theme: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    monthly_by_lang_theme: dict[str, dict[str, dict[str, int]]] = defaultdict(
        lambda: defaultdict(lambda: defaultdict(int))
    )
    lang_theme_totals: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    articles_resolved: dict[str, dict[str, list[str]]] = defaultdict(lambda: defaultdict(list))
    all_months: set[str] = set()

    for theme, seeds in theme_seeds:
        for lg in target_langs:
            unique_arts: list[str] = []
            for seed in seeds:
                art = resolved_titles.get(seed, {}).get(lg)
                if art and art not in unique_arts:
                    unique_arts.append(art)
            for art in unique_arts:
                enc_art = urllib.parse.quote(art, safe="")
                url = (
                    f"https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/"
                    f"{lg}.wikipedia/all-access/user/{enc_art}/monthly/2018010100/2026103100"
                )
                try:
                    d = fetch_json(url, retries=3, timeout=15)
                except Exception:
                    continue
                items = d.get("items", [])
                if not items:
                    continue
                articles_resolved[theme][lg.upper()].append(art)
                for item in items:
                    ts = str(item.get("timestamp", ""))
                    if len(ts) < 6:
                        continue
                    ym = f"{ts[:4]}-{ts[4:6]}"
                    views = int(item.get("views", 0))
                    all_months.add(ym)
                    monthly_by_theme[ym][theme] += views
                    monthly_by_lang_theme[lg.upper()][ym][theme] += views
                    lang_theme_totals[lg.upper()][theme] += views
                time.sleep(0.03)

    months_sorted = sorted(all_months)
    themes_list = [t for t, _ in theme_seeds]
    langs_upper = [l.upper() for l in target_langs]

    monthly_series: list[dict[str, Any]] = []
    for ym in months_sorted:
        row_themes = {t: int(monthly_by_theme[ym].get(t, 0)) for t in themes_list}
        monthly_series.append(
            {
                "month": ym,
                "total_views": sum(row_themes.values()),
                "themes": row_themes,
            }
        )

    by_language_monthly: dict[str, dict[str, dict[str, int]]] = {}
    pq_rows: list[dict[str, Any]] = []
    for lg in langs_upper:
        by_language_monthly[lg] = {}
        for ym in months_sorted:
            tmap = monthly_by_lang_theme[lg].get(ym, {})
            if tmap:
                by_language_monthly[lg][ym] = {t: int(tmap.get(t, 0)) for t in themes_list if tmap.get(t, 0) > 0}
                for t in themes_list:
                    v = int(tmap.get(t, 0))
                    if v > 0:
                        pq_rows.append(
                            {
                                "month": ym,
                                "year": int(ym[:4]),
                                "language": lg,
                                "theme": t,
                                "views": v,
                                "article_count": len(articles_resolved[t].get(lg, [])),
                            }
                        )

    seasonality_and_growth: list[dict[str, Any]] = []
    for t in themes_list:
        jan_vals = [monthly_by_theme[ym].get(t, 0) for ym in months_sorted if ym.endswith("-01") and monthly_by_theme[ym].get(t, 0) > 0]
        non_jan_vals = [monthly_by_theme[ym].get(t, 0) for ym in months_sorted if not ym.endswith("-01") and monthly_by_theme[ym].get(t, 0) > 0]
        vals_2019 = [monthly_by_theme[ym].get(t, 0) for ym in months_sorted if ym.startswith("2019-")]
        vals_25_26 = [monthly_by_theme[ym].get(t, 0) for ym in months_sorted if ym.startswith("2025-") or ym.startswith("2026-")]
        jan_avg = round(sum(jan_vals) / len(jan_vals), 1) if jan_vals else 0.0
        non_jan_avg = round(sum(non_jan_vals) / len(non_jan_vals), 1) if non_jan_vals else 0.0
        avg_2019 = round(sum(vals_2019) / len(vals_2019), 1) if vals_2019 else 0.0
        avg_25_26 = round(sum(vals_25_26) / len(vals_25_26), 1) if vals_25_26 else 0.0
        n_articles = sum(len(v) for v in articles_resolved[t].values())
        seasonality_and_growth.append(
            {
                "theme": t,
                "total_views": sum(monthly_by_theme[ym].get(t, 0) for ym in months_sorted),
                "articles_resolved": n_articles,
                "jan_avg_views": jan_avg,
                "non_jan_avg_views": non_jan_avg,
                "jan_surge_ratio": round(jan_avg / non_jan_avg, 2) if non_jan_avg > 0 else 0.0,
                "avg_2019_monthly": avg_2019,
                "avg_2025_26_monthly": avg_25_26,
                "growth_vs_2019_pct": round(100.0 * (avg_25_26 - avg_2019) / avg_2019, 1) if avg_2019 > 0 else None,
            }
        )

    lang_matrix = [
        {
            "language": lg,
            "total_views": sum(lang_theme_totals[lg].values()),
            "themes": {t: int(lang_theme_totals[lg].get(t, 0)) for t in themes_list},
        }
        for lg in langs_upper
    ]

    total_pageviews = sum(r["total_views"] for r in monthly_series)
    print(f"      months={len(months_sorted)} themes={len(themes_list)} total_views={total_pageviews:,}")
    return (
        {
            "months": months_sorted,
            "themes": themes_list,
            "languages": langs_upper,
            "total_pageviews": total_pageviews,
            "articles_resolved_count": sum(r["articles_resolved"] for r in seasonality_and_growth),
            "monthly_series": monthly_series,
            "by_language_monthly": by_language_monthly,
            "seasonality_and_growth": seasonality_and_growth,
            "language_theme_matrix": lang_matrix,
        },
        pq_rows,
    )


# ---------------------------------------------------------------------------
# 3. Eurostat Live SDMX (EHIS Income/Urbanisation + HICP 2015-2026 Monthly)
# ---------------------------------------------------------------------------
def decode_jsonstat_records(payload: dict[str, Any]) -> list[dict[str, Any]]:
    dims = payload["id"]
    sizes = payload["size"]
    val_map: dict[str, float] = payload.get("value", {})
    # Precompute strides & ordered code lists
    code_by_pos: list[list[str]] = []
    label_by_dim: dict[str, dict[str, str]] = {}
    for d in dims:
        cat = payload["dimension"][d]["category"]
        idx_map = cat["index"]
        ordered = sorted(idx_map.keys(), key=lambda k: idx_map[k])
        code_by_pos.append(ordered)
        label_by_dim[d] = cat.get("label", {})

    strides: list[int] = [1] * len(sizes)
    for i in range(len(sizes) - 2, -1, -1):
        strides[i] = strides[i + 1] * sizes[i + 1]

    rows: list[dict[str, Any]] = []
    for k_str, val in val_map.items():
        if val is None:
            continue
        flat_idx = int(k_str)
        rec: dict[str, Any] = {"value": float(val)}
        rem = flat_idx
        for dim_i, dname in enumerate(dims):
            coord = rem // strides[dim_i]
            rem = rem % strides[dim_i]
            code = code_by_pos[dim_i][coord]
            rec[dname] = code
            rec[f"{dname}_label"] = label_by_dim[dname].get(code, code)
        rows.append(rec)
    return rows


def harvest_eurostat_consumer_equity_and_hicp() -> tuple[
    list[dict[str, Any]], list[dict[str, Any]], dict[str, Any], list[dict[str, Any]]
]:
    print("[3/5] Harvesting Eurostat EHIS Income/Urban & 10-year monthly HICP...")
    ehis_inc_raw = fetch_json(
        "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/"
        "hlth_ehis_fv3i?format=JSON&lang=EN&n_portion=GE5&sex=T&age=TOTAL"
    )
    inc_records = [r for r in decode_jsonstat_records(ehis_inc_raw) if r.get("time") == "2019"]
    inc_by_geo: dict[str, dict[str, Any]] = {}
    for r in inc_records:
        geo = r["geo"]
        if geo in ("EU27_2020", "EU28"):
            continue
        norm_cc = "GBR" if geo == "UK" else geo
        entry = inc_by_geo.setdefault(
            norm_cc,
            {"country_code": norm_cc, "country_name": r["geo_label"], "year": 2019},
        )
        qcode = r["quant_inc"]
        key_map = {
            "TOTAL": "total_pct",
            "QU1": "qu1_pct",
            "QU2": "qu2_pct",
            "QU3": "qu3_pct",
            "QU4": "qu4_pct",
            "QU5": "qu5_pct",
        }
        if qcode in key_map:
            entry[key_map[qcode]] = round(r["value"], 1)

    ehis_income_list: list[dict[str, Any]] = []
    for entry in inc_by_geo.values():
        q1 = entry.get("qu1_pct")
        q5 = entry.get("qu5_pct")
        if q1 is not None and q5 is not None:
            entry["q5_minus_q1_gap_pts"] = round(q5 - q1, 1)
            ehis_income_list.append(entry)
    ehis_income_list.sort(key=lambda r: r.get("q5_minus_q1_gap_pts", 0.0), reverse=True)

    ehis_urb_raw = fetch_json(
        "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/"
        "hlth_ehis_fv3u?format=JSON&lang=EN&n_portion=GE5&sex=T&age=TOTAL"
    )
    urb_records = [r for r in decode_jsonstat_records(ehis_urb_raw) if r.get("time") == "2019"]
    urb_by_geo: dict[str, dict[str, Any]] = {}
    for r in urb_records:
        geo = r["geo"]
        if geo in ("EU27_2020", "EU28"):
            continue
        norm_cc = "GBR" if geo == "UK" else geo
        entry = urb_by_geo.setdefault(
            norm_cc,
            {"country_code": norm_cc, "country_name": r["geo_label"], "year": 2019},
        )
        dcode = r["deg_urb"]
        key_map = {
            "TOTAL": "total_pct",
            "DEG1": "cities_deg1_pct",
            "DEG2": "towns_deg2_pct",
            "DEG3": "rural_deg3_pct",
        }
        if dcode in key_map:
            entry[key_map[dcode]] = round(r["value"], 1)

    ehis_urban_list: list[dict[str, Any]] = []
    for entry in urb_by_geo.values():
        c = entry.get("cities_deg1_pct")
        ru = entry.get("rural_deg3_pct")
        if c is not None and ru is not None:
            entry["city_minus_rural_gap_pts"] = round(c - ru, 1)
            ehis_urban_list.append(entry)
    ehis_urban_list.sort(key=lambda r: r.get("city_minus_rural_gap_pts", 0.0), reverse=True)

    # Eurostat 10-Year Monthly HICP Food Divergence (2015-01 -> latest)
    coicop_labels = {
        "CP0117": "Fresh Vegetables",
        "CP0116": "Fruit",
        "CP0112": "Meat",
        "CP0114": "Milk, Cheese & Eggs",
        "CP0115": "Oils & Fats",
        "CP0118": "Sugar, Chocolate & Confectionery",
        "CP0122": "Soft Drinks & Juices",
    }
    geos = ["EU27_2020", "IT", "FR", "DE", "ES", "NL", "SE", "PL"]
    geo_qs = "&".join(f"geo={g}" for g in geos)
    coicop_qs = "&".join(f"coicop={c}" for c in coicop_labels.keys())
    hicp_raw = fetch_json(
        f"https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_midx"
        f"?format=JSON&lang=EN&unit=I15&{coicop_qs}&{geo_qs}&sinceTimePeriod=2015-01",
        timeout=45,
    )
    hicp_records = decode_jsonstat_records(hicp_raw)

    series_rows: list[dict[str, Any]] = []
    latest_by_geo_cat: dict[str, dict[str, tuple[str, float]]] = defaultdict(dict)
    geo_names: dict[str, str] = {}
    months_seen: set[str] = set()
    for r in hicp_records:
        cc = r["geo"]
        cname = "EU-27 Average" if cc == "EU27_2020" else r["geo_label"].split(" (")[0]
        geo_names[cc] = cname
        coicop = r["coicop"]
        clabel = coicop_labels.get(coicop, r["coicop_label"])
        m = r["time"]
        val = round(r["value"], 2)
        months_seen.add(m)
        series_rows.append(
            {
                "country_code": cc,
                "country_name": cname,
                "coicop_code": coicop,
                "coicop_label": clabel,
                "month": m,
                "index_2015_100": val,
            }
        )
        prev = latest_by_geo_cat[cc].get(coicop)
        if prev is None or m > prev[0]:
            latest_by_geo_cat[cc][coicop] = (m, val)

    series_rows.sort(key=lambda r: (r["country_code"], r["coicop_code"], r["month"]))

    country_summary: list[dict[str, Any]] = []
    for cc in geos:
        cats = latest_by_geo_cat.get(cc, {})
        if not cats:
            continue
        latest_m = max(v[0] for v in cats.values())
        latest_vals = {c: v[1] for c, v in cats.items()}
        veg = latest_vals.get("CP0117")
        fruit = latest_vals.get("CP0116")
        sugar = latest_vals.get("CP0118")
        meat = latest_vals.get("CP0112")
        produce_mean = (
            round((veg + fruit) / 2.0, 2) if (veg is not None and fruit is not None) else None
        )
        country_summary.append(
            {
                "country_code": cc,
                "country_name": geo_names.get(cc, cc),
                "latest_month": latest_m,
                "latest_indices": latest_vals,
                "veg_minus_sugar_pts": round(veg - sugar, 2) if (veg is not None and sugar is not None) else None,
                "produce_minus_meat_pts": round(produce_mean - meat, 2) if (produce_mean is not None and meat is not None) else None,
            }
        )

    hicp_bundle = {
        "categories": [{"code": k, "label": v} for k, v in coicop_labels.items()],
        "countries": [{"code": cc, "name": geo_names.get(cc, cc)} for cc in geos if cc in latest_by_geo_cat],
        "months": sorted(months_seen),
        "country_summary": country_summary,
        "series": series_rows,
    }
    print(
        f"      ehis_inc={len(ehis_income_list)} countries, ehis_urb={len(ehis_urban_list)} countries, "
        f"hicp_points={len(series_rows):,}"
    )
    return ehis_income_list, ehis_urban_list, hicp_bundle, series_rows


# ---------------------------------------------------------------------------
# 4. FAOSTAT / OWID Protein & Meat Transition (1961-latest)
# ---------------------------------------------------------------------------
def harvest_faostat_owid_transition() -> dict[str, Any]:
    print("[4/5] Harvesting FAOSTAT / OWID protein & meat transition...")
    iso3_to_atlas = {
        "ITA": "IT",
        "FRA": "FR",
        "DEU": "DE",
        "ESP": "ES",
        "GBR": "GBR",
        "NLD": "NL",
        "SWE": "SE",
        "POL": "PL",
    }
    countries_q = "ITA~FRA~DEU~ESP~GBR~NLD~SWE~POL"
    prot_url = (
        "https://ourworldindata.org/grapher/"
        f"daily-protein-supply-from-animal-and-plant-based-foods.csv?v=1&csvType=filtered&useColumnShortNames=true&country={countries_q}"
    )
    meat_url = (
        "https://ourworldindata.org/grapher/"
        f"per-capita-meat-consumption-by-type-kilograms-per-year.csv?v=1&csvType=filtered&useColumnShortNames=true&country={countries_q}"
    )

    prot_text = fetch_url_text(prot_url, timeout=30)
    meat_text = fetch_url_text(meat_url, timeout=30)

    prot_reader = csv.DictReader(io.StringIO(prot_text))
    prot_cols = prot_reader.fieldnames or []
    animal_col = next((c for c in prot_cols if "animal_products" in c), None)
    plant_col = next((c for c in prot_cols if "vegetal_products" in c), None)
    if not animal_col or not plant_col:
        raise RuntimeError(f"Unexpected OWID protein columns: {prot_cols}")

    by_key: dict[tuple[str, int], dict[str, Any]] = {}
    baseline_1961: dict[str, dict[str, Any]] = {}

    def safe_num(raw: Any) -> float | None:
        if raw is None or str(raw).strip() == "":
            return None
        return round(float(raw), 2)

    for row in prot_reader:
        iso3 = (row.get("code") or "").strip()
        cc = iso3_to_atlas.get(iso3)
        if not cc:
            continue
        yr = int(row["year"])
        anim = safe_num(row.get(animal_col))
        plant = safe_num(row.get(plant_col))
        tot = round(anim + plant, 2) if (anim is not None and plant is not None) else None
        share = round(100.0 * plant / tot, 2) if (plant is not None and tot and tot > 0) else None
        if yr == 1961:
            baseline_1961[cc] = {
                "country_code": cc,
                "country_name": row["entity"],
                "animal_protein_1961_g_day": anim,
                "plant_protein_1961_g_day": plant,
                "plant_protein_share_1961_pct": share,
            }
        if yr >= 1990:
            by_key[(cc, yr)] = {
                "country_code": cc,
                "country_name": row["entity"],
                "year": yr,
                "animal_protein_g_day": anim,
                "plant_protein_g_day": plant,
                "total_protein_g_day": tot,
                "plant_protein_share_pct": share,
            }

    meat_reader = csv.DictReader(io.StringIO(meat_text))
    meat_cols = meat_reader.fieldnames or []
    beef_col = next((c for c in meat_cols if "beef" in c), None)
    pork_col = next((c for c in meat_cols if "pig" in c or "pork" in c), None)
    poultry_col = next((c for c in meat_cols if "poultry" in c), None)
    sheep_col = next((c for c in meat_cols if "sheep" in c), None)
    other_col = next((c for c in meat_cols if "meat__other" in c), None)

    for row in meat_reader:
        iso3 = (row.get("code") or "").strip()
        cc = iso3_to_atlas.get(iso3)
        if not cc:
            continue
        yr = int(row["year"])
        beef = safe_num(row.get(beef_col)) if beef_col else None
        pork = safe_num(row.get(pork_col)) if pork_col else None
        poultry = safe_num(row.get(poultry_col)) if poultry_col else None
        sheep = safe_num(row.get(sheep_col)) if sheep_col else None
        other = safe_num(row.get(other_col)) if other_col else None
        parts = [v for v in [beef, pork, poultry, sheep, other] if v is not None]
        tot_meat = round(sum(parts), 2) if parts else None
        if yr == 1961 and cc in baseline_1961:
            baseline_1961[cc]["total_meat_1961_kg_yr"] = tot_meat
        if yr >= 1990:
            rec = by_key.setdefault(
                (cc, yr),
                {"country_code": cc, "country_name": row["entity"], "year": yr},
            )
            rec.update(
                {
                    "beef_kg_yr": beef,
                    "pork_kg_yr": pork,
                    "poultry_kg_yr": poultry,
                    "sheep_goat_kg_yr": sheep,
                    "total_meat_kg_yr": tot_meat,
                }
            )

    rows_sorted = sorted(by_key.values(), key=lambda r: (r["country_code"], r["year"]))
    print(f"      rows(>=1990)={len(rows_sorted)} baselines_1961={len(baseline_1961)}")
    return {
        "years_range": [min(r["year"] for r in rows_sorted), max(r["year"] for r in rows_sorted)],
        "baselines_1961": sorted(baseline_1961.values(), key=lambda r: r["country_code"]),
        "series": rows_sorted,
    }


# ---------------------------------------------------------------------------
# 5. OpenAlex 250M+ Works Consumer-Diet Research Velocity (via openalex_cli.py)
# ---------------------------------------------------------------------------
def harvest_openalex_velocity() -> dict[str, Any]:
    print("[5/5] Harvesting OpenAlex big-data research velocity (2015-2026) via CLI...")
    if not OPENALEX_CLI.exists():
        raise FileNotFoundError(f"Expected OpenAlex CLI at {OPENALEX_CLI}")

    themes = [
        ("Ultra-Processed Food & Consumer Behavior", "ultra-processed food consumer"),
        ("Plant-Based Diet Adoption", "plant-based diet consumer"),
        ("Mediterranean Diet Adherence", "Mediterranean diet adherence"),
        ("Sustainable Diet & Behavior", "sustainable diet consumer"),
        ("Front-of-Pack / Nutri-Score Labelling", "Nutri-Score front-of-pack nutrition label"),
        ("Household Food Waste Behavior", "household food waste consumer"),
        ("Alternative Protein & Cultivated Meat", "alternative protein cultivated meat consumer"),
        ("Organic Food Willingness to Pay", "organic food consumer willingness"),
    ]
    years = list(range(2015, 2027))
    out_themes: list[dict[str, Any]] = []

    for label, query in themes:
        cmd = [
            "uv",
            "run",
            str(OPENALEX_CLI),
            "filter",
            "works",
            "--search",
            query,
            "--group-by",
            "publication_year",
            "--per-page",
            "25",
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, check=True, timeout=45, encoding="utf-8")
        # Find JSON object in stdout (skipping any uv preamble lines if present)
        raw_out = res.stdout
        json_start = raw_out.find("{")
        if json_start < 0:
            raise RuntimeError(f"Unexpected OpenAlex CLI output for {query}: {raw_out[:200]}")
        payload = json.loads(raw_out[json_start:])
        all_time_count = int(payload["meta"]["count"])
        by_year_map = {int(g["key"]): int(g["count"]) for g in payload.get("group_by", []) if str(g.get("key", "")).isdigit()}
        yearly = {str(y): by_year_map.get(y, 0) for y in years}
        c2015 = by_year_map.get(2015, 0)
        c2025 = by_year_map.get(2025, 0)
        growth_x = round(c2025 / c2015, 2) if c2015 > 0 else None
        out_themes.append(
            {
                "theme": label,
                "query": query,
                "all_time_works_count": all_time_count,
                "works_2015": c2015,
                "works_2024": by_year_map.get(2024, 0),
                "works_2025": c2025,
                "works_2026_ytd": by_year_map.get(2026, 0),
                "growth_2015_2025_x": growth_x,
                "yearly_counts": yearly,
            }
        )
        time.sleep(0.15)

    out_themes.sort(key=lambda r: r["works_2025"], reverse=True)
    print(f"      themes={len(out_themes)} top_2025={out_themes[0]['theme']} ({out_themes[0]['works_2025']:,})")
    return {
        "years": years,
        "terms_url": "https://help.openalex.org/",
        "themes": out_themes,
        "total_all_time_works_indexed": sum(t["all_time_works_count"] for t in out_themes),
    }


def write_parquet_zstd(path: Path, schema: pa.Schema, rows: list[dict[str, Any]]) -> int:
    table = pa.Table.from_pylist(rows, schema=schema)
    pq.write_table(table, path, compression="zstd")
    return table.num_rows


def main() -> None:
    retail_bundle, retail_pq_rows = harvest_open_retail_telemetry()
    wiki_bundle, wiki_pq_rows = harvest_wikimedia_monthly_trends()
    ehis_inc, ehis_urb, hicp_bundle, hicp_pq_rows = harvest_eurostat_consumer_equity_and_hicp()
    faostat_bundle = harvest_faostat_owid_transition()
    openalex_bundle = harvest_openalex_velocity()

    n_retail = write_parquet_zstd(
        OUT_PQ_RETAIL,
        pa.schema(
            [
                ("record_type", pa.string()),
                ("dimension", pa.string()),
                ("segment_key", pa.string()),
                ("segment_label", pa.string()),
                ("catalog_or_price_total", pa.int64()),
                ("scan10_or_discounted_total", pa.int64()),
                ("scan50_count", pa.int64()),
                ("catalog_share_pct", pa.float64()),
                ("high_scan_or_discount_pct", pa.float64()),
                ("over_index_ratio", pa.float64()),
            ]
        ),
        retail_pq_rows,
    )
    n_wiki = write_parquet_zstd(
        OUT_PQ_WIKI,
        pa.schema(
            [
                ("month", pa.string()),
                ("year", pa.int64()),
                ("language", pa.string()),
                ("theme", pa.string()),
                ("views", pa.int64()),
                ("article_count", pa.int64()),
            ]
        ),
        wiki_pq_rows,
    )
    n_hicp = write_parquet_zstd(
        OUT_PQ_HICP,
        pa.schema(
            [
                ("country_code", pa.string()),
                ("country_name", pa.string()),
                ("coicop_code", pa.string()),
                ("coicop_label", pa.string()),
                ("month", pa.string()),
                ("index_2015_100", pa.float64()),
            ]
        ),
        hicp_pq_rows,
    )

    payload = {
        "metadata": {
            "title": "DietShift Atlas Section III Live Big-Data Consumer Diet Trends",
            "generated_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "license": "ODbL 1.0 (Open Food Facts / Open Prices) | CC-BY-SA 4.0 (Wikimedia) | CC-BY 4.0 (Eurostat & FAOSTAT/OWID) | CC0 1.0 (OpenAlex)",
            "source_urls": [
                "https://prices.openfoodfacts.org/api/v1/stats",
                "https://wikimedia.org/api/rest_v1/",
                "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/hlth_ehis_fv3i",
                "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/hlth_ehis_fv3u",
                "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_midx",
                "https://ourworldindata.org/grapher/daily-protein-supply-from-animal-and-plant-based-foods",
                "https://help.openalex.org/",
            ],
            "parquet_row_counts": {
                "consumer_open_retail_telemetry": n_retail,
                "consumer_wikimedia_monthly_trends": n_wiki,
                "consumer_hicp_food_divergence": n_hicp,
            },
            "counts": {
                "off_catalog_products": retail_bundle["stats"]["product_count"],
                "open_prices_receipts": retail_bundle["stats"]["price_count"],
                "wikimedia_months": len(wiki_bundle["months"]),
                "wikimedia_total_pageviews": wiki_bundle["total_pageviews"],
                "eurostat_ehis_income_countries": len(ehis_inc),
                "eurostat_ehis_urban_countries": len(ehis_urb),
                "eurostat_hicp_monthly_points": len(hicp_bundle["series"]),
                "faostat_country_year_rows": len(faostat_bundle["series"]),
                "openalex_themes": len(openalex_bundle["themes"]),
            },
        },
        "open_retail_telemetry": retail_bundle,
        "wikimedia_monthly_trends": wiki_bundle,
        "eurostat_ehis_income_2019": ehis_inc,
        "eurostat_ehis_urban_2019": ehis_urb,
        "eurostat_hicp_monthly": hicp_bundle,
        "faostat_protein_meat_transition": faostat_bundle,
        "openalex_research_velocity": openalex_bundle,
    }

    OUT_JSON.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # Quick DuckDB verification of the 3 new Parquet files
    con = duckdb.connect()
    for p in (OUT_PQ_RETAIL, OUT_PQ_WIKI, OUT_PQ_HICP):
        c = con.execute(f"SELECT COUNT(*) FROM parquet_scan('{p.as_posix()}')").fetchone()[0]
        print(f"      [DUCKDB OK] {p.name}: {c} rows, {p.stat().st_size:,} B")
    con.close()
    print(f"[DONE] Wrote {OUT_JSON.name} ({OUT_JSON.stat().st_size:,} B)")


if __name__ == "__main__":
    main()
