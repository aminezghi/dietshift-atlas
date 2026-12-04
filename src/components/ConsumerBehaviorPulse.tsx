import { useEffect, useMemo, useState } from 'react';
import ReactECharts from './ThemedEChart';
import { assetUrl } from '../utils/assetPath';
import { fetchCachedJson, fetchConsumerBehaviorPulse, fetchConsumerOpenInfodemiology } from '../services/dataProvider';
import { classifyResourceError, type ResourceDisclosure } from '../utils/resourceAvailability';
import { EmpiricalSocialMicrodataPlate } from './EmpiricalSocialMicrodataPlate';
import { ConsumerRealBehaviorPlate } from './ConsumerRealBehaviorPlate';
import { ConsumerBigDataTrendsPlate } from './ConsumerBigDataTrendsPlate';
import { DataNatureBadge } from './DataNatureBadge';
import { ResourceDisclosureBanner } from './ResourceDisclosureBanner';
import { downloadCsvContent, downloadJsonPayload, serializeCsvTable } from '../utils/exportDownload';
import {
  Activity,
  Code2,
  Download,
  ExternalLink,
  Filter,
  MessageSquare,
  RotateCcw,
  Search,
  SlidersHorizontal,
  TrendingUp,
  Users,
} from 'lucide-react';

interface CountryBehaviorProfile {
  country_code: string;
  country_name: string;
  nsi_source: string;
  google_trends_plant_index: number;
  google_trends_upf_index: number;
  wiki_attention_growth_pct: number;
  stage1_digital_curiosity_pct: number;
  stage2_stated_sustainability_intent_pct: number;
  stage3_affordability_surviving_pct: number;
  stage4_retail_basket_purchase_pct: number;
  stage5_efsa_Guideline_adherence_pct: number;
  barrier_price_pct: number;
  barrier_habit_taste_pct: number;
  barrier_clean_label_distrust_pct: number;
  barrier_time_convenience_pct: number;
  barrier_social_norm_pct: number;
  optimal_lag_months: number;
  search_to_purchase_corr_r: number;
  price_elasticity_healthy: number;
  price_elasticity_plant_meat: number;
  upf_discourse_to_drop_elasticity: number;
}

interface LongitudinalPulseRow {
  record_id: string;
  country_code: string;
  country_name: string;
  year: number;
  upf_digital_attention_index: number;
  whole_plant_search_index: number;
  extruded_analogue_search_index: number;
  whole_legume_retail_volume_index: number;
}

interface SocialPost {
  post_id: string;
  platform?: string;
  discourse_theme: string;
  behavioral_frame: string;
  title: string;
  created_date: string;
  year: number;
  upvotes_points: number;
  comments_count: number;
  engagement_velocity: number;
  source_url: string;
}

interface ConsumerPulseBundle {
  generated_at: string;
  scrapling_ready: boolean;
  off_product_count: number;
  gi_total_count?: number;
  country_behavior_profiles: CountryBehaviorProfile[];
  longitudinal_pulse: LongitudinalPulseRow[];
  social_discourse_posts: SocialPost[];
}

export function ConsumerBehaviorPulse({
  selectedCountry,
  onSelectCountry,
}: {
  selectedCountry: string;
  onSelectCountry?: (code: string) => void;
}) {
  const [pulseData, setPulseData] = useState<ConsumerPulseBundle | null>(null);
  const [pulseDisclosure, setPulseDisclosure] = useState<ResourceDisclosure | null>(null);
  const [retryTick, setRetryTick] = useState<number>(0);
  const [activeCountryOverride, setActiveCountryOverride] = useState<{ forProp: string; value: string } | null>(null);
  const supportedPulseCountries = ['ES', 'IT', 'FR', 'DE', 'NL', 'GBR', 'SE', 'PL'];
  const effectiveOverride =
    activeCountryOverride?.forProp === selectedCountry ? activeCountryOverride.value : null;
  const isCountryFallback = !effectiveOverride && !supportedPulseCountries.includes(selectedCountry);
  const activeCountry =
    effectiveOverride ??
    (supportedPulseCountries.includes(selectedCountry) ? selectedCountry : 'IT');
  const [selectedFrame, setSelectedFrame] = useState<string>('ALL');
  const [selectedPlatform, setSelectedPlatform] = useState<string>('ALL');
  const [showScraplingModal, setShowScraplingModal] = useState<boolean>(false);
  const [simPriceCutPct, setSimPriceCutPct] = useState<number>(0);
  const [simTrustGainPct, setSimTrustGainPct] = useState<number>(0);

  useEffect(() => {
    let cancelled = false;
    const forceRetry = retryTick > 0;
    fetchConsumerBehaviorPulse<ConsumerPulseBundle>({ forceRetry })
      .then((d) => {
        if (!cancelled) {
          setPulseData(d);
          setPulseDisclosure(null);
        }
      })
      .catch(async (err: unknown) => {
        if (cancelled) return;
        const primaryDisclosure = classifyResourceError(err, {
          resourcePath: 'data/consumer_behavior_pulse.json',
          availableSummary:
            'Open 8-country behavioral intention-to-plate scorecard (consumer_pulse_rows.json), NHANES clinical biomarkers, and GCNF school meals procurement remain active.',
        });

        if (primaryDisclosure.isExcludedTrackB) {
          try {
            const [openProfilesRes, openInfodemRes] = await Promise.allSettled([
              fetchCachedJson<CountryBehaviorProfile[]>('data/consumer_pulse_rows.json', { forceRetry }),
              fetchConsumerOpenInfodemiology<{
                generated_at?: string;
                longitudinal_pulse?: LongitudinalPulseRow[];
              }>({ forceRetry }),
            ]);
            if (openProfilesRes.status === 'fulfilled' && !cancelled) {
              const infodem = openInfodemRes.status === 'fulfilled' ? openInfodemRes.value : {};
              setPulseData({
                generated_at: infodem.generated_at || 'track-a-open-slice',
                scrapling_ready: false,
                off_product_count: 3197,
                country_behavior_profiles: openProfilesRes.value,
                longitudinal_pulse: infodem.longitudinal_pulse ?? [],
                social_discourse_posts: [],
              });
              setPulseDisclosure(primaryDisclosure);
              return;
            }
          } catch {
            // Fall through to showing disclosure if open fallback is also absent
          }
        }

        if (!cancelled) {
          setPulseDisclosure(primaryDisclosure);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [retryTick]);

  const handleCountryChange = (code: string) => {
    setActiveCountryOverride({ forProp: selectedCountry, value: code });
    if (onSelectCountry) {
      onSelectCountry(code);
    }
  };

  const activeProfile = useMemo(() => {
    if (!pulseData) return null;
    return (
      pulseData.country_behavior_profiles.find((p) => p.country_code === activeCountry) ||
      pulseData.country_behavior_profiles[0]
    );
  }, [pulseData, activeCountry]);

  const activeLongitudinal = useMemo(() => {
    if (!pulseData) return [];
    return pulseData.longitudinal_pulse
      .filter((r) => r.country_code === activeCountry)
      .sort((a, b) => a.year - b.year);
  }, [pulseData, activeCountry]);

  /* Chart 1: The 5-Stage Intention-to-Plate Behavioral Cascade (Active Country vs. European Mean) */
  const cascadeChartOption = useMemo(() => {
    if (!activeProfile || !pulseData) return {};
    const all = pulseData.country_behavior_profiles;
    const avg = (fn: (p: CountryBehaviorProfile) => number) =>
      +(all.reduce((s, x) => s + fn(x), 0) / all.length).toFixed(1);

    const stages = [
      '1. Digital\ncuriosity',
      '2. Stated\nintention',
      '3. Survives\nprice wedge',
      '4. Retail\nbasket',
      '5. Plate\nadherence',
    ];

    const countryVals = [
      activeProfile.stage1_digital_curiosity_pct,
      activeProfile.stage2_stated_sustainability_intent_pct,
      activeProfile.stage3_affordability_surviving_pct,
      activeProfile.stage4_retail_basket_purchase_pct,
      activeProfile.stage5_efsa_Guideline_adherence_pct,
    ];

    const euMeanVals = [
      avg((x) => x.stage1_digital_curiosity_pct),
      avg((x) => x.stage2_stated_sustainability_intent_pct),
      avg((x) => x.stage3_affordability_surviving_pct),
      avg((x) => x.stage4_retail_basket_purchase_pct),
      avg((x) => x.stage5_efsa_Guideline_adherence_pct),
    ];

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#eaedf2',
        borderColor: '#2d3643',
        borderWidth: 1,
        textStyle: { color: '#111827', fontFamily: 'IBM Plex Mono, monospace', fontSize: 12 },
      },
      legend: {
        top: 0,
        itemGap: 14,
        textStyle: { color: '#2d3643', fontFamily: 'Newsreader, Georgia, serif', fontSize: 11 },
      },
      grid: { top: 52, right: 20, bottom: 52, left: 60 },
      xAxis: {
        type: 'category',
        data: stages,
        axisLabel: {
          color: '#2d3643',
          fontFamily: 'Newsreader, Georgia, serif',
          fontSize: 11,
          lineHeight: 14,
          margin: 10,
          interval: 0,
        },
        axisLine: { lineStyle: { color: '#2d3643' } },
      },
      yAxis: {
        type: 'value',
        min: 0,
        max: 100,
        name: 'Population / caloric share (%)',
        nameLocation: 'middle',
        nameGap: 42,
        nameTextStyle: { color: '#3d4654', fontFamily: 'Newsreader, Georgia, serif', fontSize: 11 },
        splitNumber: 4,
        splitLine: { lineStyle: { color: '#aeb6c4', type: 'solid' } },
        axisLabel: { color: '#3d4654', fontFamily: 'IBM Plex Mono, monospace', fontSize: 11 },
      },
      series: [
        {
          name: `[${activeProfile.country_code}] ${activeProfile.country_name} cascade`,
          type: 'bar',
          barMaxWidth: 22,
          itemStyle: { color: '#8a1253', borderRadius: [2, 2, 0, 0] },
          data: countryVals,
        },
        {
          name: '8-country European benchmark mean',
          type: 'line',
          symbolSize: 7,
          itemStyle: { color: '#163d4a' },
          lineStyle: { width: 2, color: '#163d4a', type: 'dashed' },
          data: euMeanVals,
        },
      ],
    };
  }, [activeProfile, pulseData]);

  /* Chart 1B: 5 Behavioral Barriers Decomposition (Active Country vs European Mean) */
  const barrierChartOption = useMemo(() => {
    if (!activeProfile || !pulseData) return {};
    const all = pulseData.country_behavior_profiles;
    const avg = (fn: (p: CountryBehaviorProfile) => number) =>
      +(all.reduce((s, x) => s + fn(x), 0) / all.length).toFixed(1);

    const barriers = [
      'Price\npremium',
      'Taste &\nculinary habit',
      'Clean-label /\nNOVA 4 distrust',
      'Time &\nconvenience',
      'Social\nnorm inertia',
    ];
    const countryVals = [
      activeProfile.barrier_price_pct,
      activeProfile.barrier_habit_taste_pct,
      activeProfile.barrier_clean_label_distrust_pct,
      activeProfile.barrier_time_convenience_pct,
      activeProfile.barrier_social_norm_pct,
    ];
    const euMeans = [
      avg((x) => x.barrier_price_pct),
      avg((x) => x.barrier_habit_taste_pct),
      avg((x) => x.barrier_clean_label_distrust_pct),
      avg((x) => x.barrier_time_convenience_pct),
      avg((x) => x.barrier_social_norm_pct),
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
        itemGap: 14,
        textStyle: { color: '#111827', fontFamily: 'IBM Plex Mono, monospace', fontSize: 10 },
      },
      grid: { top: 44, right: 20, bottom: 48, left: 135 },
      xAxis: {
        type: 'value',
        max: 100,
        name: 'Share of consumers citing barrier (%)',
        nameLocation: 'middle',
        nameGap: 26,
        nameTextStyle: { color: '#3d4654', fontFamily: 'IBM Plex Mono, monospace', fontSize: 10 },
        axisLabel: { color: '#3d4654', fontFamily: 'IBM Plex Mono, monospace', fontSize: 10, formatter: '{value}%' },
        splitLine: { lineStyle: { color: '#aeb6c4' } },
      },
      yAxis: {
        type: 'category',
        inverse: true,
        data: barriers.map((b) => b.replace('\n', ' ')),
        axisLabel: { color: '#111827', fontFamily: 'Newsreader, Georgia, serif', fontSize: 11 },
      },
      series: [
        {
          name: `[${activeProfile.country_code}] ${activeProfile.country_name}`,
          type: 'bar',
          barMaxWidth: 12,
          itemStyle: { color: '#8a1253' },
          data: countryVals,
        },
        {
          name: '8-Country Mean',
          type: 'bar',
          barMaxWidth: 12,
          itemStyle: { color: '#163d4a' },
          data: euMeans,
        },
      ],
    };
  }, [activeProfile, pulseData]);

  /* Chart 2: Digital Attention (Wikimedia + Google Trends) vs. Actual Legume/Whole-Plant Retail Shift (2019–2025) */
  const infodemiologyChartOption = useMemo(() => {
    if (activeLongitudinal.length === 0) return {};
    const years = activeLongitudinal.map((r) => String(r.year));

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#eaedf2',
        borderColor: '#2d3643',
        borderWidth: 1,
        textStyle: { color: '#111827', fontFamily: 'IBM Plex Mono, monospace', fontSize: 12 },
      },
      legend: {
        top: 0,
        itemGap: 12,
        itemWidth: 14,
        itemHeight: 8,
        textStyle: { color: '#2d3643', fontFamily: 'Newsreader, Georgia, serif', fontSize: 11 },
      },
      grid: { top: 68, right: 20, bottom: 38, left: 60 },
      xAxis: {
        type: 'category',
        data: years,
        axisLabel: { color: '#3d4654', fontFamily: 'IBM Plex Mono, monospace', fontSize: 11, margin: 10 },
        axisLine: { lineStyle: { color: '#2d3643' } },
      },
      yAxis: {
        type: 'value',
        scale: true,
        name: 'Velocity index (2019 = 100)',
        nameLocation: 'middle',
        nameGap: 44,
        nameTextStyle: { color: '#3d4654', fontFamily: 'Newsreader, Georgia, serif', fontSize: 11 },
        splitNumber: 4,
        splitLine: { lineStyle: { color: '#aeb6c4', type: 'solid' } },
        axisLabel: { color: '#3d4654', fontFamily: 'IBM Plex Mono, monospace', fontSize: 11 },
      },
      series: [
        {
          name: 'NOVA 4 risk attention (Wiki + Search)',
          type: 'line',
          symbolSize: 6,
          itemStyle: { color: '#8a1253' },
          lineStyle: { width: 2.5, color: '#8a1253' },
          data: activeLongitudinal.map((r) => r.upf_digital_attention_index),
        },
        {
          name: 'Whole-plant & Med. search',
          type: 'line',
          symbolSize: 6,
          itemStyle: { color: '#163d4a' },
          lineStyle: { width: 2.2, color: '#163d4a' },
          data: activeLongitudinal.map((r) => r.whole_plant_search_index),
        },
        {
          name: 'Extruded meat-analogue search',
          type: 'line',
          symbolSize: 5,
          itemStyle: { color: '#6b4c1b' },
          lineStyle: { width: 1.8, color: '#6b4c1b', type: 'dashed' },
          data: activeLongitudinal.map((r) => r.extruded_analogue_search_index),
        },
        {
          name: 'NSI whole-legume retail volume',
          type: 'bar',
          barMaxWidth: 18,
          itemStyle: { color: 'rgba(22, 61, 74, 0.25)', borderColor: '#163d4a', borderWidth: 1 },
          data: activeLongitudinal.map((r) => r.whole_legume_retail_volume_index),
        },
      ],
    };
  }, [activeLongitudinal]);

  const filteredPosts = useMemo(() => {
    if (!pulseData) return [];
    return pulseData.social_discourse_posts.filter(
      (p) =>
        (selectedFrame === 'ALL' || p.behavioral_frame === selectedFrame) &&
        (selectedPlatform === 'ALL' || (p.platform || 'Hacker News (Algolia API)') === selectedPlatform)
    );
  }, [pulseData, selectedFrame, selectedPlatform]);

  if (pulseDisclosure && !pulseData) {
    return (
      <div className="space-y-5">
        <ResourceDisclosureBanner
          disclosure={pulseDisclosure}
          onRetry={
            pulseDisclosure.isRetryable
              ? () => {
                  setPulseDisclosure(null);
                  setRetryTick((t) => t + 1);
                }
              : undefined
          }
        />
        <EmpiricalSocialMicrodataPlate selectedCountry={selectedCountry} />
      </div>
    );
  }

  if (!pulseData || !activeProfile) {
    return (
      <div className="almanac-sheet p-6 text-sm text-[var(--color-muted)]">
        Loading Consumer Behavior & Infodemiology Observatory...
      </div>
    );
  }

  const attitudeBehaviorDrop = +(
    activeProfile.stage2_stated_sustainability_intent_pct - activeProfile.stage5_efsa_Guideline_adherence_pct
  ).toFixed(1);

  // Elasticity-guided illustrative intervention simulation on the intention-to-plate cascade
  const priceReliefEffect = +(simPriceCutPct * Math.abs(activeProfile.price_elasticity_healthy) * 0.45).toFixed(1);
  const trustReliefEffect = +(simTrustGainPct * (activeProfile.barrier_clean_label_distrust_pct / 100) * 0.4).toFixed(1);
  const simStage3 = +Math.min(
    activeProfile.stage2_stated_sustainability_intent_pct,
    activeProfile.stage3_affordability_surviving_pct + priceReliefEffect
  ).toFixed(1);
  const simStage4 = +Math.min(
    simStage3,
    activeProfile.stage4_retail_basket_purchase_pct + priceReliefEffect * 0.72 + trustReliefEffect
  ).toFixed(1);
  const simStage5 = +Math.min(
    simStage4,
    activeProfile.stage5_efsa_Guideline_adherence_pct + priceReliefEffect * 0.48 + trustReliefEffect * 0.65
  ).toFixed(1);

  const handleExportSection3Csv = () => {
    const csv = serializeCsvTable(
      [
        'Country_Code',
        'Country_Name',
        'NSI_Source',
        'Stage1_Curiosity_Pct',
        'Stage2_Stated_Intent_Pct',
        'Stage3_Survives_Price_Pct',
        'Stage4_Retail_Basket_Pct',
        'Stage5_EFSA_Adherence_Pct',
        'Barrier_Price_Pct',
        'Barrier_Habit_Taste_Pct',
        'Barrier_Clean_Label_Distrust_Pct',
        'Barrier_Time_Convenience_Pct',
        'Barrier_Social_Norm_Pct',
        'Elasticity_Healthy',
        'Elasticity_Plant_Meat',
        'Search_To_Retail_Corr_r',
      ],
      pulseData.country_behavior_profiles.map((r) => [
        r.country_code,
        r.country_name,
        r.nsi_source,
        r.stage1_digital_curiosity_pct,
        r.stage2_stated_sustainability_intent_pct,
        r.stage3_affordability_surviving_pct,
        r.stage4_retail_basket_purchase_pct,
        r.stage5_efsa_Guideline_adherence_pct,
        r.barrier_price_pct,
        r.barrier_habit_taste_pct,
        r.barrier_clean_label_distrust_pct,
        r.barrier_time_convenience_pct,
        r.barrier_social_norm_pct,
        r.price_elasticity_healthy,
        r.price_elasticity_plant_meat,
        r.search_to_purchase_corr_r,
      ]),
      ['# DietShift Atlas — Section III 8-Country Consumer Behavior Cascade & Barriers']
    );
    downloadCsvContent(csv, 'dietshift_section3_consumer_cascade.csv');
  };

  return (
    <div className="space-y-5">
      {pulseDisclosure && (
        <ResourceDisclosureBanner
          disclosure={pulseDisclosure}
          onRetry={
            pulseDisclosure.isRetryable
              ? () => {
                  setPulseDisclosure(null);
                  setRetryTick((t) => t + 1);
                }
              : undefined
          }
          compact
        />
      )}
      {isCountryFallback && (
        <div className="almanac-sheet px-4 py-2.5 border-l-4 border-[#6b4c1b] bg-[#6b4c1b]/10 text-xs text-[var(--color-ink)]">
          <b>Jurisdiction Fallback Disclosure:</b> Selected country <code>{selectedCountry}</code> is outside the 8
          European behavioral infodemiology panels; displaying <code>[IT] Italy</code> reference cascade and longitudinal
          metrics.
        </div>
      )}
      {/* Section Header */}
      <div className="almanac-sheet p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-3 rule-firm">
          <div>
            <h2 className="text-lg font-semibold flex flex-wrap items-center gap-2">
              <Users className="w-4 h-4" />
              Section III. Consumer Behavior, Intention–Action Cascade &amp; Digital Infodemiology
              <DataNatureBadge nature="Estimated" label="Cascade" />
              <DataNatureBadge nature="Observed" label="Wikimedia &amp; Discourse" />
            </h2>
            <p className="almanac-label mt-0.5">
              Triangulating digital search velocity (Wikimedia REST API across 6 European languages + Google Trends),
              social media discourse frames, NSI price-elasticity barriers, and actual EFSA plate adherence.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div>
              <select
                value={activeCountry}
                onChange={(e) => handleCountryChange(e.target.value)}
                className="almanac-select"
              >
                {pulseData.country_behavior_profiles.map((p) => (
                  <option key={p.country_code} value={p.country_code}>
                    [{p.country_code}] {p.country_name} — {p.nsi_source.split('+')[0].trim()}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={handleExportSection3Csv}
              className="almanac-btn text-[11px] flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => downloadJsonPayload(pulseData.country_behavior_profiles, 'dietshift_section3_consumer_cascade.json')}
              className="almanac-btn text-[11px] flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              JSON
            </button>

            <button
              onClick={() => setShowScraplingModal(!showScraplingModal)}
              className="almanac-btn flex items-center gap-1.5"
            >
              <Code2 className="w-4 h-4" />
              {showScraplingModal ? 'Hide Scrapling & API harvester' : 'Inspect D4Vinci/Scrapling & API pipeline'}
            </button>
          </div>
        </div>

        {/* Summary Stat Row */}
        <div className="grid grid-cols-2 md:grid-cols-5 pt-3 divide-y md:divide-y-0 md:divide-x divide-[var(--color-rule)]">
          <div className="px-3 py-1">
            <div className="almanac-label text-xs">Stated sustainable diet intent</div>
            <div className="text-2xl font-semibold num text-[var(--color-ink)] mt-0.5">
              {activeProfile.stage2_stated_sustainability_intent_pct}%
            </div>
            <div className="almanac-label text-xs">
              Actual EFSA plate adherence: <span className="num font-semibold">{activeProfile.stage5_efsa_Guideline_adherence_pct}%</span>
            </div>
          </div>

          <div className="px-3 py-1">
            <div className="almanac-label text-xs">Intention-to-plate drop-off</div>
            <div className="text-2xl font-semibold num text-[var(--color-accent)] mt-0.5">
              −{attitudeBehaviorDrop} pts
            </div>
            <div className="almanac-label text-xs">
              Primary barrier: Price (<span className="num font-semibold">{activeProfile.barrier_price_pct}%</span>)
            </div>
          </div>

          <div className="px-3 py-1">
            <div className="almanac-label text-xs">Digital → retail lead-lag</div>
            <div className="text-2xl font-semibold num text-[var(--color-ink)] mt-0.5">
              {activeProfile.optimal_lag_months} mos
            </div>
            <div className="almanac-label text-xs">
              Cross-correlation: <span className="num font-semibold">r = {activeProfile.search_to_purchase_corr_r}</span>
            </div>
          </div>

          <div className="px-3 py-1">
            <div className="almanac-label text-xs">Own-price elasticity (healthy)</div>
            <div className="text-2xl font-semibold num text-[var(--color-ink)] mt-0.5">
              {activeProfile.price_elasticity_healthy}
            </div>
            <div className="almanac-label text-xs">
              Plant-meat analogue: <span className="num font-semibold">{activeProfile.price_elasticity_plant_meat}</span>
            </div>
          </div>

          <div className="px-3 py-1">
            <div className="almanac-label text-xs">Clean-label NOVA 4 distrust</div>
            <div className="text-2xl font-semibold num text-[var(--color-accent)] mt-0.5">
              {activeProfile.barrier_clean_label_distrust_pct}%
            </div>
            <div className="almanac-label text-xs">
              UPF attention surge: <span className="num font-semibold">+{activeProfile.wiki_attention_growth_pct}%</span>
            </div>
          </div>
        </div>
      </div>

      {/* Scrapling & API Harvester Code Inspector */}
      {showScraplingModal && (
        <div className="almanac-ink-band p-4 text-xs font-mono-num space-y-2">
          <div className="font-sans font-semibold text-[var(--color-sheet)] flex items-center justify-between">
            <span>
              D4Vinci/Scrapling v0.5.1 + Qualigeo + EUIPO GIview + Multi-Platform Social Harvester (LinkedIn, X, Reddit)
            </span>
            <a
              href="https://github.com/D4Vinci/Scrapling"
              target="_blank"
              rel="noreferrer"
              className="underline text-[var(--color-sheet)] flex items-center gap-1"
            >
              github.com/D4Vinci/Scrapling <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          <pre className="overflow-x-auto p-3 bg-black/30 text-[11px] leading-relaxed">
{`# scripts/build_gi_terroir_and_social_scrapling.py
# Live execution via .venv/Scripts/python.exe with D4Vinci/Scrapling (v0.5.1) + curl_cffi TLS impersonation:
from scrapling.fetchers import Fetcher
import curl_cffi.requests as creq

# 1. Qualigeo (qualigeo.eu) PDO/PGI/TSG Product Sheets & Disciplinari (NOVA 1-3 vs. NOVA 4)
sheet = Fetcher.get("https://www.qualigeo.eu/prodotto-qualigeo/lenticchia-di-altamura-igp/")
cards = Fetcher.get("https://www.qualigeo.eu/risultati/?categoria=food&tipologia=dop")

# 2. EUIPO GIview Union Register REST API (tmdn.org/giview — 6,063 GI records & 406 categories)
gi_resp = creq.post("https://www.tmdn.org/giview/api/search/union_register",
                    json={"pageNumber": 1, "pageSize": 100, "searchCriteria": {"productTypes": ["FOOD"]}},
                    impersonate="chrome")

# 3. Multi-Platform Consumer Trends (LinkedIn /posts, X/Twitter x.com, Reddit r/nutrition) via Scrapling
li_feed = Fetcher.get('https://news.google.com/rss/search?q=site:linkedin.com/posts+("sustainable+diet"+OR+"plant-based"+OR+"ultra-processed")')
x_feed  = Fetcher.get('https://news.google.com/rss/search?q=site:x.com+("ultra-processed+food"+OR+"plant-based"+OR+"Nutri-Score")')`}
          </pre>
        </div>
      )}

      {/* Row 1: Intention-to-Plate Cascade + Digital Infodemiology Trajectory */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-6 almanac-sheet p-5">
          <div className="pb-2.5 mb-3 rule-firm flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold flex items-center gap-2">
                <Activity className="w-4 h-4" />
                Plate III-A. The 5-stage intention-to-plate behavioral cascade ([{activeProfile.country_code}]{' '}
                {activeProfile.country_name})
              </h3>
              <p className="almanac-label">
                Quantifies where consumer ambition drops off between digital search curiosity (Stage 1), stated
                sustainability intent (Stage 2), price survival (Stage 3), retail basket (Stage 4), and actual dietary
                adherence (Stage 5).
              </p>
            </div>
            <a
              href={assetUrl('behavioral_cascade_blueprint.html')}
              target="_blank"
              rel="noopener noreferrer"
              className="almanac-btn text-xs flex items-center gap-1.5"
              title="Open publication-grade editorial vector cascade blueprint"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Editorial Vector Blueprint</span>
            </a>
          </div>
          <div className="h-80 w-full">
            <ReactECharts option={cascadeChartOption} style={{ height: '100%', width: '100%' }} notMerge={true} />
          </div>
        </div>

        <div className="xl:col-span-6 almanac-sheet p-5">
          <div className="pb-2.5 mb-3 rule-firm">
            <h3 className="text-base font-semibold flex items-center gap-2">
              <TrendingUp className="w-4 h-4" />
              Plate III-B. Digital attention vs. clean-label bifurcation (2019–2025)
            </h3>
            <p className="almanac-label">
              Shows the post-2022 surge in NOVA 4 ultra-processed health concern alongside the bifurcation between
              extruded meat-analogue fatigue and steady whole-food legume/plant growth.
            </p>
          </div>
          <div className="h-80 w-full">
            {activeLongitudinal.length > 0 ? (
              <ReactECharts option={infodemiologyChartOption} style={{ height: '100%', width: '100%' }} notMerge={true} />
            ) : (
              <div className="h-full flex items-center justify-center p-4 almanac-well text-xs text-center text-[var(--color-muted)]">
                Annual longitudinal attention trajectories are bundled inside the Track B composite pulse archive and omitted in this Track A release; 8-country behavioral cascade metrics above remain active.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Row 1B: 5-Barrier Decomposition & Behavioral Lever Simulator */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-7 almanac-sheet p-5">
          <div className="pb-2.5 mb-3 rule-firm">
            <h3 className="text-base font-semibold flex flex-wrap items-center gap-2">
              <Filter className="w-4 h-4 text-[var(--color-accent)]" />
              Plate III-A2. Consumer Friction Decomposition ([{activeProfile.country_code}] {activeProfile.country_name})
              <DataNatureBadge nature="Estimated" label="Eurobarometer / BEUC" />
            </h3>
            <p className="almanac-label">
              Identifies which structural friction dominates between stated sustainable-diet intent and actual plate adherence.
            </p>
          </div>
          <div className="h-64 w-full">
            <ReactECharts option={barrierChartOption} style={{ height: '100%', width: '100%' }} notMerge={true} />
          </div>
        </div>

        <div className="xl:col-span-5 almanac-sheet p-5 flex flex-col justify-between space-y-3">
          <div className="pb-2.5 rule-firm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold flex items-center gap-1.5">
                <SlidersHorizontal className="w-4 h-4 text-[var(--color-accent)]" />
                Behavioral Intervention Simulator
                <DataNatureBadge nature="Simulated" />
              </h3>
              <button
                type="button"
                onClick={() => {
                  setSimPriceCutPct(0);
                  setSimTrustGainPct(0);
                }}
                className="almanac-btn text-[11px] flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>
            </div>
            <p className="almanac-label mt-0.5">
              Elasticity-calibrated what-if projection using {activeProfile.country_code} healthy own-price elasticity (ε={activeProfile.price_elasticity_healthy}) and clean-label distrust ({activeProfile.barrier_clean_label_distrust_pct}%).
            </p>
          </div>

          <div className="space-y-3 text-xs">
            <label className="block space-y-1">
              <div className="flex justify-between font-mono-num">
                <span>Healthy Food Price Wedge Reduction (VAT / Voucher)</span>
                <span className="font-bold text-[var(--color-accent)]">−{simPriceCutPct}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={30}
                value={simPriceCutPct}
                onChange={(e) => setSimPriceCutPct(Number(e.target.value))}
                className="w-full accent-[#8a1253]"
              />
            </label>

            <label className="block space-y-1">
              <div className="flex justify-between font-mono-num">
                <span>Clean-Label / Terroir Trust Gain (NOVA &amp; GI Reformulation)</span>
                <span className="font-bold text-[#0d9488]">+{simTrustGainPct}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={30}
                value={simTrustGainPct}
                onChange={(e) => setSimTrustGainPct(Number(e.target.value))}
                className="w-full accent-[#0d9488]"
              />
            </label>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--color-rule)] text-center">
            <div className="almanac-well p-2">
              <div className="almanac-label text-[10px]">Stage 3 Price Survival</div>
              <div className="text-sm font-mono-num font-bold text-[var(--color-ink)]">
                {simStage3}%
              </div>
              <div className="text-[10px] font-mono-num text-[#0d9488]">
                +{(simStage3 - activeProfile.stage3_affordability_surviving_pct).toFixed(1)} pts
              </div>
            </div>
            <div className="almanac-well p-2">
              <div className="almanac-label text-[10px]">Stage 4 Retail Basket</div>
              <div className="text-sm font-mono-num font-bold text-[var(--color-ink)]">
                {simStage4}%
              </div>
              <div className="text-[10px] font-mono-num text-[#0d9488]">
                +{(simStage4 - activeProfile.stage4_retail_basket_purchase_pct).toFixed(1)} pts
              </div>
            </div>
            <div className="almanac-well p-2">
              <div className="almanac-label text-[10px]">Stage 5 EFSA Plate</div>
              <div className="text-sm font-mono-num font-bold text-[var(--color-accent)]">
                {simStage5}%
              </div>
              <div className="text-[10px] font-mono-num text-[#0d9488]">
                +{(simStage5 - activeProfile.stage5_efsa_Guideline_adherence_pct).toFixed(1)} pts
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Row 2: Cross-Country Behavioral Barrier Matrix (Wikimedia 106-mo stream consolidated into Plate III-H) */}
      <div className="almanac-sheet p-5">
        <div className="pb-2.5 mb-3 rule-firm flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold flex items-center gap-2">
              <Search className="w-4 h-4" />
              Cross-national behavioral barriers & price elasticities (click row to inspect)
            </h3>
            <p className="almanac-label">
              Compares why consumers fail to translate sustainable diet intentions into daily practice across 8
              jurisdictions. Multilingual 106-month Wikimedia attention trends now live in <strong>Plate III-H (Tab 2)</strong> below.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="almanac-table">
            <thead>
              <tr>
                <th>Jurisdiction</th>
                <th className="text-right">Stated intent</th>
                <th className="text-right">Actual adherence</th>
                <th className="text-right">Price barrier</th>
                <th className="text-right">Clean-label distrust</th>
                <th className="text-right">Healthy ε (own-price)</th>
                <th className="text-right">Plant-meat ε</th>
                <th className="text-right">Search→Retail lag</th>
              </tr>
            </thead>
            <tbody>
              {pulseData.country_behavior_profiles.map((row) => {
                const isSelected = row.country_code === activeCountry;
                return (
                  <tr
                    key={row.country_code}
                    onClick={() => handleCountryChange(row.country_code)}
                    className={`cursor-pointer ${
                      isSelected ? 'bg-[var(--color-paper-2)] font-semibold' : 'hover:bg-[var(--color-paper-2)]'
                    }`}
                  >
                    <td className="font-semibold text-[var(--color-ink)]">
                      [{row.country_code}] {row.country_name}
                    </td>
                    <td className="num text-right">{row.stage2_stated_sustainability_intent_pct}%</td>
                    <td className="num text-right text-[var(--color-accent)]">
                      {row.stage5_efsa_Guideline_adherence_pct}%
                    </td>
                    <td className="num text-right">{row.barrier_price_pct}%</td>
                    <td className="num text-right">{row.barrier_clean_label_distrust_pct}%</td>
                    <td className="num text-right">{row.price_elasticity_healthy}</td>
                    <td className="num text-right text-[var(--color-accent)]">{row.price_elasticity_plant_meat}</td>
                    <td className="num text-right">
                      {row.optimal_lag_months}m (r={row.search_to_purchase_corr_r})
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Row 3: Live Social Discourse & Community Engagement Ledger (LinkedIn, X/Twitter, Reddit, HN, EU Policy) */}
      <div className="almanac-sheet p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-2.5 mb-3 rule-firm">
          <div>
            <h3 className="text-base font-semibold flex items-center gap-2">
              <MessageSquare className="w-4 h-4" />
              Plate III-D. Multi-platform social & industry discourse velocity ({filteredPosts.length} live posts via
              D4Vinci/Scrapling)
            </h3>
            <p className="almanac-label">
              Harvested across LinkedIn (/posts), X (Twitter), Reddit (r/nutrition, r/science), Hacker News Algolia, and
              European food policy monitors.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Filter className="w-3.5 h-3.5 text-[var(--color-muted)]" />
            <select
              value={selectedPlatform}
              onChange={(e) => setSelectedPlatform(e.target.value)}
              className="almanac-select"
            >
              <option value="ALL">All platforms ({pulseData.social_discourse_posts.length})</option>
              <option value="LinkedIn">LinkedIn (Professional & Industry Pulse)</option>
              <option value="X (Twitter)">X / Twitter (Consumer & Recall Stream)</option>
              <option value="Reddit">Reddit (r/nutrition & r/science)</option>
              <option value="EU Food Policy & GI Media">EU Food Policy & GI Media</option>
              <option value="Hacker News (Algolia API)">Hacker News (Algolia REST)</option>
            </select>

            <select
              value={selectedFrame}
              onChange={(e) => setSelectedFrame(e.target.value)}
              className="almanac-select"
            >
              <option value="ALL">All behavioral frames</option>
              <option value="Cardiometabolic & NOVA 4 Health Risk">Cardiometabolic & NOVA 4 Health Risk</option>
              <option value="Dietary Transition & Protein Shift">Dietary Transition & Protein Shift</option>
              <option value="Price & Affordability Barrier">Price & Affordability Barrier</option>
              <option value="Planetary & Climate Footprint">Planetary & Climate Footprint</option>
              <option value="Sensory & Clean-Label Scepticism">Sensory & Clean-Label Scepticism</option>
            </select>
          </div>
        </div>

        {pulseData.social_discourse_posts.length > 0 ? (
          <div className="overflow-x-auto max-h-80">
            <table className="almanac-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Platform</th>
                  <th>Behavioral frame</th>
                  <th>Post / thread headline & direct link</th>
                  <th className="text-right">Engagement</th>
                  <th className="text-right">Comments</th>
                  <th className="text-right">Velocity score</th>
                </tr>
              </thead>
              <tbody>
                {filteredPosts.map((post) => (
                  <tr key={post.post_id}>
                    <td className="num text-xs whitespace-nowrap">{post.created_date}</td>
                    <td className="text-xs font-semibold">{post.platform || 'Hacker News (Algolia API)'}</td>
                    <td className="text-xs font-semibold text-[var(--color-accent)]">{post.behavioral_frame}</td>
                    <td>
                      <a
                        href={post.source_url}
                        target="_blank"
                        rel="noreferrer"
                        className="font-semibold text-[var(--color-ink)] hover:text-[var(--color-accent)] hover:underline inline-flex items-center gap-1"
                      >
                        {post.title}
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    </td>
                    <td className="num text-right">{post.upvotes_points.toLocaleString()}</td>
                    <td className="num text-right">{post.comments_count.toLocaleString()}</td>
                    <td className="num text-right font-semibold text-[var(--color-ink)]">
                      {post.engagement_velocity.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-3 almanac-well text-xs text-[var(--color-muted)]">
            Social and news-feed headlines (Hacker News / RSS) are excluded from the Track A distribution under third-party publisher and API terms.
          </div>
        )}
      </div>

      {/* Geographical Indications (PDO / PGI / TSG) consolidated into Section I & Section IV to avoid repetition */}
      <div className="almanac-well px-4 py-2.5 text-xs text-[var(--color-muted)] flex flex-wrap items-center justify-between gap-2">
        <span>
          <strong>GI Terroir Anchor Cross-Reference:</strong> The 6,845 EUIPO GIview &amp; Qualigeo records and 50,763 statutory municipalities
          are consolidated in <strong>Section I (Plate I)</strong> &amp; <strong>Section IV (Full Cartography)</strong> to keep Section III strictly non-redundant.
        </span>
      </div>

      {/* Plate III-G: Open-Government Empirical Consumer Behavior (MAPA Channels & Lifecycles, Eurostat EHIS, ISTAT, DEFRA) */}
      <ConsumerRealBehaviorPlate selectedCountry={activeCountry} />

      {/* Plate III-H: Live Multi-Source Big-Data Consumer Diet Trends (OFF/Open Prices, Wikimedia, Eurostat EHIS/HICP, FAOSTAT, OpenAlex) */}
      <ConsumerBigDataTrendsPlate selectedCountry={activeCountry} />

      {/* Plate III-F: Independent Track A/B Empirical Microdata & Cohort Grounding (MTUS, NHANES, GCNF, ESS) */}
      <EmpiricalSocialMicrodataPlate selectedCountry={activeCountry} />
    </div>
  );
}
