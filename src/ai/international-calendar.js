import { Platforms } from '../core/capabilities.js';
import { requireThat } from '../core/errors.js';
import { convertHourBetweenZones } from './channel-analyzer.js';

/**
 * MR AUTOPOST CLOUD — International Smart Editorial Calendar (Phase 06)
 *
 * - Views: annual (12 months), monthly, weekly, daily, list.
 * - Multi-country holidays, movable dates (Easter, Thanksgiving, etc.), and verifiable cultural events.
 * - Not limited to Peru: supports any IANA timezone, DST transitions, and multiple markets.
 * - Explains WHY to publish or NOT publish (relevance, audience fit, editorial sensitivity).
 * - Strictly respects owner-selected networks per content item.
 */

export function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year, month1Based) {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

/** Anonymous Gregorian / Meeus algorithm for Easter Sunday (UTC YYYY-MM-DD). */
export function computeEasterSunday(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Compute Nth weekday of a month (weekday: 0=Sun..6=Sat; nth: 1..5 or -1 for last). */
export function nthWeekdayOfMonth(year, month1Based, weekday, nth) {
  if (nth === -1) {
    const lastDay = daysInMonth(year, month1Based);
    const d = new Date(Date.UTC(year, month1Based - 1, lastDay));
    const diff = (d.getUTCDay() - weekday + 7) % 7;
    return `${year}-${String(month1Based).padStart(2, '0')}-${String(lastDay - diff).padStart(2, '0')}`;
  }
  const first = new Date(Date.UTC(year, month1Based - 1, 1));
  const offset = (weekday - first.getUTCDay() + 7) % 7;
  const day = 1 + offset + (nth - 1) * 7;
  return `${year}-${String(month1Based).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function addDaysIso(dateIso, deltaDays) {
  const d = new Date(`${dateIso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

/** Verifiable baseline international calendar dates (fixed + movable) for a given year. */
export function getBaselineInternationalHolidays(year, markets = ['GLOBAL']) {
  const marketSet = new Set(markets.map(m => String(m).toUpperCase()));
  const include = (country) => marketSet.has('GLOBAL') || marketSet.has(country);
  const easter = computeEasterSunday(year);
  const goodFriday = addDaysIso(easter, -2);
  const all = [
    { date: `${year}-01-01`, country: 'GLOBAL', name: 'Año Nuevo / New Year', movable: false, sensitivity: 'standard', themes: ['general', 'planning', 'retrospective'], source: 'iso-gregorian-calendar' },
    { date: goodFriday, country: 'GLOBAL', name: 'Viernes Santo / Good Friday', movable: true, sensitivity: 'solemn', themes: ['history', 'culture', 'reflection'], source: 'gregorian-easter-algorithm' },
    { date: easter, country: 'GLOBAL', name: 'Domingo de Pascua / Easter Sunday', movable: true, sensitivity: 'standard', themes: ['culture', 'family', 'history'], source: 'gregorian-easter-algorithm' },
    { date: `${year}-05-01`, country: 'GLOBAL', name: 'Día Internacional del Trabajo', movable: false, sensitivity: 'standard', themes: ['society', 'economy', 'technology'], source: 'ilo-international-calendar' },
    { date: nthWeekdayOfMonth(year, 5, 1, -1), country: 'US', name: 'Memorial Day (US)', movable: true, sensitivity: 'solemn', themes: ['history', 'remembrance'], source: 'us-federal-holidays' },
    { date: `${year}-07-04`, country: 'US', name: 'Independence Day (US)', movable: false, sensitivity: 'standard', themes: ['history', 'culture', 'us'], source: 'us-federal-holidays' },
    { date: `${year}-07-28`, country: 'PE', name: 'Fiestas Patrias (Perú)', movable: false, sensitivity: 'standard', themes: ['history', 'culture', 'peru'], source: 'peru-official-calendar' },
    { date: nthWeekdayOfMonth(year, 9, 1, 1), country: 'US', name: 'Labor Day (US)', movable: true, sensitivity: 'standard', themes: ['economy', 'work', 'tech'], source: 'us-federal-holidays' },
    { date: `${year}-09-16`, country: 'MX', name: 'Día de la Independencia (México)', movable: false, sensitivity: 'standard', themes: ['history', 'culture', 'mexico'], source: 'mexico-official-calendar' },
    { date: `${year}-10-12`, country: 'ES', name: 'Fiesta Nacional de España', movable: false, sensitivity: 'standard', themes: ['history', 'culture', 'spain'], source: 'spain-boe-calendar' },
    { date: `${year}-10-31`, country: 'GLOBAL', name: 'Halloween / Noche de Misterio', movable: false, sensitivity: 'standard', themes: ['mystery', 'documentary', 'culture', 'entertainment'], source: 'cultural-calendar' },
    { date: `${year}-11-02`, country: 'MX', name: 'Día de Muertos (México)', movable: false, sensitivity: 'solemn', themes: ['culture', 'history', 'mystery'], source: 'mexico-official-calendar' },
    { date: nthWeekdayOfMonth(year, 11, 4, 4), country: 'US', name: 'Thanksgiving (US)', movable: true, sensitivity: 'standard', themes: ['family', 'culture', 'us'], source: 'us-federal-holidays' },
    { date: `${year}-12-25`, country: 'GLOBAL', name: 'Navidad / Christmas', movable: false, sensitivity: 'standard', themes: ['culture', 'family', 'reflection'], source: 'iso-gregorian-calendar' }
  ];

  return all.filter(item => item.country === 'GLOBAL' || include(item.country));
}

const DEFAULT_PLATFORM_HOURS_UTC = Object.freeze({
  facebook: [17, 23],
  instagram: [16, 22],
  youtube: [18, 21],
  tiktok: [19, 23]
});

export class InternationalCalendar {
  constructor({ nowFn = () => new Date() } = {}) {
    this.nowFn = nowFn;
    this.verifiedEvents = new Map(); // channelId -> Array<event>
    this.scheduledItems = new Map(); // channelId -> Array<item>
  }

  /**
   * Register a verifiable cultural event or trend for a channel with source & sensitivity metadata.
   */
  addVerifiedEvent(channelId, event) {
    requireThat(typeof channelId === 'string' && channelId.length > 0, 'INVALID_CHANNEL', 'channelId required');
    requireThat(event && /^\d{4}-\d{2}-\d{2}$/.test(event.date ?? ''), 'INVALID_DATE', 'YYYY-MM-DD date required');
    requireThat(typeof event.source === 'string' && event.source.length > 0, 'SOURCE_REQUIRED',
      'Verifiable source is required for calendar events');
    const entry = {
      channelId,
      date: event.date,
      country: String(event.country ?? 'GLOBAL').toUpperCase(),
      region: event.region ?? null,
      name: String(event.name),
      themes: Array.isArray(event.themes) ? [...event.themes] : [],
      sensitivity: event.sensitivity ?? 'standard', // 'standard' | 'solemn' | 'tragedy_sensitive'
      source: event.source,
      verifiedAt: event.verifiedAt ?? this.nowFn().toISOString(),
      validUntil: event.validUntil ?? null
    };
    const list = this.verifiedEvents.get(channelId) ?? [];
    list.push(entry);
    this.verifiedEvents.set(channelId, list);
    return entry;
  }

  /**
   * Register an editorial item on the channel's calendar, strictly scoped to owner-selected platforms.
   */
  addCalendarItem(channelId, item) {
    requireThat(typeof channelId === 'string' && channelId.length > 0, 'INVALID_CHANNEL', 'channelId required');
    requireThat(item && /^\d{4}-\d{2}-\d{2}/.test(item.scheduledDate ?? ''), 'INVALID_DATE', 'scheduledDate required');
    const selected = Array.isArray(item.selectedPlatforms) ? item.selectedPlatforms : [];
    for (const p of selected) {
      requireThat(Platforms.includes(p), 'UNSUPPORTED_PLATFORM', `Unsupported platform: ${p}`);
    }
    const entry = {
      itemId: item.itemId,
      channelId,
      title: String(item.title ?? 'Pieza editorial'),
      format: item.format ?? 'reel',
      scheduledDate: item.scheduledDate.slice(0, 10),
      scheduledAtUtc: item.scheduledAtUtc ?? null,
      selectedPlatforms: [...new Set(selected)],
      state: item.state ?? 'prepared',
      platformStates: Object.fromEntries([...new Set(selected)].map(p => [p, item.platformStates?.[p] ?? 'prepared']))
    };
    const list = this.scheduledItems.get(channelId) ?? [];
    list.push(entry);
    this.scheduledItems.set(channelId, list);
    return entry;
  }

  /**
   * Evaluate whether a specific date is recommended, cautionary, or should be avoided for a channel.
   */
  evaluateDateOpportunity({
    channelId,
    date,
    targetMarkets = ['GLOBAL'],
    channelThemes = [],
    referenceNow = this.nowFn()
  }) {
    requireThat(/^\d{4}-\d{2}-\d{2}$/.test(date ?? ''), 'INVALID_DATE', 'YYYY-MM-DD date required');
    const year = Number(date.slice(0, 4));
    const baseline = getBaselineInternationalHolidays(year, targetMarkets).filter(h => h.date === date);
    const custom = (this.verifiedEvents.get(channelId) ?? []).filter(e => e.date === date);
    const events = [...baseline, ...custom];

    if (events.length === 0) {
      return {
        date,
        decision: 'publish',
        relevance: 'neutral',
        events: [],
        rationale: 'Fecha ordinaria sin conflictos culturales ni saturación de efemérides; apta para cadencia normal del canal.',
        staleSources: []
      };
    }

    const staleSources = custom
      .filter(e => e.validUntil && new Date(e.validUntil) < referenceNow)
      .map(e => ({ name: e.name, source: e.source, validUntil: e.validUntil }));

    const hasTragedy = events.some(e => e.sensitivity === 'tragedy_sensitive');
    if (hasTragedy) {
      return {
        date,
        decision: 'avoid',
        relevance: 'sensitive_conflict',
        events,
        rationale: 'No publicar contenido promocional ni oportunista: fecha marcada con sensibilidad de tragedia o duelo.',
        staleSources
      };
    }

    const themeSet = new Set(channelThemes.map(t => String(t).toLowerCase()));
    const matchedEvents = events.filter(e =>
      e.themes.some(t => themeSet.has(String(t).toLowerCase()))
    );
    const hasSolemn = events.some(e => e.sensitivity === 'solemn');

    if (hasSolemn && matchedEvents.length === 0) {
      return {
        date,
        decision: 'caution',
        relevance: 'not_relevant',
        events,
        rationale: 'Fecha solemne no vinculada directamente a la temática del canal; evitar tono comercial o forzar la efeméride.',
        staleSources
      };
    }

    if (matchedEvents.length > 0) {
      return {
        date,
        decision: 'publish',
        relevance: 'high_thematic_fit',
        events: matchedEvents,
        rationale: `Alta pertinencia temática con ${matchedEvents.map(e => e.name).join(', ')} en los mercados objetivo del canal.`,
        staleSources
      };
    }

    return {
      date,
      decision: 'caution',
      relevance: 'low_thematic_fit',
      events,
      rationale: 'Efeméride presente en el mercado, pero sin encaje temático directo; publicar contenido habitual sin forzar la fecha.',
      staleSources
    };
  }

  /**
   * Recommend smart publishing slots strictly for owner-selected platforms.
   * Respects IANA timezones, DST, market vs operator time, and explains why to publish or avoid.
   */
  recommendSlots({
    channelId,
    date,
    selectedPlatforms = [],
    targetMarkets = ['GLOBAL'],
    marketTimezone = 'UTC',
    operatorTimezone = 'America/Lima',
    channelThemes = [],
    observedActiveHoursUtc = []
  }) {
    requireThat(/^\d{4}-\d{2}-\d{2}$/.test(date ?? ''), 'INVALID_DATE', 'YYYY-MM-DD date required');
    for (const p of selectedPlatforms) {
      requireThat(Platforms.includes(p), 'UNSUPPORTED_PLATFORM', `Unsupported platform: ${p}`);
    }

    const opportunity = this.evaluateDateOpportunity({ channelId, date, targetMarkets, channelThemes });
    const uniqueSelected = [...new Set(selectedPlatforms)];

    if (uniqueSelected.length === 0) {
      return {
        channelId,
        date,
        opportunity,
        slots: [],
        note: 'Ninguna red seleccionada por el propietario; no se generan horarios ni trabajos.'
      };
    }

    if (opportunity.decision === 'avoid') {
      return {
        channelId,
        date,
        opportunity,
        slots: [],
        note: opportunity.rationale
      };
    }

    const slots = uniqueSelected.map((platform, idx) => {
      const hasObserved = Array.isArray(observedActiveHoursUtc) && observedActiveHoursUtc.length > 0;
      const utcHour = hasObserved
        ? observedActiveHoursUtc[idx % observedActiveHoursUtc.length]
        : (DEFAULT_PLATFORM_HOURS_UTC[platform]?.[0] ?? 18);
      const isoUtc = `${date}T${String(utcHour).padStart(2, '0')}:00:00.000Z`;
      const converted = convertHourBetweenZones({
        dateIso: isoUtc,
        fromZone: marketTimezone,
        toZone: operatorTimezone
      });
      return {
        platform,
        recommendedUtc: isoUtc,
        marketTime: converted.market,
        operatorTime: converted.operator,
        basis: hasObserved ? 'observed_audience_activity' : 'conservative_default_rule',
        decision: opportunity.decision,
        rationale: hasObserved
          ? `Franja basada en actividad observada del canal (${opportunity.rationale})`
          : `Franja base conservadora sin datos suficientes (${opportunity.rationale})`
      };
    });

    return {
      channelId,
      date,
      opportunity,
      slots,
      note: 'Horarios propuestos como recomendación editable; requieren aprobación humana.'
    };
  }

  /**
   * Build annual (12 months), monthly, weekly, daily, or list calendar views.
   */
  getView({
    channelId,
    view = 'monthly',
    year,
    month = 1,
    startDate = null,
    targetMarkets = ['GLOBAL']
  }) {
    requireThat(['annual', 'monthly', 'weekly', 'daily', 'list'].includes(view),
      'INVALID_VIEW', `Unsupported calendar view: ${view}`);
    const items = this.scheduledItems.get(channelId) ?? [];
    const customEvents = this.verifiedEvents.get(channelId) ?? [];

    if (view === 'annual') {
      requireThat(Number.isInteger(year) && year >= 2020 && year <= 2100, 'INVALID_YEAR', 'Valid year required');
      const holidays = getBaselineInternationalHolidays(year, targetMarkets);
      const months = Array.from({ length: 12 }, (_, i) => {
        const m = i + 1;
        const prefix = `${year}-${String(m).padStart(2, '0')}`;
        return {
          month: m,
          daysCount: daysInMonth(year, m),
          holidays: holidays.filter(h => h.date.startsWith(prefix)),
          customEvents: customEvents.filter(e => e.date.startsWith(prefix)),
          itemsCount: items.filter(it => it.scheduledDate.startsWith(prefix)).length
        };
      });
      return {
        view: 'annual',
        channelId,
        year,
        leapYear: isLeapYear(year),
        targetMarkets,
        months
      };
    }

    if (view === 'monthly') {
      requireThat(Number.isInteger(year) && Number.isInteger(month) && month >= 1 && month <= 12,
        'INVALID_MONTH', 'Valid year and month (1–12) required');
      const prefix = `${year}-${String(month).padStart(2, '0')}`;
      const holidays = getBaselineInternationalHolidays(year, targetMarkets).filter(h => h.date.startsWith(prefix));
      const daysCount = daysInMonth(year, month);
      const days = Array.from({ length: daysCount }, (_, i) => {
        const d = `${prefix}-${String(i + 1).padStart(2, '0')}`;
        return {
          date: d,
          holidays: holidays.filter(h => h.date === d),
          customEvents: customEvents.filter(e => e.date === d),
          items: items.filter(it => it.scheduledDate === d)
        };
      });
      return { view: 'monthly', channelId, year, month, daysCount, days };
    }

    if (view === 'weekly') {
      requireThat(/^\d{4}-\d{2}-\d{2}$/.test(startDate ?? ''), 'INVALID_DATE', 'startDate (YYYY-MM-DD) required');
      const y = Number(startDate.slice(0, 4));
      const holidays = [
        ...getBaselineInternationalHolidays(y, targetMarkets),
        ...getBaselineInternationalHolidays(y + 1, targetMarkets)
      ];
      const days = Array.from({ length: 7 }, (_, i) => {
        const d = addDaysIso(startDate, i);
        return {
          date: d,
          holidays: holidays.filter(h => h.date === d),
          customEvents: customEvents.filter(e => e.date === d),
          items: items.filter(it => it.scheduledDate === d)
        };
      });
      return { view: 'weekly', channelId, startDate, days };
    }

    if (view === 'daily') {
      requireThat(/^\d{4}-\d{2}-\d{2}$/.test(startDate ?? ''), 'INVALID_DATE', 'startDate (YYYY-MM-DD) required');
      const y = Number(startDate.slice(0, 4));
      const holidays = getBaselineInternationalHolidays(y, targetMarkets).filter(h => h.date === startDate);
      return {
        view: 'daily',
        channelId,
        date: startDate,
        holidays,
        customEvents: customEvents.filter(e => e.date === startDate),
        items: items.filter(it => it.scheduledDate === startDate)
      };
    }

    // list view
    return {
      view: 'list',
      channelId,
      items: [...items].sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate))
    };
  }
}
