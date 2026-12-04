import { useEffect, useMemo, useState } from 'react';
import ReactECharts from './ThemedEChart';
import {
  AlertTriangle,
  Database,
  Download,
  ExternalLink,
  Globe2,
  Leaf,
  RefreshCw,
  Search,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import { fetchNationalPortalsAtlas } from '../services/dataProvider';
import { DataNatureBadge } from './DataNatureBadge';
import { ResourceDisclosureBanner } from './ResourceDisclosureBanner';
import { classifyResourceError, type ResourceDisclosure } from '../utils/resourceAvailability';
import { downloadCsvContent, downloadJsonPayload, serializeCsvTable } from '../utils/exportDownload';

interface ConsumptionRecord {
  country_code: string;
  source_org: string;
  year: number;
  food_group_harmonized: string;
  food_item_native: string;
  consumption_kg_per_capita_yr: number | null;
  expenditure_per_capita: number | null;
  expenditure_currency: string | null;
  kcal_per_capita_day: number | null;
  unit_native: string;
  data_nature: string;
}

interface MapaSubnatRecord {
  period: string;
  scope_type: string;
  segment_label: string;
  food_category: string;
  volume_kg_per_capita: number | null;
  expenditure_eur_per_capita: number | null;
  avg_price_eur_per_kg: number | null;
  penetration_pct: number | null;
  source_url: string;
}

interface IstatRecord {
  dataset_code: string;
  domain: string;
  ref_area: string;
  indicator_label: string;
  demographic_or_sector: string;
  year: number;
  value: number;
  unit: string;
  source_url: string;
}

interface UkDecileRecord {
  decile: number;
  period: string;
  meat_kg_yr?: number;
  veg_kg_yr?: number;
  fruit_kg_yr?: number;
  milk_l_yr?: number;
  cheese_kg_yr?: number;
  fish_kg_yr?: number;
  bread_kg_yr?: number;
}

interface EuropeBenchmarkRecord {
  country_code: string;
  source_org: string;
  domain: string;
  category: string;
  year: number;
  value: number;
  unit: string;
  source_url: string;
}

interface CatalogRecord {
  source_id: string;
  country_code: string;
  source_org: string;
  dataset_title: string;
  url: string;
  format: string;
  http_status: number;
  bytes: number;
  sha256: string;
  fetched_at_utc: string;
  license: string;
  row_count: number;
  latest_year: number;
  target_parquet: string;
}

interface NationalPortalsAtlas {
  metadata: {
    title: string;
    harvester: string;
    countries_covered: string[];
    total_scraped_assets: number;
    http_200_assets: number;
    total_parquet_rows: number;
    tables: Record<string, number>;
  };
  cross_country_latest: ConsumptionRecord[];
  cross_country_series: ConsumptionRecord[];
  mapa_spain_ccaa: MapaSubnatRecord[];
  mapa_spain_sociodem: MapaSubnatRecord[];
  mapa_spain_organic_2025: EuropeBenchmarkRecord[];
  istat_italy_regional_avq: IstatRecord[];
  istat_italy_fv_bmi_coicop: IstatRecord[];
  istat_italy_pdo_operators: IstatRecord[];
  uk_defra_income_deciles: UkDecileRecord[];
  europe_organic_share_latest: EuropeBenchmarkRecord[];
  europe_food_waste_latest: EuropeBenchmarkRecord[];
  europe_fruit_veg_latest: EuropeBenchmarkRecord[];
  bmel_de_self_sufficiency: EuropeBenchmarkRecord[];
  nl_cbs_indices: EuropeBenchmarkRecord[];
  harvest_catalog: CatalogRecord[];
}

const HARMONIZED_CORE_GROUPS = [
  'Meat & Charcuterie',
  'Fish & Seafood',
  'Eggs',
  'Cheese',
  'Liquid Milk & Dairy Drinks',
  'Fresh Vegetables',
  'Fresh Fruit',
  'Pulses & Legumes',
  'Potatoes & Tubers',
  'Bread & Bakery',
  'Fats & Oils',
];

const COUNTRY_COLORS: Record<string, string> = {
  ES: '#8a1253',
  DE: '#163d4a',
  SE: '#0d9488',
  GBR: '#6b4c1b',
  FR: '#4f46e5',
};

const COUNTRY_NAMES: Record<string, string> = {
  ES: 'Spain (MAPA)',
  DE: 'Germany (BMEL)',
  SE: 'Sweden (Jordbruksverket)',
  GBR: 'United Kingdom (DEFRA)',
  FR: 'France (ANSES INCA3)',
};

export function NationalPortalsObservatory({ selectedCountry }: { selectedCountry: string }) {
  const [atlas, setAtlas] = useState<NationalPortalsAtlas | null>(null);
  const [disclosure, setDisclosure] = useState<ResourceDisclosure | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  const [tab, setTab] = useState<'consumption' | 'es_it_uk' | 'europe_sustainability' | 'provenance'>('consumption');
  const [selectedFoodGroup, setSelectedFoodGroup] = useState<string>('ALL');
  const [spainScope, setSpainScope] = useState<'ccaa' | 'sociodem'>('ccaa');
  const [spainFoodCat, setSpainFoodCat] = useState<string>('Meat & Charcuterie');
  const [istatHabitIndicator, setIstatHabitIndicator] = useState<string>('Beef consumed at least a few times/week (%)');
  const [catalogSearch, setCatalogSearch] = useState<string>('');
  const [countrySearch, setCountrySearch] = useState<string>('ALL');

  useEffect(() => {
    let cancelled = false;
    const forceRetry = retryTick > 0;
    fetchNationalPortalsAtlas<NationalPortalsAtlas>({ forceRetry })
      .then((res) => {
        if (!cancelled) {
          setAtlas(res);
          setDisclosure(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setDisclosure(
            classifyResourceError(err, {
              resourcePath: 'data/national_portals_atlas.json',
              resourceLabel: 'Official National Food & Statistics Portals (Scrapling)',
            })
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [retryTick]);

  // 1. Cross-country grouped bar chart option
  const crossCountryBarOption = useMemo(() => {
    if (!atlas) return {};
    const countries = ['ES', 'DE', 'SE', 'GBR', 'FR'];
    const groups = [
      'Meat & Charcuterie',
      'Fresh Vegetables',
      'Fresh Fruit',
      'Potatoes & Tubers',
      'Fish & Seafood',
      'Cheese',
      'Fats & Oils',
      'Pulses & Legumes',
    ];
    const lookup = new Map<string, number>();
    for (const r of atlas.cross_country_latest) {
      if (r.consumption_kg_per_capita_yr !== null) {
        lookup.set(`${r.country_code}::${r.food_group_harmonized}`, r.consumption_kg_per_capita_yr);
      }
    }

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: '#eaedf2',
        borderColor: '#2d3643',
        textStyle: { color: '#111827', fontFamily: 'IBM Plex Mono, monospace', fontSize: 11 },
      },
      legend: {
        top: 0,
        left: 'center',
        itemGap: 14,
        itemWidth: 12,
        itemHeight: 10,
        textStyle: { color: '#111827', fontSize: 11, fontFamily: 'IBM Plex Mono, monospace' },
      },
      grid: { top: 52, right: 24, bottom: 52, left: 60 },
      xAxis: {
        type: 'category',
        data: groups.map((g) => g.replace(' & ', '\n& ')),
        axisLabel: { color: '#111827', fontSize: 10, interval: 0, fontFamily: 'Newsreader, Georgia, serif' },
      },
      yAxis: {
        type: 'value',
        name: 'kg / capita / year',
        nameLocation: 'middle',
        nameGap: 44,
        nameTextStyle: { color: '#3d4654', fontSize: 11, fontFamily: 'IBM Plex Mono, monospace' },
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        splitLine: { lineStyle: { color: '#aeb6c4' } },
      },
      series: countries.map((cc) => ({
        name: COUNTRY_NAMES[cc] ?? cc,
        type: 'bar',
        barMaxWidth: 16,
        itemStyle: { color: COUNTRY_COLORS[cc] ?? '#525e70', borderRadius: [2, 2, 0, 0] },
        data: groups.map((g) => lookup.get(`${cc}::${g}`) ?? null),
      })),
    };
  }, [atlas]);

  // 2. Spain CCAA / Sociodem + ISTAT options
  const spainFilteredRows = useMemo(() => {
    if (!atlas) return [];
    const pool = spainScope === 'ccaa' ? atlas.mapa_spain_ccaa : atlas.mapa_spain_sociodem;
    return pool
      .filter((r) => r.food_category === spainFoodCat && r.volume_kg_per_capita !== null)
      .sort((a, b) => (b.volume_kg_per_capita ?? 0) - (a.volume_kg_per_capita ?? 0));
  }, [atlas, spainScope, spainFoodCat]);

  const spainChartOption = useMemo(() => {
    const top17 = spainFilteredRows.slice(0, 17);
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#eaedf2',
        borderColor: '#2d3643',
        textStyle: { color: '#111827', fontFamily: 'IBM Plex Mono, monospace', fontSize: 11 },
      },
      grid: { top: 24, right: 24, bottom: 38, left: 195 },
      xAxis: {
        type: 'value',
        name: spainScope === 'ccaa' ? 'kg / capita / year (2025)' : 'kg / capita / month (Sep 2026)',
        nameLocation: 'middle',
        nameGap: 24,
        nameTextStyle: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        splitLine: { lineStyle: { color: '#aeb6c4' } },
      },
      yAxis: {
        type: 'category',
        inverse: true,
        data: top17.map((r) => r.segment_label),
        axisLabel: { color: '#111827', fontSize: 10, fontFamily: 'Newsreader, Georgia, serif' },
      },
      series: [
        {
          name: spainFoodCat,
          type: 'bar',
          barMaxWidth: 14,
          itemStyle: { color: '#8a1253' },
          data: top17.map((r) => r.volume_kg_per_capita),
        },
      ],
    };
  }, [spainFilteredRows, spainFoodCat, spainScope]);

  const istatHabitOptionsList = useMemo(() => {
    if (!atlas) return [];
    return Array.from(new Set(atlas.istat_italy_regional_avq.map((r) => r.indicator_label))).sort();
  }, [atlas]);

  const istatRegionChartOption = useMemo(() => {
    if (!atlas) return {};
    const rows2025 = atlas.istat_italy_regional_avq
      .filter(
        (r) =>
          r.indicator_label === istatHabitIndicator &&
          r.year === 2025 &&
          !['Italy (National)', 'North-West Italy', 'North-East Italy', 'Central Italy', 'South Italy', 'Islands (Sicily & Sardinia)'].includes(r.ref_area)
      )
      .sort((a, b) => b.value - a.value)
      .slice(0, 18);

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#eaedf2',
        borderColor: '#2d3643',
        textStyle: { color: '#111827', fontFamily: 'IBM Plex Mono, monospace', fontSize: 11 },
      },
      grid: { top: 24, right: 24, bottom: 38, left: 165 },
      xAxis: {
        type: 'value',
        name: '% of population (ISTAT AVQ 2025)',
        nameLocation: 'middle',
        nameGap: 24,
        nameTextStyle: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        splitLine: { lineStyle: { color: '#aeb6c4' } },
      },
      yAxis: {
        type: 'category',
        inverse: true,
        data: rows2025.map((r) => r.ref_area),
        axisLabel: { color: '#111827', fontSize: 10, fontFamily: 'Newsreader, Georgia, serif' },
      },
      series: [
        {
          name: '2025 Share (%)',
          type: 'bar',
          barMaxWidth: 14,
          itemStyle: { color: '#163d4a' },
          data: rows2025.map((r) => r.value),
        },
      ],
    };
  }, [atlas, istatHabitIndicator]);

  const ukDecilesChartOption = useMemo(() => {
    if (!atlas) return {};
    const sorted = [...atlas.uk_defra_income_deciles].sort((a, b) => a.decile - b.decile);
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#eaedf2',
        borderColor: '#2d3643',
        textStyle: { color: '#111827', fontFamily: 'IBM Plex Mono, monospace', fontSize: 11 },
      },
      legend: {
        top: 0,
        left: 'center',
        itemGap: 14,
        textStyle: { color: '#111827', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
      },
      grid: { top: 44, right: 24, bottom: 36, left: 54 },
      xAxis: {
        type: 'category',
        data: sorted.map((d) => `Decile ${d.decile}`),
        axisLabel: { color: '#111827', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
      },
      yAxis: {
        type: 'value',
        name: 'kg / person / yr (2024–25)',
        nameLocation: 'middle',
        nameGap: 38,
        nameTextStyle: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        splitLine: { lineStyle: { color: '#aeb6c4' } },
      },
      series: [
        {
          name: 'Fresh & Proc. Vegetables',
          type: 'line',
          symbolSize: 6,
          itemStyle: { color: '#0d9488' },
          lineStyle: { width: 2.2, color: '#0d9488' },
          data: sorted.map((d) => d.veg_kg_yr ?? null),
        },
        {
          name: 'Fresh & Proc. Fruit',
          type: 'line',
          symbolSize: 6,
          itemStyle: { color: '#163d4a' },
          lineStyle: { width: 2.2, color: '#163d4a' },
          data: sorted.map((d) => d.fruit_kg_yr ?? null),
        },
        {
          name: 'Meat & Products',
          type: 'line',
          symbolSize: 6,
          itemStyle: { color: '#8a1253' },
          lineStyle: { width: 2.2, type: 'dashed', color: '#8a1253' },
          data: sorted.map((d) => d.meat_kg_yr ?? null),
        },
      ],
    };
  }, [atlas]);

  // 3. EU-27 Organic & Food Waste charts
  const euOrganicChartOption = useMemo(() => {
    if (!atlas) return {};
    const top18 = [...atlas.europe_organic_share_latest]
      .sort((a, b) => b.value - a.value)
      .slice(0, 18);
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#eaedf2',
        borderColor: '#2d3643',
        textStyle: { color: '#111827', fontFamily: 'IBM Plex Mono, monospace', fontSize: 11 },
      },
      grid: { top: 20, right: 24, bottom: 38, left: 72 },
      xAxis: {
        type: 'value',
        name: 'Organic Share (% of Utilised Agricultural Area)',
        nameLocation: 'middle',
        nameGap: 24,
        nameTextStyle: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        splitLine: { lineStyle: { color: '#aeb6c4' } },
      },
      yAxis: {
        type: 'category',
        inverse: true,
        data: top18.map((r) => `${r.country_code} (${r.year})`),
        axisLabel: { color: '#111827', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
      },
      series: [
        {
          name: 'Organic Share (%)',
          type: 'bar',
          barMaxWidth: 14,
          itemStyle: { color: '#0d9488' },
          data: top18.map((r) => r.value),
        },
      ],
    };
  }, [atlas]);

  const euWasteChartOption = useMemo(() => {
    if (!atlas) return {};
    const hh = new Map<string, number>();
    const tot = new Map<string, number>();
    for (const r of atlas.europe_food_waste_latest) {
      if (r.category === 'Households') hh.set(r.country_code, r.value);
      if (r.category === 'Total food waste') tot.set(r.country_code, r.value);
    }
    const countries = Array.from(tot.keys())
      .sort((a, b) => (tot.get(b) ?? 0) - (tot.get(a) ?? 0))
      .slice(0, 16);

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: '#eaedf2',
        borderColor: '#2d3643',
        textStyle: { color: '#111827', fontFamily: 'IBM Plex Mono, monospace', fontSize: 11 },
      },
      legend: {
        top: 0,
        left: 'center',
        itemGap: 14,
        textStyle: { color: '#111827', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
      },
      grid: { top: 44, right: 24, bottom: 38, left: 56 },
      xAxis: {
        type: 'category',
        data: countries,
        axisLabel: { color: '#111827', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
      },
      yAxis: {
        type: 'value',
        name: 'kg / inhabitant / yr (Eurostat env_wasfw)',
        nameLocation: 'middle',
        nameGap: 40,
        nameTextStyle: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        splitLine: { lineStyle: { color: '#aeb6c4' } },
      },
      series: [
        {
          name: 'Households',
          type: 'bar',
          barMaxWidth: 16,
          itemStyle: { color: '#8a1253' },
          data: countries.map((c) => hh.get(c) ?? null),
        },
        {
          name: 'Total Supply Chain',
          type: 'bar',
          barMaxWidth: 16,
          itemStyle: { color: '#163d4a' },
          data: countries.map((c) => tot.get(c) ?? null),
        },
      ],
    };
  }, [atlas]);

  const filteredConsumptionTable = useMemo(() => {
    if (!atlas) return [];
    return atlas.cross_country_latest
      .filter((r) => selectedFoodGroup === 'ALL' || r.food_group_harmonized === selectedFoodGroup)
      .filter((r) => countrySearch === 'ALL' || r.country_code === countrySearch)
      .sort((a, b) => a.food_group_harmonized.localeCompare(b.food_group_harmonized) || a.country_code.localeCompare(b.country_code));
  }, [atlas, selectedFoodGroup, countrySearch]);

  const filteredCatalog = useMemo(() => {
    if (!atlas) return [];
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return atlas.harvest_catalog;
    return atlas.harvest_catalog.filter(
      (r) =>
        r.country_code.toLowerCase().includes(q) ||
        r.source_org.toLowerCase().includes(q) ||
        r.dataset_title.toLowerCase().includes(q) ||
        r.target_parquet.toLowerCase().includes(q)
    );
  }, [atlas, catalogSearch]);

  const handleExportCsv = () => {
    if (!atlas) return;
    const headers = [
      'Country',
      'Official_Source',
      'Year',
      'Harmonized_Food_Group',
      'Native_Item',
      'Kg_Per_Capita_Yr',
      'Expenditure_Per_Capita',
      'Currency',
      'Kcal_Per_Capita_Day',
      'Unit_Native',
      'Data_Nature',
    ];
    const rows = filteredConsumptionTable.map((r) => [
      r.country_code,
      r.source_org,
      r.year,
      r.food_group_harmonized,
      r.food_item_native,
      r.consumption_kg_per_capita_yr,
      r.expenditure_per_capita,
      r.expenditure_currency,
      r.kcal_per_capita_day,
      r.unit_native,
      r.data_nature,
    ]);
    downloadCsvContent(
      serializeCsvTable(headers, rows, [
        '# DietShift Atlas — Official National Portals Cross-Country Consumption (Scrapling 0.5.1)',
        `# Context Selected Jurisdiction: ${selectedCountry}`,
      ]),
      'dietshift_national_portals_consumption.csv'
    );
  };

  if (disclosure) {
    return (
      <ResourceDisclosureBanner
        disclosure={disclosure}
        onRetry={disclosure.isRetryable ? () => setRetryTick((t) => t + 1) : undefined}
      />
    );
  }

  if (!atlas) {
    return (
      <div className="almanac-sheet p-6 text-xs text-[var(--color-muted)] font-mono-num flex items-center gap-2.5">
        <RefreshCw className="w-4 h-4 text-[var(--color-accent)] animate-spin shrink-0" />
        <span>Loading official national food portals lakehouse (MAPA, ISTAT, BMEL, DEFRA, SJV, INCA3, CBS, Eurostat)...</span>
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="national-portals-observatory">
      {/* Masthead */}
      <div className="almanac-sheet p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 rule-firm">
          <div>
            <h3 className="text-base font-semibold flex flex-wrap items-center gap-2">
              <Globe2 className="w-4 h-4 text-[var(--color-accent)]" />
              Official European National Food, Nutrition &amp; Statistical Portals (D4Vinci Scrapling)
              <DataNatureBadge nature="Observed" label="Official Gov Portals" />
            </h3>
            <p className="almanac-label text-xs mt-1">
              {atlas.metadata.http_200_assets} live endpoints harvested across Spain (MAPA), Italy (ISTAT SDMX), Germany (BMEL),
              Sweden (Jordbruksverket), United Kingdom (DEFRA), France (ANSES INCA3), Netherlands (CBS), and EU-27 (Eurostat) —{' '}
              {atlas.metadata.total_parquet_rows.toLocaleString()} structured Parquet rows queryable in Section V SQL.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={handleExportCsv} className="almanac-btn text-[11px] flex items-center gap-1">
              <Download className="w-3 h-3" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => downloadJsonPayload(atlas, 'dietshift_national_portals_atlas.json')}
              className="almanac-btn text-[11px] flex items-center gap-1"
            >
              <Download className="w-3 h-3" />
              JSON Bundle
            </button>
          </div>
        </div>

        {/* Sub-navigation */}
        <div className="flex flex-wrap items-center gap-1.5 pt-3">
          {[
            { id: 'consumption', label: '1. Cross-country kg/capita/yr', icon: TrendingUp },
            { id: 'es_it_uk', label: '2. MAPA Spain, ISTAT Italy & DEFRA Deciles', icon: Globe2 },
            { id: 'europe_sustainability', label: '3. EU-27 Organic Farming, Waste & Diet', icon: Leaf },
            { id: 'provenance', label: `4. Scrapling Harvest Ledger (${atlas.metadata.total_scraped_assets})`, icon: ShieldCheck },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id as typeof tab)}
                className={`almanac-btn flex items-center gap-1.5 ${tab === t.id ? 'almanac-btn--primary' : ''}`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: CROSS-COUNTRY FOOD CONSUMPTION */}
      {tab === 'consumption' && (
        <div className="space-y-5">
          <div className="almanac-sheet p-5">
            <div className="pb-2.5 mb-3 rule-firm flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-semibold">
                  Harmonized National Per-Capita Food Consumption Across 5 Official Country Portals
                </h4>
                <p className="almanac-label text-xs">
                  Spain MAPA (2025 household), Germany BMEL (2024 supply), Sweden Jordbruksverket (2023 direct), UK DEFRA (2024–25 purchases), France ANSES INCA3 (weighted adult intake).
                </p>
              </div>
              <span className="text-[11px] font-mono-num text-[var(--color-muted)] flex items-center gap-1">
                <AlertTriangle className="w-3 h-3 text-[#6b4c1b]" />
                Supply balances (DE, SE) include food waste; surveys (ES, GBR, FR) reflect purchases/intake.
              </span>
            </div>
            <div className="h-80 w-full">
              <ReactECharts option={crossCountryBarOption} style={{ height: '100%', width: '100%' }} notMerge={true} />
            </div>
          </div>

          <div className="almanac-sheet p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 mb-3 rule-firm">
              <h4 className="text-sm font-semibold">
                Official Consumption Records ({filteredConsumptionTable.length} rows)
              </h4>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter country portal"
                  value={countrySearch}
                  onChange={(e) => setCountrySearch(e.target.value)}
                  className="almanac-select text-xs"
                >
                  <option value="ALL">All 5 countries</option>
                  {['ES', 'DE', 'SE', 'GBR', 'FR'].map((cc) => (
                    <option key={cc} value={cc}>
                      {COUNTRY_NAMES[cc]}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter harmonized food group"
                  value={selectedFoodGroup}
                  onChange={(e) => setSelectedFoodGroup(e.target.value)}
                  className="almanac-select text-xs"
                >
                  <option value="ALL">All harmonized food groups</option>
                  {HARMONIZED_CORE_GROUPS.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="overflow-x-auto max-h-80">
              <table className="almanac-table">
                <thead>
                  <tr>
                    <th>Country</th>
                    <th>Harmonized Group</th>
                    <th>Native Official Category</th>
                    <th className="text-right">Year</th>
                    <th className="text-right">kg or L / capita / yr</th>
                    <th className="text-right">Expenditure / yr</th>
                    <th className="text-right">Energy (kcal/day)</th>
                    <th>Official Source</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredConsumptionTable.map((r, i) => (
                    <tr key={`${r.country_code}-${r.food_group_harmonized}-${i}`}>
                      <td className="font-mono-num font-bold">{r.country_code}</td>
                      <td className="font-semibold text-[var(--color-ink)]">{r.food_group_harmonized}</td>
                      <td className="text-xs text-[var(--color-muted)]">{r.food_item_native}</td>
                      <td className="num text-right">{r.year}</td>
                      <td className="num text-right font-semibold text-[var(--color-accent)]">
                        {r.consumption_kg_per_capita_yr !== null ? r.consumption_kg_per_capita_yr.toFixed(2) : '—'}
                      </td>
                      <td className="num text-right">
                        {r.expenditure_per_capita !== null ? `${r.expenditure_per_capita.toFixed(2)} ${r.expenditure_currency}` : '—'}
                      </td>
                      <td className="num text-right">{r.kcal_per_capita_day !== null ? r.kcal_per_capita_day.toFixed(1) : '—'}</td>
                      <td className="text-xs">{r.source_org}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: SPAIN MAPA + ITALY ISTAT + UK DEFRA DECILES */}
      {tab === 'es_it_uk' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            {/* MAPA Spain */}
            <div className="xl:col-span-6 almanac-sheet p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-3 rule-firm">
                <div>
                  <h4 className="text-sm font-semibold">Spain MAPA Panel de Consumo Alimentario</h4>
                  <p className="almanac-label text-xs">17 Comunidades Autónomas (2025) &amp; socio-demographic brackets (Sep 2026)</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="MAPA scope"
                    value={spainScope}
                    onChange={(e) => setSpainScope(e.target.value as 'ccaa' | 'sociodem')}
                    className="almanac-select text-xs"
                  >
                    <option value="ccaa">17 CCAA (Full Year 2025)</option>
                    <option value="sociodem">Socio-Demographic (Sep 2026)</option>
                  </select>
                  <select
                    aria-label="MAPA food category"
                    value={spainFoodCat}
                    onChange={(e) => setSpainFoodCat(e.target.value)}
                    className="almanac-select text-xs"
                  >
                    {['Meat & Charcuterie', 'Fish & Seafood', 'Fresh Vegetables', 'Fresh Fruit', 'Pulses & Legumes', 'Olive Oil', 'Bread'].map(
                      (c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      )
                    )}
                  </select>
                </div>
              </div>
              <div className="h-80 w-full">
                <ReactECharts option={spainChartOption} style={{ height: '100%', width: '100%' }} notMerge={true} />
              </div>
            </div>

            {/* ISTAT Italy */}
            <div className="xl:col-span-6 almanac-sheet p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-3 rule-firm">
                <div>
                  <h4 className="text-sm font-semibold">Italy ISTAT Regional Dietary Habits (AVQ SDMX)</h4>
                  <p className="almanac-label text-xs">2025 percentage of population age ≥ 3 across Italian regions (esploradati.istat.it)</p>
                </div>
                <select
                  aria-label="ISTAT dietary habit indicator"
                  value={istatHabitIndicator}
                  onChange={(e) => setIstatHabitIndicator(e.target.value)}
                  className="almanac-select text-xs max-w-xs"
                >
                  {istatHabitOptionsList.map((ind) => (
                    <option key={ind} value={ind}>
                      {ind}
                    </option>
                  ))}
                </select>
              </div>
              <div className="h-80 w-full">
                <ReactECharts option={istatRegionChartOption} style={{ height: '100%', width: '100%' }} notMerge={true} />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            {/* UK DEFRA Deciles */}
            <div className="xl:col-span-6 almanac-sheet p-5">
              <div className="pb-2.5 mb-3 rule-firm">
                <h4 className="text-sm font-semibold">United Kingdom DEFRA Equivalised Income Deciles (2024–25)</h4>
                <p className="almanac-label text-xs">
                  Observed UK Family Food socioeconomic gradient: Decile 10 purchases {atlas.uk_defra_income_deciles[9]?.veg_kg_yr} kg veg vs.{' '}
                  Decile 1 at {atlas.uk_defra_income_deciles[0]?.veg_kg_yr} kg veg/capita/yr.
                </p>
              </div>
              <div className="h-72 w-full">
                <ReactECharts option={ukDecilesChartOption} style={{ height: '100%', width: '100%' }} notMerge={true} />
              </div>
            </div>

            {/* ISTAT National Accounts CP01 Food Expenditure */}
            <div className="xl:col-span-6 almanac-sheet p-5">
              <div className="pb-2.5 mb-3 rule-firm">
                <h4 className="text-sm font-semibold">Italy ISTAT Household Food Expenditure &amp; BMI Indicators</h4>
                <p className="almanac-label text-xs">
                  COICOP 2018 National Accounts (CP01 EUR millions) + ISTAT AVQ obesity prevalence &amp; PDO/PGI active operator counts.
                </p>
              </div>
              <div className="overflow-x-auto max-h-72">
                <table className="almanac-table">
                  <thead>
                    <tr>
                      <th>Domain</th>
                      <th>Indicator / Segment</th>
                      <th className="text-right">Year</th>
                      <th className="text-right">Value</th>
                      <th>Unit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {atlas.istat_italy_fv_bmi_coicop
                      .filter((r) => r.year >= 2022)
                      .slice(0, 28)
                      .map((r, i) => (
                        <tr key={`${r.dataset_code}-${r.indicator_label}-${r.year}-${i}`}>
                          <td className="font-mono-num text-xs">{r.domain}</td>
                          <td className="text-xs font-semibold text-[var(--color-ink)]">
                            {r.indicator_label} ({r.demographic_or_sector})
                          </td>
                          <td className="num text-right">{r.year}</td>
                          <td className="num text-right font-semibold text-[var(--color-accent)]">{r.value.toLocaleString()}</td>
                          <td className="text-xs text-[var(--color-muted)]">{r.unit}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: EU-27 ORGANIC, FOOD WASTE & DIET ADHERENCE */}
      {tab === 'europe_sustainability' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            <div className="xl:col-span-6 almanac-sheet p-5">
              <div className="pb-2.5 mb-3 rule-firm">
                <h4 className="text-sm font-semibold">EU-27 Organic Agricultural Land Share (Eurostat org_cropar)</h4>
                <p className="almanac-label text-xs">Latest certified fully converted + in-conversion UAA share (%).</p>
              </div>
              <div className="h-80 w-full">
                <ReactECharts option={euOrganicChartOption} style={{ height: '100%', width: '100%' }} notMerge={true} />
              </div>
            </div>

            <div className="xl:col-span-6 almanac-sheet p-5">
              <div className="pb-2.5 mb-3 rule-firm">
                <h4 className="text-sm font-semibold">Food Waste Across EU-27 Economies (Eurostat env_wasfw)</h4>
                <p className="almanac-label text-xs">Latest annual household vs. total supply-chain food waste (kg per inhabitant).</p>
              </div>
              <div className="h-80 w-full">
                <ReactECharts option={euWasteChartOption} style={{ height: '100%', width: '100%' }} notMerge={true} />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            <div className="almanac-sheet p-5">
              <div className="pb-2.5 mb-3 rule-firm">
                <h4 className="text-sm font-semibold">Spain MAPA 2025 Organic Area by CCAA ({atlas.mapa_spain_organic_2025.length} regions)</h4>
              </div>
              <div className="overflow-x-auto max-h-64">
                <table className="almanac-table">
                  <thead>
                    <tr>
                      <th>Region</th>
                      <th className="text-right">Certified Organic Area (ha)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {atlas.mapa_spain_organic_2025.map((r) => (
                      <tr key={r.category}>
                        <td className="font-semibold text-[var(--color-ink)]">{r.category.replace('Spain Organic Area — ', '')}</td>
                        <td className="num text-right font-semibold text-[var(--color-accent)]">{r.value.toLocaleString()} ha</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="almanac-sheet p-5">
              <div className="pb-2.5 mb-3 rule-firm">
                <h4 className="text-sm font-semibold">Netherlands CBS Organic Land &amp; Consumption Indices + Germany Self-Sufficiency</h4>
              </div>
              <div className="overflow-x-auto max-h-64">
                <table className="almanac-table">
                  <thead>
                    <tr>
                      <th>Country</th>
                      <th>Indicator</th>
                      <th className="text-right">Year</th>
                      <th className="text-right">Value</th>
                      <th>Unit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...atlas.nl_cbs_indices.slice(-10), ...atlas.bmel_de_self_sufficiency.slice(-8)].map((r, i) => (
                      <tr key={`${r.country_code}-${r.category}-${r.year}-${i}`}>
                        <td className="font-mono-num font-bold">{r.country_code}</td>
                        <td className="text-xs font-semibold text-[var(--color-ink)]">{r.category}</td>
                        <td className="num text-right">{r.year}</td>
                        <td className="num text-right font-semibold">{r.value.toLocaleString()}</td>
                        <td className="text-xs text-[var(--color-muted)]">{r.unit}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: SCRAPLING HARVEST LEDGER */}
      {tab === 'provenance' && (
        <div className="almanac-sheet p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 rule-firm">
            <h4 className="text-sm font-semibold flex items-center gap-2">
              <Database className="w-4 h-4 text-[var(--color-accent)]" />
              D4Vinci Scrapling Official Endpoint &amp; SHA-256 Audit Ledger ({filteredCatalog.length} of {atlas.harvest_catalog.length})
            </h4>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--color-muted)] absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={catalogSearch}
                onChange={(e) => setCatalogSearch(e.target.value)}
                placeholder="Filter portal, license, view..."
                aria-label="Filter scraped endpoints"
                className="almanac-input pl-8 text-xs w-64"
              />
            </div>
          </div>
          <div className="overflow-x-auto max-h-96">
            <table className="almanac-table">
              <thead>
                <tr>
                  <th>Country</th>
                  <th>Official Agency &amp; Dataset</th>
                  <th>DuckDB View</th>
                  <th className="text-right">HTTP</th>
                  <th className="text-right">Rows</th>
                  <th>Open License</th>
                  <th>SHA-256 (12c)</th>
                  <th>Endpoint</th>
                </tr>
              </thead>
              <tbody>
                {filteredCatalog.map((r) => (
                  <tr key={r.source_id}>
                    <td className="font-mono-num font-bold">{r.country_code}</td>
                    <td>
                      <div className="font-semibold text-xs text-[var(--color-ink)]">{r.dataset_title}</div>
                      <div className="text-[11px] text-[var(--color-muted)]">{r.source_org}</div>
                    </td>
                    <td className="font-mono-num text-[11px]">{r.target_parquet}</td>
                    <td className="num text-right text-emerald-700 font-semibold">{r.http_status}</td>
                    <td className="num text-right">{r.row_count.toLocaleString()}</td>
                    <td className="text-xs">{r.license}</td>
                    <td className="font-mono-num text-[11px] text-[var(--color-muted)]">{r.sha256.slice(0, 12)}</td>
                    <td>
                      <a
                        href={r.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--color-accent)] hover:underline"
                      >
                        {r.format.toUpperCase()}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
