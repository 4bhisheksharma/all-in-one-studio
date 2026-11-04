import NepaliDate, { dateConfigMap } from 'nepali-date-converter';

export interface DateDetails {
  year: number;
  month: number; // 1-12
  day: number; // 1-32
  dayOfWeek: number; // 0 = Sunday, 6 = Saturday
  dayNameEn: string;
  dayNameNp: string;
  monthNameEn: string;
  monthNameNp: string;
  formattedStandard: string; // YYYY-MM-DD
  formattedLongEn: string; // e.g. 13 April 2024, Saturday
  formattedLongNp: string; // e.g. २०८१ बैशाख ०१, शनिबार
  formattedDevanagari: string; // e.g. २०८१-०१-०१
}

export interface BidirectionalConversionResult {
  bs: DateDetails;
  ad: DateDetails;
}

export interface CalendarDayCell {
  bsDay: number;
  adDay: number;
  adMonth: number;
  adYear: number;
  dayOfWeek: number;
  isToday: boolean;
}

export interface DateDifferenceResult {
  totalDays: number;
  years: number;
  months: number;
  days: number;
  isPast: boolean;
}

export interface AgeCalculationResult {
  years: number;
  months: number;
  days: number;
  totalDays: number;
  dayBornEn: string;
  dayBornNp: string;
  nextBirthdayDays: number;
}

export const MIN_BS_YEAR = 2000;
export const MAX_BS_YEAR = 2090;
export const MIN_AD_YEAR = 1944;
export const MAX_AD_YEAR = 2033;

export const NEPALI_MONTHS = [
  { id: 1, nameEn: 'Baisakh', nameNp: 'बैशाख', shortEn: 'Bai', shortNp: 'बै' },
  { id: 2, nameEn: 'Jestha', nameNp: 'जेठ', shortEn: 'Jes', shortNp: 'जे' },
  { id: 3, nameEn: 'Ashadh', nameNp: 'असार', shortEn: 'Ash', shortNp: 'अ' },
  { id: 4, nameEn: 'Shrawan', nameNp: 'साउन', shortEn: 'Shr', shortNp: 'सा' },
  { id: 5, nameEn: 'Bhadra', nameNp: 'भदौ', shortEn: 'Bha', shortNp: 'भ' },
  { id: 6, nameEn: 'Ashwin', nameNp: 'असोज', shortEn: 'Asw', shortNp: 'अ' },
  { id: 7, nameEn: 'Kartik', nameNp: 'कात्तिक', shortEn: 'Kar', shortNp: 'का' },
  { id: 8, nameEn: 'Mangsir', nameNp: 'मंसिर', shortEn: 'Man', shortNp: 'मं' },
  { id: 9, nameEn: 'Poush', nameNp: 'पुष', shortEn: 'Pou', shortNp: 'पु' },
  { id: 10, nameEn: 'Magh', nameNp: 'माघ', shortEn: 'Mag', shortNp: 'मा' },
  { id: 11, nameEn: 'Falgun', nameNp: 'फागुन', shortEn: 'Fal', shortNp: 'फा' },
  { id: 12, nameEn: 'Chaitra', nameNp: 'चैत', shortEn: 'Cha', shortNp: 'चै' },
] as const;

export const GREGORIAN_MONTHS = [
  { id: 1, nameEn: 'January', nameNp: 'जनवरी', shortEn: 'Jan', shortNp: 'जन' },
  { id: 2, nameEn: 'February', nameNp: 'फेब्रुअरी', shortEn: 'Feb', shortNp: 'फेब' },
  { id: 3, nameEn: 'March', nameNp: 'मार्च', shortEn: 'Mar', shortNp: 'मार्च' },
  { id: 4, nameEn: 'April', nameNp: 'अप्रिल', shortEn: 'Apr', shortNp: 'अप्रि' },
  { id: 5, nameEn: 'May', nameNp: 'मे', shortEn: 'May', shortNp: 'मे' },
  { id: 6, nameEn: 'June', nameNp: 'जुन', shortEn: 'Jun', shortNp: 'जुन' },
  { id: 7, nameEn: 'July', nameNp: 'जुलाई', shortEn: 'Jul', shortNp: 'जुल' },
  { id: 8, nameEn: 'August', nameNp: 'अगस्ट', shortEn: 'Aug', shortNp: 'अग' },
  { id: 9, nameEn: 'September', nameNp: 'सेप्टेम्बर', shortEn: 'Sep', shortNp: 'सेप' },
  { id: 10, nameEn: 'October', nameNp: 'अक्टोबर', shortEn: 'Oct', shortNp: 'अक्टो' },
  { id: 11, nameEn: 'November', nameNp: 'नोभेम्बर', shortEn: 'Nov', shortNp: 'नोभे' },
  { id: 12, nameEn: 'December', nameNp: 'डिसेम्बर', shortEn: 'Dec', shortNp: 'डिसे' },
] as const;

export const DAYS_OF_WEEK = [
  { id: 0, nameEn: 'Sunday', nameNp: 'आइतबार', shortEn: 'Sun', shortNp: 'आइत' },
  { id: 1, nameEn: 'Monday', nameNp: 'सोमबार', shortEn: 'Mon', shortNp: 'सोम' },
  { id: 2, nameEn: 'Tuesday', nameNp: 'मंगलबार', shortEn: 'Tue', shortNp: 'मंगल' },
  { id: 3, nameEn: 'Wednesday', nameNp: 'बुधबार', shortEn: 'Wed', shortNp: 'बुध' },
  { id: 4, nameEn: 'Thursday', nameNp: 'बिहीबार', shortEn: 'Thu', shortNp: 'बिही' },
  { id: 5, nameEn: 'Friday', nameNp: 'शुक्रबार', shortEn: 'Fri', shortNp: 'शुक्र' },
  { id: 6, nameEn: 'Saturday', nameNp: 'शनिबार', shortEn: 'Sat', shortNp: 'शनि' },
] as const;

const DEVANAGARI_DIGITS = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];

export function toDevanagariNumerals(value: number | string): string {
  return String(value).replace(/\d/g, (digit) => DEVANAGARI_DIGITS[Number(digit)] || digit);
}

const MONTH_CONFIG_KEYS = [
  'Baisakh',
  'Jestha',
  'Asar',
  'Shrawan',
  'Bhadra',
  'Aswin',
  'Kartik',
  'Mangsir',
  'Poush',
  'Magh',
  'Falgun',
  'Chaitra',
] as const;

export function getDaysInBsMonth(year: number, month: number): number {
  if (year < MIN_BS_YEAR || year > MAX_BS_YEAR || month < 1 || month > 12) {
    return 30;
  }
  const yearConfig = (dateConfigMap as Record<string, Record<string, number>>)[String(year)];
  if (!yearConfig) return 30;
  const key = MONTH_CONFIG_KEYS[month - 1];
  return yearConfig[key] || 30;
}

export function getDaysInAdMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function padZero(num: number): string {
  return String(num).padStart(2, '0');
}

function buildDateDetails(
  year: number,
  month: number,
  day: number,
  calendar: 'BS' | 'AD',
  dayOfWeek: number
): DateDetails {
  const dayNameEn = DAYS_OF_WEEK[dayOfWeek].nameEn;
  const dayNameNp = DAYS_OF_WEEK[dayOfWeek].nameNp;

  let monthNameEn = '';
  let monthNameNp = '';

  if (calendar === 'BS') {
    const m = NEPALI_MONTHS[month - 1] || NEPALI_MONTHS[0];
    monthNameEn = m.nameEn;
    monthNameNp = m.nameNp;
  } else {
    const m = GREGORIAN_MONTHS[month - 1] || GREGORIAN_MONTHS[0];
    monthNameEn = m.nameEn;
    monthNameNp = m.nameNp;
  }

  const formattedStandard = `${year}-${padZero(month)}-${padZero(day)}`;
  const formattedLongEn = `${day} ${monthNameEn} ${year}, ${dayNameEn}`;
  const formattedLongNp = `${toDevanagariNumerals(year)} ${monthNameNp} ${toDevanagariNumerals(padZero(day))}, ${dayNameNp}`;
  const formattedDevanagari = `${toDevanagariNumerals(year)}-${toDevanagariNumerals(padZero(month))}-${toDevanagariNumerals(padZero(day))}`;

  return {
    year,
    month,
    day,
    dayOfWeek,
    dayNameEn,
    dayNameNp,
    monthNameEn,
    monthNameNp,
    formattedStandard,
    formattedLongEn,
    formattedLongNp,
    formattedDevanagari,
  };
}

export class NepaliDateService {
  /**
   * Convert Bikram Sambat (BS) date to Gregorian (AD) date.
   * @param bsYear Bikram Sambat Year (e.g. 2081)
   * @param bsMonth Bikram Sambat Month (1-12)
   * @param bsDay Bikram Sambat Day (1-32)
   */
  static convertBsToAd(bsYear: number, bsMonth: number, bsDay: number): BidirectionalConversionResult {
    if (bsYear < MIN_BS_YEAR || bsYear > MAX_BS_YEAR) {
      throw new Error(`BS Year must be between ${MIN_BS_YEAR} and ${MAX_BS_YEAR}`);
    }
    const maxDays = getDaysInBsMonth(bsYear, bsMonth);
    const safeDay = Math.max(1, Math.min(bsDay, maxDays));

    const nepaliDate = new NepaliDate(bsYear, bsMonth - 1, safeDay);
    const jsDate = nepaliDate.toJsDate();

    const adYear = jsDate.getFullYear();
    const adMonth = jsDate.getMonth() + 1;
    const adDay = jsDate.getDate();
    const dayOfWeek = jsDate.getDay();

    const bsDetails = buildDateDetails(bsYear, bsMonth, safeDay, 'BS', dayOfWeek);
    const adDetails = buildDateDetails(adYear, adMonth, adDay, 'AD', dayOfWeek);

    return { bs: bsDetails, ad: adDetails };
  }

  /**
   * Convert Gregorian (AD) date to Bikram Sambat (BS) date.
   * @param adYear Gregorian Year (e.g. 2024)
   * @param adMonth Gregorian Month (1-12)
   * @param adDay Gregorian Day (1-31)
   */
  static convertAdToBs(adYear: number, adMonth: number, adDay: number): BidirectionalConversionResult {
    const maxDays = getDaysInAdMonth(adYear, adMonth);
    const safeDay = Math.max(1, Math.min(adDay, maxDays));

    const jsDate = new Date(adYear, adMonth - 1, safeDay);
    const dayOfWeek = jsDate.getDay();

    const nepaliDate = new NepaliDate(jsDate);
    const bsYear = nepaliDate.getYear();
    const bsMonth = nepaliDate.getMonth() + 1;
    const bsDay = nepaliDate.getDate();

    if (bsYear < MIN_BS_YEAR || bsYear > MAX_BS_YEAR) {
      throw new Error(`Date out of supported BS range (${MIN_BS_YEAR}-${MAX_BS_YEAR})`);
    }

    const bsDetails = buildDateDetails(bsYear, bsMonth, bsDay, 'BS', dayOfWeek);
    const adDetails = buildDateDetails(adYear, adMonth, safeDay, 'AD', dayOfWeek);

    return { bs: bsDetails, ad: adDetails };
  }

  /**
   * Get today's date in both BS and AD.
   */
  static getToday(): BidirectionalConversionResult {
    const now = new Date();
    return this.convertAdToBs(now.getFullYear(), now.getMonth() + 1, now.getDate());
  }

  /**
   * Calculate difference between two dates.
   */
  static calculateDateDifference(
    start: { year: number; month: number; day: number; isBs: boolean },
    end: { year: number; month: number; day: number; isBs: boolean }
  ): DateDifferenceResult {
    let d1: Date;
    let d2: Date;

    if (start.isBs) {
      d1 = new NepaliDate(start.year, start.month - 1, start.day).toJsDate();
    } else {
      d1 = new Date(start.year, start.month - 1, start.day);
    }

    if (end.isBs) {
      d2 = new NepaliDate(end.year, end.month - 1, end.day).toJsDate();
    } else {
      d2 = new Date(end.year, end.month - 1, end.day);
    }

    const isPast = d2.getTime() < d1.getTime();
    const diffTime = Math.abs(d2.getTime() - d1.getTime());
    const totalDays = Math.round(diffTime / (1000 * 60 * 60 * 24));

    const years = Math.floor(totalDays / 365.25);
    const remainingDays = totalDays - Math.floor(years * 365.25);
    const months = Math.floor(remainingDays / 30.4375);
    const days = Math.floor(remainingDays - months * 30.4375);

    return {
      totalDays,
      years,
      months,
      days,
      isPast,
    };
  }

  /**
   * Calculate age and birthday insights from date of birth.
   */
  static calculateAge(
    dob: { year: number; month: number; day: number; isBs: boolean }
  ): AgeCalculationResult {
    let birthDate: Date;
    if (dob.isBs) {
      birthDate = new NepaliDate(dob.year, dob.month - 1, dob.day).toJsDate();
    } else {
      birthDate = new Date(dob.year, dob.month - 1, dob.day);
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    birthDate.setHours(0, 0, 0, 0);

    const dayBornIndex = birthDate.getDay();
    const dayBornEn = DAYS_OF_WEEK[dayBornIndex].nameEn;
    const dayBornNp = DAYS_OF_WEEK[dayBornIndex].nameNp;

    const diffTime = today.getTime() - birthDate.getTime();
    const totalDays = Math.max(0, Math.round(diffTime / (1000 * 60 * 60 * 24)));

    let years = today.getFullYear() - birthDate.getFullYear();
    let months = today.getMonth() - birthDate.getMonth();
    let days = today.getDate() - birthDate.getDate();

    if (days < 0) {
      months -= 1;
      const prevMonthDays = new Date(today.getFullYear(), today.getMonth(), 0).getDate();
      days += prevMonthDays;
    }
    if (months < 0) {
      years -= 1;
      months += 12;
    }

    // Calculate days until next birthday
    const thisYearBirthday = new Date(today.getFullYear(), birthDate.getMonth(), birthDate.getDate());
    let nextBirthday = thisYearBirthday;
    if (thisYearBirthday.getTime() < today.getTime()) {
      nextBirthday = new Date(today.getFullYear() + 1, birthDate.getMonth(), birthDate.getDate());
    }
    const nextBirthdayDays = Math.round((nextBirthday.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

    return {
      years: Math.max(0, years),
      months: Math.max(0, months),
      days: Math.max(0, days),
      totalDays,
      dayBornEn,
      dayBornNp,
      nextBirthdayDays,
    };
  }

  /**
   * Generate calendar cells for a given BS Month.
   */
  static getBsMonthCalendar(bsYear: number, bsMonth: number): CalendarDayCell[] {
    const daysInMonth = getDaysInBsMonth(bsYear, bsMonth);
    const today = this.getToday();
    const cells: CalendarDayCell[] = [];

    for (let day = 1; day <= daysInMonth; day++) {
      const nepaliDate = new NepaliDate(bsYear, bsMonth - 1, day);
      const jsDate = nepaliDate.toJsDate();
      const isToday =
        today.bs.year === bsYear &&
        today.bs.month === bsMonth &&
        today.bs.day === day;

      cells.push({
        bsDay: day,
        adDay: jsDate.getDate(),
        adMonth: jsDate.getMonth() + 1,
        adYear: jsDate.getFullYear(),
        dayOfWeek: jsDate.getDay(),
        isToday,
      });
    }

    return cells;
  }
}
