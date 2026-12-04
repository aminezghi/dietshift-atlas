"""
scrape_national_portals_scrapling.py
====================================
Stage 1 D4Vinci Scrapling (0.5.1) harvester for official European national food,
dietary, expenditure, organic, and food-waste portals:
  - Spain (MAPA): Panel de Consumo Alimentario + Producción Ecológica
  - Italy (ISTAT): SDMX REST CSV dataflows (DOP/IGP, AVQ food & BMI habits, COICOP)
  - Germany (BMEL-Statistik): Per-capita food consumption & self-sufficiency
  - Sweden (Jordbruksverket): PxWeb direct food consumption & kcal energy supply
  - United Kingdom (DEFRA): Family Food ODS household & income-decile datasets
  - France (ANSES INCA3 via data.gouv.fr): National dietary survey CSVs
  - Netherlands (CBS OpenData): Organic agriculture & household consumption OData
  - Pan-EU (Eurostat): org_cropar, env_wasfw, hlth_ehis_fv3e JSON-stat feeds

Run with the project Scrapling virtualenv:
  .\\.venv\\Scripts\\python.exe scripts\\scrape_national_portals_scrapling.py
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
import urllib.parse
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from scrapling.fetchers import Fetcher

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / "scripts" / ".raw_cache" / "national_portals"
MANIFEST_PATH = CACHE_DIR / "harvest_manifest.json"
CACHE_DIR.mkdir(parents=True, exist_ok=True)


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _save_raw(
    records: list[dict[str, Any]],
    *,
    source_id: str,
    country_code: str,
    source_org: str,
    dataset_title: str,
    url: str,
    fmt: str,
    license_name: str,
    local_filename: str,
    http_status: int,
    payload: bytes,
    error: str | None = None,
) -> None:
    target = CACHE_DIR / local_filename
    if payload and http_status == 200:
        target.write_bytes(payload)
    records.append(
        {
            "source_id": source_id,
            "country_code": country_code,
            "source_org": source_org,
            "dataset_title": dataset_title,
            "url": url,
            "format": fmt,
            "http_status": http_status,
            "bytes": len(payload),
            "sha256": _sha256_bytes(payload) if payload else "",
            "fetched_at_utc": datetime.now(timezone.utc).isoformat(),
            "license": license_name,
            "local_file": local_filename if payload and http_status == 200 else "",
            "error": error,
        }
    )


def _fetch_binary(
    records: list[dict[str, Any]],
    *,
    source_id: str,
    country_code: str,
    source_org: str,
    dataset_title: str,
    url: str,
    fmt: str,
    license_name: str,
    local_filename: str,
    headers: dict[str, str] | None = None,
    timeout: int = 30,
) -> bytes:
    target = CACHE_DIR / local_filename
    try:
        res = Fetcher.get(url, headers=headers or {}, timeout=timeout, retries=2)
        body = res.body or b""
        if res.status == 200 and len(body) > 0:
            _save_raw(
                records,
                source_id=source_id,
                country_code=country_code,
                source_org=source_org,
                dataset_title=dataset_title,
                url=url,
                fmt=fmt,
                license_name=license_name,
                local_filename=local_filename,
                http_status=res.status,
                payload=body,
            )
            print(f"  [OK] {source_id:34s} | {res.status} | {len(body):9,d} B | {local_filename}")
            return body
        err_msg = f"HTTP {res.status} ({len(body)} bytes)"
        _save_raw(
            records,
            source_id=source_id,
            country_code=country_code,
            source_org=source_org,
            dataset_title=dataset_title,
            url=url,
            fmt=fmt,
            license_name=license_name,
            local_filename=local_filename,
            http_status=res.status,
            payload=b"",
            error=err_msg,
        )
        print(f"  [WARN] {source_id:32s} | {err_msg} | {url}")
    except Exception as exc:
        _save_raw(
            records,
            source_id=source_id,
            country_code=country_code,
            source_org=source_org,
            dataset_title=dataset_title,
            url=url,
            fmt=fmt,
            license_name=license_name,
            local_filename=local_filename,
            http_status=0,
            payload=b"",
            error=str(exc),
        )
        print(f"  [ERR] {source_id:33s} | {exc}")
        if target.exists():
            return target.read_bytes()
    return b""


def discover_links(page_url: str, timeout: int = 20) -> list[tuple[str, str]]:
    res = Fetcher.get(page_url, timeout=timeout, retries=2)
    if res.status != 200:
        raise RuntimeError(f"Failed to scrape {page_url}: HTTP {res.status}")
    found: list[tuple[str, str]] = []
    for a in res.css("a"):
        href = a.attrib.get("href", "").strip()
        if not href:
            continue
        full = urllib.parse.urljoin(page_url, href)
        text = " ".join(a.css("::text").getall()).strip()
        found.append((text, full))
    return found


def harvest_mapa_spain(records: list[dict[str, Any]]) -> None:
    print("\n=== 1. SPAIN — MAPA (mapa.gob.es) ===")
    series_url = "https://www.mapa.gob.es/es/alimentacion/temas/consumo-tendencias/panel-de-consumo-alimentario/series-anuales/"
    eco_url = "https://www.mapa.gob.es/es/alimentacion/temas/produccion-eco/"

    series_links = discover_links(series_url)
    xlsx_links = [(txt, u) for txt, u in series_links if ".xlsx" in u.lower()]

    def pick_first(keywords: list[str], exclude: list[str] | None = None) -> tuple[str, str] | None:
        excl = exclude or []
        for txt, u in xlsx_links:
            blob = f"{txt} {u}".lower()
            if all(k in blob for k in keywords) and not any(x in blob for x in excl):
                return txt, u
        return None

    targets = [
        ("mapa_es_annual_2025", "MAPA Panel Consumo Hogares Anuales 2025", ["anual", "2025"], [], "mapa_annual_2025.xlsx"),
        ("mapa_es_annual_2024", "MAPA Panel Consumo Hogares Anuales 2024", ["anual", "2024"], [], "mapa_annual_2024.xlsx"),
        ("mapa_es_ccaa_latest", "MAPA Panel Consumo Hogares Mensual CCAA (2026sep)", ["ccaa", "2026"], [], "mapa_ccaa_2026sep.xlsx"),
        ("mapa_es_ccaa_2025", "MAPA Panel Consumo Hogares Mensual CCAA (2025dic)", ["ccaa", "2025"], [], "mapa_ccaa_2025dic.xlsx"),
        ("mapa_es_sociodem_latest", "MAPA Panel Consumo Hogares Sociodemográfico (2026sep)", ["sd-datos", "2026"], [], "mapa_sociodem_2026sep.xlsx"),
        ("mapa_es_sociodem_2025", "MAPA Panel Consumo Hogares Sociodemográfico (2025dic)", ["sd-datos", "2025"], [], "mapa_sociodem_2025dic.xlsx"),
    ]
    for sid, title, kws, excl, fname in targets:
        match = pick_first(kws, excl)
        if not match:
            print(f"  [MISS] Could not locate {sid} on {series_url}")
            continue
        _fetch_binary(
            records,
            source_id=sid,
            country_code="ES",
            source_org="MAPA Spain (Ministerio de Agricultura, Pesca y Alimentación)",
            dataset_title=f"{title} [{match[0]}]",
            url=match[1],
            fmt="xlsx",
            license_name="MAPA Open Government Re-use (Spain Ley 37/2007)",
            local_filename=fname,
        )

    eco_links = discover_links(eco_url)
    eco_2025 = next(((t, u) for t, u in eco_links if ".xlsx" in u.lower() and "2025" in f"{t} {u}".lower()), None)
    if eco_2025:
        _fetch_binary(
            records,
            source_id="mapa_es_organic_2025",
            country_code="ES",
            source_org="MAPA Spain (Producción Ecológica)",
            dataset_title=f"MAPA Estadísticas Producción Ecológica 2025 [{eco_2025[0]}]",
            url=eco_2025[1],
            fmt="xlsx",
            license_name="MAPA Open Government Re-use (Spain Ley 37/2007)",
            local_filename="mapa_organic_2025.xlsx",
        )


def harvest_istat_italy(records: list[dict[str, Any]]) -> None:
    print("\n=== 2. ITALY — ISTAT (istat.it & esploradati SDMX REST, 13.5s rate-limit pacing) ===")
    db_page = Fetcher.get("https://www.istat.it/en/data/databases/", timeout=20, retries=2)
    print(f"  [OK] Scraped ISTAT Databases portal HTTP {db_page.status} ({len(db_page.body)} B)")

    flows = [
        ("istat_it_dop_igp", "101_1030", "PDO, PGI and TSG quality products (ISTAT)", "?startPeriod=2018"),
        ("istat_it_meat_fish_avq", "83_85_DF_DCCV_AVQ_PERSONE1_243", "AVQ Coldcuts, meat, eggs & fish frequency by NUTS-2 region", "?startPeriod=2018"),
        ("istat_it_veg_fruit_avq", "83_85_DF_DCCV_AVQ_PERSONE1_248", "AVQ Vegetables, greens & fruit daily intake by age/education", "?startPeriod=2018"),
        ("istat_it_bmi_avq", "83_85_DF_DCCV_AVQ_PERSONE1_227", "AVQ Body mass index and weight control", "?startPeriod=2018"),
        ("istat_it_coicop_qna", "163_1226_DF_DCCN_QNA1_4", "Household final consumption expenditure by COICOP 2018", "?startPeriod=2019"),
    ]
    for i, (sid, flow_id, title, qs) in enumerate(flows):
        if i > 0:
            time.sleep(13.5)
        url = f"https://esploradati.istat.it/SDMXWS/rest/data/{flow_id}/{qs}"
        _fetch_binary(
            records,
            source_id=sid,
            country_code="IT",
            source_org="ISTAT (Istituto Nazionale di Statistica)",
            dataset_title=title,
            url=url,
            fmt="csv",
            license_name="CC BY 4.0 (ISTAT Open Data)",
            local_filename=f"{sid}.csv",
            headers={"Accept": "text/csv"},
            timeout=35,
        )


def harvest_bmel_germany(records: list[dict[str, Any]]) -> None:
    print("\n=== 3. GERMANY — BMEL-Statistik (bmel-statistik.de) ===")
    links = discover_links("https://www.bmel-statistik.de/ernaehrung/tabellen-zu-ernaehrung")
    wanted = {
        "4010500-0000.xlsx": ("bmel_de_per_capita_kg", "BMEL Verbrauch von Nahrungsmitteln je Kopf"),
        "4010600-0000.xlsx": ("bmel_de_selected_foods_kg", "BMEL Verbrauch ausgewählter Lebensmittel je Kopf"),
        "4010100-0000.xlsx": ("bmel_de_self_sufficiency", "BMEL Selbstversorgungsgrad bei Nahrungsmitteln"),
    }
    for fname, (sid, title) in wanted.items():
        match = next(((t, u) for t, u in links if fname in u), None)
        url = match[1] if match else f"https://www.bmel-statistik.de/fileadmin/daten/{fname}"
        _fetch_binary(
            records,
            source_id=sid,
            country_code="DE",
            source_org="BMEL-Statistik (Germany Federal Ministry of Food & Agriculture)",
            dataset_title=title,
            url=url,
            fmt="xlsx",
            license_name="dl-de/by-2-0 (Datenlizenz Deutschland)",
            local_filename=fname,
        )


def harvest_sjv_sweden(records: list[dict[str, Any]]) -> None:
    print("\n=== 4. SWEDEN — Jordbruksverket PxWeb API ===")
    px_specs = [
        (
            "sjv_se_food_consumption_kg",
            "https://statistik.sjv.se/PXWeb/api/v1/sv/Jordbruksverkets%20statistikdatabas/Konsumtion%20av%20livsmedel/JO1301K1.px",
            "Jordbruksverket Direktkonsumtion av livsmedel (kg/person/year)",
        ),
        (
            "sjv_se_energy_supply_kcal",
            "https://statistik.sjv.se/PXWeb/api/v1/sv/Jordbruksverkets%20statistikdatabas/Konsumtion%20av%20livsmedel/JO1301N1.px",
            "Jordbruksverket Energitillförsel efter vara (kcal/person/day)",
        ),
    ]
    for sid, url, title in px_specs:
        meta_res = Fetcher.get(url, timeout=15, retries=2)
        if meta_res.status == 200:
            meta = json.loads(meta_res.body.decode("utf-8"))
            v_vara, v_var, v_year = meta["variables"][0], meta["variables"][1], meta["variables"][2]
            year_codes = [
                code
                for code, label in zip(v_year["values"], v_year["valueTexts"])
                if str(label).isdigit() and int(label) >= 2015
            ]
            body_obj = {
                "query": [
                    {"code": v_vara["code"], "selection": {"filter": "item", "values": v_vara["values"]}},
                    {"code": v_var["code"], "selection": {"filter": "item", "values": [v_var["values"][-1]]}},
                    {"code": v_year["code"], "selection": {"filter": "item", "values": year_codes}},
                ],
                "response": {"format": "json"},
            }
            _save_raw(
                records,
                source_id=f"{sid}_meta",
                country_code="SE",
                source_org="Jordbruksverket (Swedish Board of Agriculture)",
                dataset_title=f"{title} (PxWeb Metadata)",
                url=url,
                fmt="json",
                license_name="CC0 1.0 Public Domain (Swedish Official Statistics)",
                local_filename=f"{sid}_meta.json",
                http_status=meta_res.status,
                payload=meta_res.body,
            )
            post_res = Fetcher.post(
                url,
                data=json.dumps(body_obj),
                headers={"Content-Type": "application/json"},
                timeout=25,
                retries=2,
            )
            _save_raw(
                records,
                source_id=sid,
                country_code="SE",
                source_org="Jordbruksverket (Swedish Board of Agriculture)",
                dataset_title=title,
                url=url,
                fmt="json",
                license_name="CC0 1.0 Public Domain (Swedish Official Statistics)",
                local_filename=f"{sid}.json",
                http_status=post_res.status,
                payload=post_res.body or b"",
            )
            print(f"  [OK] {sid:34s} | {post_res.status} | {len(post_res.body or b''):9,d} B | {sid}.json")


def harvest_defra_uk(records: list[dict[str, Any]]) -> None:
    print("\n=== 5. UNITED KINGDOM — DEFRA Family Food (gov.uk) ===")
    links = discover_links("https://www.gov.uk/government/statistical-data-sets/family-food-datasets")
    ods_links = [(t, u) for t, u in links if u.lower().endswith(".ods")]
    wanted = [
        ("defra_uk_hh_consumption", "DEFRA UK Household Food Purchases (ODS)", "ukhhcons", "defra_uk_hh_cons.ods"),
        ("defra_uk_hh_expenditure", "DEFRA UK Household Food Expenditure (ODS)", "ukexp", "defra_uk_hh_exp.ods"),
        ("defra_uk_eid_consumption", "DEFRA UK Income-Decile Purchases (ODS)", "conseidhh", "defra_uk_eid_cons.ods"),
        ("defra_uk_eid_expenditure", "DEFRA UK Income-Decile Expenditure (ODS)", "eidexp", "defra_uk_eid_exp.ods"),
    ]
    for sid, title, token, fname in wanted:
        match = next(((t, u) for t, u in ods_links if token in u.lower()), None)
        if not match:
            print(f"  [MISS] Could not locate {sid} on GOV.UK")
            continue
        _fetch_binary(
            records,
            source_id=sid,
            country_code="GBR",
            source_org="DEFRA UK (Department for Environment, Food & Rural Affairs)",
            dataset_title=f"{title} [{match[0]}]",
            url=match[1],
            fmt="ods",
            license_name="Open Government Licence v3.0 (UK)",
            local_filename=fname,
        )


def harvest_anses_france(records: list[dict[str, Any]]) -> None:
    print("\n=== 6. FRANCE — ANSES INCA3 (data.gouv.fr) ===")
    api_url = "https://www.data.gouv.fr/api/1/datasets/donnees-de-consommations-et-habitudes-alimentaires-de-letude-inca-3/"
    r = Fetcher.get(api_url, timeout=15, retries=2)
    if r.status != 200:
        print(f"  [ERR] data.gouv.fr API returned {r.status}")
        return
    ds = json.loads(r.body.decode("utf-8"))
    wanted = {
        "conso-gpe-inca3.csv": ("anses_fr_inca3_groups", "ANSES INCA3 Consommation par groupe alimentaire (g/day)"),
        "apports-nut-alim.csv": ("anses_fr_inca3_nutrients", "ANSES INCA3 Apports nutritionnels individuels"),
        "description-indiv.csv": ("anses_fr_inca3_individuals", "ANSES INCA3 Description sociodémographique & IMC"),
    }
    for res in ds.get("resources", []):
        title_key = str(res.get("title") or "").strip()
        if title_key in wanted:
            sid, desc = wanted[title_key]
            _fetch_binary(
                records,
                source_id=sid,
                country_code="FR",
                source_org="ANSES / data.gouv.fr (Étude INCA3)",
                dataset_title=desc,
                url=res["url"],
                fmt="csv",
                license_name="Licence Ouverte / Open Licence v2.0 (Etalab)",
                local_filename=title_key,
                timeout=35,
            )


def harvest_cbs_netherlands(records: list[dict[str, Any]]) -> None:
    print("\n=== 7. NETHERLANDS — CBS OpenData (opendata.cbs.nl) ===")
    tables = [
        ("cbs_nl_organic_agri", "85853NED", "CBS Biologische landbouw; nationaal (2015–2025)"),
        ("cbs_nl_consumption_idx", "85937NED", "CBS Consumptieve bestedingen door huishoudens"),
    ]
    for sid, tid, title in tables:
        _fetch_binary(
            records,
            source_id=sid,
            country_code="NL",
            source_org="CBS Netherlands (Centraal Bureau voor de Statistiek)",
            dataset_title=title,
            url=f"https://opendata.cbs.nl/ODataApi/OData/{tid}/TypedDataSet?$format=json",
            fmt="json",
            license_name="CC BY 4.0 (CBS StatLine Open Data)",
            local_filename=f"{sid}.json",
        )
        # Also fetch category lookup for 85937NED
        if tid == "85937NED":
            _fetch_binary(
                records,
                source_id=f"{sid}_categories",
                country_code="NL",
                source_org="CBS Netherlands",
                dataset_title=f"{title} (Categories Metadata)",
                url=f"https://opendata.cbs.nl/ODataApi/OData/{tid}/ConsumptieveBestedingen?$format=json",
                fmt="json",
                license_name="CC BY 4.0 (CBS StatLine Open Data)",
                local_filename=f"{sid}_categories.json",
            )


def harvest_eurostat_eu27(records: list[dict[str, Any]]) -> None:
    print("\n=== 8. PAN-EUROPEAN — Eurostat Dissemination REST API ===")
    geos = "&".join(
        f"geo={g}"
        for g in [
            "EU27_2020", "ES", "IT", "FR", "DE", "NL", "PL", "SE", "PT", "EL", "BE",
            "AT", "DK", "FI", "IE", "CZ", "HU", "RO", "BG", "HR", "SI", "SK", "LT", "LV", "EE",
        ]
    )
    datasets = [
        ("eurostat_org_cropar", "org_cropar", "Eurostat Organic crop area by agricultural production methods (ha)"),
        ("eurostat_env_wasfw", "env_wasfw", "Eurostat Food waste by sector (kg per inhabitant)"),
        ("eurostat_hlth_ehis_fv3e", "hlth_ehis_fv3e", "Eurostat Daily fruit & vegetable consumption by income quintile (%)"),
    ]
    for sid, code, title in datasets:
        url = f"https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/{code}?format=JSON&lang=EN&{geos}"
        _fetch_binary(
            records,
            source_id=sid,
            country_code="EU27",
            source_org="Eurostat Statistical Dissemination API",
            dataset_title=title,
            url=url,
            fmt="json",
            license_name="Eurostat Open Data / CC BY 4.0",
            local_filename=f"{sid}.json",
            timeout=30,
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="Harvest European national food portals via D4Vinci Scrapling")
    parser.add_argument("--portals", default="all", help="Comma-separated portals: mapa,bmel,sjv,defra,anses,cbs,eurostat,istat or all")
    args = parser.parse_args()

    selected = {p.strip().lower() for p in args.portals.split(",") if p.strip()}
    run_all = "all" in selected

    portal_map = {
        "mapa": harvest_mapa_spain,
        "bmel": harvest_bmel_germany,
        "sjv": harvest_sjv_sweden,
        "defra": harvest_defra_uk,
        "anses": harvest_anses_france,
        "cbs": harvest_cbs_netherlands,
        "eurostat": harvest_eurostat_eu27,
        "istat": harvest_istat_italy,
    }

    print("=== DIETSHIFT ATLAS: STAGE 1 D4VINCI SCRAPLING HARVESTER ===")
    existing: dict[str, dict[str, Any]] = {}
    if not run_all and MANIFEST_PATH.exists():
        for rec in json.loads(MANIFEST_PATH.read_text(encoding="utf-8")):
            if rec.get("source_id"):
                existing[rec["source_id"]] = rec

    new_records: list[dict[str, Any]] = []
    for key, fn in portal_map.items():
        if run_all or key in selected:
            fn(new_records)

    if run_all:
        merged = new_records
    else:
        for rec in new_records:
            existing[rec["source_id"]] = rec
        merged = list(existing.values())

    ok_cnt = sum(1 for r in merged if r["http_status"] == 200 and r["bytes"] > 0)
    total_bytes = sum(r["bytes"] for r in merged)
    MANIFEST_PATH.write_text(json.dumps(merged, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"\n=== HARVEST COMPLETE: {ok_cnt}/{len(merged)} assets HTTP 200 ({total_bytes / (1024*1024):.2f} MB) ===")
    print(f"Manifest saved -> {MANIFEST_PATH}")


if __name__ == "__main__":
    main()
