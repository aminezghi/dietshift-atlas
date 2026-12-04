"""
build_consumer_big_data_trends.py
=================================
Harvests 6 full-scale, live, open-licensed (Track A) big-data consumer & food-system
datasets into ZSTD DuckDB Parquets + compact UI JSON:

  1. Open Food Facts & Open Prices Retail Telemetry (ODbL 1.0):
     - ~5.13M catalog SKUs supply vs >=50-scan consumer demand + ~353k promo rates
     - 5,000 real European EUR supermarket receipt micro-observations (>=2025-01-01)
  2. Wikimedia Multilingual Monthly Attention Stream (CC-BY-SA 4.0):
     - 106 months (2018-01..2026-10) x 8 European languages x 8 diet themes
  3. Eurostat FULL Europe Monthly Food HICP (prc_hicp_midx, 2015=100, CC-BY 4.0):
     - ~45 European jurisdictions x 12 food/beverage COICOPs x 132 months (~67,848 rows)
  4. Eurostat EHIS Diet & Adult Obesity Equity Panel (CC-BY 4.0):
     - hlth_ehis_bm1e (Obesity BMI>=30 / Pre-obese BMI 25-29 by ISCED11, 2014 & 2019)
     - hlth_ehis_fv3e (Education), hlth_ehis_fv3i (Income Quintiles), hlth_ehis_fv3u (Urbanisation)
  5. FAOSTAT via Our World in Data Global 63-Year Food Systems Panel (CC-BY 4.0):
     - 5 global CSVs (calories, plant/animal protein, meat by type, fruit, vegetables) (~13,600+ rows)
  6. OpenAlex 250M+ Works Consumer-Diet Research Velocity (2015-2026, via openalex_cli.py, CC0 1.0)

Outputs (Track A only; never touches public/data/parquet/*.parquet):
  - public/data/consumer_big_data_trends.json
  - public/data/parquet_national/consumer_open_retail_telemetry.parquet
  - public/data/parquet_national/open_prices_eu_receipts.parquet
  - public/data/parquet_national/consumer_wikimedia_monthly_trends.parquet
  - public/data/parquet_national/consumer_hicp_food_divergence.parquet
  - public/data/parquet_national/eurostat_ehis_diet_bmi_equity.parquet
  - public/data/parquet_national/faostat_global_diet_panel.parquet
"""

from __future__ import annotations

import csv
import datetime as dt
import io
import json
import statistics
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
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
OUT_PQ_RECEIPTS = NAT_PQ_DIR / "open_prices_eu_receipts.parquet"
OUT_PQ_WIKI = NAT_PQ_DIR / "consumer_wikimedia_monthly_trends.parquet"
OUT_PQ_HICP = NAT_PQ_DIR / "consumer_hicp_food_divergence.parquet"
OUT_PQ_EHIS = NAT_PQ_DIR / "eurostat_ehis_diet_bmi_equity.parquet"
OUT_PQ_FAOSTAT = NAT_PQ_DIR / "faostat_global_diet_panel.parquet"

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
    "User-Agent": "DietShiftAtlas-BigDataHarvester/2.0 (https://github.com/aminezghi/dietshift-atlas)"
}


def fetch_url_text(url: str, retries: int = 4, timeout: int = 35) -> str:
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


def fetch_json(url: str, retries: int = 4, timeout: int = 35) -> Any:
    return json.loads(fetch_url_text(url, retries=retries, timeout=timeout))


# ---------------------------------------------------------------------------
# 1. Open Food Facts & Open Prices Retail Telemetry + 5,000 EU Receipts
# ---------------------------------------------------------------------------
def harvest_open_retail_telemetry() -> tuple[dict[str, Any], list[dict[str, Any]], list[dict[str, Any]]]:
    print("[1/6] Harvesting Open Food Facts & Open Prices retail telemetry + 5,000 EU receipts...")
    stats = fetch_json("https://prices.openfoodfacts.org/api/v1/stats")

    def op_product_total(extra_qs: str = "") -> int:
        qs = f"{extra_qs}&size=1" if extra_qs else "size=1"
        return int(fetch_json(f"https://prices.openfoodfacts.org/api/v1/products?{qs}")["total"])

    def op_price_total(extra_qs: str = "") -> int:
        qs = f"{extra_qs}&size=1" if extra_qs else "size=1"
        return int(fetch_json(f"https://prices.openfoodfacts.org/api/v1/prices?{qs}")["total"])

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
            out.append(
                {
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
            )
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
            time.sleep(0.04)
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
            ("en:no-added-sugar", "No Added Sugar"),
            ("en:fair-trade", "Fair Trade"),
            ("en:no-preservatives", "No Preservatives"),
            ("en:pdo", "PDO Protected Origin"),
            ("en:pgi", "PGI Protected Indication"),
        ],
    )

    receipt_countries: list[dict[str, Any]] = []
    for cc, cname in [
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
    ]:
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
        time.sleep(0.04)

    receipt_years: list[dict[str, Any]] = []
    for yr in [2024, 2025, 2026]:
        tot = op_price_total(f"date__year={yr}")
        assert tot < all_prices, f"Unexpected unfiltered total for price year {yr}: {tot}"
        disc = op_price_total(f"date__year={yr}&price_is_discounted=true")
        drate = round(100.0 * disc / tot, 2) if tot else 0.0
        receipt_years.append({"year": yr, "receipt_prices": tot, "discounted_prices": disc, "discount_rate_pct": drate})

    category_discounts: list[dict[str, Any]] = []
    for tag, label in [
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
    ]:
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
        time.sleep(0.04)

    label_discounts: list[dict[str, Any]] = []
    for tag, label in [
        ("en:vegan", "Vegan Label"),
        ("en:vegetarian", "Vegetarian Label"),
        ("en:organic", "Organic Label"),
        ("en:fair-trade", "Fair Trade Label"),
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
        time.sleep(0.04)

    # Harvest 5,000 real European EUR supermarket receipt rows (>= 2025-01-01)
    print("      Paginating 5,000 live EUR supermarket receipts from Open Prices...")
    receipt_rows: list[dict[str, Any]] = []
    seen_ids: set[int] = set()
    page = 1
    while len(receipt_rows) < 5000 and page <= 80:
        url = (
            f"https://prices.openfoodfacts.org/api/v1/prices"
            f"?date__gte=2025-01-01&date__lte=2026-12-31&currency=EUR&product_code__isnull=false&order_by=-date&size=100&page={page}"
        )
        d = fetch_json(url, retries=3, timeout=25)
        items = d.get("items", [])
        if not items:
            break
        for it in items:
            rid = int(it["id"])
            if rid in seen_ids:
                continue
            loc = it.get("location") or {}
            prod = it.get("product") or {}
            pname = (it.get("product_name") or prod.get("product_name") or "").strip()
            cc = (loc.get("osm_address_country_code") or "").strip().upper()
            price_val = it.get("price")
            if price_val is None or not cc:
                continue
            labels = prod.get("labels_tags") or []
            cats = prod.get("categories_tags") or []
            primary_cat = ""
            for c in cats:
                if not any(x in c for x in ["plant-based-foods-and-beverages", "foods"]):
                    primary_cat = c.replace("en:", "").replace("-", " ")
                    break
            if not primary_cat and cats:
                primary_cat = cats[-1].replace("en:", "").replace("-", " ")

            seen_ids.add(rid)
            receipt_rows.append(
                {
                    "price_id": rid,
                    "date": str(it.get("date") or ""),
                    "country_code": cc,
                    "city": (loc.get("osm_address_city") or "").strip(),
                    "retailer_name": (loc.get("osm_name") or "Unknown Store").strip(),
                    "product_code": str(it.get("product_code") or ""),
                    "product_name": pname or "(Category / Unnamed Barcode)",
                    "price_eur": round(float(price_val), 2),
                    "currency": str(it.get("currency") or "EUR"),
                    "price_is_discounted": bool(it.get("price_is_discounted")),
                    "is_organic": "en:organic" in labels,
                    "is_vegan": "en:vegan" in labels,
                    "primary_category": primary_cat or "uncategorized",
                }
            )
            if len(receipt_rows) >= 5000:
                break
        page += 1
        time.sleep(0.06)

    # Aggregate 5k receipt summary + compact 240 named sample rows for Section XII
    by_country_receipts: dict[str, list[dict[str, Any]]] = defaultdict(list)
    retailer_counts: Counter[str] = Counter()
    for r in receipt_rows:
        by_country_receipts[r["country_code"]].append(r)
        if r["retailer_name"] != "Unknown Store":
            retailer_counts[r["retailer_name"]] += 1

    country_micro_summary = []
    for cc, grp in sorted(by_country_receipts.items(), key=lambda kv: -len(kv[1]))[:12]:
        prices_v = [x["price_eur"] for x in grp]
        disc_n = sum(1 for x in grp if x["price_is_discounted"])
        org_n = sum(1 for x in grp if x["is_organic"])
        country_micro_summary.append(
            {
                "country_code": cc,
                "sample_count": len(grp),
                "median_price_eur": round(statistics.median(prices_v), 2),
                "discount_share_pct": round(100.0 * disc_n / len(grp), 1),
                "organic_share_pct": round(100.0 * org_n / len(grp), 1),
            }
        )

    named_sample = [
        r for r in receipt_rows if r["product_name"] != "(Category / Unnamed Barcode)" and r["retailer_name"] != "Unknown Store"
    ][:240]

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
            "harvested_receipt_micro_rows": len(receipt_rows),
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
        "open_prices_receipt_micro_summary": {
            "total_rows": len(receipt_rows),
            "by_country": country_micro_summary,
            "top_retailers": [{"retailer": k, "count": v} for k, v in retailer_counts.most_common(15)],
        },
        "open_prices_recent_receipts_sample": named_sample,
    }
    print(f"      products={retail_bundle['stats']['product_count']:,} prices={retail_bundle['stats']['price_count']:,} receipt_rows={len(receipt_rows):,}")
    return retail_bundle, pq_rows, receipt_rows


# ---------------------------------------------------------------------------
# 2. Wikimedia Multilingual Monthly Attention Stream (2018-01..2026-10)
# ---------------------------------------------------------------------------
def harvest_wikimedia_monthly_trends() -> tuple[dict[str, Any], list[dict[str, Any]]]:
    print("[2/6] Harvesting Wikimedia multilingual monthly trends (2018-01..2026-10)...")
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
            for page_obj in d.get("query", {}).get("pages", {}).values():
                for ll in page_obj.get("langlinks", []):
                    lg = ll.get("lang")
                    if lg in target_langs:
                        resolved_titles[seed][lg] = ll["*"].replace(" ", "_")
        except Exception:
            pass
        time.sleep(0.04)

    monthly_by_theme: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    monthly_by_lang_theme: dict[str, dict[str, dict[str, int]]] = defaultdict(lambda: defaultdict(lambda: defaultdict(int)))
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
                time.sleep(0.025)

    months_sorted = sorted(all_months)
    themes_list = [t for t, _ in theme_seeds]
    langs_upper = [l.upper() for l in target_langs]

    monthly_series = [
        {
            "month": ym,
            "total_views": sum(int(monthly_by_theme[ym].get(t, 0)) for t in themes_list),
            "themes": {t: int(monthly_by_theme[ym].get(t, 0)) for t in themes_list},
        }
        for ym in months_sorted
    ]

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
        seasonality_and_growth.append(
            {
                "theme": t,
                "total_views": sum(monthly_by_theme[ym].get(t, 0) for ym in months_sorted),
                "articles_resolved": sum(len(v) for v in articles_resolved[t].values()),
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
# 3 & 4. Eurostat FULL Europe Monthly HICP (~67.8k) + EHIS Diet/BMI Panel
# ---------------------------------------------------------------------------
def decode_jsonstat_records(payload: dict[str, Any]) -> list[dict[str, Any]]:
    dims = payload["id"]
    sizes = payload["size"]
    val_map: dict[str, float] = payload.get("value", {})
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


def harvest_eurostat_full_hicp_and_ehis() -> tuple[
    list[dict[str, Any]],
    list[dict[str, Any]],
    list[dict[str, Any]],
    list[dict[str, Any]],
    dict[str, Any],
    list[dict[str, Any]],
]:
    print("[3/6] Harvesting Eurostat FULL Europe Monthly HICP (45 jurisdictions x 12 COICOPs) & EHIS Diet/BMI...")
    # EHIS Income, Urbanisation, Education (F&V), and BMI >= 30 / Pre-obese
    ehis_pq_rows: list[dict[str, Any]] = []

    ehis_inc_raw = fetch_json(
        "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/"
        "hlth_ehis_fv3i?format=JSON&lang=EN&n_portion=GE5&sex=T&age=TOTAL"
    )
    inc_records = decode_jsonstat_records(ehis_inc_raw)
    inc_by_geo: dict[str, dict[str, Any]] = {}
    for r in inc_records:
        geo = r["geo"]
        norm_cc = "GBR" if geo == "UK" else geo
        ehis_pq_rows.append(
            {
                "dataset_code": "hlth_ehis_fv3i",
                "domain": "fruit_veg_ge5",
                "country_code": norm_cc,
                "country_name": r["geo_label"],
                "year": int(r["time"]),
                "stratifier_type": "income_quintile",
                "stratifier_code": r["quant_inc"],
                "stratifier_label": r["quant_inc_label"],
                "indicator_code": "GE5",
                "value_pct": round(r["value"], 1),
            }
        )
        if r.get("time") != "2019" or geo in ("EU27_2020", "EU28"):
            continue
        entry = inc_by_geo.setdefault(norm_cc, {"country_code": norm_cc, "country_name": r["geo_label"], "year": 2019})
        qcode = r["quant_inc"]
        key_map = {"TOTAL": "total_pct", "QU1": "qu1_pct", "QU2": "qu2_pct", "QU3": "qu3_pct", "QU4": "qu4_pct", "QU5": "qu5_pct"}
        if qcode in key_map:
            entry[key_map[qcode]] = round(r["value"], 1)

    ehis_income_list = []
    for entry in inc_by_geo.values():
        if entry.get("qu1_pct") is not None and entry.get("qu5_pct") is not None:
            entry["q5_minus_q1_gap_pts"] = round(entry["qu5_pct"] - entry["qu1_pct"], 1)
            ehis_income_list.append(entry)
    ehis_income_list.sort(key=lambda r: r.get("q5_minus_q1_gap_pts", 0.0), reverse=True)

    ehis_urb_raw = fetch_json(
        "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/"
        "hlth_ehis_fv3u?format=JSON&lang=EN&n_portion=GE5&sex=T&age=TOTAL"
    )
    urb_by_geo: dict[str, dict[str, Any]] = {}
    for r in decode_jsonstat_records(ehis_urb_raw):
        geo = r["geo"]
        norm_cc = "GBR" if geo == "UK" else geo
        ehis_pq_rows.append(
            {
                "dataset_code": "hlth_ehis_fv3u",
                "domain": "fruit_veg_ge5",
                "country_code": norm_cc,
                "country_name": r["geo_label"],
                "year": int(r["time"]),
                "stratifier_type": "urbanisation",
                "stratifier_code": r["deg_urb"],
                "stratifier_label": r["deg_urb_label"],
                "indicator_code": "GE5",
                "value_pct": round(r["value"], 1),
            }
        )
        if r.get("time") != "2019" or geo in ("EU27_2020", "EU28"):
            continue
        entry = urb_by_geo.setdefault(norm_cc, {"country_code": norm_cc, "country_name": r["geo_label"], "year": 2019})
        dcode = r["deg_urb"]
        key_map = {"TOTAL": "total_pct", "DEG1": "cities_deg1_pct", "DEG2": "towns_deg2_pct", "DEG3": "rural_deg3_pct"}
        if dcode in key_map:
            entry[key_map[dcode]] = round(r["value"], 1)

    ehis_urban_list = []
    for entry in urb_by_geo.values():
        if entry.get("cities_deg1_pct") is not None and entry.get("rural_deg3_pct") is not None:
            entry["city_minus_rural_gap_pts"] = round(entry["cities_deg1_pct"] - entry["rural_deg3_pct"], 1)
            ehis_urban_list.append(entry)
    ehis_urban_list.sort(key=lambda r: r.get("city_minus_rural_gap_pts", 0.0), reverse=True)

    # Full FV education panel + Adult Obesity BMI >= 30 & Overweight by Education
    fv_edu_raw = fetch_json(
        "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/"
        "hlth_ehis_fv3e?format=JSON&lang=EN&sex=T&age=TOTAL"
    )
    for r in decode_jsonstat_records(fv_edu_raw):
        norm_cc = "GBR" if r["geo"] == "UK" else r["geo"]
        ehis_pq_rows.append(
            {
                "dataset_code": "hlth_ehis_fv3e",
                "domain": f"fruit_veg_{r['n_portion'].lower()}",
                "country_code": norm_cc,
                "country_name": r["geo_label"],
                "year": int(r["time"]),
                "stratifier_type": "education_isced11",
                "stratifier_code": r["isced11"],
                "stratifier_label": r["isced11_label"],
                "indicator_code": r["n_portion"],
                "value_pct": round(r["value"], 1),
            }
        )

    bmi_raw = fetch_json(
        "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/"
        "hlth_ehis_bm1e?format=JSON&lang=EN&sex=T&age=TOTAL"
    )
    bmi_by_geo: dict[str, dict[str, Any]] = {}
    for r in decode_jsonstat_records(bmi_raw):
        geo = r["geo"]
        norm_cc = "GBR" if geo == "UK" else geo
        ehis_pq_rows.append(
            {
                "dataset_code": "hlth_ehis_bm1e",
                "domain": "bmi_prevalence",
                "country_code": norm_cc,
                "country_name": r["geo_label"],
                "year": int(r["time"]),
                "stratifier_type": "education_isced11",
                "stratifier_code": r["isced11"],
                "stratifier_label": r["isced11_label"],
                "indicator_code": r["bmi"],
                "value_pct": round(r["value"], 1),
            }
        )
        if r.get("time") != "2019" or geo in ("EU27_2020", "EU28"):
            continue
        entry = bmi_by_geo.setdefault(norm_cc, {"country_code": norm_cc, "country_name": r["geo_label"], "year": 2019})
        bmi_code = r["bmi"]
        isced = r["isced11"]
        if bmi_code == "BMI_GE30":
            bmap = {"TOTAL": "obesity_total_pct", "ED0-2": "obesity_ed0_2_pct", "ED3_4": "obesity_ed3_4_pct", "ED5-8": "obesity_ed5_8_pct"}
            if isced in bmap:
                entry[bmap[isced]] = round(r["value"], 1)
        elif bmi_code == "BMI_GE25" and isced == "TOTAL":
            entry["overweight_plus_obese_pct"] = round(r["value"], 1)
        elif bmi_code == "BMI25-29" and isced == "TOTAL":
            entry["pre_obese_pct"] = round(r["value"], 1)

    ehis_bmi_list = []
    for entry in bmi_by_geo.values():
        ed0 = entry.get("obesity_ed0_2_pct")
        ed5 = entry.get("obesity_ed5_8_pct")
        if entry.get("obesity_total_pct") is not None:
            entry["ed0_minus_ed5_obesity_gap_pts"] = round(ed0 - ed5, 1) if (ed0 is not None and ed5 is not None) else None
            ehis_bmi_list.append(entry)
    ehis_bmi_list.sort(key=lambda r: r.get("obesity_total_pct", 0.0), reverse=True)

    # Full 45-jurisdiction x 12 COICOP HICP monthly series (2015-01..latest)
    all_coicop_labels = {
        "CP011": "Food Total (All Food)",
        "CP0111": "Bread & Cereals",
        "CP0112": "Meat",
        "CP0113": "Fish & Seafood",
        "CP0114": "Milk, Cheese & Eggs",
        "CP0115": "Oils & Fats",
        "CP0116": "Fruit",
        "CP0117": "Fresh Vegetables",
        "CP0118": "Sugar, Chocolate & Confectionery",
        "CP0119": "Food Products n.e.c.",
        "CP0121": "Coffee, Tea & Cocoa",
        "CP0122": "Soft Drinks & Juices",
    }
    coicop_qs = "&".join(f"coicop={c}" for c in all_coicop_labels.keys())
    hicp_raw = fetch_json(
        f"https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_midx"
        f"?format=JSON&lang=EN&unit=I15&{coicop_qs}&sinceTimePeriod=2015-01",
        timeout=55,
    )
    hicp_records = decode_jsonstat_records(hicp_raw)

    ui_geos = ["EU27_2020", "IT", "FR", "DE", "ES", "NL", "SE", "PL", "BE", "AT", "PT", "EL"]
    ui_coicops = {"CP0117", "CP0116", "CP0112", "CP0114", "CP0115", "CP0118", "CP0122"}

    hicp_pq_rows: list[dict[str, Any]] = []
    ui_series_rows: list[dict[str, Any]] = []
    latest_by_geo_cat: dict[str, dict[str, tuple[str, float]]] = defaultdict(dict)
    geo_names: dict[str, str] = {}
    months_seen: set[str] = set()

    for r in hicp_records:
        cc = r["geo"]
        cname = "EU-27 Average" if cc == "EU27_2020" else r["geo_label"].split(" (")[0]
        geo_names[cc] = cname
        coicop = r["coicop"]
        clabel = all_coicop_labels.get(coicop, r["coicop_label"])
        m = r["time"]
        val = round(r["value"], 2)
        months_seen.add(m)
        row_obj = {
            "country_code": cc,
            "country_name": cname,
            "coicop_code": coicop,
            "coicop_label": clabel,
            "month": m,
            "index_2015_100": val,
        }
        hicp_pq_rows.append(row_obj)
        if cc in ui_geos and coicop in ui_coicops:
            ui_series_rows.append(row_obj)
        prev = latest_by_geo_cat[cc].get(coicop)
        if prev is None or m > prev[0]:
            latest_by_geo_cat[cc][coicop] = (m, val)

    ui_series_rows.sort(key=lambda r: (r["country_code"], r["coicop_code"], r["month"]))

    country_summary: list[dict[str, Any]] = []
    for cc in sorted(latest_by_geo_cat.keys(), key=lambda x: (0 if x == "EU27_2020" else 1 if x in ui_geos else 2, x)):
        cats = latest_by_geo_cat[cc]
        if "CP0117" not in cats or "CP0118" not in cats:
            continue
        latest_m = max(v[0] for v in cats.values())
        latest_vals = {c: v[1] for c, v in cats.items()}
        veg = latest_vals.get("CP0117")
        fruit = latest_vals.get("CP0116")
        sugar = latest_vals.get("CP0118")
        meat = latest_vals.get("CP0112")
        produce_mean = round((veg + fruit) / 2.0, 2) if (veg is not None and fruit is not None) else None
        country_summary.append(
            {
                "country_code": cc,
                "country_name": geo_names.get(cc, cc),
                "latest_month": latest_m,
                "latest_indices": {k: latest_vals[k] for k in ["CP011", "CP0112", "CP0114", "CP0116", "CP0117", "CP0118", "CP0122"] if k in latest_vals},
                "veg_minus_sugar_pts": round(veg - sugar, 2) if (veg is not None and sugar is not None) else None,
                "produce_minus_meat_pts": round(produce_mean - meat, 2) if (produce_mean is not None and meat is not None) else None,
            }
        )

    hicp_bundle = {
        "categories": [{"code": k, "label": all_coicop_labels[k]} for k in ["CP0117", "CP0116", "CP0112", "CP0114", "CP0115", "CP0118", "CP0122"]],
        "countries": [{"code": cc, "name": geo_names.get(cc, cc)} for cc in ui_geos if cc in latest_by_geo_cat],
        "total_parquet_jurisdictions": len(latest_by_geo_cat),
        "total_parquet_rows": len(hicp_pq_rows),
        "months": sorted(months_seen),
        "country_summary": country_summary,
        "series": ui_series_rows,
    }
    print(f"      ehis_pq={len(ehis_pq_rows):,}, bmi_countries={len(ehis_bmi_list)}, hicp_pq={len(hicp_pq_rows):,} ({len(latest_by_geo_cat)} geos)")
    return ehis_income_list, ehis_urban_list, ehis_bmi_list, ehis_pq_rows, hicp_bundle, hicp_pq_rows


# ---------------------------------------------------------------------------
# 5. FAOSTAT / OWID Global 63-Year Food Systems Panel (~13.6k rows)
# ---------------------------------------------------------------------------
def harvest_faostat_global_panel() -> tuple[dict[str, Any], list[dict[str, Any]]]:
    print("[5/6] Harvesting FAOSTAT / OWID global 5-indicator panel (~13,600+ rows)...")
    base = "https://ourworldindata.org/grapher"
    iso3_to_atlas = {"ITA": "IT", "FRA": "FR", "DEU": "DE", "ESP": "ES", "GBR": "GBR", "NLD": "NL", "SWE": "SE", "POL": "PL"}

    def safe_num(raw: Any) -> float | None:
        if raw is None or str(raw).strip() == "":
            return None
        return round(float(raw), 2)

    panel: dict[tuple[str, int], dict[str, Any]] = {}

    def load_csv(slug: str) -> tuple[list[str], list[dict[str, str]]]:
        txt = fetch_url_text(f"{base}/{slug}.csv?v=1&csvType=full&useColumnShortNames=true", timeout=35)
        rdr = csv.DictReader(io.StringIO(txt))
        return list(rdr.fieldnames or []), list(rdr)

    p_cols, p_rows = load_csv("daily-protein-supply-from-animal-and-plant-based-foods")
    animal_col = next(c for c in p_cols if "animal_products" in c)
    plant_col = next(c for c in p_cols if "vegetal_products" in c)
    for row in p_rows:
        iso3 = (row.get("code") or "").strip()
        ent = (row.get("entity") or "").strip()
        yr = int(row["year"])
        rec = panel.setdefault((ent, yr), {"iso3": iso3 or None, "country_name": ent, "year": yr})
        anim = safe_num(row.get(animal_col))
        plant = safe_num(row.get(plant_col))
        tot = round(anim + plant, 2) if (anim is not None and plant is not None) else None
        share = round(100.0 * plant / tot, 2) if (plant is not None and tot and tot > 0) else None
        rec["animal_protein_g_day"] = anim
        rec["plant_protein_g_day"] = plant
        rec["total_protein_g_day"] = tot
        rec["plant_protein_share_pct"] = share

    m_cols, m_rows = load_csv("per-capita-meat-consumption-by-type-kilograms-per-year")
    beef_c = next(c for c in m_cols if "beef" in c)
    pork_c = next(c for c in m_cols if "pig" in c or "pork" in c)
    poultry_c = next(c for c in m_cols if "poultry" in c)
    sheep_c = next(c for c in m_cols if "sheep" in c)
    other_c = next(c for c in m_cols if "meat__other" in c)
    for row in m_rows:
        iso3 = (row.get("code") or "").strip()
        ent = (row.get("entity") or "").strip()
        yr = int(row["year"])
        rec = panel.setdefault((ent, yr), {"iso3": iso3 or None, "country_name": ent, "year": yr})
        b, p, po, s, o = safe_num(row.get(beef_c)), safe_num(row.get(pork_c)), safe_num(row.get(poultry_c)), safe_num(row.get(sheep_c)), safe_num(row.get(other_c))
        parts = [v for v in [b, p, po, s, o] if v is not None]
        rec["beef_kg_yr"] = b
        rec["pork_kg_yr"] = p
        rec["poultry_kg_yr"] = po
        rec["sheep_goat_kg_yr"] = s
        rec["total_meat_kg_yr"] = round(sum(parts), 2) if parts else None

    c_cols, c_rows = load_csv("daily-per-capita-caloric-supply")
    cal_c = c_cols[-1]
    for row in c_rows:
        iso3 = (row.get("code") or "").strip()
        ent = (row.get("entity") or "").strip()
        yr = int(row["year"])
        rec = panel.setdefault((ent, yr), {"iso3": iso3 or None, "country_name": ent, "year": yr})
        rec["daily_calories_kcal"] = safe_num(row.get(cal_c))

    f_cols, f_rows = load_csv("fruit-consumption-per-capita")
    fruit_c = f_cols[-1]
    for row in f_rows:
        iso3 = (row.get("code") or "").strip()
        ent = (row.get("entity") or "").strip()
        yr = int(row["year"])
        rec = panel.setdefault((ent, yr), {"iso3": iso3 or None, "country_name": ent, "year": yr})
        rec["fruit_kg_yr"] = safe_num(row.get(fruit_c))

    v_cols, v_rows = load_csv("vegetable-consumption-per-capita")
    veg_c = v_cols[-1]
    for row in v_rows:
        iso3 = (row.get("code") or "").strip()
        ent = (row.get("entity") or "").strip()
        yr = int(row["year"])
        rec = panel.setdefault((ent, yr), {"iso3": iso3 or None, "country_name": ent, "year": yr})
        rec["veg_kg_yr"] = safe_num(row.get(veg_c))

    pq_rows = sorted(panel.values(), key=lambda r: (r["country_name"], r["year"]))

    # UI 8-country transition series (>= 1990) + 1961 baselines + 175+ sovereign latest snapshot
    eu8_series: list[dict[str, Any]] = []
    baselines_1961: list[dict[str, Any]] = []
    latest_by_iso3: dict[str, dict[str, Any]] = {}

    for r in pq_rows:
        iso3 = r.get("iso3") or ""
        cc = iso3_to_atlas.get(iso3)
        yr = r["year"]
        if cc and yr == 1961:
            baselines_1961.append(
                {
                    "country_code": cc,
                    "country_name": r["country_name"],
                    "animal_protein_1961_g_day": r.get("animal_protein_g_day"),
                    "plant_protein_1961_g_day": r.get("plant_protein_g_day"),
                    "plant_protein_share_1961_pct": r.get("plant_protein_share_pct"),
                    "total_meat_1961_kg_yr": r.get("total_meat_kg_yr"),
                }
            )
        if cc and yr >= 1990 and r.get("plant_protein_g_day") is not None:
            eu8_series.append(
                {
                    "country_code": cc,
                    "country_name": r["country_name"],
                    "year": yr,
                    "animal_protein_g_day": r.get("animal_protein_g_day"),
                    "plant_protein_g_day": r.get("plant_protein_g_day"),
                    "total_protein_g_day": r.get("total_protein_g_day"),
                    "plant_protein_share_pct": r.get("plant_protein_share_pct"),
                    "beef_kg_yr": r.get("beef_kg_yr"),
                    "pork_kg_yr": r.get("pork_kg_yr"),
                    "poultry_kg_yr": r.get("poultry_kg_yr"),
                    "total_meat_kg_yr": r.get("total_meat_kg_yr"),
                }
            )
        if len(iso3) == 3 and not iso3.startswith("OWID_") and r.get("plant_protein_g_day") is not None:
            if iso3 not in latest_by_iso3 or yr > latest_by_iso3[iso3]["year"]:
                latest_by_iso3[iso3] = r

    global_latest_snapshot = sorted(
        latest_by_iso3.values(), key=lambda x: -(x.get("total_protein_g_day") or 0.0)
    )
    print(f"      global_pq={len(pq_rows):,} rows, sovereign_latest={len(global_latest_snapshot)}, eu8_series={len(eu8_series)}")
    return (
        {
            "years_range": [min(r["year"] for r in eu8_series), max(r["year"] for r in eu8_series)],
            "global_countries_count": len(global_latest_snapshot),
            "baselines_1961": sorted(baselines_1961, key=lambda r: r["country_code"]),
            "series": sorted(eu8_series, key=lambda r: (r["country_code"], r["year"])),
            "global_latest_snapshot": global_latest_snapshot,
        },
        pq_rows,
    )


# ---------------------------------------------------------------------------
# 6. OpenAlex 250M+ Works Consumer-Diet Research Velocity (via openalex_cli.py)
# ---------------------------------------------------------------------------
def harvest_openalex_velocity() -> dict[str, Any]:
    print("[6/6] Harvesting OpenAlex big-data research velocity (2015-2026) via CLI...")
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
        out_themes.append(
            {
                "theme": label,
                "query": query,
                "all_time_works_count": all_time_count,
                "works_2015": c2015,
                "works_2024": by_year_map.get(2024, 0),
                "works_2025": c2025,
                "works_2026_ytd": by_year_map.get(2026, 0),
                "growth_2015_2025_x": round(c2025 / c2015, 2) if c2015 > 0 else None,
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
    retail_bundle, retail_pq_rows, receipt_rows = harvest_open_retail_telemetry()
    wiki_bundle, wiki_pq_rows = harvest_wikimedia_monthly_trends()
    ehis_inc, ehis_urb, ehis_bmi, ehis_pq_rows, hicp_bundle, hicp_pq_rows = harvest_eurostat_full_hicp_and_ehis()
    faostat_bundle, faostat_pq_rows = harvest_faostat_global_panel()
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
    n_receipts = write_parquet_zstd(
        OUT_PQ_RECEIPTS,
        pa.schema(
            [
                ("price_id", pa.int64()),
                ("date", pa.string()),
                ("country_code", pa.string()),
                ("city", pa.string()),
                ("retailer_name", pa.string()),
                ("product_code", pa.string()),
                ("product_name", pa.string()),
                ("price_eur", pa.float64()),
                ("currency", pa.string()),
                ("price_is_discounted", pa.bool_()),
                ("is_organic", pa.bool_()),
                ("is_vegan", pa.bool_()),
                ("primary_category", pa.string()),
            ]
        ),
        receipt_rows,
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
    n_ehis = write_parquet_zstd(
        OUT_PQ_EHIS,
        pa.schema(
            [
                ("dataset_code", pa.string()),
                ("domain", pa.string()),
                ("country_code", pa.string()),
                ("country_name", pa.string()),
                ("year", pa.int64()),
                ("stratifier_type", pa.string()),
                ("stratifier_code", pa.string()),
                ("stratifier_label", pa.string()),
                ("indicator_code", pa.string()),
                ("value_pct", pa.float64()),
            ]
        ),
        ehis_pq_rows,
    )
    n_faostat = write_parquet_zstd(
        OUT_PQ_FAOSTAT,
        pa.schema(
            [
                ("iso3", pa.string()),
                ("country_name", pa.string()),
                ("year", pa.int64()),
                ("daily_calories_kcal", pa.float64()),
                ("animal_protein_g_day", pa.float64()),
                ("plant_protein_g_day", pa.float64()),
                ("total_protein_g_day", pa.float64()),
                ("plant_protein_share_pct", pa.float64()),
                ("beef_kg_yr", pa.float64()),
                ("pork_kg_yr", pa.float64()),
                ("poultry_kg_yr", pa.float64()),
                ("sheep_goat_kg_yr", pa.float64()),
                ("total_meat_kg_yr", pa.float64()),
                ("fruit_kg_yr", pa.float64()),
                ("veg_kg_yr", pa.float64()),
            ]
        ),
        [
            {
                "iso3": r.get("iso3"),
                "country_name": r.get("country_name"),
                "year": r.get("year"),
                "daily_calories_kcal": r.get("daily_calories_kcal"),
                "animal_protein_g_day": r.get("animal_protein_g_day"),
                "plant_protein_g_day": r.get("plant_protein_g_day"),
                "total_protein_g_day": r.get("total_protein_g_day"),
                "plant_protein_share_pct": r.get("plant_protein_share_pct"),
                "beef_kg_yr": r.get("beef_kg_yr"),
                "pork_kg_yr": r.get("pork_kg_yr"),
                "poultry_kg_yr": r.get("poultry_kg_yr"),
                "sheep_goat_kg_yr": r.get("sheep_goat_kg_yr"),
                "total_meat_kg_yr": r.get("total_meat_kg_yr"),
                "fruit_kg_yr": r.get("fruit_kg_yr"),
                "veg_kg_yr": r.get("veg_kg_yr"),
            }
            for r in faostat_pq_rows
        ],
    )

    payload = {
        "metadata": {
            "title": "DietShift Atlas Live Big-Data Consumer & Food-System Lakehouse Bundle",
            "generated_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "license": "ODbL 1.0 (Open Food Facts / Open Prices) | CC-BY-SA 4.0 (Wikimedia) | CC-BY 4.0 (Eurostat & FAOSTAT/OWID) | CC0 1.0 (OpenAlex)",
            "source_urls": [
                "https://prices.openfoodfacts.org/api/v1/stats",
                "https://wikimedia.org/api/rest_v1/",
                "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/hlth_ehis_fv3i",
                "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/hlth_ehis_fv3u",
                "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/hlth_ehis_bm1e",
                "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_midx",
                "https://ourworldindata.org/grapher/daily-protein-supply-from-animal-and-plant-based-foods",
                "https://help.openalex.org/",
            ],
            "parquet_row_counts": {
                "consumer_open_retail_telemetry": n_retail,
                "open_prices_eu_receipts": n_receipts,
                "consumer_wikimedia_monthly_trends": n_wiki,
                "consumer_hicp_food_divergence": n_hicp,
                "eurostat_ehis_diet_bmi_equity": n_ehis,
                "faostat_global_diet_panel": n_faostat,
            },
            "counts": {
                "off_catalog_products": retail_bundle["stats"]["product_count"],
                "open_prices_receipts": retail_bundle["stats"]["price_count"],
                "harvested_receipt_micro_rows": n_receipts,
                "wikimedia_months": len(wiki_bundle["months"]),
                "wikimedia_total_pageviews": wiki_bundle["total_pageviews"],
                "eurostat_ehis_income_countries": len(ehis_inc),
                "eurostat_ehis_urban_countries": len(ehis_urb),
                "eurostat_ehis_bmi_countries": len(ehis_bmi),
                "eurostat_hicp_parquet_rows": n_hicp,
                "eurostat_hicp_jurisdictions": hicp_bundle["total_parquet_jurisdictions"],
                "faostat_global_parquet_rows": n_faostat,
                "faostat_global_countries": faostat_bundle["global_countries_count"],
                "openalex_themes": len(openalex_bundle["themes"]),
            },
        },
        "open_retail_telemetry": retail_bundle,
        "wikimedia_monthly_trends": wiki_bundle,
        "eurostat_ehis_income_2019": ehis_inc,
        "eurostat_ehis_urban_2019": ehis_urb,
        "eurostat_ehis_bmi_2019": ehis_bmi,
        "eurostat_hicp_monthly": hicp_bundle,
        "faostat_protein_meat_transition": faostat_bundle,
        "openalex_research_velocity": openalex_bundle,
    }

    OUT_JSON.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    con = duckdb.connect()
    tot_rows = 0
    for p in (OUT_PQ_RETAIL, OUT_PQ_RECEIPTS, OUT_PQ_WIKI, OUT_PQ_HICP, OUT_PQ_EHIS, OUT_PQ_FAOSTAT):
        c = con.execute(f"SELECT COUNT(*) FROM parquet_scan('{p.as_posix()}')").fetchone()[0]
        tot_rows += c
        print(f"      [DUCKDB OK] {p.name}: {c:,} rows, {p.stat().st_size:,} B")
    con.close()
    print(f"[DONE] Wrote {OUT_JSON.name} ({OUT_JSON.stat().st_size:,} B) | Total new big-data rows: {tot_rows:,}")


if __name__ == "__main__":
    main()
