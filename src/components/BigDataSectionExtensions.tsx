import { useEffect, useMemo, useState } from 'react';
import ReactECharts from './ThemedEChart';
import { Globe2, TrendingUp } from 'lucide-react';
import { fetchConsumerBigDataTrends } from '../services/dataProvider';
import { DataNatureBadge } from './DataNatureBadge';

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

interface GlobalFaostatSnapshotRow {
  iso3: string;
  country_name: string;
  year: number;
  daily_calories_kcal: number | null;
  animal_protein_g_day: number | null;
  plant_protein_g_day: number | null;
  total_protein_g_day: number | null;
  plant_protein_share_pct: number | null;
  beef_kg_yr: number | null;
  pork_kg_yr: number | null;
  poultry_kg_yr: number | null;
  total_meat_kg_yr: number | null;
  fruit_kg_yr: number | null;
  veg_kg_yr: number | null;
}

interface BigDataExtensionsBundle {
  metadata?: {
    counts?: {
      eurostat_hicp_parquet_rows?: number;
      eurostat_hicp_jurisdictions?: number;
      faostat_global_parquet_rows?: number;
      faostat_global_countries?: number;
    };
  };
  eurostat_hicp_monthly?: {
    categories: { code: string; label: string }[];
    countries: { code: string; name: string }[];
    total_parquet_jurisdictions: number;
    total_parquet_rows: number;
    months: string[];
    country_summary: HicpCountrySummary[];
    series: HicpPoint[];
  };
  faostat_protein_meat_transition?: {
    global_countries_count?: number;
    global_latest_snapshot?: GlobalFaostatSnapshotRow[];
  };
}

const HICP_SERIES_COLORS: Record<string, string> = {
  CP0117: '#2c6e6a',
  CP0116: '#163d4a',
  CP0112: '#8a1253',
  CP0114: '#4c2e6b',
  CP0115: '#9c5716',
  CP0118: '#7c3f2e',
  CP0122: '#4a5568',
};

export function MonthlyHicpBigDataPanel({ selectedCountry }: { selectedCountry: string }) {
  const [bundle, setBundle] = useState<BigDataExtensionsBundle | null>(null);
  const [geoOverride, setGeoOverride] = useState<{ base: string; geo: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchConsumerBigDataTrends<BigDataExtensionsBundle>()
      .then((res) => {
        if (!cancelled) setBundle(res);
      })
      .catch(() => {
        // Non-blocking enrichment in Track A test fixtures without full bundle
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const hm = bundle?.eurostat_hicp_monthly;
  const supportedGeoCodes = useMemo(() => new Set((hm?.countries || []).map((c) => c.code)), [hm]);
  const hicpGeo =
    geoOverride && geoOverride.base === selectedCountry
      ? geoOverride.geo
      : supportedGeoCodes.has(selectedCountry)
        ? selectedCountry
        : 'EU27_2020';

  const chartOption = useMemo(() => {
    if (!hm) return {};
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
      grid: { top: 62, right: 24, bottom: 52, left: 56 },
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
        name: 'Monthly HICP (2015 = 100)',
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
  }, [hm, hicpGeo]);

  if (!hm) return null;

  const activeSummary = hm.country_summary.find((s) => s.country_code === hicpGeo);

  return (
    <div className="almanac-sheet p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-2.5 rule-firm">
        <div>
          <h3 className="text-base font-semibold flex flex-wrap items-center gap-2">
            <TrendingUp className="w-4 h-4 text-[var(--color-accent)]" />
            Pan-European Monthly Food-Inflation Divergence (Eurostat prc_hicp_midx ·{' '}
            {hm.total_parquet_rows.toLocaleString()} rows × {hm.total_parquet_jurisdictions} jurisdictions)
            <DataNatureBadge nature="Observed" label="Eurostat 2015=100 Monthly" />
          </h3>
          <p className="almanac-label text-xs mt-0.5">
            Tracks 132 months (2015-01..latest) across 12 food COICOPs in DuckDB (`consumer_hicp_food_divergence.parquet`).
            {activeSummary && (
              <span className="ml-2 font-mono-num text-[var(--color-ink)]">
                Latest ({activeSummary.latest_month}, {activeSummary.country_code}): Veg − Confectionery ={' '}
                <strong>
                  {activeSummary.veg_minus_sugar_pts !== null
                    ? `${activeSummary.veg_minus_sugar_pts >= 0 ? '+' : ''}${activeSummary.veg_minus_sugar_pts.toFixed(2)} pts`
                    : '—'}
                </strong>
                {' · '}Produce − Meat ={' '}
                <strong>
                  {activeSummary.produce_minus_meat_pts !== null
                    ? `${activeSummary.produce_minus_meat_pts >= 0 ? '+' : ''}${activeSummary.produce_minus_meat_pts.toFixed(2)} pts`
                    : '—'}
                </strong>
              </span>
            )}
          </p>
        </div>

        <select
          value={hicpGeo}
          onChange={(e) => setGeoOverride({ base: selectedCountry, geo: e.target.value })}
          className="almanac-select text-xs"
          aria-label="Pan-EU monthly HICP country"
        >
          {hm.countries.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name} ({c.code})
            </option>
          ))}
        </select>
      </div>

      <ReactECharts option={chartOption} style={{ height: '340px', width: '100%' }} notMerge={true} />

      <div className="overflow-x-auto max-h-64">
        <table className="almanac-table">
          <thead>
            <tr>
              <th>Jurisdiction ({hm.country_summary.length} markets)</th>
              <th className="text-right">Latest Month</th>
              <th className="text-right">Food Total</th>
              <th className="text-right">Fresh Veg (CP0117)</th>
              <th className="text-right">Fruit (CP0116)</th>
              <th className="text-right">Meat (CP0112)</th>
              <th className="text-right">Dairy (CP0114)</th>
              <th className="text-right">Confectionery (CP0118)</th>
              <th className="text-right">Veg − Sugar Wedge</th>
            </tr>
          </thead>
          <tbody>
            {hm.country_summary.map((s) => (
              <tr
                key={s.country_code}
                className={s.country_code === hicpGeo ? 'bg-[var(--color-accent)]/10 font-semibold' : ''}
              >
                <td>
                  {s.country_name} ({s.country_code})
                </td>
                <td className="num text-right">{s.latest_month}</td>
                <td className="num text-right">{s.latest_indices.CP011?.toFixed(1) ?? '—'}</td>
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
  );
}

export function GlobalFaostatDietTable() {
  const [bundle, setBundle] = useState<BigDataExtensionsBundle | null>(null);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<'total_protein_g_day' | 'plant_protein_share_pct' | 'total_meat_kg_yr' | 'daily_calories_kcal'>(
    'plant_protein_share_pct'
  );

  useEffect(() => {
    let cancelled = false;
    fetchConsumerBigDataTrends<BigDataExtensionsBundle>()
      .then((res) => {
        if (!cancelled) setBundle(res);
      })
      .catch(() => {
        // Non-blocking enrichment in Track A test fixtures
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const rows = useMemo(() => {
    const snap = bundle?.faostat_protein_meat_transition?.global_latest_snapshot || [];
    const q = search.trim().toLowerCase();
    return snap
      .filter((r) => !q || r.country_name.toLowerCase().includes(q) || r.iso3.toLowerCase().includes(q))
      .sort((a, b) => (b[sortBy] ?? -1) - (a[sortBy] ?? -1));
  }, [bundle, search, sortBy]);

  if (!bundle?.faostat_protein_meat_transition?.global_latest_snapshot?.length) return null;

  return (
    <div className="almanac-sheet p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-2.5 rule-firm">
        <div>
          <h3 className="text-base font-semibold flex flex-wrap items-center gap-2">
            <Globe2 className="w-4 h-4 text-[var(--color-accent)]" />
            Global FAOSTAT Food Supply &amp; Protein Balance ({rows.length} of{' '}
            {bundle.faostat_protein_meat_transition.global_countries_count ?? rows.length} Sovereign Economies)
            <DataNatureBadge nature="Observed" label="FAOSTAT / OWID Global" />
          </h3>
          <p className="almanac-label text-xs mt-0.5">
            Latest national balances extracted from the 63-year, {bundle.metadata?.counts?.faostat_global_parquet_rows?.toLocaleString() ?? '13,672'}-row{' '}
            `faostat_global_diet_panel.parquet` lakehouse table (daily kcal, plant/animal protein, total meat, fruit &amp; vegetables).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter country or ISO3..."
            aria-label="Filter global FAOSTAT countries"
            className="almanac-input text-xs w-48"
          />
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="almanac-select text-xs"
            aria-label="Sort global FAOSTAT countries"
          >
            <option value="plant_protein_share_pct">Sort: Plant Protein Share (%)</option>
            <option value="total_protein_g_day">Sort: Total Protein (g/day)</option>
            <option value="total_meat_kg_yr">Sort: Total Meat Supply (kg/yr)</option>
            <option value="daily_calories_kcal">Sort: Daily Calories (kcal)</option>
          </select>
        </div>
      </div>

      <div className="overflow-x-auto max-h-80">
        <table className="almanac-table">
          <thead>
            <tr>
              <th>ISO3</th>
              <th>Country / Territory</th>
              <th className="text-right">Year</th>
              <th className="text-right">Calories (kcal/d)</th>
              <th className="text-right">Plant Prot (g/d)</th>
              <th className="text-right">Animal Prot (g/d)</th>
              <th className="text-right">Plant Share</th>
              <th className="text-right">Meat (kg/yr)</th>
              <th className="text-right">Fruit (kg/yr)</th>
              <th className="text-right">Veg (kg/yr)</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 120).map((r) => (
              <tr key={r.iso3}>
                <td className="font-mono-num font-bold">{r.iso3}</td>
                <td className="font-semibold text-[var(--color-ink)]">{r.country_name}</td>
                <td className="num text-right">{r.year}</td>
                <td className="num text-right">{r.daily_calories_kcal?.toLocaleString() ?? '—'}</td>
                <td className="num text-right text-[#2c6e6a] font-semibold">{r.plant_protein_g_day ?? '—'}</td>
                <td className="num text-right text-[#8a1253]">{r.animal_protein_g_day ?? '—'}</td>
                <td className="num text-right font-semibold">{r.plant_protein_share_pct ?? '—'}%</td>
                <td className="num text-right">{r.total_meat_kg_yr ?? '—'}</td>
                <td className="num text-right">{r.fruit_kg_yr ?? '—'}</td>
                <td className="num text-right">{r.veg_kg_yr ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
