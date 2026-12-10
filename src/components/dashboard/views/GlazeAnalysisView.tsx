"use client";

import { useMemo, useState } from 'react';
import {
    Area,
    Bar,
    BarChart,
    CartesianGrid,
    ComposedChart,
    Legend,
    Line,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from 'recharts';
import type { Theme, ThemeName } from '@/lib/themes';
import {
    glazeContrastText,
    glazePartColors,
    glazeTrendColor,
    glazeTrendDash,
    isMultiGlaze,
} from '@/lib/glaze-color';
import { SectionHeader } from '@/components/dashboard/SectionHeader';
import { CodewareStickyTitle } from '@/components/dashboard/CodewareStickyTitle';

export type GlazeCompareRow = {
    glaze: string;
    label: string;
    sampleDesc: string;
    metrics: {
        totalQtyp: number;
        totalQtycomp: number;
        totalScrap: number;
        totalReject: number;
        compRate: string;
        scrapRate: string;
        rejectRate: string;
    };
    topScrap: { rsn_desc: string; qty: number; percentage: string }[];
    topReject: { rsn_desc: string; qty: number; percentage: string }[];
};

export type DefectMatrixCell = { qty: number; rate: number };
export type DefectMatrixRow = {
    rsn_desc: string;
    totalQty: number;
    byGlaze: Record<string, DefectMatrixCell>;
};
export type DefectMatrix = {
    glazes: string[];
    rows: DefectMatrixRow[];
};

export type GlazeComparePayload = {
    ware: string;
    dateRange?: { minDate: string; maxDate: string };
    cpOptions?: string[];
    overall: {
        totalQtyp: number;
        totalQtycomp: number;
        totalScrap: number;
        totalReject: number;
        compRate: string;
        scrapRate: string;
        rejectRate: string;
    };
    glazes: GlazeCompareRow[];
    trendGlazes?: string[];
    yieldTrend?: Array<Record<string, string | number | null>>;
    scrapMatrix?: DefectMatrix;
    rejectMatrix?: DefectMatrix;
};

function TrendTooltip({
    active,
    payload,
    label,
    tipBg,
    tipBorder,
    colorMap,
}: {
    active?: boolean;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    payload?: any[];
    label?: string | number;
    tipBg: string;
    tipBorder: string;
    colorMap: Record<string, string>;
}) {
    if (!active || !payload?.length) return null;
    const seen = new Set<string>();
    const rows: { name: string; value: number; color: string }[] = [];
    for (const item of payload) {
        const name = String(item?.dataKey ?? item?.name ?? '');
        if (!name || seen.has(name)) continue;
        if (item?.stroke === 'none' || item?.fill?.startsWith?.('url(')) continue;
        // Skip halo underlays (wide neutral strokes without glaze hex)
        const stroke = String(item?.stroke || '');
        if (stroke.startsWith('rgba(') || stroke === '#fff' || stroke === '#ffffff') continue;
        const raw = item?.value;
        if (raw == null || typeof raw !== 'number') continue;
        seen.add(name);
        rows.push({
            name,
            value: raw,
            color: colorMap[name] || stroke || '#888',
        });
    }
    if (!rows.length) return null;
    rows.sort((a, b) => b.value - a.value);
    return (
        <div
            style={{
                backgroundColor: tipBg,
                borderRadius: 10,
                border: `1px solid ${tipBorder}`,
                boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
                padding: '8px 10px',
                fontSize: 12,
                fontWeight: 600,
                minWidth: 120,
            }}
        >
            <p style={{ margin: '0 0 6px', opacity: 0.7, fontSize: 11 }}>{String(label ?? '')}</p>
            <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 4 }}>
                {rows.map((row) => (
                    <li key={row.name} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <span style={{ width: 8, height: 8, borderRadius: 99, backgroundColor: row.color }} />
                            {row.name}
                        </span>
                        <span>{row.value.toFixed(1)}%</span>
                    </li>
                ))}
            </ul>
        </div>
    );
}

interface GlazeAnalysisViewProps {
    theme: Theme;
    currentTheme: ThemeName;
    selectedWare: string;
    glazePayload: GlazeComparePayload | null;
    glazeLoading?: boolean;
    glazeError?: string | null;
    glazeCpFilter: string;
    setGlazeCpFilter: (v: string) => void;
    analysisStartDate: string;
    setAnalysisStartDate: (d: string) => void;
    analysisEndDate: string;
    setAnalysisEndDate: (d: string) => void;
}

export function GlazeAnalysisView({
    theme,
    currentTheme,
    selectedWare,
    glazePayload,
    glazeLoading = false,
    glazeError = null,
    glazeCpFilter,
    setGlazeCpFilter,
    analysisStartDate,
    setAnalysisStartDate,
    analysisEndDate,
    setAnalysisEndDate,
}: GlazeAnalysisViewProps) {
    const [showReject, setShowReject] = useState(false);
    const [selectedGlaze, setSelectedGlaze] = useState<string | null>(null);
    const [hiddenTrend, setHiddenTrend] = useState<Record<string, boolean>>({});

    const chartData = useMemo(() => {
        return (glazePayload?.glazes || []).map((row) => ({
            name: row.glaze,
            yield: Number(row.metrics.compRate) || 0,
            scrap: Number(row.metrics.scrapRate) || 0,
            reject: Number(row.metrics.rejectRate) || 0,
            qtyp: row.metrics.totalQtyp,
        }));
    }, [glazePayload]);

    const trendGlazes = glazePayload?.trendGlazes || [];
    const yieldTrend = glazePayload?.yieldTrend || [];
    const defectMatrix = useMemo(
        () => (showReject ? glazePayload?.rejectMatrix : glazePayload?.scrapMatrix),
        [glazePayload, showReject],
    );
    const matrixMaxRate = useMemo(() => {
        if (!defectMatrix?.rows.length) return 0;
        let max = 0;
        for (const row of defectMatrix.rows) {
            for (const glaze of defectMatrix.glazes) {
                const rate = row.byGlaze[glaze]?.rate || 0;
                if (rate > max) max = rate;
            }
        }
        return max;
    }, [defectMatrix]);

    const cpOptions = useMemo(() => {
        const fromApi = glazePayload?.cpOptions || [];
        const set = new Set<string>(['ALL', ...fromApi]);
        if (glazeCpFilter && glazeCpFilter !== 'ALL') set.add(glazeCpFilter);
        return Array.from(set);
    }, [glazePayload, glazeCpFilter]);

    const focusedGlaze = useMemo(() => {
        if (!trendGlazes.length) return null;
        if (selectedGlaze && trendGlazes.includes(selectedGlaze)) return selectedGlaze;
        return trendGlazes[0];
    }, [trendGlazes, selectedGlaze]);

    const trendDomain = useMemo((): [number, number] => {
        let min = 100;
        let max = 0;
        let any = false;
        for (const point of yieldTrend) {
            for (const glaze of trendGlazes) {
                if (hiddenTrend[glaze]) continue;
                const v = point[glaze];
                if (typeof v !== 'number' || Number.isNaN(v)) continue;
                any = true;
                if (v < min) min = v;
                if (v > max) max = v;
            }
        }
        if (!any) return [0, 100];
        const pad = Math.max(2, (max - min) * 0.12);
        return [Math.max(0, Math.floor(min - pad)), Math.min(100, Math.ceil(max + pad))];
    }, [yieldTrend, trendGlazes, hiddenTrend]);

    const muted = currentTheme === 'dark' ? '#9ca3af' : '#6b7280';
    const tipBg = currentTheme === 'dark' ? '#141414' : '#fff';
    const tipBorder = currentTheme === 'dark' ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)';
    const gridStroke = currentTheme === 'dark' ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
    const darkBg = currentTheme === 'dark';

    const glazeColorMap = useMemo(() => {
        const map: Record<string, string> = {};
        for (const g of trendGlazes) {
            map[g] = glazeTrendColor(g, { darkBg });
        }
        for (const row of glazePayload?.glazes || []) {
            if (!map[row.glaze]) map[row.glaze] = glazeTrendColor(row.glaze, { darkBg });
        }
        return map;
    }, [trendGlazes, glazePayload, darkBg]);

    const toggleTrendGlaze = (glaze: string) => {
        setHiddenTrend((prev) => ({ ...prev, [glaze]: !prev[glaze] }));
    };

    return (
        <div className="animate-in fade-in duration-500 space-y-6">
            <CodewareStickyTitle
                theme={theme}
                kicker="Glaze Compare"
                title={selectedWare || 'Select a ware code'}
                subtitle={
                    selectedWare
                        ? 'เปรียบเทียบ yield / defect ของแต่ละน้ำเคลือบในรุ่นเดียวกัน'
                        : 'ค้นหารหัสรุ่น เช่น JRSB96'
                }
            />

            <div className={`${theme.cardBg} border ${theme.borderColor} p-4 sm:p-6 rounded-2xl shadow-lg`}>
                <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 sm:gap-3 w-full">
                    <div className={`flex items-center gap-2 px-3 py-2 ${theme.inputBg} rounded-xl border ${theme.borderColor}`}>
                        <span className={`text-xs font-bold ${theme.textMuted}`}>CP:</span>
                        <select
                            value={glazeCpFilter}
                            onChange={(e) => setGlazeCpFilter(e.target.value)}
                            className={`bg-transparent outline-none text-xs font-bold ${theme.textWhite} cursor-pointer`}
                            title="CP filter"
                        >
                            {cpOptions.map((cp) => (
                                <option
                                    key={cp}
                                    value={cp}
                                    className={currentTheme === 'dark' ? 'bg-[#141414]' : 'bg-white'}
                                >
                                    {cp}
                                </option>
                            ))}
                        </select>
                    </div>
                    <div className={`flex items-center gap-2 px-3 py-2 ${theme.inputBg} rounded-xl border ${theme.borderColor}`}>
                        <span className={`text-xs font-bold ${theme.textMuted}`}>From:</span>
                        <input
                            type="date"
                            value={analysisStartDate}
                            onChange={(e) => setAnalysisStartDate(e.target.value)}
                            style={{ colorScheme: currentTheme }}
                            className={`bg-transparent outline-none text-xs font-bold ${theme.textWhite} cursor-pointer`}
                            title="Start date"
                        />
                    </div>
                    <div className={`flex items-center gap-2 px-3 py-2 ${theme.inputBg} rounded-xl border ${theme.borderColor}`}>
                        <span className={`text-xs font-bold ${theme.textMuted}`}>To:</span>
                        <input
                            type="date"
                            value={analysisEndDate}
                            onChange={(e) => setAnalysisEndDate(e.target.value)}
                            style={{ colorScheme: currentTheme }}
                            className={`bg-transparent outline-none text-xs font-bold ${theme.textWhite} cursor-pointer`}
                            title="End date"
                        />
                    </div>
                    {selectedWare && glazeLoading && (
                        <p className={`text-xs font-bold ${theme.textMuted} animate-pulse`}>Updating…</p>
                    )}
                </div>
            </div>

            {!selectedWare && (
                <div className={`${theme.cardBg} border ${theme.borderColor} rounded-2xl p-8 text-center ${theme.textMuted} text-sm`}>
                    Search a ware code in the header (e.g. JRSB96) to compare its glaze variants.
                </div>
            )}

            {selectedWare && glazeError && (
                <div className={`${theme.cardBg} border border-red-500/40 rounded-2xl p-4 text-sm font-bold text-red-400`}>
                    {glazeError}
                </div>
            )}

            {selectedWare && glazeLoading && !glazePayload && (
                <div className="space-y-4 animate-pulse" aria-busy="true">
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                        {[1, 2, 3, 4].map((i) => (
                            <div key={i} className={`h-24 rounded-2xl border ${theme.borderColor} ${theme.inputBg}`} />
                        ))}
                    </div>
                    <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
                        <div className={`lg:col-span-2 h-[320px] rounded-2xl border ${theme.borderColor} ${theme.inputBg}`} />
                        <div className={`lg:col-span-3 h-[320px] rounded-2xl border ${theme.borderColor} ${theme.inputBg}`} />
                    </div>
                    <div className={`h-64 rounded-2xl border ${theme.borderColor} ${theme.inputBg}`} />
                </div>
            )}

            {glazePayload && (
                <>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                        {[
                            { label: 'Glazes', value: String(glazePayload.glazes.length) },
                            { label: 'Processed', value: glazePayload.overall.totalQtyp.toLocaleString() },
                            { label: 'Yield', value: `${glazePayload.overall.compRate}%` },
                            {
                                label: showReject ? 'Reject' : 'Scrap',
                                value: `${showReject ? glazePayload.overall.rejectRate : glazePayload.overall.scrapRate}%`,
                            },
                        ].map((card) => (
                            <div key={card.label} className={`${theme.cardBg} border ${theme.borderColor} rounded-2xl p-4 shadow-lg`}>
                                <p className={`text-[10px] font-bold uppercase ${theme.textMuted}`}>{card.label}</p>
                                <p className={`text-xl font-black ${theme.textWhite} mt-1`}>{card.value}</p>
                            </div>
                        ))}
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 min-w-0">
                        {/* 40% — stacked composition */}
                        <div className={`${theme.cardBg} border ${theme.borderColor} rounded-2xl p-4 sm:p-5 shadow-lg min-w-0 lg:col-span-2`}>
                            <SectionHeader
                                title="Composition by Glaze"
                                subtitle={`${glazePayload.ware} · Yield / Scrap / Reject`}
                                theme={theme}
                            />
                            <div className="h-[280px] sm:h-[320px] w-full min-w-0 mt-2">
                                <ResponsiveContainer width="100%" height="100%">
                                    <BarChart
                                        data={chartData}
                                        margin={{ top: 8, right: 4, left: -12, bottom: 4 }}
                                        barCategoryGap="18%"
                                    >
                                        <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                                        <XAxis
                                            dataKey="name"
                                            tick={{ fill: muted, fontSize: 10 }}
                                            axisLine={false}
                                            tickLine={false}
                                            interval={0}
                                            angle={chartData.length > 4 ? -28 : 0}
                                            textAnchor={chartData.length > 4 ? 'end' : 'middle'}
                                            height={chartData.length > 4 ? 48 : 28}
                                        />
                                        <YAxis
                                            domain={[0, 100]}
                                            tick={{ fill: muted, fontSize: 10 }}
                                            axisLine={false}
                                            tickLine={false}
                                            tickFormatter={(v) => `${v}%`}
                                            width={36}
                                        />
                                        <Tooltip
                                            cursor={{ fill: currentTheme === 'dark' ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)' }}
                                            contentStyle={{
                                                backgroundColor: tipBg,
                                                borderRadius: 10,
                                                border: `1px solid ${tipBorder}`,
                                                boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
                                                fontSize: 12,
                                            }}
                                            // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                            formatter={(value: any, name: any) => [`${Number(value).toFixed(1)}%`, name]}
                                            // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                            labelFormatter={(label: any) => `Glaze ${label}`}
                                        />
                                        <Legend
                                            verticalAlign="top"
                                            align="right"
                                            iconType="circle"
                                            iconSize={8}
                                            wrapperStyle={{ fontSize: 11, paddingBottom: 4 }}
                                        />
                                        <Bar
                                            dataKey="yield"
                                            name="Yield"
                                            stackId="comp"
                                            fill="#22c55e"
                                            radius={[0, 0, 0, 0]}
                                            onClick={(d) => {
                                                const name = (d as { name?: string })?.name;
                                                if (name) setSelectedGlaze(name);
                                            }}
                                            cursor="pointer"
                                        />
                                        <Bar
                                            dataKey="scrap"
                                            name="Scrap"
                                            stackId="comp"
                                            fill="#ef4444"
                                            onClick={(d) => {
                                                const name = (d as { name?: string })?.name;
                                                if (name) setSelectedGlaze(name);
                                            }}
                                            cursor="pointer"
                                        />
                                        <Bar
                                            dataKey="reject"
                                            name="Reject"
                                            stackId="comp"
                                            fill="#f97316"
                                            radius={[4, 4, 0, 0]}
                                            onClick={(d) => {
                                                const name = (d as { name?: string })?.name;
                                                if (name) setSelectedGlaze(name);
                                            }}
                                            cursor="pointer"
                                        />
                                    </BarChart>
                                </ResponsiveContainer>
                            </div>
                        </div>

                        {/* 60% — monthly yield trend */}
                        <div className={`${theme.cardBg} border ${theme.borderColor} rounded-2xl p-4 sm:p-5 shadow-lg min-w-0 lg:col-span-3`}>
                            <div className="flex flex-col gap-3 mb-1">
                                <SectionHeader
                                    title="Monthly Yield Trend"
                                    subtitle={
                                        focusedGlaze
                                            ? `Focus ${focusedGlaze} · click a glaze to emphasize`
                                            : 'Yield % by month'
                                    }
                                    theme={theme}
                                />
                                {trendGlazes.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5">
                                        {trendGlazes.map((glaze) => {
                                            const color = glazeColorMap[glaze] || glazeTrendColor(glaze, { darkBg });
                                            const parts = glazePartColors(glaze, { darkBg });
                                            const multi = isMultiGlaze(glaze);
                                            const hidden = !!hiddenTrend[glaze];
                                            const focused = focusedGlaze === glaze;
                                            const chipText = glazeContrastText(color);
                                            return (
                                                <button
                                                    key={glaze}
                                                    type="button"
                                                    onClick={() => {
                                                        setSelectedGlaze(glaze);
                                                        if (hidden) toggleTrendGlaze(glaze);
                                                    }}
                                                    onDoubleClick={() => toggleTrendGlaze(glaze)}
                                                    title={
                                                        multi
                                                            ? `Multi-glaze ${glaze} · click to focus · double-click to hide`
                                                            : 'Click to focus · double-click to hide'
                                                    }
                                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[10px] font-bold border transition-all ${
                                                        hidden ? 'opacity-35' : 'shadow-sm'
                                                    } ${multi ? 'border-dashed' : ''}`}
                                                    style={{
                                                        backgroundColor: hidden ? 'transparent' : focused ? color : `${color}22`,
                                                        borderColor: color,
                                                        color: hidden ? muted : focused ? chipText : color,
                                                    }}
                                                >
                                                    <span className="inline-flex h-2.5 w-2.5 shrink-0 overflow-hidden rounded-full ring-1 ring-black/15">
                                                        {parts.map((c, i) => (
                                                            <span
                                                                key={`${glaze}-${i}`}
                                                                className="h-full flex-1"
                                                                style={{ backgroundColor: c }}
                                                            />
                                                        ))}
                                                    </span>
                                                    {glaze}
                                                    {multi && (
                                                        <span className="text-[9px] opacity-80 font-black">×{parts.length}</span>
                                                    )}
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                            {yieldTrend.length === 0 || trendGlazes.length === 0 ? (
                                <p className={`text-xs ${theme.textMuted} mt-6`}>No monthly yield points in this range.</p>
                            ) : (
                                <div className="h-[280px] sm:h-[320px] w-full min-w-0">
                                    <ResponsiveContainer width="100%" height="100%">
                                        <ComposedChart data={yieldTrend} margin={{ top: 12, right: 12, left: -4, bottom: 4 }}>
                                            <defs>
                                                {trendGlazes.map((glaze) => {
                                                    const color = glazeColorMap[glaze] || glazeTrendColor(glaze, { darkBg });
                                                    return (
                                                        <linearGradient key={glaze} id={`trendFill-${glaze}`} x1="0" y1="0" x2="0" y2="1">
                                                            <stop offset="0%" stopColor={color} stopOpacity={0.22} />
                                                            <stop offset="100%" stopColor={color} stopOpacity={0.02} />
                                                        </linearGradient>
                                                    );
                                                })}
                                            </defs>
                                            <CartesianGrid strokeDasharray="4 4" stroke={gridStroke} vertical={false} />
                                            <XAxis
                                                dataKey="label"
                                                tick={{ fill: muted, fontSize: 11, fontWeight: 600 }}
                                                axisLine={false}
                                                tickLine={false}
                                                minTickGap={24}
                                            />
                                            <YAxis
                                                domain={trendDomain}
                                                tick={{ fill: muted, fontSize: 11, fontWeight: 600 }}
                                                axisLine={false}
                                                tickLine={false}
                                                tickFormatter={(v) => `${v}%`}
                                                width={42}
                                            />
                                            <Tooltip
                                                content={
                                                    <TrendTooltip
                                                        tipBg={tipBg}
                                                        tipBorder={tipBorder}
                                                        colorMap={glazeColorMap}
                                                    />
                                                }
                                            />
                                            {/* Soft fill under focused series only */}
                                            {focusedGlaze && !hiddenTrend[focusedGlaze] && (
                                                <Area
                                                    type="monotone"
                                                    dataKey={focusedGlaze}
                                                    stroke="none"
                                                    fill={`url(#trendFill-${focusedGlaze})`}
                                                    connectNulls
                                                    isAnimationActive={false}
                                                    legendType="none"
                                                    activeDot={false}
                                                />
                                            )}
                                            {/* Halo underlay for contrast, then solid stroke */}
                                            {trendGlazes.map((glaze) => {
                                                if (hiddenTrend[glaze]) return null;
                                                const focused = focusedGlaze === glaze;
                                                const halo = darkBg ? 'rgba(0,0,0,0.55)' : 'rgba(255,255,255,0.9)';
                                                return (
                                                    <Line
                                                        key={`${glaze}-halo`}
                                                        type="monotone"
                                                        dataKey={glaze}
                                                        stroke={halo}
                                                        strokeWidth={focused ? 7 : 5}
                                                        strokeDasharray={glazeTrendDash(glaze)}
                                                        strokeLinecap="round"
                                                        strokeLinejoin="round"
                                                        dot={false}
                                                        activeDot={false}
                                                        connectNulls
                                                        legendType="none"
                                                        isAnimationActive={false}
                                                    />
                                                );
                                            })}
                                            {trendGlazes.map((glaze) => {
                                                if (hiddenTrend[glaze]) return null;
                                                const color = glazeColorMap[glaze] || glazeTrendColor(glaze, { darkBg });
                                                const focused = focusedGlaze === glaze;
                                                const dash = glazeTrendDash(glaze);
                                                return (
                                                    <Line
                                                        key={glaze}
                                                        type="monotone"
                                                        dataKey={glaze}
                                                        name={glaze}
                                                        stroke={color}
                                                        strokeWidth={focused ? 3.5 : 2.5}
                                                        strokeOpacity={focused ? 1 : 0.82}
                                                        strokeDasharray={dash}
                                                        strokeLinecap="round"
                                                        strokeLinejoin="round"
                                                        dot={{
                                                            r: focused ? 5 : 4,
                                                            fill: color,
                                                            stroke: darkBg ? '#0a0a0a' : '#ffffff',
                                                            strokeWidth: 2,
                                                        }}
                                                        activeDot={{
                                                            r: 7,
                                                            fill: color,
                                                            stroke: darkBg ? '#fff' : '#111',
                                                            strokeWidth: 2,
                                                        }}
                                                        connectNulls
                                                    />
                                                );
                                            })}
                                        </ComposedChart>
                                    </ResponsiveContainer>
                                </div>
                            )}
                        </div>
                    </div>

                    <div className={`${theme.cardBg} border ${theme.borderColor} rounded-2xl shadow-lg overflow-hidden`}>
                        <div className="p-4 sm:p-6 pb-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <SectionHeader
                                title={`Defect × Glaze · ${showReject ? 'Reject' : 'Scrap'}`}
                                subtitle="Top defects across all glazes · rate vs processed qty"
                                theme={theme}
                            />
                            <button
                                type="button"
                                onClick={() => setShowReject((v) => !v)}
                                className={`text-[10px] px-3 py-1.5 rounded-lg border font-bold transition-all shrink-0 ${
                                    showReject
                                        ? 'bg-orange-500 text-white border-orange-600'
                                        : 'bg-red-500 text-white border-red-600'
                                }`}
                            >
                                Show {showReject ? 'Scrap' : 'Reject'}
                            </button>
                        </div>
                        {!defectMatrix || defectMatrix.rows.length === 0 ? (
                            <p className={`text-xs ${theme.textMuted} px-4 sm:px-6 pb-4`}>No defects in range.</p>
                        ) : (
                            <div className="overflow-x-auto pb-2">
                                <table className="w-full text-[11px] sm:text-xs min-w-[640px]">
                                    <thead>
                                        <tr className={`border-y ${theme.borderColor} ${theme.inputBg}`}>
                                            <th className={`text-left px-3 py-2 font-bold ${theme.textMuted} sticky left-0 ${theme.inputBg} z-10`}>
                                                Defect
                                            </th>
                                            {defectMatrix.glazes.map((g) => (
                                                <th
                                                    key={g}
                                                    className={`text-right px-2 py-2 font-bold ${theme.textMuted} whitespace-nowrap`}
                                                >
                                                    {g}
                                                </th>
                                            ))}
                                            <th className={`text-right px-3 py-2 font-bold ${theme.textMuted}`}>Qty</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {defectMatrix.rows.map((row) => (
                                            <tr key={row.rsn_desc} className={`border-b ${theme.borderColor}`}>
                                                <td
                                                    className={`px-3 py-2 font-medium ${theme.textSecondary} sticky left-0 ${theme.cardBg} z-10 max-w-[180px] truncate`}
                                                    title={row.rsn_desc}
                                                >
                                                    {row.rsn_desc}
                                                </td>
                                                {defectMatrix.glazes.map((g) => {
                                                    const cell = row.byGlaze[g];
                                                    const rate = cell?.rate || 0;
                                                    const qty = cell?.qty || 0;
                                                    const intensity = matrixMaxRate > 0 ? rate / matrixMaxRate : 0;
                                                    const bg = showReject
                                                        ? `rgba(249, 115, 22, ${0.08 + intensity * 0.45})`
                                                        : `rgba(239, 68, 68, ${0.08 + intensity * 0.45})`;
                                                    return (
                                                        <td
                                                            key={g}
                                                            className={`px-2 py-2 text-right font-bold tabular-nums ${
                                                                qty > 0 ? theme.textWhite : theme.textMuted
                                                            }`}
                                                            style={{ backgroundColor: qty > 0 ? bg : undefined }}
                                                            title={qty > 0 ? `${qty.toLocaleString()} pcs · ${rate}%` : '—'}
                                                        >
                                                            {qty > 0 ? `${rate.toFixed(2)}%` : '—'}
                                                        </td>
                                                    );
                                                })}
                                                <td className={`px-3 py-2 text-right font-bold ${theme.textSecondary} tabular-nums`}>
                                                    {row.totalQty.toLocaleString()}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>

                    <div className={`${theme.cardBg} border ${theme.borderColor} rounded-2xl shadow-lg overflow-hidden`}>
                        <div className="p-4 sm:p-6 pb-2">
                            <SectionHeader
                                title="Glaze variants"
                                subtitle="Click a row to focus that glaze on the trend chart"
                                theme={theme}
                            />
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-xs sm:text-sm">
                                <thead>
                                    <tr className={`border-y ${theme.borderColor} ${theme.inputBg}`}>
                                        <th className={`text-left px-3 py-2 font-bold ${theme.textMuted}`}>Glaze</th>
                                        <th className={`text-right px-3 py-2 font-bold ${theme.textMuted}`}>Proc</th>
                                        <th className={`text-right px-3 py-2 font-bold ${theme.textMuted}`}>Yield %</th>
                                        <th className={`text-right px-3 py-2 font-bold ${theme.textMuted}`}>Scrap %</th>
                                        <th className={`text-right px-3 py-2 font-bold ${theme.textMuted}`}>Reject %</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {glazePayload.glazes.map((row) => {
                                        const active = focusedGlaze === row.glaze || selectedGlaze === row.glaze;
                                        const multi = isMultiGlaze(row.glaze);
                                        const parts = glazePartColors(row.glaze, { darkBg });
                                        return (
                                            <tr
                                                key={row.glaze}
                                                onClick={() => setSelectedGlaze(row.glaze)}
                                                className={`border-b ${theme.borderColor} cursor-pointer transition-colors ${
                                                    active ? `${theme.accentBg}/10` : `hover:${theme.tableRowHover}`
                                                }`}
                                            >
                                                <td className={`px-3 py-2 font-bold ${theme.textWhite}`}>
                                                    <div className="flex items-center gap-2">
                                                        <span className="inline-flex h-2.5 w-3.5 shrink-0 overflow-hidden rounded-sm ring-1 ring-black/15">
                                                            {parts.map((c, i) => (
                                                                <span
                                                                    key={`${row.glaze}-sw-${i}`}
                                                                    className="h-full flex-1"
                                                                    style={{ backgroundColor: c }}
                                                                />
                                                            ))}
                                                        </span>
                                                        <span>{row.glaze}</span>
                                                        {multi && (
                                                            <span className={`text-[9px] px-1.5 py-0.5 rounded border border-dashed font-black ${theme.textMuted}`}>
                                                                multi ×{parts.length}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className={`text-[10px] font-medium ${theme.textMuted} truncate max-w-[220px]`} title={row.sampleDesc}>
                                                        {row.label}
                                                    </div>
                                                </td>
                                                <td className={`px-3 py-2 text-right ${theme.textSecondary}`}>
                                                    {row.metrics.totalQtyp.toLocaleString()}
                                                </td>
                                                <td className="px-3 py-2 text-right font-bold text-green-500">{row.metrics.compRate}</td>
                                                <td className="px-3 py-2 text-right font-bold text-red-500">{row.metrics.scrapRate}</td>
                                                <td className="px-3 py-2 text-right font-bold text-orange-500">{row.metrics.rejectRate}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </>
            )}
        </div>
    );
}
