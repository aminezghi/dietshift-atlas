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
import { fetchConsumerBehaviorDeepAtlas, fetchConsumerBigDataTrends } from '../services/dataProvider';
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

interface EhisIncomeRow {
  country_code: string;
  country_name: string;
  year: number;
  total_pct?: number;
  qu1_pct?: number;
  qu3_pct?: number;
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

interface EhisBmiRow {
  country_code: string;
  country_name: string;
  year: number;
  obesity_total_pct?: number;
  obesity_ed0_2_pct?: number;
  obesity_ed3_4_pct?: number;
  obesity_ed5_8_pct?: number;
  pre_obese_pct?: number;
  ed0_minus_ed5_obesity_gap_pts?: number | null;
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

interface BigDataEhisSlice {
  eurostat_ehis_income_2019?: EhisIncomeRow[];
  eurostat_ehis_urban_2019?: EhisUrbanRow[];
  eurostat_ehis_bmi_2019?: EhisBmiRow[];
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
  const [ehisExtra, setEhisExtra] = useState<BigDataEhisSlice | null>(null);
  const [tab, setTab] = useState<'channels' | 'lifecycle' | 'education' | 'habits_waste'>('channels');
  const [ehisSubMode, setEhisSubMode] = useState<'education' | 'income' | 'urban' | 'bmi'>('education');
  const [channelCat, setChannelCat] = useState<string>('Organic Food Total (Eco)');
  const [lifecycleDim, setLifecycleDim] = useState<'household_lifecycle' | 'buyer_age' | 'socioeconomic_class' | 'urbanicity'>(
    'household_lifecycle'
  );
  const [lifecycleCat, setLifecycleCat] = useState<string>('Organic Food Total (Eco)');

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetchConsumerBehaviorDeepAtlas<DeepAtlasBundle>().catch(() => null),
      fetchConsumerBigDataTrends<BigDataEhisSlice>().catch(() => null),
    ]).then(([res, extra]) => {
      if (!cancelled) {
        if (res) setData(res);
        if (extra) setEhisExtra(extra);
      }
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

  // 3. Eurostat EHIS 4-Way Equity Chart (Education, Income Quintiles, Urbanisation, Adult Obesity BMI>=30)
  const ehisSorted = useMemo(() => {
    if (!data) return [];
    return [...data.eurostat_ehis_education_2019].sort(
      (a, b) => (b.ge5_ed5_8_pct ?? 0) - (a.ge5_ed5_8_pct ?? 0)
    );
  }, [data]);

  const ehisChartOption = useMemo(() => {
    const baseOpts = {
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
    };

    if (ehisSubMode === 'income' && ehisExtra?.eurostat_ehis_income_2019?.length) {
      const top18 = ehisExtra.eurostat_ehis_income_2019.slice(0, 18);
      return {
        ...baseOpts,
        xAxis: {
          type: 'category',
          data: top18.map((r) => (r.country_code === selectedCountry ? `★${r.country_code}` : r.country_code)),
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
          { name: 'Q1 Poorest (%)', type: 'bar', barMaxWidth: 12, itemStyle: { color: '#8a1253' }, data: top18.map((r) => r.qu1_pct ?? 0) },
          { name: 'Q3 Middle (%)', type: 'bar', barMaxWidth: 12, itemStyle: { color: '#6b7280' }, data: top18.map((r) => r.qu3_pct ?? 0) },
          { name: 'Q5 Richest (%)', type: 'bar', barMaxWidth: 12, itemStyle: { color: '#2c6e6a' }, data: top18.map((r) => r.qu5_pct ?? 0) },
        ],
      };
    }

    if (ehisSubMode === 'urban' && ehisExtra?.eurostat_ehis_urban_2019?.length) {
      const top18 = ehisExtra.eurostat_ehis_urban_2019.slice(0, 18);
      return {
        ...baseOpts,
        xAxis: {
          type: 'category',
          data: top18.map((r) => (r.country_code === selectedCountry ? `★${r.country_code}` : r.country_code)),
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
          { name: 'Cities (DEG1 %)', type: 'bar', barMaxWidth: 12, itemStyle: { color: '#163d4a' }, data: top18.map((r) => r.cities_deg1_pct ?? 0) },
          { name: 'Towns (DEG2 %)', type: 'bar', barMaxWidth: 12, itemStyle: { color: '#6b7280' }, data: top18.map((r) => r.towns_deg2_pct ?? 0) },
          { name: 'Rural Areas (DEG3 %)', type: 'bar', barMaxWidth: 12, itemStyle: { color: '#9c5716' }, data: top18.map((r) => r.rural_deg3_pct ?? 0) },
        ],
      };
    }

    if (ehisSubMode === 'bmi' && ehisExtra?.eurostat_ehis_bmi_2019?.length) {
      const top18 = ehisExtra.eurostat_ehis_bmi_2019.slice(0, 18);
      return {
        ...baseOpts,
        xAxis: {
          type: 'category',
          data: top18.map((r) => (r.country_code === selectedCountry ? `★${r.country_code}` : r.country_code)),
          axisLabel: { color: '#111827', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace', interval: 0 },
        },
        yAxis: {
          type: 'value',
          name: 'Adult Obesity BMI >= 30 (%)',
          nameLocation: 'middle',
          nameGap: 38,
          nameTextStyle: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
          axisLabel: { color: '#3d4654', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace', formatter: '{value}%' },
          splitLine: { lineStyle: { color: '#aeb6c4' } },
        },
        series: [
          { name: 'Lower Secondary (ED0-2)', type: 'bar', barMaxWidth: 12, itemStyle: { color: '#8a1253' }, data: top18.map((r) => r.obesity_ed0_2_pct ?? 0) },
          { name: 'Upper Secondary (ED3-4)', type: 'bar', barMaxWidth: 12, itemStyle: { color: '#6b7280' }, data: top18.map((r) => r.obesity_ed3_4_pct ?? 0) },
          { name: 'Tertiary (ED5-8)', type: 'bar', barMaxWidth: 12, itemStyle: { color: '#2c6e6a' }, data: top18.map((r) => r.obesity_ed5_8_pct ?? 0) },
        ],
      };
    }

    const top18 = ehisSorted.slice(0, 18);
    return {
      ...baseOpts,
      xAxis: {
        type: 'category',
        data: top18.map((r) => (r.country_code === selectedCountry ? `★${r.country_code}` : r.country_code)),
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
  }, [ehisSorted, ehisSubMode, ehisExtra, selectedCountry]);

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
        name: 'Adult overweight BMI 25–29',
        key: 'Adult Overweight (%)::Total Adults >= 18',
        color: '#9c5716',
      },
      {
        name: 'Adult obesity BMI >= 30 (THV)',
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
    const valid = data.eurostat_food_waste_latest.filter((r) => r.households_kg_capita !== undefined);
    const top18 = valid.slice(0, 18);
    if (selectedCountry && !top18.some((r) => r.country_code === selectedCountry)) {
      const match = valid.find((r) => r.country_code === selectedCountry);
      if (match) top18.splice(top18.length - 1, 1, match);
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
        top: 0,
        left: 'center',
        itemGap: 14,
        textStyle: { color: '#111827', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' },
      },
      grid: { top: 44, right: 20, bottom: 38, left: 56 },
      xAxis: {
        type: 'category',
        data: top18.map((r) => (r.country_code === selectedCountry ? `★${r.country_code}` : r.country_code)),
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
          data: top18.map((r) => r.households_kg_capita ?? 0),
        },
        {
          name: 'Restaurants & Catering',
          type: 'bar',
          barMaxWidth: 14,
          itemStyle: { color: '#0d9488' },
          data: top18.map((r) => r.restaurants_kg_capita ?? 0),
        },
      ],
    };
  }, [data, selectedCountry]);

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
          { id: 'education', label: '3. Diet & BMI Equity (Eurostat EHIS)', icon: GraduationCap },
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

      {/* TAB 3: UNIFIED EUROSTAT EHIS DIET & BMI EQUITY */}
      {tab === 'education' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div className="xl:col-span-7 almanac-well p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 rule-firm">
              <h4 className="text-xs font-semibold">
                {ehisSubMode === 'education' && 'WHO 5+ Daily Fruit & Veg Adherence by Education (EHIS hlth_ehis_fv3e)'}
                {ehisSubMode === 'income' && 'WHO 5+ Daily Fruit & Veg by Income Quintile (EHIS hlth_ehis_fv3i)'}
                {ehisSubMode === 'urban' && 'WHO 5+ Daily Fruit & Veg by Urbanisation (EHIS hlth_ehis_fv3u)'}
                {ehisSubMode === 'bmi' && 'Adult Obesity Prevalence BMI >= 30% by Education (EHIS hlth_ehis_bm1e)'}
              </h4>
              <select
                aria-label="Eurostat EHIS equity dimension"
                value={ehisSubMode}
                onChange={(e) => setEhisSubMode(e.target.value as typeof ehisSubMode)}
                className="almanac-select text-xs"
              >
                <option value="education">Education Gradient (ED5-8 vs ED0-2 Fruit & Veg)</option>
                {ehisExtra?.eurostat_ehis_income_2019?.length ? (
                  <option value="income">Income Quintile Gap (Q5 Richest vs Q1 Poorest)</option>
                ) : null}
                {ehisExtra?.eurostat_ehis_urban_2019?.length ? (
                  <option value="urban">Degree of Urbanisation (Cities vs Rural)</option>
                ) : null}
                {ehisExtra?.eurostat_ehis_bmi_2019?.length ? (
                  <option value="bmi">Adult Obesity BMI &gt;= 30% by Education</option>
                ) : null}
              </select>
            </div>
            <div className="h-80 w-full">
              <ReactECharts option={ehisChartOption} style={{ height: '100%', width: '100%' }} notMerge={true} />
            </div>
          </div>

          <div className="xl:col-span-5 almanac-well p-4">
            <div className="pb-2 mb-2 rule-firm">
              <h4 className="text-xs font-semibold">
                {ehisSubMode === 'education' && `Education Equity Gap (${ehisSorted.length} Jurisdictions)`}
                {ehisSubMode === 'income' &&
                  `Income Quintile Equity Gap (${ehisExtra?.eurostat_ehis_income_2019?.length ?? 0} Jurisdictions)`}
                {ehisSubMode === 'urban' &&
                  `Urban–Rural Equity Gap (${ehisExtra?.eurostat_ehis_urban_2019?.length ?? 0} Jurisdictions)`}
                {ehisSubMode === 'bmi' &&
                  `Adult Obesity BMI >= 30% Equity (${ehisExtra?.eurostat_ehis_bmi_2019?.length ?? 0} Jurisdictions)`}
              </h4>
            </div>
            <div className="overflow-x-auto max-h-80">
              {ehisSubMode === 'income' && ehisExtra?.eurostat_ehis_income_2019 ? (
                <table className="almanac-table">
                  <thead>
                    <tr>
                      <th>Country</th>
                      <th className="text-right">Q1 Poorest</th>
                      <th className="text-right">Q5 Richest</th>
                      <th className="text-right">Q5 - Q1 Gap</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ehisExtra.eurostat_ehis_income_2019.map((r) => (
                      <tr key={r.country_code} className={r.country_code === selectedCountry ? 'bg-[var(--color-accent)]/10 font-semibold' : ''}>
                        <td className="font-mono-num font-bold">{r.country_code}</td>
                        <td className="num text-right">{r.qu1_pct ?? '—'}%</td>
                        <td className="num text-right font-semibold">{r.qu5_pct ?? '—'}%</td>
                        <td className="num text-right font-semibold text-[var(--color-accent)]">
                          {r.q5_minus_q1_gap_pts !== undefined ? `${r.q5_minus_q1_gap_pts >= 0 ? '+' : ''}${r.q5_minus_q1_gap_pts} pp` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : ehisSubMode === 'urban' && ehisExtra?.eurostat_ehis_urban_2019 ? (
                <table className="almanac-table">
                  <thead>
                    <tr>
                      <th>Country</th>
                      <th className="text-right">Cities DEG1</th>
                      <th className="text-right">Rural DEG3</th>
                      <th className="text-right">City - Rural</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ehisExtra.eurostat_ehis_urban_2019.map((r) => (
                      <tr key={r.country_code} className={r.country_code === selectedCountry ? 'bg-[var(--color-accent)]/10 font-semibold' : ''}>
                        <td className="font-mono-num font-bold">{r.country_code}</td>
                        <td className="num text-right font-semibold">{r.cities_deg1_pct ?? '—'}%</td>
                        <td className="num text-right">{r.rural_deg3_pct ?? '—'}%</td>
                        <td className="num text-right font-semibold text-[#163d4a]">
                          {r.city_minus_rural_gap_pts !== undefined ? `${r.city_minus_rural_gap_pts >= 0 ? '+' : ''}${r.city_minus_rural_gap_pts} pp` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : ehisSubMode === 'bmi' && ehisExtra?.eurostat_ehis_bmi_2019 ? (
                <table className="almanac-table">
                  <thead>
                    <tr>
                      <th>Country</th>
                      <th className="text-right">Total &gt;=30</th>
                      <th className="text-right">ED0-2 (Low)</th>
                      <th className="text-right">ED5-8 (Tert)</th>
                      <th className="text-right">ED0-2 - ED5-8</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ehisExtra.eurostat_ehis_bmi_2019.map((r) => (
                      <tr key={r.country_code} className={r.country_code === selectedCountry ? 'bg-[var(--color-accent)]/10 font-semibold' : ''}>
                        <td className="font-mono-num font-bold">{r.country_code}</td>
                        <td className="num text-right">{r.obesity_total_pct ?? '—'}%</td>
                        <td className="num text-right font-semibold text-[#8a1253]">{r.obesity_ed0_2_pct ?? '—'}%</td>
                        <td className="num text-right text-[#2c6e6a]">{r.obesity_ed5_8_pct ?? '—'}%</td>
                        <td className="num text-right font-semibold">
                          {r.ed0_minus_ed5_obesity_gap_pts !== null && r.ed0_minus_ed5_obesity_gap_pts !== undefined
                            ? `${r.ed0_minus_ed5_obesity_gap_pts >= 0 ? '+' : ''}${r.ed0_minus_ed5_obesity_gap_pts} pp`
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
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
                      <tr key={r.country_code} className={r.country_code === selectedCountry ? 'bg-[var(--color-accent)]/10 font-semibold' : ''}>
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
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: ISTAT LONGITUDINAL & FOOD WASTE */}
      {tab === 'habits_waste' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            <div className="xl:col-span-6 almanac-well p-4">
              <div className="pb-2 mb-2 rule-firm">
                <h4 className="text-xs font-semibold flex items-center gap-1.5">
                  <HeartPulse className="w-3.5 h-3.5 text-[var(--color-accent)]" />
                  ISTAT Italy Longitudinal Diet, Overweight &amp; Obesity Trends (2018–2025)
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
                {(() => {
                  const focusWaste =
                    data.eurostat_food_waste_latest.find((w) => w.country_code === selectedCountry) ||
                    data.eurostat_food_waste_latest.find((w) => w.country_code === 'IT');
                  if (!focusWaste) return null;
                  return (
                    <p className="text-[11px] font-mono-num text-[var(--color-muted)] mt-0.5">
                      {focusWaste.country_code} ({focusWaste.year}):{' '}
                      <strong className="text-[var(--color-accent)]">{focusWaste.households_kg_capita ?? '—'} kg/cap</strong>{' '}
                      Households ({focusWaste.household_share_pct ?? '—'}%) vs.{' '}
                      <strong>{focusWaste.restaurants_kg_capita ?? '—'} kg/cap</strong> Restaurants &amp; Catering out of{' '}
                      {focusWaste.total_kg_capita ?? '—'} kg/cap total.
                    </p>
                  );
                })()}
              </div>
              <div className="h-80 w-full">
                <ReactECharts option={wasteChartOption} style={{ height: '100%', width: '100%' }} notMerge={true} />
              </div>
            </div>
          </div>

          <div className="overflow-x-auto max-h-56">
            <table className="almanac-table">
              <thead>
                <tr>
                  <th>EU State</th>
                  <th className="text-right">Year</th>
                  <th className="text-right">Households (kg/cap)</th>
                  <th className="text-right">Restaurants &amp; Catering</th>
                  <th className="text-right">Retail</th>
                  <th className="text-right">Total Waste</th>
                  <th className="text-right">Household Share</th>
                </tr>
              </thead>
              <tbody>
                {data.eurostat_food_waste_latest.map((w) => (
                  <tr key={w.country_code} className={w.country_code === selectedCountry ? 'bg-[var(--color-accent)]/10 font-semibold' : ''}>
                    <td className="font-mono-num font-bold">{w.country_code}</td>
                    <td className="num text-right">{w.year}</td>
                    <td className="num text-right font-semibold text-[#8a1253]">{w.households_kg_capita ?? '—'}</td>
                    <td className="num text-right text-[#0d9488]">{w.restaurants_kg_capita ?? '—'}</td>
                    <td className="num text-right">{w.retail_kg_capita ?? '—'}</td>
                    <td className="num text-right">{w.total_kg_capita ?? '—'}</td>
                    <td className="num text-right font-semibold">
                      {w.household_share_pct !== null ? `${w.household_share_pct}%` : '—'}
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
