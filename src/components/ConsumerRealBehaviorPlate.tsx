import { useEffect, useMemo, useState } from 'react';
import ReactECharts from './ThemedEChart';
import {
  Download,
  GraduationCap,
  HeartPulse,
  ShoppingBag,
  Trash2,
  Users2,
} from 'lucide-react';
import { fetchConsumerBehaviorDeepAtlas } from '../services/dataProvider';
import { DataNatureBadge } from './DataNatureBadge';
import { downloadCsvContent, downloadJsonPayload, serializeCsvTable } from '../utils/exportDownload';

interface MapaChannelLifecycleRow {
  record_type: 'channel' | 'lifecycle_segment';
  dimension: string;
  segment_code: string;
  segment_label: string;
  food_category: string;
  value_eur_million: number | null;
  value_share_pct: number | null;
  volume_tonnes: number | null;
  volume_share_pct: number | null;
  penetration_pct: number | null;
  kg_per_capita_yr: number | null;
  source_year: number;
}

interface EhisEducationRow {
  country_code: string;
  year: number;
  ge5_total_pct: number | null;
  ge5_ed0_2_pct: number | null;
  ge5_ed3_4_pct: number | null;
  ge5_ed5_8_pct: number | null;
  zero_portions_total_pct: number | null;
  zero_ed0_2_pct: number | null;
  zero_ed5_8_pct: number | null;
  education_equity_gap_pts: number | null;
}

interface FoodWasteRow {
  country_code: string;
  year: number;
  households_kg_capita?: number;
  total_kg_capita?: number;
  restaurants_kg_capita?: number;
  retail_kg_capita?: number;
  household_share_pct: number | null;
}

interface IstatTrendRow {
  dataset_code: string;
  domain: string;
  ref_area: string;
  indicator_label: string;
  demographic_or_sector: string;
  year: number;
  value: number;
  unit: string;
}

interface UkDecileRow {
  decile: number;
  period: string;
  meat_kg_yr?: number;
  veg_kg_yr?: number;
  fruit_kg_yr?: number;
  milk_l_yr?: number;
  cheese_kg_yr?: number;
  fish_kg_yr?: number;
}

interface DeepAtlasBundle {
  metadata: {
    title: string;
    license: string;
    counts: Record<string, number>;
  };
  mapa_channels_2025: MapaChannelLifecycleRow[];
  mapa_lifecycle_2025: MapaChannelLifecycleRow[];
  eurostat_ehis_education_2019: EhisEducationRow[];
  eurostat_food_waste_latest: FoodWasteRow[];
  istat_national_habit_trends: IstatTrendRow[];
  uk_defra_income_deciles: UkDecileRow[];
}

const FOOD_CATEGORIES = [
  'Total Household Food & Drink',
  'Organic Food Total (Eco)',
  'Gluten-Free Food Total',
  'Fresh Vegetables',
  'Fresh Fruit',
  'Pulses & Legumes',
  'Olive Oil',
  'Meat & Charcuterie',
  'Fish & Seafood',
];

export function ConsumerRealBehaviorPlate({ selectedCountry }: { selectedCountry: string }) {
  const [data, setData] = useState<DeepAtlasBundle | null>(null);
  const [tab, setTab] = useState<'channels' | 'lifecycle' | 'education' | 'habits_waste'>('channels');
  const [channelCat, setChannelCat] = useState<string>('Organic Food Total (Eco)');
  const [lifecycleDim, setLifecycleDim] = useState<'household_lifecycle' | 'buyer_age' | 'socioeconomic_class' | 'urbanicity'>(
    'household_lifecycle'
  );
  const [lifecycleCat, setLifecycleCat] = useState<string>('Organic Food Total (Eco)');

  useEffect(() => {
    let cancelled = false;
    fetchConsumerBehaviorDeepAtlas<DeepAtlasBundle>()
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch(() => {
        // Non-blocking enrichment: stay quiet when optional deep bundle is absent in minimal test fixtures
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 1. Shopping Channels Chart (Value Share vs Penetration %)
  const channelsChartOption = useMemo(() => {
    if (!data) return {};
    const rows = data.mapa_channels_2025
      .filter((r) => r.food_category === channelCat && (r.value_share_pct ?? 0) > 0)
      .sort((a, b) => (b.value_share_pct ?? 0) - (a.value_share_pct ?? 0))
      .slice(0, 12);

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
        itemGap: 16,
        itemWidth: 12,
        itemHeight: 10,
        textStyle: { color: '#111827', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
      },
      grid: { top: 44, right: 24, bottom: 38, left: 190 },
      xAxis: {
        type: 'value',
        name: 'Share / Household Penetration (%)',
        nameLocation: 'middle',
        nameGap: 24,
        nameTextStyle: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace', formatter: '{value}%' },
        splitLine: { lineStyle: { color: '#aeb6c4' } },
      },
      yAxis: {
        type: 'category',
        inverse: true,
        data: rows.map((r) => r.segment_label),
        axisLabel: { color: '#111827', fontSize: 11, fontFamily: 'Newsreader, Georgia, serif' },
      },
      series: [
        {
          name: 'Value Share (%)',
          type: 'bar',
          barMaxWidth: 12,
          itemStyle: { color: '#8a1253' },
          data: rows.map((r) => r.value_share_pct ?? 0),
        },
        {
          name: 'Household Penetration (%)',
          type: 'bar',
          barMaxWidth: 12,
          itemStyle: { color: '#163d4a' },
          data: rows.map((r) => r.penetration_pct ?? 0),
        },
      ],
    };
  }, [data, channelCat]);

  const channelTableRows = useMemo(() => {
    if (!data) return [];
    return data.mapa_channels_2025
      .filter((r) => r.food_category === channelCat)
      .sort((a, b) => (b.value_share_pct ?? 0) - (a.value_share_pct ?? 0));
  }, [data, channelCat]);

  // 2. Lifecycle / Age / Class / Urbanicity Chart + UK DEFRA Deciles
  const lifecycleRows = useMemo(() => {
    if (!data) return [];
    return data.mapa_lifecycle_2025.filter(
      (r) => r.dimension === lifecycleDim && r.food_category === lifecycleCat
    );
  }, [data, lifecycleDim, lifecycleCat]);

  const lifecycleChartOption = useMemo(() => {
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#eaedf2',
        borderColor: '#2d3643',
        textStyle: { color: '#111827', fontFamily: 'IBM Plex Mono, monospace', fontSize: 11 },
      },
      grid: { top: 24, right: 24, bottom: 38, left: 215 },
      xAxis: {
        type: 'value',
        name: 'kg / capita / year (MAPA 2025)',
        nameLocation: 'middle',
        nameGap: 24,
        nameTextStyle: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        splitLine: { lineStyle: { color: '#aeb6c4' } },
      },
      yAxis: {
        type: 'category',
        inverse: true,
        data: lifecycleRows.map((r) => r.segment_label),
        axisLabel: { color: '#111827', fontSize: 10, fontFamily: 'Newsreader, Georgia, serif' },
      },
      series: [
        {
          name: lifecycleCat,
          type: 'bar',
          barMaxWidth: 16,
          itemStyle: { color: '#0d9488' },
          data: lifecycleRows.map((r) => r.kg_per_capita_yr),
        },
      ],
    };
  }, [lifecycleRows, lifecycleCat]);

  const ukDecilesChartOption = useMemo(() => {
    if (!data) return {};
    const sorted = [...data.uk_defra_income_deciles].sort((a, b) => a.decile - b.decile);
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
        itemGap: 12,
        textStyle: { color: '#111827', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
      },
      grid: { top: 44, right: 20, bottom: 36, left: 52 },
      xAxis: {
        type: 'category',
        data: sorted.map((d) => `D${d.decile}`),
        axisLabel: { color: '#111827', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
      },
      yAxis: {
        type: 'value',
        name: 'kg / capita / yr (DEFRA 2024–25)',
        nameLocation: 'middle',
        nameGap: 36,
        nameTextStyle: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        splitLine: { lineStyle: { color: '#aeb6c4' } },
      },
      series: [
        {
          name: 'Vegetables',
          type: 'line',
          symbolSize: 6,
          itemStyle: { color: '#0d9488' },
          lineStyle: { width: 2.2, color: '#0d9488' },
          data: sorted.map((d) => d.veg_kg_yr ?? null),
        },
        {
          name: 'Fruit',
          type: 'line',
          symbolSize: 6,
          itemStyle: { color: '#163d4a' },
          lineStyle: { width: 2.2, color: '#163d4a' },
          data: sorted.map((d) => d.fruit_kg_yr ?? null),
        },
        {
          name: 'Meat',
          type: 'line',
          symbolSize: 6,
          itemStyle: { color: '#8a1253' },
          lineStyle: { width: 2, type: 'dashed', color: '#8a1253' },
          data: sorted.map((d) => d.meat_kg_yr ?? null),
        },
      ],
    };
  }, [data]);

  // 3. Eurostat EHIS Education Gradient Chart (5+ daily portions ED0-2 vs ED5-8)
  const ehisSorted = useMemo(() => {
    if (!data) return [];
    return [...data.eurostat_ehis_education_2019].sort(
      (a, b) => (b.ge5_ed5_8_pct ?? 0) - (a.ge5_ed5_8_pct ?? 0)
    );
  }, [data]);

  const ehisChartOption = useMemo(() => {
    const top18 = ehisSorted.slice(0, 18);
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
      grid: { top: 48, right: 20, bottom: 38, left: 56 },
      xAxis: {
        type: 'category',
        data: top18.map((r) => r.country_code),
        axisLabel: { color: '#111827', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace', interval: 0 },
      },
      yAxis: {
        type: 'value',
        name: '5+ daily fruit & veg portions (%)',
        nameLocation: 'middle',
        nameGap: 38,
        nameTextStyle: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace', formatter: '{value}%' },
        splitLine: { lineStyle: { color: '#aeb6c4' } },
      },
      series: [
        {
          name: 'Tertiary Education (ISCED 5–8)',
          type: 'bar',
          barMaxWidth: 12,
          itemStyle: { color: '#163d4a' },
          data: top18.map((r) => r.ge5_ed5_8_pct),
        },
        {
          name: 'Upper Secondary (ISCED 3–4)',
          type: 'bar',
          barMaxWidth: 12,
          itemStyle: { color: '#6b7280' },
          data: top18.map((r) => r.ge5_ed3_4_pct),
        },
        {
          name: 'Lower Secondary (ISCED 0–2)',
          type: 'bar',
          barMaxWidth: 12,
          itemStyle: { color: '#8a1253' },
          data: top18.map((r) => r.ge5_ed0_2_pct),
        },
      ],
    };
  }, [ehisSorted]);

  // 4. ISTAT Italy 2018-2025 Longitudinal Habits & Eurostat Household Food Waste
  const istatHabitChartOption = useMemo(() => {
    if (!data) return {};
    const years = ['2018', '2019', '2020', '2021', '2022', '2023', '2024', '2025'];
    const lookup = new Map<string, number>();
    for (const r of data.istat_national_habit_trends) {
      lookup.set(`${r.indicator_label}::${r.demographic_or_sector}::${r.year}`, r.value);
    }

    const lines = [
      {
        name: 'Daily veg (Age >= 3)',
        key: 'Vegetables consumed daily (%)::Age: Y_GE3',
        color: '#0d9488',
      },
      {
        name: 'Daily fruit (Age >= 3)',
        key: 'Fruit consumed daily (%)::Age: Y_GE3',
        color: '#163d4a',
      },
      {
        name: 'Fish >= few times/wk',
        key: 'Fish consumed at least a few times/week (%)::Population age >= 3 (Total)',
        color: '#4f46e5',
      },
      {
        name: 'Adult obesity BMI >= 30',
        key: 'Adult Obesity BMI >= 30 (%)::Total Adults >= 18',
        color: '#8a1253',
      },
    ];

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
        itemGap: 12,
        textStyle: { color: '#111827', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
      },
      grid: { top: 48, right: 20, bottom: 36, left: 52 },
      xAxis: {
        type: 'category',
        data: years,
        axisLabel: { color: '#111827', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
      },
      yAxis: {
        type: 'value',
        name: '% of Italian population (ISTAT AVQ)',
        nameLocation: 'middle',
        nameGap: 36,
        nameTextStyle: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace', formatter: '{value}%' },
        splitLine: { lineStyle: { color: '#aeb6c4' } },
      },
      series: lines.map((l) => ({
        name: l.name,
        type: 'line',
        symbolSize: 6,
        itemStyle: { color: l.color },
        lineStyle: { width: 2.2, color: l.color },
        data: years.map((y) => lookup.get(`${l.key}::${y}`) ?? null),
      })),
    };
  }, [data]);

  const wasteChartOption = useMemo(() => {
    if (!data) return {};
    const top16 = data.eurostat_food_waste_latest.filter((r) => r.households_kg_capita !== undefined).slice(0, 16);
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
      grid: { top: 44, right: 20, bottom: 38, left: 56 },
      xAxis: {
        type: 'category',
        data: top16.map((r) => r.country_code),
        axisLabel: { color: '#111827', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace', interval: 0 },
      },
      yAxis: {
        type: 'value',
        name: 'kg food waste / inhabitant / yr',
        nameLocation: 'middle',
        nameGap: 38,
        nameTextStyle: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
        splitLine: { lineStyle: { color: '#aeb6c4' } },
      },
      series: [
        {
          name: 'Households',
          type: 'bar',
          barMaxWidth: 14,
          itemStyle: { color: '#8a1253' },
          data: top16.map((r) => r.households_kg_capita ?? 0),
        },
        {
          name: 'Restaurants & Catering',
          type: 'bar',
          barMaxWidth: 14,
          itemStyle: { color: '#0d9488' },
          data: top16.map((r) => r.restaurants_kg_capita ?? 0),
        },
      ],
    };
  }, [data]);

  const handleExportCsv = () => {
    if (!data) return;
    if (tab === 'education') {
      const csv = serializeCsvTable(
        ['Country', 'Year', 'GE5_Total_Pct', 'GE5_ISCED_0_2', 'GE5_ISCED_3_4', 'GE5_ISCED_5_8', 'Zero_Portions_Pct', 'Equity_Gap_Pts'],
        ehisSorted.map((r) => [
          r.country_code,
          r.year,
          r.ge5_total_pct,
          r.ge5_ed0_2_pct,
          r.ge5_ed3_4_pct,
          r.ge5_ed5_8_pct,
          r.zero_portions_total_pct,
          r.education_equity_gap_pts,
        ]),
        ['# Eurostat EHIS hlth_ehis_fv3e — Daily Fruit & Vegetable Intake by Education Level']
      );
      downloadCsvContent(csv, 'dietshift_eurostat_ehis_education_diet.csv');
      return;
    }
    const pool = [...data.mapa_channels_2025, ...data.mapa_lifecycle_2025];
    const csv = serializeCsvTable(
      ['Record_Type', 'Dimension', 'Segment', 'Food_Category', 'Value_EUR_M', 'Value_Share_Pct', 'Penetration_Pct', 'Kg_Per_Capita_Yr', 'Year'],
      pool.map((r) => [
        r.record_type,
        r.dimension,
        r.segment_label,
        r.food_category,
        r.value_eur_million,
        r.value_share_pct,
        r.penetration_pct,
        r.kg_per_capita_yr,
        r.source_year,
      ]),
      [`# MAPA Spain 2025 Channels & Consumer Lifecycles (Context: ${selectedCountry})`]
    );
    downloadCsvContent(csv, 'dietshift_consumer_channels_lifecycle.csv');
  };

  if (!data) {
    return null;
  }

  return (
    <div className="almanac-sheet p-5 space-y-4" data-testid="plate-3g-consumer-deep">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 rule-firm">
        <div>
          <h3 className="text-base font-semibold flex flex-wrap items-center gap-2">
            <ShoppingBag className="w-4 h-4 text-[var(--color-accent)]" />
            Plate III-G. Observed Retail Channels, Consumer Lifecycles, Education Gradient &amp; Household Waste
            <DataNatureBadge nature="Observed" label="MAPA · Eurostat · ISTAT · DEFRA" />
          </h3>
          <p className="almanac-label text-xs mt-0.5">
            Track A open-government consumer behavior evidence: where Europeans shop (Supermarkets vs. Herboristerías &amp; Direct Farm),
            how consumption shifts across lifecycle/age/income cohorts, education inequality in fruit &amp; vegetable intake, and household waste.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={handleExportCsv} className="almanac-btn text-[11px] flex items-center gap-1">
            <Download className="w-3 h-3" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => downloadJsonPayload(data, 'dietshift_consumer_behavior_deep_atlas.json')}
            className="almanac-btn text-[11px] flex items-center gap-1"
          >
            <Download className="w-3 h-3" />
            JSON
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1.5">
        {[
          { id: 'channels', label: '1. Retail Shopping Channels (MAPA)', icon: ShoppingBag },
          { id: 'lifecycle', label: '2. Lifecycle, Age & Income (MAPA + DEFRA)', icon: Users2 },
          { id: 'education', label: '3. Education-to-Diet Gap (EHIS 25 EU)', icon: GraduationCap },
          { id: 'habits_waste', label: '4. Longitudinal Habits (ISTAT) & Food Waste', icon: Trash2 },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`almanac-btn text-xs flex items-center gap-1.5 ${tab === t.id ? 'almanac-btn--primary' : ''}`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: CHANNELS */}
      {tab === 'channels' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div className="xl:col-span-7 almanac-well p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 rule-firm">
              <h4 className="text-xs font-semibold">Where Households Buy: Value Share vs. Penetration (%) — MAPA 2025</h4>
              <select
                aria-label="Channel food category"
                value={channelCat}
                onChange={(e) => setChannelCat(e.target.value)}
                className="almanac-select text-xs"
              >
                {FOOD_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="h-80 w-full">
              <ReactECharts option={channelsChartOption} style={{ height: '100%', width: '100%' }} notMerge={true} />
            </div>
          </div>

          <div className="xl:col-span-5 almanac-well p-4">
            <div className="pb-2 mb-2 rule-firm">
              <h4 className="text-xs font-semibold">{channelCat} — Channel Breakdown</h4>
            </div>
            <div className="overflow-x-auto max-h-80">
              <table className="almanac-table">
                <thead>
                  <tr>
                    <th>Retail Channel</th>
                    <th className="text-right">Spend (€M)</th>
                    <th className="text-right">Value Share</th>
                    <th className="text-right">Penetration</th>
                  </tr>
                </thead>
                <tbody>
                  {channelTableRows.map((r) => (
                    <tr key={r.segment_code}>
                      <td className="font-semibold text-xs text-[var(--color-ink)]">{r.segment_label}</td>
                      <td className="num text-right">{r.value_eur_million !== null ? `€${r.value_eur_million.toLocaleString()}M` : '—'}</td>
                      <td className="num text-right font-semibold text-[var(--color-accent)]">
                        {r.value_share_pct !== null ? `${r.value_share_pct}%` : '—'}
                      </td>
                      <td className="num text-right">{r.penetration_pct !== null ? `${r.penetration_pct}%` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: LIFECYCLE, AGE, CLASS & UK DECILES */}
      {tab === 'lifecycle' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div className="xl:col-span-7 almanac-well p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 rule-firm">
              <h4 className="text-xs font-semibold">MAPA 2025 Consumption Across Demographic Cohorts (kg/capita/yr)</h4>
              <div className="flex flex-wrap gap-1.5">
                <select
                  aria-label="Lifecycle dimension"
                  value={lifecycleDim}
                  onChange={(e) => setLifecycleDim(e.target.value as typeof lifecycleDim)}
                  className="almanac-select text-xs"
                >
                  <option value="household_lifecycle">Household Lifecycle (9)</option>
                  <option value="buyer_age">Buyer Age Cohort (4)</option>
                  <option value="socioeconomic_class">Socioeconomic Class (5)</option>
                  <option value="urbanicity">City Size / Urbanicity (5)</option>
                </select>
                <select
                  aria-label="Lifecycle food category"
                  value={lifecycleCat}
                  onChange={(e) => setLifecycleCat(e.target.value)}
                  className="almanac-select text-xs"
                >
                  {FOOD_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="h-80 w-full">
              <ReactECharts option={lifecycleChartOption} style={{ height: '100%', width: '100%' }} notMerge={true} />
            </div>
          </div>

          <div className="xl:col-span-5 almanac-well p-4">
            <div className="pb-2 mb-2 rule-firm">
              <h4 className="text-xs font-semibold">UK DEFRA Income Deciles D1–D10 (2024–25)</h4>
              <p className="almanac-label text-[11px]">
                Higher-income UK households buy more fresh veg (+{((data.uk_defra_income_deciles[9]?.veg_kg_yr ?? 0) - (data.uk_defra_income_deciles[0]?.veg_kg_yr ?? 0)).toFixed(1)} kg/yr) while meat purchases remain flat.
              </p>
            </div>
            <div className="h-72 w-full">
              <ReactECharts option={ukDecilesChartOption} style={{ height: '100%', width: '100%' }} notMerge={true} />
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: EDUCATION GRADIENT */}
      {tab === 'education' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div className="xl:col-span-7 almanac-well p-4">
            <div className="pb-2 mb-2 rule-firm">
              <h4 className="text-xs font-semibold">WHO 5+ Daily Fruit &amp; Vegetable Adherence by Education Level (Eurostat EHIS)</h4>
            </div>
            <div className="h-80 w-full">
              <ReactECharts option={ehisChartOption} style={{ height: '100%', width: '100%' }} notMerge={true} />
            </div>
          </div>

          <div className="xl:col-span-5 almanac-well p-4">
            <div className="pb-2 mb-2 rule-firm">
              <h4 className="text-xs font-semibold">Education Equity Gap ({ehisSorted.length} Jurisdictions)</h4>
            </div>
            <div className="overflow-x-auto max-h-80">
              <table className="almanac-table">
                <thead>
                  <tr>
                    <th>Country</th>
                    <th className="text-right">ISCED 0–2 (Low)</th>
                    <th className="text-right">ISCED 5–8 (Tertiary)</th>
                    <th className="text-right">Equity Gap</th>
                    <th className="text-right">0 Portions/Day</th>
                  </tr>
                </thead>
                <tbody>
                  {ehisSorted.map((r) => (
                    <tr key={r.country_code}>
                      <td className="font-mono-num font-bold">{r.country_code}</td>
                      <td className="num text-right">{r.ge5_ed0_2_pct !== null ? `${r.ge5_ed0_2_pct}%` : '—'}</td>
                      <td className="num text-right font-semibold">{r.ge5_ed5_8_pct !== null ? `${r.ge5_ed5_8_pct}%` : '—'}</td>
                      <td className="num text-right font-semibold text-[var(--color-accent)]">
                        {r.education_equity_gap_pts !== null ? `${r.education_equity_gap_pts > 0 ? '+' : ''}${r.education_equity_gap_pts} pts` : '—'}
                      </td>
                      <td className="num text-right">{r.zero_portions_total_pct !== null ? `${r.zero_portions_total_pct}%` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: ISTAT LONGITUDINAL & FOOD WASTE */}
      {tab === 'habits_waste' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div className="xl:col-span-6 almanac-well p-4">
            <div className="pb-2 mb-2 rule-firm">
              <h4 className="text-xs font-semibold flex items-center gap-1.5">
                <HeartPulse className="w-3.5 h-3.5 text-[var(--color-accent)]" />
                ISTAT Italy Longitudinal Diet &amp; Obesity Trends (2018–2025)
              </h4>
            </div>
            <div className="h-80 w-full">
              <ReactECharts option={istatHabitChartOption} style={{ height: '100%', width: '100%' }} notMerge={true} />
            </div>
          </div>

          <div className="xl:col-span-6 almanac-well p-4">
            <div className="pb-2 mb-2 rule-firm">
              <h4 className="text-xs font-semibold flex items-center gap-1.5">
                <Trash2 className="w-3.5 h-3.5 text-[var(--color-accent)]" />
                Household vs. Catering Food Waste (Eurostat env_wasfw, kg/capita/yr)
              </h4>
            </div>
            <div className="h-80 w-full">
              <ReactECharts option={wasteChartOption} style={{ height: '100%', width: '100%' }} notMerge={true} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
