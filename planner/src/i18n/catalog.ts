/**
 * Multi-locale internationalization registry supporting en/es/fr/de/ja/bn
 * catalogs, plural rules, RTL detection, duration formatting, and catalog
 * completeness validation.
 */

export type SupportedLocale = "en" | "es" | "fr" | "de" | "ja" | "bn";

export interface MessageCatalog {
  readonly locale: SupportedLocale;
  readonly direction: "ltr" | "rtl";
  readonly messages: Readonly<Record<string, string>>;
}

export const LOCALE_CATALOGS: Readonly<Record<SupportedLocale, MessageCatalog>> = {
  en: {
    locale: "en",
    direction: "ltr",
    messages: {
      "app.title": "StudyForge Planner",
      "schedule.clean": "No schedule conflicts detected.",
      "schedule.issues": "{count} issue(s) found.",
      "session.minutes": "{count} min",
      "streak.days": "{count}-day streak",
      "status.completed": "Completed",
      "status.planned": "Planned",
      "nav.dashboard": "Dashboard",
    },
  },
  es: {
    locale: "es",
    direction: "ltr",
    messages: {
      "app.title": "Planificador StudyForge",
      "schedule.clean": "No se detectaron conflictos de horario.",
      "schedule.issues": "Se encontraron {count} problema(s).",
      "session.minutes": "{count} min",
      "streak.days": "Racha de {count} dias",
      "status.completed": "Completado",
      "status.planned": "Planificado",
      "nav.dashboard": "Panel",
    },
  },
  fr: {
    locale: "fr",
    direction: "ltr",
    messages: {
      "app.title": "Planificateur StudyForge",
      "schedule.clean": "Aucun conflit d'horaire detecte.",
      "schedule.issues": "{count} probleme(s) detecte(s).",
      "session.minutes": "{count} min",
      "streak.days": "Serie de {count} jours",
      "status.completed": "Termine",
      "status.planned": "Planifie",
      "nav.dashboard": "Tableau de bord",
    },
  },
  de: {
    locale: "de",
    direction: "ltr",
    messages: {
      "app.title": "StudyForge Planer",
      "schedule.clean": "Keine Terminkonflikte erkannt.",
      "schedule.issues": "{count} Problem(e) gefunden.",
      "session.minutes": "{count} Min.",
      "streak.days": "{count}-Tage-Serie",
      "status.completed": "Abgeschlossen",
      "status.planned": "Geplant",
      "nav.dashboard": "Uebersicht",
    },
  },
  ja: {
    locale: "ja",
    direction: "ltr",
    messages: {
      "app.title": "StudyForge プランナー",
      "schedule.clean": "スケジュールの競合はありません。",
      "schedule.issues": "{count} 件の問題が見つかりました。",
      "session.minutes": "{count} 分",
      "streak.days": "{count} 日連続",
      "status.completed": "完了",
      "status.planned": "予定",
      "nav.dashboard": "ダッシュボード",
    },
  },
  bn: {
    locale: "bn",
    direction: "ltr",
    messages: {
      "app.title": "StudyForge প্ল্যানার",
      "schedule.clean": "কোনো সময়সূচির দ্বন্দ্ব পাওয়া যায়নি।",
      "schedule.issues": "{count} টি সমস্যা পাওয়া গেছে।",
      "session.minutes": "{count} মিনিট",
      "streak.days": "{count} দিনের ধারাবাহিকতা",
      "status.completed": "সম্পন্ন",
      "status.planned": "পরিকল্পিত",
      "nav.dashboard": "ড্যাশবোর্ড",
    },
  },
};

const RTL_PREFIXES: readonly string[] = ["ar", "he", "fa", "ur"];

export function detectTextDirection(localeTag: string): "ltr" | "rtl" {
  const base = localeTag.trim().toLowerCase().split("-")[0] ?? "en";
  return RTL_PREFIXES.includes(base) ? "rtl" : "ltr";
}

/**
 * Translate a message key with `{param}` interpolation and automatic fallback
 * to English if missing in the target locale.
 */
export function translateMessage(
  locale: SupportedLocale,
  key: string,
  params?: Readonly<Record<string, string | number>>,
): string {
  const catalog = LOCALE_CATALOGS[locale] ?? LOCALE_CATALOGS.en;
  let template = catalog.messages[key] ?? LOCALE_CATALOGS.en.messages[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      template = template.replaceAll(`{${k}}`, String(v));
    }
  }
  return template;
}

/**
 * Validate every non-English catalog against English reference keys.
 */
export function validateLocaleCatalogs(): Readonly<Record<string, readonly string[]>> {
  const refKeys = Object.keys(LOCALE_CATALOGS.en.messages);
  const missing: Record<string, string[]> = {};
  for (const [loc, catalog] of Object.entries(LOCALE_CATALOGS)) {
    if (loc === "en") continue;
    const absent = refKeys.filter((k) => !(k in catalog.messages));
    if (absent.length > 0) missing[loc] = absent;
  }
  return missing;
}

export function formatOrdinalEn(n: number): string {
  const abs = Math.abs(Math.trunc(n));
  const mod100 = abs % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (abs % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
}

export function formatDurationLocalized(locale: SupportedLocale, minutes: number): string {
  const rounded = Math.max(0, Math.round(minutes));
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  if (locale === "ja") return h > 0 ? `${h}時間${m}分` : `${m}分`;
  if (locale === "de") return h > 0 ? `${h} Std. ${m} Min.` : `${m} Min.`;
  if (h === 0) return translateMessage(locale, "session.minutes", { count: m });
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}
