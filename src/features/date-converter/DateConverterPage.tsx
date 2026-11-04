import React, { useState, useMemo } from 'react';
import {
  Calendar,
  ArrowRightLeft,
  Cake,
  Copy,
  Check,
  RotateCcw,
  CalendarDays,
  CalendarRange,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  NepaliDateService,
  NEPALI_MONTHS,
  GREGORIAN_MONTHS,
  DAYS_OF_WEEK,
  MIN_BS_YEAR,
  MAX_BS_YEAR,
  MIN_AD_YEAR,
  MAX_AD_YEAR,
  getDaysInBsMonth,
  getDaysInAdMonth,
  toDevanagariNumerals,
} from '@/services/date-converter/nepaliDateService';

type TabMode = 'bs-to-ad' | 'ad-to-bs' | 'difference' | 'age' | 'calendar';

export const DateConverterPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabMode>('bs-to-ad');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const today = useMemo(() => NepaliDateService.getToday(), []);

  // --- BS to AD state ---
  const [bsYear, setBsYear] = useState<number>(today.bs.year);
  const [bsMonth, setBsMonth] = useState<number>(today.bs.month);
  const [bsDay, setBsDay] = useState<number>(today.bs.day);

  // Max days in selected BS month
  const maxBsDays = useMemo(() => getDaysInBsMonth(bsYear, bsMonth), [bsYear, bsMonth]);
  const safeBsDay = Math.min(bsDay, maxBsDays);

  const bsToAdResult = useMemo(() => {
    try {
      return NepaliDateService.convertBsToAd(bsYear, bsMonth, safeBsDay);
    } catch {
      return null;
    }
  }, [bsYear, bsMonth, safeBsDay]);

  // --- AD to BS state ---
  const [adYear, setAdYear] = useState<number>(today.ad.year);
  const [adMonth, setAdMonth] = useState<number>(today.ad.month);
  const [adDay, setAdDay] = useState<number>(today.ad.day);

  const maxAdDays = useMemo(() => getDaysInAdMonth(adYear, adMonth), [adYear, adMonth]);
  const safeAdDay = Math.min(adDay, maxAdDays);

  const adToBsResult = useMemo(() => {
    try {
      return NepaliDateService.convertAdToBs(adYear, adMonth, safeAdDay);
    } catch {
      return null;
    }
  }, [adYear, adMonth, safeAdDay]);

  // --- Date Difference state ---
  const [diffStartIsBs, setDiffStartIsBs] = useState(true);
  const [diffStartYear, setDiffStartYear] = useState(today.bs.year);
  const [diffStartMonth, setDiffStartMonth] = useState(today.bs.month);
  const [diffStartDay, setDiffStartDay] = useState(today.bs.day);

  const [diffEndIsBs, setDiffEndIsBs] = useState(true);
  const [diffEndYear, setDiffEndYear] = useState(today.bs.year);
  const [diffEndMonth, setDiffEndMonth] = useState(Math.min(12, today.bs.month + 1));
  const [diffEndDay, setDiffEndDay] = useState(today.bs.day);

  const diffResult = useMemo(() => {
    try {
      return NepaliDateService.calculateDateDifference(
        { year: diffStartYear, month: diffStartMonth, day: diffStartDay, isBs: diffStartIsBs },
        { year: diffEndYear, month: diffEndMonth, day: diffEndDay, isBs: diffEndIsBs }
      );
    } catch {
      return null;
    }
  }, [
    diffStartYear,
    diffStartMonth,
    diffStartDay,
    diffStartIsBs,
    diffEndYear,
    diffEndMonth,
    diffEndDay,
    diffEndIsBs,
  ]);

  // --- Age Calculator state ---
  const [ageIsBs, setAgeIsBs] = useState(true);
  const [ageYear, setAgeYear] = useState(2055);
  const [ageMonth, setAgeMonth] = useState(1);
  const [ageDay, setAgeDay] = useState(1);

  const ageResult = useMemo(() => {
    try {
      return NepaliDateService.calculateAge({
        year: ageYear,
        month: ageMonth,
        day: ageDay,
        isBs: ageIsBs,
      });
    } catch {
      return null;
    }
  }, [ageYear, ageMonth, ageDay, ageIsBs]);

  // --- Calendar View state ---
  const [calYear, setCalYear] = useState<number>(today.bs.year);
  const [calMonth, setCalMonth] = useState<number>(today.bs.month);

  const calCells = useMemo(() => {
    try {
      return NepaliDateService.getBsMonthCalendar(calYear, calMonth);
    } catch {
      return [];
    }
  }, [calYear, calMonth]);

  const calMonthInfo = useMemo(
    () => NEPALI_MONTHS[calMonth - 1] || NEPALI_MONTHS[0],
    [calMonth]
  );

  const handleCopy = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    toast.success('Copied to clipboard');
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleSetBsToday = () => {
    setBsYear(today.bs.year);
    setBsMonth(today.bs.month);
    setBsDay(today.bs.day);
  };

  const handleSetAdToday = () => {
    setAdYear(today.ad.year);
    setAdMonth(today.ad.month);
    setAdDay(today.ad.day);
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-16">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#23232c] pb-5">
        <div>
          <h1 className="text-2xl font-bold text-zinc-100 flex items-center gap-2.5">
            <Calendar className="w-6 h-6 text-emerald-400" />
            BS ↔ AD Date Converter
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Bidirectional Bikram Sambat (नेपाली पात्रो) and Gregorian date conversion, age calculator, and calendar.
          </p>
        </div>

        {/* Today's Badge */}
        <div className="p-3 rounded-xl bg-[#141419] border border-[#23232c] flex items-center gap-3 shrink-0 shadow-sm">
          <div className="w-9 h-9 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 font-bold text-xs">
            आज
          </div>
          <div className="text-xs">
            <div className="font-semibold text-zinc-200">
              {today.bs.formattedLongNp}
            </div>
            <div className="text-[11px] text-zinc-400">
              {today.ad.formattedLongEn}
            </div>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[#23232c] pb-3">
        <button
          onClick={() => setActiveTab('bs-to-ad')}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            activeTab === 'bs-to-ad'
              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
              : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50'
          }`}
        >
          <ArrowRightLeft className="w-3.5 h-3.5" />
          <span>BS to AD (नेपाली ➔ English)</span>
        </button>

        <button
          onClick={() => setActiveTab('ad-to-bs')}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            activeTab === 'ad-to-bs'
              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
              : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50'
          }`}
        >
          <ArrowRightLeft className="w-3.5 h-3.5" />
          <span>AD to BS (English ➔ नेपाली)</span>
        </button>

        <button
          onClick={() => setActiveTab('difference')}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            activeTab === 'difference'
              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
              : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50'
          }`}
        >
          <CalendarRange className="w-3.5 h-3.5" />
          <span>Date Difference</span>
        </button>

        <button
          onClick={() => setActiveTab('age')}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            activeTab === 'age'
              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
              : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50'
          }`}
        >
          <Cake className="w-3.5 h-3.5" />
          <span>Age Calculator</span>
        </button>

        <button
          onClick={() => setActiveTab('calendar')}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            activeTab === 'calendar'
              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
              : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50'
          }`}
        >
          <CalendarDays className="w-3.5 h-3.5" />
          <span>Nepali Patro (पात्रो)</span>
        </button>
      </div>

      {/* Tab 1: BS to AD */}
      {activeTab === 'bs-to-ad' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Input Panel */}
          <div className="lg:col-span-5 p-5 rounded-2xl bg-[#141419] border border-[#23232c] space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#23232c]">
              <h2 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-emerald-400" />
                Bikram Sambat (BS) Input
              </h2>
              <button
                type="button"
                onClick={handleSetBsToday}
                className="text-[11px] text-emerald-400 hover:text-emerald-300 flex items-center gap-1 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Today</span>
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-medium text-zinc-300 block mb-1.5">
                  BS Year (वर्ष)
                </label>
                <select
                  value={bsYear}
                  onChange={(e) => setBsYear(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg bg-[#0e0e12] border border-zinc-700 text-zinc-100 text-xs focus:outline-hidden focus:border-emerald-500"
                >
                  {Array.from({ length: MAX_BS_YEAR - MIN_BS_YEAR + 1 }, (_, i) => MIN_BS_YEAR + i).map(
                    (y) => (
                      <option key={y} value={y}>
                        {y} BS ({toDevanagariNumerals(y)})
                      </option>
                    )
                  )}
                </select>
              </div>

              <div>
                <label className="text-xs font-medium text-zinc-300 block mb-1.5">
                  BS Month (महिना)
                </label>
                <select
                  value={bsMonth}
                  onChange={(e) => setBsMonth(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg bg-[#0e0e12] border border-zinc-700 text-zinc-100 text-xs focus:outline-hidden focus:border-emerald-500"
                >
                  {NEPALI_MONTHS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id}. {m.nameEn} ({m.nameNp})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-medium text-zinc-300 block mb-1.5">
                  BS Day (गते) — Max {maxBsDays} days
                </label>
                <select
                  value={safeBsDay}
                  onChange={(e) => setBsDay(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg bg-[#0e0e12] border border-zinc-700 text-zinc-100 text-xs focus:outline-hidden focus:border-emerald-500"
                >
                  {Array.from({ length: maxBsDays }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={d}>
                      {d} ({toDevanagariNumerals(d)})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Result Panel */}
          <div className="lg:col-span-7 p-6 rounded-2xl bg-[#141419] border border-[#23232c] space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-[#23232c]">
              <span className="text-xs uppercase tracking-wider font-semibold text-emerald-400">
                Converted Gregorian Date (AD)
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                {bsToAdResult?.ad.dayNameEn} ({bsToAdResult?.ad.dayNameNp})
              </span>
            </div>

            {bsToAdResult ? (
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-[#0e0e12] border border-zinc-800">
                  <div className="text-3xl font-extrabold text-zinc-100 tracking-tight">
                    {bsToAdResult.ad.formattedLongEn}
                  </div>
                  <div className="text-xs text-zinc-400 mt-1">
                    Equivalent to {bsToAdResult.bs.formattedLongNp}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3 rounded-lg bg-[#0e0e12] border border-zinc-800 flex items-center justify-between">
                    <div>
                      <div className="text-[10px] uppercase text-zinc-500 font-semibold">Standard AD (ISO)</div>
                      <div className="font-mono text-sm font-semibold text-zinc-200">
                        {bsToAdResult.ad.formattedStandard}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(bsToAdResult.ad.formattedStandard, 'ad-iso')}
                      className="p-1.5 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 transition-colors"
                      title="Copy"
                    >
                      {copiedKey === 'ad-iso' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                    </button>
                  </div>

                  <div className="p-3 rounded-lg bg-[#0e0e12] border border-zinc-800 flex items-center justify-between">
                    <div>
                      <div className="text-[10px] uppercase text-zinc-500 font-semibold">Full English Text</div>
                      <div className="text-xs font-semibold text-zinc-200 truncate max-w-[180px]">
                        {bsToAdResult.ad.formattedLongEn}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(bsToAdResult.ad.formattedLongEn, 'ad-full')}
                      className="p-1.5 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 transition-colors"
                      title="Copy"
                    >
                      {copiedKey === 'ad-full' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-rose-400">Failed to convert date.</p>
            )}
          </div>
        </div>
      )}

      {/* Tab 2: AD to BS */}
      {activeTab === 'ad-to-bs' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Input Panel */}
          <div className="lg:col-span-5 p-5 rounded-2xl bg-[#141419] border border-[#23232c] space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#23232c]">
              <h2 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-emerald-400" />
                Gregorian (AD) Input
              </h2>
              <button
                type="button"
                onClick={handleSetAdToday}
                className="text-[11px] text-emerald-400 hover:text-emerald-300 flex items-center gap-1 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Today</span>
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-medium text-zinc-300 block mb-1.5">
                  AD Year
                </label>
                <select
                  value={adYear}
                  onChange={(e) => setAdYear(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg bg-[#0e0e12] border border-zinc-700 text-zinc-100 text-xs focus:outline-hidden focus:border-emerald-500"
                >
                  {Array.from({ length: MAX_AD_YEAR - MIN_AD_YEAR + 1 }, (_, i) => MIN_AD_YEAR + i).map(
                    (y) => (
                      <option key={y} value={y}>
                        {y} AD
                      </option>
                    )
                  )}
                </select>
              </div>

              <div>
                <label className="text-xs font-medium text-zinc-300 block mb-1.5">
                  AD Month
                </label>
                <select
                  value={adMonth}
                  onChange={(e) => setAdMonth(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg bg-[#0e0e12] border border-zinc-700 text-zinc-100 text-xs focus:outline-hidden focus:border-emerald-500"
                >
                  {GREGORIAN_MONTHS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id}. {m.nameEn} ({m.nameNp})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-medium text-zinc-300 block mb-1.5">
                  AD Day — Max {maxAdDays} days
                </label>
                <select
                  value={safeAdDay}
                  onChange={(e) => setAdDay(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg bg-[#0e0e12] border border-zinc-700 text-zinc-100 text-xs focus:outline-hidden focus:border-emerald-500"
                >
                  {Array.from({ length: maxAdDays }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Result Panel */}
          <div className="lg:col-span-7 p-6 rounded-2xl bg-[#141419] border border-[#23232c] space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-[#23232c]">
              <span className="text-xs uppercase tracking-wider font-semibold text-emerald-400">
                Converted Bikram Sambat Date (BS)
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                {adToBsResult?.bs.dayNameNp} ({adToBsResult?.bs.dayNameEn})
              </span>
            </div>

            {adToBsResult ? (
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-[#0e0e12] border border-zinc-800">
                  <div className="text-3xl font-extrabold text-zinc-100 tracking-tight">
                    {adToBsResult.bs.formattedLongNp}
                  </div>
                  <div className="text-xs text-zinc-400 mt-1">
                    {adToBsResult.bs.formattedLongEn}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3 rounded-lg bg-[#0e0e12] border border-zinc-800 flex items-center justify-between">
                    <div>
                      <div className="text-[10px] uppercase text-zinc-500 font-semibold">Standard BS (ISO)</div>
                      <div className="font-mono text-sm font-semibold text-zinc-200">
                        {adToBsResult.bs.formattedStandard}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(adToBsResult.bs.formattedStandard, 'bs-iso')}
                      className="p-1.5 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 transition-colors"
                      title="Copy"
                    >
                      {copiedKey === 'bs-iso' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                    </button>
                  </div>

                  <div className="p-3 rounded-lg bg-[#0e0e12] border border-zinc-800 flex items-center justify-between">
                    <div>
                      <div className="text-[10px] uppercase text-zinc-500 font-semibold">Devanagari Format</div>
                      <div className="font-mono text-sm font-semibold text-zinc-200">
                        {adToBsResult.bs.formattedDevanagari}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(adToBsResult.bs.formattedDevanagari, 'bs-dev')}
                      className="p-1.5 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 transition-colors"
                      title="Copy"
                    >
                      {copiedKey === 'bs-dev' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-rose-400">Failed to convert date.</p>
            )}
          </div>
        </div>
      )}

      {/* Tab 3: Date Difference */}
      {activeTab === 'difference' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Start Date */}
            <div className="p-5 rounded-2xl bg-[#141419] border border-[#23232c] space-y-3">
              <div className="flex items-center justify-between pb-2 border-b border-[#23232c]">
                <h3 className="text-xs font-bold text-zinc-200 uppercase">From Date (सुरुको मिति)</h3>
                <div className="flex rounded-md border border-zinc-700 p-0.5 bg-[#0e0e12]">
                  <button
                    type="button"
                    onClick={() => setDiffStartIsBs(true)}
                    className={`px-2 py-0.5 text-[10px] font-semibold rounded ${
                      diffStartIsBs ? 'bg-emerald-500 text-black' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    BS
                  </button>
                  <button
                    type="button"
                    onClick={() => setDiffStartIsBs(false)}
                    className={`px-2 py-0.5 text-[10px] font-semibold rounded ${
                      !diffStartIsBs ? 'bg-emerald-500 text-black' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    AD
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[10px] text-zinc-400 block mb-1">Year</label>
                  <input
                    type="number"
                    value={diffStartYear}
                    onChange={(e) => setDiffStartYear(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#0e0e12] border border-zinc-700 text-xs text-zinc-100"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-zinc-400 block mb-1">Month (1-12)</label>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={diffStartMonth}
                    onChange={(e) => setDiffStartMonth(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#0e0e12] border border-zinc-700 text-xs text-zinc-100"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-zinc-400 block mb-1">Day</label>
                  <input
                    type="number"
                    min={1}
                    max={32}
                    value={diffStartDay}
                    onChange={(e) => setDiffStartDay(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#0e0e12] border border-zinc-700 text-xs text-zinc-100"
                  />
                </div>
              </div>
            </div>

            {/* End Date */}
            <div className="p-5 rounded-2xl bg-[#141419] border border-[#23232c] space-y-3">
              <div className="flex items-center justify-between pb-2 border-b border-[#23232c]">
                <h3 className="text-xs font-bold text-zinc-200 uppercase">To Date (अन्तिम मिति)</h3>
                <div className="flex rounded-md border border-zinc-700 p-0.5 bg-[#0e0e12]">
                  <button
                    type="button"
                    onClick={() => setDiffEndIsBs(true)}
                    className={`px-2 py-0.5 text-[10px] font-semibold rounded ${
                      diffEndIsBs ? 'bg-emerald-500 text-black' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    BS
                  </button>
                  <button
                    type="button"
                    onClick={() => setDiffEndIsBs(false)}
                    className={`px-2 py-0.5 text-[10px] font-semibold rounded ${
                      !diffEndIsBs ? 'bg-emerald-500 text-black' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    AD
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[10px] text-zinc-400 block mb-1">Year</label>
                  <input
                    type="number"
                    value={diffEndYear}
                    onChange={(e) => setDiffEndYear(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#0e0e12] border border-zinc-700 text-xs text-zinc-100"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-zinc-400 block mb-1">Month (1-12)</label>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={diffEndMonth}
                    onChange={(e) => setDiffEndMonth(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#0e0e12] border border-zinc-700 text-xs text-zinc-100"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-zinc-400 block mb-1">Day</label>
                  <input
                    type="number"
                    min={1}
                    max={32}
                    value={diffEndDay}
                    onChange={(e) => setDiffEndDay(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#0e0e12] border border-zinc-700 text-xs text-zinc-100"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Difference Result Card */}
          {diffResult && (
            <div className="p-6 rounded-2xl bg-[#141419] border border-[#23232c] text-center space-y-3">
              <span className="text-xs uppercase tracking-wider font-semibold text-emerald-400">
                Calculated Interval
              </span>
              <div className="text-3xl font-black text-zinc-100">
                {diffResult.totalDays} Days
              </div>
              <div className="text-xs text-zinc-400">
                Approximately {diffResult.years} years, {diffResult.months} months, and {diffResult.days} days
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 4: Age Calculator */}
      {activeTab === 'age' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 p-5 rounded-2xl bg-[#141419] border border-[#23232c] space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#23232c]">
              <h2 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
                <Cake className="w-4 h-4 text-emerald-400" />
                Date of Birth (जन्म मिति)
              </h2>
              <div className="flex rounded-md border border-zinc-700 p-0.5 bg-[#0e0e12]">
                <button
                  type="button"
                  onClick={() => setAgeIsBs(true)}
                  className={`px-2 py-0.5 text-[10px] font-semibold rounded ${
                    ageIsBs ? 'bg-emerald-500 text-black' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  BS
                </button>
                <button
                  type="button"
                  onClick={() => setAgeIsBs(false)}
                  className={`px-2 py-0.5 text-[10px] font-semibold rounded ${
                    !ageIsBs ? 'bg-emerald-500 text-black' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  AD
                </button>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-medium text-zinc-300 block mb-1">
                  Birth Year ({ageIsBs ? 'BS' : 'AD'})
                </label>
                <input
                  type="number"
                  value={ageYear}
                  onChange={(e) => setAgeYear(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg bg-[#0e0e12] border border-zinc-700 text-zinc-100 text-xs"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-zinc-300 block mb-1">
                  Birth Month ({ageIsBs ? 'महिना 1-12' : 'Month 1-12'})
                </label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={ageMonth}
                  onChange={(e) => setAgeMonth(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg bg-[#0e0e12] border border-zinc-700 text-zinc-100 text-xs"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-zinc-300 block mb-1">
                  Birth Day ({ageIsBs ? 'गते 1-32' : 'Day 1-31'})
                </label>
                <input
                  type="number"
                  min={1}
                  max={32}
                  value={ageDay}
                  onChange={(e) => setAgeDay(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg bg-[#0e0e12] border border-zinc-700 text-zinc-100 text-xs"
                />
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 p-6 rounded-2xl bg-[#141419] border border-[#23232c] space-y-4">
            <span className="text-xs uppercase tracking-wider font-semibold text-emerald-400">
              Age Breakdown
            </span>

            {ageResult ? (
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-[#0e0e12] border border-zinc-800">
                  <div className="text-3xl font-extrabold text-zinc-100">
                    {ageResult.years} Years, {ageResult.months} Months, {ageResult.days} Days
                  </div>
                  <div className="text-xs text-zinc-400 mt-1">
                    Total of {ageResult.totalDays.toLocaleString()} days lived
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3 rounded-lg bg-[#0e0e12] border border-zinc-800">
                    <div className="text-[10px] uppercase text-zinc-500 font-semibold">Day of Birth</div>
                    <div className="text-sm font-semibold text-zinc-200 mt-0.5">
                      {ageResult.dayBornEn} ({ageResult.dayBornNp})
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-[#0e0e12] border border-zinc-800">
                    <div className="text-[10px] uppercase text-zinc-500 font-semibold">Next Birthday</div>
                    <div className="text-sm font-semibold text-emerald-400 mt-0.5">
                      In {ageResult.nextBirthdayDays} days
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-rose-400">Invalid birth date entered.</p>
            )}
          </div>
        </div>
      )}

      {/* Tab 5: Monthly Calendar (Patro) */}
      {activeTab === 'calendar' && (
        <div className="p-6 rounded-2xl bg-[#141419] border border-[#23232c] space-y-5">
          {/* Calendar Month Header Controls */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pb-4 border-b border-[#23232c]">
            <div className="flex items-center gap-2">
              <select
                value={calYear}
                onChange={(e) => setCalYear(Number(e.target.value))}
                className="px-3 py-1.5 rounded-lg bg-[#0e0e12] border border-zinc-700 text-zinc-100 text-xs font-semibold focus:outline-hidden"
              >
                {Array.from({ length: MAX_BS_YEAR - MIN_BS_YEAR + 1 }, (_, i) => MIN_BS_YEAR + i).map(
                  (y) => (
                    <option key={y} value={y}>
                      {y} BS ({toDevanagariNumerals(y)})
                    </option>
                  )
                )}
              </select>

              <select
                value={calMonth}
                onChange={(e) => setCalMonth(Number(e.target.value))}
                className="px-3 py-1.5 rounded-lg bg-[#0e0e12] border border-zinc-700 text-zinc-100 text-xs font-semibold focus:outline-hidden"
              >
                {NEPALI_MONTHS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id}. {m.nameEn} ({m.nameNp})
                  </option>
                ))}
              </select>
            </div>

            <div className="text-sm font-bold text-zinc-200 flex items-center gap-2">
              <span>{calMonthInfo.nameNp}</span>
              <span className="text-zinc-500">•</span>
              <span>{calMonthInfo.nameEn}</span>
              <span className="text-emerald-400">{calYear} BS</span>
            </div>
          </div>

          {/* Days of week header */}
          <div className="grid grid-cols-7 gap-1 text-center">
            {DAYS_OF_WEEK.map((d) => (
              <div
                key={d.id}
                className={`py-2 text-[11px] font-bold uppercase rounded-md ${
                  d.id === 6 ? 'text-rose-400 bg-rose-500/10' : 'text-zinc-400 bg-[#0e0e12]'
                }`}
              >
                {d.shortNp} / {d.shortEn}
              </div>
            ))}
          </div>

          {/* Month Cells Grid */}
          <div className="grid grid-cols-7 gap-1">
            {/* Empty leading cells for first day alignment */}
            {calCells.length > 0 &&
              Array.from({ length: calCells[0].dayOfWeek }, (_, i) => (
                <div key={`empty-${i}`} className="min-h-[70px] p-2 rounded-lg bg-zinc-950/20" />
              ))}

            {calCells.map((cell) => {
              const isSaturday = cell.dayOfWeek === 6;
              return (
                <div
                  key={cell.bsDay}
                  className={`min-h-[70px] p-2.5 rounded-lg border flex flex-col justify-between transition-colors ${
                    cell.isToday
                      ? 'bg-emerald-500/10 border-emerald-500/40 ring-1 ring-emerald-500'
                      : isSaturday
                      ? 'bg-rose-500/5 border-rose-500/20'
                      : 'bg-[#0e0e12] border-zinc-800/80 hover:border-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`text-sm font-extrabold ${
                        cell.isToday
                          ? 'text-emerald-400'
                          : isSaturday
                          ? 'text-rose-400'
                          : 'text-zinc-100'
                      }`}
                    >
                      {cell.bsDay}
                    </span>
                    <span className="text-[10px] font-mono text-zinc-500">
                      {toDevanagariNumerals(cell.bsDay)}
                    </span>
                  </div>

                  <div className="text-[10px] text-zinc-500 flex items-center justify-end font-medium">
                    {cell.adDay} {GREGORIAN_MONTHS[cell.adMonth - 1]?.shortEn || cell.adMonth}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
