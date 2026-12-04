import { useEffect, useMemo, useState } from 'react';
import ReactECharts from './ThemedEChart';
import {
  Activity,
  BarChart3,
  BookOpen,
  Download,
  Scale,
  ShoppingCart,
  TrendingUp,
} from 'lucide-react';
import { fetchConsumerBigDataTrends } from '../services/dataProvider';
import { DataNatureBadge } from './DataNatureBadge';
import { downloadCsvContent, downloadJsonPayload, serializeCsvTable } from '../utils/exportDownload';

interface SupplyDemandRow {
  dimension: string;
  key: string;
  label: string;
  catalog_total: number;
  scan10_total: number;
  scan50_total: number;
  catalog_share_pct: number;
  scan10_share_pct: number;
  scan50_share_pct: number;
  consumer_scan_over_index: number;
}

interface DiscountRow {
  segment_type: string;
  tag: string;
  label: string;
  receipt_prices: number;
  discounted_prices: number;
  discount_rate_pct: number;
}

interface ReceiptCountryRow {
  country_code: string;
  iso2: string;
  country_name: string;
  receipt_prices: number;
  discounted_prices: number;
  discount_rate_pct: number;
  share_of_global_prices_pct: number;
}

interface ReceiptYearRow {
  year: number;
  receipt_prices: number;
  discounted_prices: number;
  discount_rate_pct: number;
}

interface WikiMonthlyRow {
  month: string;
  total_views: number;
  themes: Record<string, number>;
}

interface WikiSeasonRow {
  theme: string;
  total_views: number;
  articles_resolved: number;
  jan_avg_views: number;
  non_jan_avg_views: number;
  jan_surge_ratio: number;
  avg_2019_monthly: number;
  avg_2025_26_monthly: number;
  growth_vs_2019_pct: number | null;
}

interface WikiLangMatrixRow {
  language: string;
  total_views: number;
  themes: Record<string, number>;
}

interface EhisIncomeRow {
  country_code: string;
  country_name: string;
  year: number;
  total_pct?: number;
  qu1_pct?: number;
  qu2_pct?: number;
  qu3_pct?: number;
  qu4_pct?: number;
  qu5_pct?: number;
  q5_minus_q1_gap_pts?: number;
}

interface EhisUrbanRow {
  country_code: string;
  country_name: string;
  year: number;
  total_pct?: number;
  cities_deg1_pct?: number;
  towns_deg2_pct?: number;
  rural_deg3_pct?: number;
  city_minus_rural_gap_pts?: number;
}

interface HicpPoint {
  country_code: string;
  country_name: string;
  coicop_code: string;
  coicop_label: string;
  month: string;
  index_2015_100: number;
}

interface HicpCountrySummary {
  country_code: string;
  country_name: string;
  latest_month: string;
  latest_indices: Record<string, number>;
  veg_minus_sugar_pts: number | null;
  produce_minus_meat_pts: number | null;
}

interface FaostatBaselineRow {
  country_code: string;
  country_name: string;
  animal_protein_1961_g_day: number | null;
  plant_protein_1961_g_day: number | null;
  plant_protein_share_1961_pct: number | null;
  total_meat_1961_kg_yr: number | null;
}

interface FaostatSeriesRow {
  country_code: string;
  country_name: string;
  year: number;
  animal_protein_g_day?: number | null;
  plant_protein_g_day?: number | null;
  total_protein_g_day?: number | null;
  plant_protein_share_pct?: number | null;
  beef_kg_yr?: number | null;
  pork_kg_yr?: number | null;
  poultry_kg_yr?: number | null;
  sheep_goat_kg_yr?: number | null;
  total_meat_kg_yr?: number | null;
}

interface OpenAlexThemeRow {
  theme: string;
  query: string;
  all_time_works_count: number;
  works_2015: number;
  works_2024: number;
  works_2025: number;
  works_2026_ytd: number;
  growth_2015_2025_x: number | null;
  yearly_counts: Record<string, number>;
}

interface BigDataTrendsBundle {
  metadata: {
    title: string;
    generated_at: string;
    license: string;
    counts: {
      off_catalog_products: number;
      open_prices_receipts: number;
      wikimedia_months: number;
      wikimedia_total_pageviews: number;
      eurostat_ehis_income_countries: number;
      eurostat_ehis_urban_countries: number;
      eurostat_hicp_monthly_points: number;
      faostat_country_year_rows: number;
      openalex_themes: number;
    };
  };
  open_retail_telemetry: {
    stats: {
      product_count: number;
      price_count: number;
      price_with_discount_count: number;
      global_discount_rate_pct: number;
      price_location_country_count: number;
      price_currency_count: number;
      high_scan10_products: number;
      high_scan50_products: number;
    };
    supply_vs_demand: {
      nova_group: SupplyDemandRow[];
      nutriscore_grade: SupplyDemandRow[];
      ecoscore_grade: SupplyDemandRow[];
      sustainability_label: SupplyDemandRow[];
    };
    receipt_countries: ReceiptCountryRow[];
    receipt_years: ReceiptYearRow[];
    category_discounts: DiscountRow[];
    label_discounts: DiscountRow[];
  };
  wikimedia_monthly_trends: {
    months: string[];
    themes: string[];
    languages: string[];
    total_pageviews: number;
    articles_resolved_count: number;
    monthly_series: WikiMonthlyRow[];
    by_language_monthly: Record<string, Record<string, Record<string, number>>>;
    seasonality_and_growth: WikiSeasonRow[];
    language_theme_matrix: WikiLangMatrixRow[];
  };
  eurostat_ehis_income_2019: EhisIncomeRow[];
  eurostat_ehis_urban_2019: EhisUrbanRow[];
  eurostat_hicp_monthly: {
    categories: { code: string; label: string }[];
    countries: { code: string; name: string }[];
    months: string[];
    country_summary: HicpCountrySummary[];
    series: HicpPoint[];
  };
  faostat_protein_meat_transition: {
    years_range: [number, number];
    baselines_1961: FaostatBaselineRow[];
    series: FaostatSeriesRow[];
  };
  openalex_research_velocity: {
    years: number[];
    terms_url: string;
    themes: OpenAlexThemeRow[];
    total_all_time_works_indexed: number;
  };
}

const THEME_PALETTE = [
  '#8a1253',
  '#163d4a',
  '#2c6e6a',
  '#9c5716',
  '#4c2e6b',
  '#2b4c7e',
  '#7c3f2e',
  '#4a5568',
];

const HICP_SERIES_COLORS: Record<string, string> = {
  CP0117: '#2c6e6a', // Fresh Vegetables
  CP0116: '#163d4a', // Fruit
  CP0112: '#8a1253', // Meat
  CP0114: '#4c2e6b', // Milk, Cheese & Eggs
  CP0115: '#9c5716', // Oils & Fats
  CP0118: '#7c3f2e', // Sugar & Confectionery
  CP0122: '#4a5568', // Soft Drinks
};

export function ConsumerBigDataTrendsPlate({ selectedCountry }: { selectedCountry: string }) {
  const [data, setData] = useState<BigDataTrendsBundle | null>(null);
  const [tab, setTab] = useState<'retail' | 'wikimedia' | 'ehis_equity' | 'hicp_squeeze' | 'faostat_openalex'>(
    'retail'
  );
  const [retailDim, setRetailDim] = useState<'nova_group' | 'nutriscore_grade' | 'ecoscore_grade' | 'sustainability_label'>(
    'nova_group'
  );
  const [discountView, setDiscountView] = useState<'category' | 'label'>('category');
  const [wikiLang, setWikiLang] = useState<string>('ALL');
  const [wikiScale, setWikiScale] = useState<'views' | 'index2019'>('views');
  const [ehisMode, setEhisMode] = useState<'income' | 'urban'>('income');
  const [hicpOverride, setHicpOverride] = useState<{ base: string; geo: string } | null>(null);
  const [faostatMode, setFaostatMode] = useState<'protein' | 'meat'>('protein');
  const [faostatOverride, setFaostatOverride] = useState<{ base: string; geo: string } | null>(null);

  const hicpGeo =
    hicpOverride && hicpOverride.base === selectedCountry
      ? hicpOverride.geo
      : ['IT', 'FR', 'DE', 'ES', 'NL', 'SE', 'PL'].includes(selectedCountry)
        ? selectedCountry
        : 'EU27_2020';
  const faostatCountry =
    faostatOverride && faostatOverride.base === selectedCountry
      ? faostatOverride.geo
      : ['IT', 'FR', 'DE', 'ES', 'GBR', 'NL', 'SE', 'PL'].includes(selectedCountry)
        ? selectedCountry
        : 'IT';

  useEffect(() => {
    let cancelled = false;
    fetchConsumerBigDataTrends<BigDataTrendsBundle>()
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch(() => {
        // Non-blocking enrichment in Track A test fixtures without full bundle
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Tab 1 Chart A: Retail Catalog Supply % vs High-Scan Demand %
  const retailSupplyDemandOption = useMemo(() => {
    if (!data) return {};
    const rows = (data.open_retail_telemetry.supply_vs_demand[retailDim] || []).filter(
      (r) => r.catalog_total > 0
    );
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
        top: 2,
        left: 'center',
        itemGap: 18,
        textStyle: { color: '#111827', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
      },
      grid: { top: 48, right: 24, bottom: 38, left: 230 },
      xAxis: {
        type: 'value',
        name: 'Share of Products (%)',
        nameLocation: 'middle',
        nameGap: 24,
        nameTextStyle: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace', formatter: '{value}%' },
        splitLine: { lineStyle: { color: '#aeb6c4' } },
      },
      yAxis: {
        type: 'category',
        inverse: true,
        data: rows.map((r) => r.label),
        axisLabel: { color: '#111827', fontSize: 11, fontFamily: 'Newsreader, Georgia, serif' },
      },
      series: [
        {
          name: `Catalog Supply Share (${data.open_retail_telemetry.stats.product_count.toLocaleString()} SKUs)`,
          type: 'bar',
          barMaxWidth: 12,
          itemStyle: { color: '#4a5568' },
          data: rows.map((r) => r.catalog_share_pct),
        },
        {
          name: `High-Scan Demand Share (>=50 scans: ${data.open_retail_telemetry.stats.high_scan50_products.toLocaleString()} SKUs)`,
          type: 'bar',
          barMaxWidth: 12,
          itemStyle: { color: '#8a1253' },
          data: rows.map((r) => r.scan50_share_pct),
        },
      ],
    };
  }, [data, retailDim]);

  // Tab 1 Chart B: Open Prices Promotional Discount Rate Asymmetry
  const retailDiscountOption = useMemo(() => {
    if (!data) return {};
    const rows =
      discountView === 'category'
        ? data.open_retail_telemetry.category_discounts
        : data.open_retail_telemetry.label_discounts.filter((r) => r.receipt_prices > 0);
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: '#eaedf2',
        borderColor: '#2d3643',
        textStyle: { color: '#111827', fontFamily: 'IBM Plex Mono, monospace', fontSize: 11 },
      },
      grid: { top: 24, right: 32, bottom: 38, left: 205 },
      xAxis: {
        type: 'value',
        name: 'Discounted Receipt Observations (%)',
        nameLocation: 'middle',
        nameGap: 24,
        nameTextStyle: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace', formatter: '{value}%' },
        splitLine: { lineStyle: { color: '#aeb6c4' } },
      },
      yAxis: {
        type: 'category',
        inverse: true,
        data: rows.map((r) => r.label),
        axisLabel: { color: '#111827', fontSize: 11, fontFamily: 'Newsreader, Georgia, serif' },
      },
      series: [
        {
          name: 'Promo Discount Rate (%)',
          type: 'bar',
          barMaxWidth: 15,
          data: rows.map((r) => ({
            value: r.discount_rate_pct,
            itemStyle: {
              color:
                r.tag.includes('snack') || r.tag.includes('sweet')
                  ? '#8a1253'
                  : r.tag.includes('vegan') || r.tag.includes('legume') || r.tag.includes('organic')
                    ? '#2c6e6a'
                    : '#163d4a',
            },
          })),
        },
      ],
    };
  }, [data, discountView]);

  // Tab 2: Wikimedia 106-Month Multilingual Attention Stream
  const wikiMonthlyOption = useMemo(() => {
    if (!data) return {};
    const wm = data.wikimedia_monthly_trends;
    const months = wm.months;
    const series = wm.themes.map((theme, idx) => {
      const rawVals = months.map((m) => {
        if (wikiLang === 'ALL') {
          const found = wm.monthly_series.find((r) => r.month === m);
          return found ? (found.themes[theme] ?? 0) : 0;
        }
        return wm.by_language_monthly[wikiLang]?.[m]?.[theme] ?? 0;
      });
      let plotVals: number[] = rawVals;
      if (wikiScale === 'index2019') {
        const vals2019 = months
          .map((m, i) => (m.startsWith('2019-') ? rawVals[i] : 0))
          .filter((v) => v > 0);
        const base = vals2019.length > 0 ? vals2019.reduce((a, b) => a + b, 0) / vals2019.length : 0;
        plotVals = rawVals.map((v) => (base > 0 ? Number(((100 * v) / base).toFixed(1)) : 0));
      }
      return {
        name: theme,
        type: 'line',
        showSymbol: false,
        smooth: 0.15,
        lineStyle: { width: 1.8, color: THEME_PALETTE[idx % THEME_PALETTE.length] },
        itemStyle: { color: THEME_PALETTE[idx % THEME_PALETTE.length] },
        data: plotVals,
      };
    });

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#eaedf2',
        borderColor: '#2d3643',
        textStyle: { color: '#111827', fontFamily: 'IBM Plex Mono, monospace', fontSize: 10 },
      },
      legend: {
        top: 0,
        left: 'center',
        itemGap: 12,
        itemWidth: 12,
        textStyle: { color: '#111827', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
      },
      grid: { top: 64, right: 24, bottom: 54, left: 66 },
      dataZoom: [
        { type: 'inside', start: 0, end: 100 },
        { type: 'slider', height: 16, bottom: 8 },
      ],
      xAxis: {
        type: 'category',
        data: months,
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
      },
      yAxis: {
        type: 'value',
        name: wikiScale === 'views' ? 'Monthly User Pageviews' : 'Index (2019 Avg = 100)',
        nameTextStyle: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        splitLine: { lineStyle: { color: '#aeb6c4' } },
      },
      series,
    };
  }, [data, wikiLang, wikiScale]);

  // Tab 3: Eurostat EHIS Income Quintile (Q5 vs Q1) & Urban-Rural Equity
  const ehisEquityOption = useMemo(() => {
    if (!data) return {};
    if (ehisMode === 'income') {
      const rows = [...data.eurostat_ehis_income_2019].slice(0, 26);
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
          top: 2,
          left: 'center',
          itemGap: 16,
          textStyle: { color: '#111827', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        },
        grid: { top: 44, right: 24, bottom: 38, left: 138 },
        xAxis: {
          type: 'value',
          name: 'Daily >=5 Fruit & Veg Portions (%)',
          nameLocation: 'middle',
          nameGap: 24,
          nameTextStyle: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
          axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace', formatter: '{value}%' },
          splitLine: { lineStyle: { color: '#aeb6c4' } },
        },
        yAxis: {
          type: 'category',
          inverse: true,
          data: rows.map((r) =>
            r.country_code === selectedCountry ? `★ ${r.country_name}` : r.country_name
          ),
          axisLabel: { color: '#111827', fontSize: 10, fontFamily: 'Newsreader, Georgia, serif' },
        },
        series: [
          {
            name: 'Q1 Poorest Quintile (%)',
            type: 'bar',
            barMaxWidth: 8,
            itemStyle: { color: '#8a1253' },
            data: rows.map((r) => r.qu1_pct ?? 0),
          },
          {
            name: 'Q5 Richest Quintile (%)',
            type: 'bar',
            barMaxWidth: 8,
            itemStyle: { color: '#2c6e6a' },
            data: rows.map((r) => r.qu5_pct ?? 0),
          },
        ],
      };
    }

    const rows = [...data.eurostat_ehis_urban_2019].slice(0, 26);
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
        top: 2,
        left: 'center',
        itemGap: 16,
        textStyle: { color: '#111827', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
      },
      grid: { top: 44, right: 24, bottom: 38, left: 138 },
      xAxis: {
        type: 'value',
        name: 'Daily >=5 Fruit & Veg Portions (%)',
        nameLocation: 'middle',
        nameGap: 24,
        nameTextStyle: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace', formatter: '{value}%' },
        splitLine: { lineStyle: { color: '#aeb6c4' } },
      },
      yAxis: {
        type: 'category',
        inverse: true,
        data: rows.map((r) =>
          r.country_code === selectedCountry ? `★ ${r.country_name}` : r.country_name
        ),
        axisLabel: { color: '#111827', fontSize: 10, fontFamily: 'Newsreader, Georgia, serif' },
      },
      series: [
        {
          name: 'Cities (DEG1 %)',
          type: 'bar',
          barMaxWidth: 8,
          itemStyle: { color: '#163d4a' },
          data: rows.map((r) => r.cities_deg1_pct ?? 0),
        },
        {
          name: 'Rural Areas (DEG3 %)',
          type: 'bar',
          barMaxWidth: 8,
          itemStyle: { color: '#9c5716' },
          data: rows.map((r) => r.rural_deg3_pct ?? 0),
        },
      ],
    };
  }, [data, ehisMode, selectedCountry]);

  // Tab 4: Eurostat HICP Monthly Food-Inflation Divergence (2015=100)
  const hicpChartOption = useMemo(() => {
    if (!data) return {};
    const hm = data.eurostat_hicp_monthly;
    const geoPoints = hm.series.filter((p) => p.country_code === hicpGeo);
    const months = hm.months;
    const byCatMonth = new Map<string, number>();
    for (const p of geoPoints) {
      byCatMonth.set(`${p.coicop_code}|${p.month}`, p.index_2015_100);
    }

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#eaedf2',
        borderColor: '#2d3643',
        textStyle: { color: '#111827', fontFamily: 'IBM Plex Mono, monospace', fontSize: 10 },
      },
      legend: {
        top: 0,
        left: 'center',
        itemGap: 12,
        textStyle: { color: '#111827', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
      },
      grid: { top: 60, right: 24, bottom: 52, left: 56 },
      dataZoom: [
        { type: 'inside', start: 0, end: 100 },
        { type: 'slider', height: 16, bottom: 8 },
      ],
      xAxis: {
        type: 'category',
        data: months,
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
      },
      yAxis: {
        type: 'value',
        name: 'HICP Index (2015 = 100)',
        nameTextStyle: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        splitLine: { lineStyle: { color: '#aeb6c4' } },
      },
      series: hm.categories.map((cat) => ({
        name: cat.label,
        type: 'line',
        showSymbol: false,
        lineStyle: {
          width: cat.code === 'CP0117' || cat.code === 'CP0118' ? 2.4 : 1.7,
          color: HICP_SERIES_COLORS[cat.code] || '#163d4a',
        },
        itemStyle: { color: HICP_SERIES_COLORS[cat.code] || '#163d4a' },
        data: months.map((m) => byCatMonth.get(`${cat.code}|${m}`) ?? null),
      })),
    };
  }, [data, hicpGeo]);

  // Tab 5 Chart A: FAOSTAT Protein & Meat Transition
  const faostatChartOption = useMemo(() => {
    if (!data) return {};
    const rows = data.faostat_protein_meat_transition.series
      .filter((r) => r.country_code === faostatCountry)
      .sort((a, b) => a.year - b.year);
    const years = rows.map((r) => String(r.year));

    if (faostatMode === 'protein') {
      return {
        backgroundColor: 'transparent',
        tooltip: {
          trigger: 'axis',
          backgroundColor: '#eaedf2',
          borderColor: '#2d3643',
          textStyle: { color: '#111827', fontFamily: 'IBM Plex Mono, monospace', fontSize: 11 },
        },
        legend: {
          top: 2,
          left: 'center',
          itemGap: 16,
          textStyle: { color: '#111827', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        },
        grid: { top: 46, right: 24, bottom: 34, left: 54 },
        xAxis: {
          type: 'category',
          data: years,
          axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        },
        yAxis: {
          type: 'value',
          name: 'g protein / capita / day',
          nameTextStyle: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
          axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
          splitLine: { lineStyle: { color: '#aeb6c4' } },
        },
        series: [
          {
            name: 'Plant-Based Protein (g/day)',
            type: 'line',
            showSymbol: false,
            lineStyle: { width: 2.5, color: '#2c6e6a' },
            itemStyle: { color: '#2c6e6a' },
            data: rows.map((r) => r.plant_protein_g_day ?? null),
          },
          {
            name: 'Animal-Source Protein (g/day)',
            type: 'line',
            showSymbol: false,
            lineStyle: { width: 2.5, color: '#8a1253' },
            itemStyle: { color: '#8a1253' },
            data: rows.map((r) => r.animal_protein_g_day ?? null),
          },
        ],
      };
    }

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#eaedf2',
        borderColor: '#2d3643',
        textStyle: { color: '#111827', fontFamily: 'IBM Plex Mono, monospace', fontSize: 11 },
      },
      legend: {
        top: 2,
        left: 'center',
        itemGap: 14,
        textStyle: { color: '#111827', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
      },
      grid: { top: 46, right: 24, bottom: 34, left: 54 },
      xAxis: {
        type: 'category',
        data: years,
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
      },
      yAxis: {
        type: 'value',
        name: 'kg meat / capita / yr',
        nameTextStyle: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        splitLine: { lineStyle: { color: '#aeb6c4' } },
      },
      series: [
        {
          name: 'Beef & Buffalo',
          type: 'line',
          showSymbol: false,
          lineStyle: { width: 2.2, color: '#8a1253' },
          itemStyle: { color: '#8a1253' },
          data: rows.map((r) => r.beef_kg_yr ?? null),
        },
        {
          name: 'Pork',
          type: 'line',
          showSymbol: false,
          lineStyle: { width: 2.2, color: '#9c5716' },
          itemStyle: { color: '#9c5716' },
          data: rows.map((r) => r.pork_kg_yr ?? null),
        },
        {
          name: 'Poultry',
          type: 'line',
          showSymbol: false,
          lineStyle: { width: 2.4, color: '#163d4a' },
          itemStyle: { color: '#163d4a' },
          data: rows.map((r) => r.poultry_kg_yr ?? null),
        },
      ],
    };
  }, [data, faostatCountry, faostatMode]);

  // Tab 5 Chart B: OpenAlex Annual Research Velocity (2015-2026)
  const openAlexOption = useMemo(() => {
    if (!data) return {};
    const oa = data.openalex_research_velocity;
    const years = oa.years.map(String);
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#eaedf2',
        borderColor: '#2d3643',
        textStyle: { color: '#111827', fontFamily: 'IBM Plex Mono, monospace', fontSize: 10 },
      },
      legend: {
        top: 0,
        left: 'center',
        itemGap: 10,
        textStyle: { color: '#111827', fontSize: 9.5, fontFamily: 'IBM Plex Mono, monospace' },
      },
      grid: { top: 68, right: 20, bottom: 34, left: 58 },
      xAxis: {
        type: 'category',
        data: years,
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
      },
      yAxis: {
        type: 'value',
        name: 'Annual Scholarly Works',
        nameTextStyle: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        splitLine: { lineStyle: { color: '#aeb6c4' } },
      },
      series: oa.themes.map((t, idx) => ({
        name: t.theme,
        type: 'line',
        showSymbol: true,
        symbolSize: 4,
        lineStyle: { width: 2, color: THEME_PALETTE[idx % THEME_PALETTE.length] },
        itemStyle: { color: THEME_PALETTE[idx % THEME_PALETTE.length] },
        data: years.map((y) => t.yearly_counts[y] ?? 0),
      })),
    };
  }, [data]);

  const handleExportCsv = () => {
    if (!data) return;
    const rows: (string | number | null)[][] = [
      ...data.open_retail_telemetry.supply_vs_demand.nova_group.map((r) => [
        'open_food_facts_supply_vs_scan',
        r.dimension,
        r.label,
        'GLOBAL',
        r.catalog_share_pct,
        r.scan50_share_pct,
        r.consumer_scan_over_index,
      ]),
      ...data.open_retail_telemetry.category_discounts.map((r) => [
        'open_prices_promo_discount',
        'category',
        r.label,
        'GLOBAL',
        r.receipt_prices,
        r.discounted_prices,
        r.discount_rate_pct,
      ]),
      ...data.wikimedia_monthly_trends.seasonality_and_growth.map((r) => [
        'wikimedia_monthly_2018_2026',
        'seasonality_growth',
        r.theme,
        '8_EU_LANGS',
        r.total_views,
        r.jan_surge_ratio,
        r.growth_vs_2019_pct,
      ]),
      ...data.eurostat_ehis_income_2019.map((r) => [
        'eurostat_ehis_fv3i',
        'income_quintile_2019',
        'GE5_portions_Q5_vs_Q1',
        r.country_code,
        r.qu5_pct ?? null,
        r.qu1_pct ?? null,
        r.q5_minus_q1_gap_pts ?? null,
      ]),
      ...data.eurostat_hicp_monthly.country_summary.map((r) => [
        'eurostat_hicp_midx_2015_100',
        r.latest_month,
        'veg_minus_sugar_pts',
        r.country_code,
        r.latest_indices.CP0117 ?? null,
        r.latest_indices.CP0118 ?? null,
        r.veg_minus_sugar_pts,
      ]),
      ...data.openalex_research_velocity.themes.map((r) => [
        'openalex_research_velocity',
        '2015_to_2025_growth_x',
        r.theme,
        'GLOBAL',
        r.all_time_works_count,
        r.works_2025,
        r.growth_2015_2025_x,
      ]),
    ];
    const csv = serializeCsvTable(
      ['stream', 'dimension', 'segment', 'country_or_lang', 'metric_primary', 'metric_secondary', 'metric_ratio_or_gap'],
      rows
    );
    downloadCsvContent(csv, 'dietshift_section3_big_data_trends.csv');
  };

  if (!data) {
    return (
      <div className="almanac-sheet p-5">
        <h3 className="text-base font-semibold">
          Plate III-H. Multi-Source Big-Data Consumer Diet Trends (5.13M+ SKUs, 353k Receipts, 106-Mo Wikimedia, Eurostat, FAOSTAT & OpenAlex)
        </h3>
        <p className="text-xs text-[var(--color-muted)] mt-1">
          Big-data consumer trend bundle (`data/consumer_big_data_trends.json`) is not present in this minimal test snapshot.
        </p>
      </div>
    );
  }

  const nova4Row = data.open_retail_telemetry.supply_vs_demand.nova_group.find((r) => r.key === '4');
  const hicpActiveSummary = data.eurostat_hicp_monthly.country_summary.find((s) => s.country_code === hicpGeo);
  const faostatBaseline = data.faostat_protein_meat_transition.baselines_1961.find(
    (b) => b.country_code === faostatCountry
  );
  const faostatLatest = data.faostat_protein_meat_transition.series
    .filter((r) => r.country_code === faostatCountry)
    .slice(-1)[0];

  return (
    <div className="almanac-sheet p-5 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 rule-firm">
        <div>
          <h3 className="text-lg font-semibold flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-[var(--color-accent)]" />
            Plate III-H. Big-Data Consumer Trend Observatory (Supply, Receipts, Attention, Equity, Inflation & Science)
            <DataNatureBadge nature="Observed" />
          </h3>
          <p className="almanac-label">
            Maps 5 live open-licensed big-data consumer streams: Open Food Facts ({data.metadata.counts.off_catalog_products.toLocaleString()} SKUs),
            Open Prices ({data.metadata.counts.open_prices_receipts.toLocaleString()} receipts), Wikimedia ({data.metadata.counts.wikimedia_months}-month
            multilingual series), Eurostat EHIS + HICP, FAOSTAT protein transition & OpenAlex research velocity.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="almanac-btn text-xs inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            Export Big-Data CSV
          </button>
          <button
            type="button"
            onClick={() => downloadJsonPayload(data, 'dietshift_section3_big_data_trends.json')}
            className="almanac-btn text-xs inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            JSON
          </button>
        </div>
      </div>

      {/* Live Telemetry Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <div className="p-2.5 almanac-well">
          <div className="almanac-label">OFF Barcode Universe</div>
          <div className="font-mono-num text-sm font-bold text-[var(--color-ink)]">
            {data.metadata.counts.off_catalog_products.toLocaleString()} SKUs
          </div>
          <div className="text-[11px] text-[var(--color-muted)]">ODbL 1.0 open product corpus</div>
        </div>
        <div className="p-2.5 almanac-well">
          <div className="almanac-label">NOVA 4 Scan Over-Index</div>
          <div className="font-mono-num text-sm font-bold text-[var(--color-accent)]">
            {nova4Row ? `${nova4Row.scan50_share_pct}% vs ${nova4Row.catalog_share_pct}%` : '—'}
          </div>
          <div className="text-[11px] text-[var(--color-muted)]">
            {nova4Row ? `${nova4Row.consumer_scan_over_index}x in >=50-scan basket` : 'High-scan concentration'}
          </div>
        </div>
        <div className="p-2.5 almanac-well">
          <div className="almanac-label">Open Prices Receipts</div>
          <div className="font-mono-num text-sm font-bold text-[var(--color-ink)]">
            {data.metadata.counts.open_prices_receipts.toLocaleString()}
          </div>
          <div className="text-[11px] text-[var(--color-muted)]">
            {data.open_retail_telemetry.stats.global_discount_rate_pct}% promo-discounted overall
          </div>
        </div>
        <div className="p-2.5 almanac-well">
          <div className="almanac-label">Wikimedia Monthly Views</div>
          <div className="font-mono-num text-sm font-bold text-[var(--color-ink)]">
            {(data.metadata.counts.wikimedia_total_pageviews / 1e6).toFixed(2)}M
          </div>
          <div className="text-[11px] text-[var(--color-muted)]">
            {data.metadata.counts.wikimedia_months} mos x 8 EU languages
          </div>
        </div>
        <div className="p-2.5 almanac-well">
          <div className="almanac-label">Eurostat Equity & HICP</div>
          <div className="font-mono-num text-sm font-bold text-[var(--color-ink)]">
            {data.metadata.counts.eurostat_ehis_income_countries} EU states
          </div>
          <div className="text-[11px] text-[var(--color-muted)]">
            {data.metadata.counts.eurostat_hicp_monthly_points.toLocaleString()} monthly price points
          </div>
        </div>
        <div className="p-2.5 almanac-well">
          <div className="almanac-label">OpenAlex Corpus Indexed</div>
          <div className="font-mono-num text-sm font-bold text-[var(--color-ink)]">
            {(data.openalex_research_velocity.total_all_time_works_indexed / 1e6).toFixed(2)}M hits
          </div>
          <div className="text-[11px] text-[var(--color-muted)]">8 diet-transition research queries</div>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-[var(--color-border)] pb-2.5">
        <button
          type="button"
          onClick={() => setTab('retail')}
          className={`almanac-btn text-xs inline-flex items-center gap-1.5 ${
            tab === 'retail' ? 'bg-[var(--color-ink)] text-[var(--color-paper)]' : ''
          }`}
        >
          <ShoppingCart className="w-3.5 h-3.5" />
          1. Retail Barcodes & Promo Receipts
        </button>
        <button
          type="button"
          onClick={() => setTab('wikimedia')}
          className={`almanac-btn text-xs inline-flex items-center gap-1.5 ${
            tab === 'wikimedia' ? 'bg-[var(--color-ink)] text-[var(--color-paper)]' : ''
          }`}
        >
          <Activity className="w-3.5 h-3.5" />
          2. 106-Month Attention Pulse (8 Langs)
        </button>
        <button
          type="button"
          onClick={() => setTab('ehis_equity')}
          className={`almanac-btn text-xs inline-flex items-center gap-1.5 ${
            tab === 'ehis_equity' ? 'bg-[var(--color-ink)] text-[var(--color-paper)]' : ''
          }`}
        >
          <Scale className="w-3.5 h-3.5" />
          3. Income & Urban-Rural Equity (EHIS)
        </button>
        <button
          type="button"
          onClick={() => setTab('hicp_squeeze')}
          className={`almanac-btn text-xs inline-flex items-center gap-1.5 ${
            tab === 'hicp_squeeze' ? 'bg-[var(--color-ink)] text-[var(--color-paper)]' : ''
          }`}
        >
          <BarChart3 className="w-3.5 h-3.5" />
          4. 10-Yr Food-Inflation Divergence (HICP)
        </button>
        <button
          type="button"
          onClick={() => setTab('faostat_openalex')}
          className={`almanac-btn text-xs inline-flex items-center gap-1.5 ${
            tab === 'faostat_openalex' ? 'bg-[var(--color-ink)] text-[var(--color-paper)]' : ''
          }`}
        >
          <BookOpen className="w-3.5 h-3.5" />
          5. 60-Yr Protein Shift & Science Velocity
        </button>
      </div>

      {/* TAB 1: Retail Barcode Big Data & Promotional Receipt Asymmetry */}
      {tab === 'retail' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            <div className="xl:col-span-7 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-semibold">
                  Catalog Supply vs High-Scan Consumer Demand (&gt;=50 user scans, Open Food Facts)
                </h4>
                <select
                  value={retailDim}
                  onChange={(e) => setRetailDim(e.target.value as typeof retailDim)}
                  className="almanac-select"
                  aria-label="Retail breakdown dimension"
                >
                  <option value="nova_group">NOVA Processing (1-4)</option>
                  <option value="nutriscore_grade">Nutri-Score (A-E)</option>
                  <option value="ecoscore_grade">Eco-Score / Green-Score (A-E)</option>
                  <option value="sustainability_label">Sustainability & Health Labels</option>
                </select>
              </div>
              <ReactECharts option={retailSupplyDemandOption} style={{ height: '320px', width: '100%' }} />
            </div>

            <div className="xl:col-span-5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-semibold">Supermarket Promo Discount Asymmetry (Open Prices)</h4>
                <select
                  value={discountView}
                  onChange={(e) => setDiscountView(e.target.value as 'category' | 'label')}
                  className="almanac-select"
                  aria-label="Promotional discount dimension"
                >
                  <option value="category">By Food Category</option>
                  <option value="label">By Sustainability / Diet Label</option>
                </select>
              </div>
              <ReactECharts option={retailDiscountOption} style={{ height: '320px', width: '100%' }} />
            </div>
          </div>

          <div className="overflow-x-auto max-h-64">
            <table className="almanac-table">
              <thead>
                <tr>
                  <th>European Market</th>
                  <th className="text-right">Observed Receipt Prices</th>
                  <th className="text-right">Discounted Receipts</th>
                  <th className="text-right">Discount Rate (%)</th>
                  <th className="text-right">Share of Global Receipts</th>
                </tr>
              </thead>
              <tbody>
                {data.open_retail_telemetry.receipt_countries.map((rc) => (
                  <tr
                    key={rc.iso2}
                    className={rc.country_code === selectedCountry ? 'bg-[var(--color-accent)]/10 font-semibold' : ''}
                  >
                    <td>
                      {rc.country_name} ({rc.iso2})
                    </td>
                    <td className="num text-right">{rc.receipt_prices.toLocaleString()}</td>
                    <td className="num text-right">{rc.discounted_prices.toLocaleString()}</td>
                    <td className="num text-right font-semibold">{rc.discount_rate_pct.toFixed(2)}%</td>
                    <td className="num text-right">{rc.share_of_global_prices_pct.toFixed(2)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: Wikimedia 106-Month Multilingual Attention Stream */}
      {tab === 'wikimedia' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-[var(--color-muted)]">
              Real monthly Wikipedia user pageviews ({data.wikimedia_monthly_trends.months[0]} to{' '}
              {data.wikimedia_monthly_trends.months.slice(-1)[0]}) across 8 EU languages showing New Year (Jan) intent spikes
              and multi-year shifts from Veganism toward Ultra-Processed Food & Nutri-Score.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={wikiLang}
                onChange={(e) => setWikiLang(e.target.value)}
                className="almanac-select"
                aria-label="Wikimedia language"
              >
                <option value="ALL">All 8 EU Languages</option>
                {data.wikimedia_monthly_trends.languages.map((lg) => (
                  <option key={lg} value={lg}>
                    {lg}.wikipedia.org
                  </option>
                ))}
              </select>
              <select
                value={wikiScale}
                onChange={(e) => setWikiScale(e.target.value as 'views' | 'index2019')}
                className="almanac-select"
                aria-label="Wikimedia chart scale"
              >
                <option value="views">Monthly Pageviews</option>
                <option value="index2019">Indexed (2019 Avg = 100)</option>
              </select>
            </div>
          </div>

          <ReactECharts option={wikiMonthlyOption} style={{ height: '350px', width: '100%' }} />

          <div className="overflow-x-auto">
            <table className="almanac-table">
              <thead>
                <tr>
                  <th>Dietary Transition Theme</th>
                  <th className="text-right">Resolved Articles</th>
                  <th className="text-right">Cumulative Views (2018-26)</th>
                  <th className="text-right">Jan vs Non-Jan Surge</th>
                  <th className="text-right">2019 Monthly Avg</th>
                  <th className="text-right">2025-26 Monthly Avg</th>
                  <th className="text-right">Shift vs 2019</th>
                </tr>
              </thead>
              <tbody>
                {data.wikimedia_monthly_trends.seasonality_and_growth.map((w) => (
                  <tr key={w.theme}>
                    <td className="font-semibold">{w.theme}</td>
                    <td className="num text-right">{w.articles_resolved}</td>
                    <td className="num text-right">{w.total_views.toLocaleString()}</td>
                    <td className="num text-right font-semibold text-[#2c6e6a]">{w.jan_surge_ratio.toFixed(2)}x</td>
                    <td className="num text-right">{w.avg_2019_monthly.toLocaleString()}</td>
                    <td className="num text-right">{w.avg_2025_26_monthly.toLocaleString()}</td>
                    <td
                      className={`num text-right font-semibold ${
                        (w.growth_vs_2019_pct ?? 0) >= 0 ? 'text-[#2c6e6a]' : 'text-[#8a1253]'
                      }`}
                    >
                      {w.growth_vs_2019_pct === null
                        ? '—'
                        : `${w.growth_vs_2019_pct >= 0 ? '+' : ''}${w.growth_vs_2019_pct.toFixed(1)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: Eurostat EHIS Income Quintile & Urban-Rural Equity */}
      {tab === 'ehis_equity' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-[var(--color-muted)]">
              Eurostat EHIS observed share of adults consuming &gt;=5 portions of fruit and vegetables daily by income
              quintile (`hlth_ehis_fv3i`) and degree of urbanisation (`hlth_ehis_fv3u`).
            </p>
            <select
              value={ehisMode}
              onChange={(e) => setEhisMode(e.target.value as 'income' | 'urban')}
              className="almanac-select"
              aria-label="Eurostat EHIS equity breakdown"
            >
              <option value="income">Income Quintile Gap (Q5 Richest vs Q1 Poorest)</option>
              <option value="urban">Degree of Urbanisation (Cities vs Rural)</option>
            </select>
          </div>

          <ReactECharts option={ehisEquityOption} style={{ height: '500px', width: '100%' }} />

          <div className="overflow-x-auto max-h-64">
            <table className="almanac-table">
              <thead>
                {ehisMode === 'income' ? (
                  <tr>
                    <th>Country</th>
                    <th className="text-right">Total (%)</th>
                    <th className="text-right">Q1 Poorest (%)</th>
                    <th className="text-right">Q3 Middle (%)</th>
                    <th className="text-right">Q5 Richest (%)</th>
                    <th className="text-right">Q5 - Q1 Equity Gap</th>
                  </tr>
                ) : (
                  <tr>
                    <th>Country</th>
                    <th className="text-right">Total (%)</th>
                    <th className="text-right">Cities DEG1 (%)</th>
                    <th className="text-right">Towns DEG2 (%)</th>
                    <th className="text-right">Rural DEG3 (%)</th>
                    <th className="text-right">City - Rural Gap</th>
                  </tr>
                )}
              </thead>
              <tbody>
                {ehisMode === 'income'
                  ? data.eurostat_ehis_income_2019.map((r) => (
                      <tr
                        key={r.country_code}
                        className={r.country_code === selectedCountry ? 'bg-[var(--color-accent)]/10 font-semibold' : ''}
                      >
                        <td>
                          {r.country_name} ({r.country_code})
                        </td>
                        <td className="num text-right">{r.total_pct ?? '—'}</td>
                        <td className="num text-right">{r.qu1_pct ?? '—'}</td>
                        <td className="num text-right">{r.qu3_pct ?? '—'}</td>
                        <td className="num text-right font-semibold">{r.qu5_pct ?? '—'}</td>
                        <td className="num text-right font-semibold text-[#8a1253]">
                          {r.q5_minus_q1_gap_pts !== undefined
                            ? `${r.q5_minus_q1_gap_pts >= 0 ? '+' : ''}${r.q5_minus_q1_gap_pts.toFixed(1)} pp`
                            : '—'}
                        </td>
                      </tr>
                    ))
                  : data.eurostat_ehis_urban_2019.map((r) => (
                      <tr
                        key={r.country_code}
                        className={r.country_code === selectedCountry ? 'bg-[var(--color-accent)]/10 font-semibold' : ''}
                      >
                        <td>
                          {r.country_name} ({r.country_code})
                        </td>
                        <td className="num text-right">{r.total_pct ?? '—'}</td>
                        <td className="num text-right font-semibold">{r.cities_deg1_pct ?? '—'}</td>
                        <td className="num text-right">{r.towns_deg2_pct ?? '—'}</td>
                        <td className="num text-right">{r.rural_deg3_pct ?? '—'}</td>
                        <td className="num text-right font-semibold text-[#163d4a]">
                          {r.city_minus_rural_gap_pts !== undefined
                            ? `${r.city_minus_rural_gap_pts >= 0 ? '+' : ''}${r.city_minus_rural_gap_pts.toFixed(1)} pp`
                            : '—'}
                        </td>
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: Eurostat 10-Year Monthly Food-Inflation Divergence */}
      {tab === 'hicp_squeeze' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs text-[var(--color-muted)]">
                Tracks monthly Harmonised Index of Consumer Prices (`prc_hicp_midx`, 2015=100) for Fresh Vegetables & Fruit
                against Meat, Dairy, Oils, Sugar/Confectionery & Soft Drinks.
              </p>
              {hicpActiveSummary && (
                <p className="text-xs font-mono-num mt-1 text-[var(--color-ink)]">
                  Latest ({hicpActiveSummary.latest_month}): Fresh Vegetables minus Confectionery wedge ={' '}
                  <strong>
                    {hicpActiveSummary.veg_minus_sugar_pts !== null
                      ? `${hicpActiveSummary.veg_minus_sugar_pts >= 0 ? '+' : ''}${hicpActiveSummary.veg_minus_sugar_pts.toFixed(2)} pts`
                      : '—'}
                  </strong>
                  {' | '}Produce mean minus Meat ={' '}
                  <strong>
                    {hicpActiveSummary.produce_minus_meat_pts !== null
                      ? `${hicpActiveSummary.produce_minus_meat_pts >= 0 ? '+' : ''}${hicpActiveSummary.produce_minus_meat_pts.toFixed(2)} pts`
                      : '—'}
                  </strong>
                </p>
              )}
            </div>

            <select
              value={hicpGeo}
              onChange={(e) => setHicpOverride({ base: selectedCountry, geo: e.target.value })}
              className="almanac-select"
              aria-label="HICP country"
            >
              {data.eurostat_hicp_monthly.countries.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>
          </div>

          <ReactECharts option={hicpChartOption} style={{ height: '350px', width: '100%' }} />

          <div className="overflow-x-auto">
            <table className="almanac-table">
              <thead>
                <tr>
                  <th>Market</th>
                  <th className="text-right">Latest Month</th>
                  <th className="text-right">Fresh Veg (CP0117)</th>
                  <th className="text-right">Fruit (CP0116)</th>
                  <th className="text-right">Meat (CP0112)</th>
                  <th className="text-right">Dairy (CP0114)</th>
                  <th className="text-right">Confectionery (CP0118)</th>
                  <th className="text-right">Veg - Confectionery Wedge</th>
                </tr>
              </thead>
              <tbody>
                {data.eurostat_hicp_monthly.country_summary.map((s) => (
                  <tr
                    key={s.country_code}
                    className={s.country_code === hicpGeo ? 'bg-[var(--color-accent)]/10 font-semibold' : ''}
                  >
                    <td>
                      {s.country_name} ({s.country_code})
                    </td>
                    <td className="num text-right">{s.latest_month}</td>
                    <td className="num text-right">{s.latest_indices.CP0117?.toFixed(1) ?? '—'}</td>
                    <td className="num text-right">{s.latest_indices.CP0116?.toFixed(1) ?? '—'}</td>
                    <td className="num text-right">{s.latest_indices.CP0112?.toFixed(1) ?? '—'}</td>
                    <td className="num text-right">{s.latest_indices.CP0114?.toFixed(1) ?? '—'}</td>
                    <td className="num text-right">{s.latest_indices.CP0118?.toFixed(1) ?? '—'}</td>
                    <td
                      className={`num text-right font-semibold ${
                        (s.veg_minus_sugar_pts ?? 0) > 0 ? 'text-[#8a1253]' : 'text-[#2c6e6a]'
                      }`}
                    >
                      {s.veg_minus_sugar_pts !== null
                        ? `${s.veg_minus_sugar_pts >= 0 ? '+' : ''}${s.veg_minus_sugar_pts.toFixed(2)} pts`
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: FAOSTAT 60-Year Protein Transition & OpenAlex Research Velocity */}
      {tab === 'faostat_openalex' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            <div className="xl:col-span-6 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold">FAOSTAT Structural Protein & Meat Shift (1990-latest)</h4>
                  {faostatBaseline && faostatLatest && (
                    <p className="text-[11px] font-mono-num text-[var(--color-muted)]">
                      1961 baseline: {faostatBaseline.plant_protein_share_1961_pct}% plant protein,{' '}
                      {faostatBaseline.total_meat_1961_kg_yr} kg meat/yr → {faostatLatest.year}:{' '}
                      {faostatLatest.plant_protein_share_pct}% plant protein, {faostatLatest.total_meat_kg_yr} kg meat/yr
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <select
                    value={faostatCountry}
                    onChange={(e) => setFaostatOverride({ base: selectedCountry, geo: e.target.value })}
                    className="almanac-select"
                    aria-label="FAOSTAT country"
                  >
                    {data.faostat_protein_meat_transition.baselines_1961.map((b) => (
                      <option key={b.country_code} value={b.country_code}>
                        {b.country_name} ({b.country_code})
                      </option>
                    ))}
                  </select>
                  <select
                    value={faostatMode}
                    onChange={(e) => setFaostatMode(e.target.value as 'protein' | 'meat')}
                    className="almanac-select"
                    aria-label="FAOSTAT indicator mode"
                  >
                    <option value="protein">Plant vs Animal Protein (g/day)</option>
                    <option value="meat">Meat Type Shift (Beef / Pork / Poultry)</option>
                  </select>
                </div>
              </div>
              <ReactECharts option={faostatChartOption} style={{ height: '320px', width: '100%' }} />
            </div>

            <div className="xl:col-span-6 space-y-2">
              <div>
                <h4 className="text-sm font-semibold">
                  OpenAlex 250M+ Works Annual Consumer-Diet Research Velocity (2015-2026)
                </h4>
                <p className="text-[11px] text-[var(--color-muted)]">
                  Terms & licensing notice:{' '}
                  <a
                    href={data.openalex_research_velocity.terms_url}
                    target="_blank"
                    rel="noreferrer"
                    className="underline hover:text-[var(--color-accent)]"
                  >
                    help.openalex.org
                  </a>
                </p>
              </div>
              <ReactECharts option={openAlexOption} style={{ height: '320px', width: '100%' }} />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="almanac-table">
              <thead>
                <tr>
                  <th>OpenAlex Consumer-Diet Research Theme</th>
                  <th className="text-right">All-Time Indexed Works</th>
                  <th className="text-right">2015 Works</th>
                  <th className="text-right">2024 Works</th>
                  <th className="text-right">2025 Works</th>
                  <th className="text-right">2015 → 2025 Growth</th>
                </tr>
              </thead>
              <tbody>
                {data.openalex_research_velocity.themes.map((t) => (
                  <tr key={t.theme}>
                    <td className="font-semibold">{t.theme}</td>
                    <td className="num text-right">{t.all_time_works_count.toLocaleString()}</td>
                    <td className="num text-right">{t.works_2015.toLocaleString()}</td>
                    <td className="num text-right">{t.works_2024.toLocaleString()}</td>
                    <td className="num text-right font-semibold">{t.works_2025.toLocaleString()}</td>
                    <td className="num text-right font-semibold text-[#2c6e6a]">
                      {t.growth_2015_2025_x !== null ? `${t.growth_2015_2025_x.toFixed(2)}x` : '—'}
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
