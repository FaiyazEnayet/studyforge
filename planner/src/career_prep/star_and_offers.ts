export interface StarStory {
  id: string;
  title: string;
  situation: string;
  task: string;
  action: string;
  result: string;
  tags: string[];
  impactMetric?: string;
}

export class StarStoryBank {
  private readonly stories = new Map<string, StarStory>();

  add(story: StarStory): void {
    this.stories.set(story.id, {
      ...story,
      tags: Array.from(new Set(story.tags.map((t) => t.toLowerCase().trim()))),
    });
  }

  get(id: string): StarStory | undefined {
    return this.stories.get(id);
  }

  searchByTags(queryTags: ReadonlyArray<string>): StarStory[] {
    const wanted = queryTags.map((t) => t.toLowerCase().trim()).filter((t) => t.length > 0);
    if (wanted.length === 0) {
      return Array.from(this.stories.values());
    }
    return Array.from(this.stories.values())
      .map((story) => {
        const tagSet = new Set(story.tags);
        const matches = wanted.filter((w) => tagSet.has(w)).length;
        return { story, matches };
      })
      .filter((entry) => entry.matches > 0)
      .sort((a, b) => b.matches - a.matches || a.story.title.localeCompare(b.story.title))
      .map((entry) => entry.story);
  }

  auditCompleteness(id: string): { complete: boolean; missingFields: string[] } {
    const s = this.stories.get(id);
    if (!s) {
      throw new Error(`STAR story not found: ${id}`);
    }
    const missingFields: string[] = [];
    if (s.situation.trim().length < 10) missingFields.push("situation");
    if (s.task.trim().length < 10) missingFields.push("task");
    if (s.action.trim().length < 20) missingFields.push("action");
    if (s.result.trim().length < 10) missingFields.push("result");
    if (!s.impactMetric || s.impactMetric.trim().length === 0) missingFields.push("impactMetric");
    return { complete: missingFields.length === 0, missingFields };
  }
}

export interface CompensationOffer {
  id: string;
  company: string;
  baseSalary: number;
  annualBonusTarget: number;
  equityTotalValue: number;
  equityVestYears: number;
  signOnBonus: number;
  relocationBonus?: number;
  costOfLivingIndex: number;
  annualDiscountRate?: number;
  horizonYears?: number;
}

export interface OfferValuation {
  id: string;
  company: string;
  annualizedNominalComp: number;
  year1TotalComp: number;
  npvNominal: number;
  npvColaAdjusted: number;
  effectiveAnnualColaAdjusted: number;
}

export function compareCompensationOffers(
  offers: ReadonlyArray<CompensationOffer>,
  baselineColaIndex = 100,
): OfferValuation[] {
  const valuations: OfferValuation[] = offers.map((offer) => {
    const vestYears = Math.max(1, offer.equityVestYears);
    const horizon = Math.max(1, offer.horizonYears ?? 4);
    const discountRate = offer.annualDiscountRate ?? 0.05;
    const annualEquity = offer.equityTotalValue / vestYears;
    const colaFactor = Math.max(1, offer.costOfLivingIndex) / Math.max(1, baselineColaIndex);

    let npvNominal = offer.signOnBonus + (offer.relocationBonus ?? 0);
    for (let y = 1; y <= horizon; y += 1) {
      const equityForYear = y <= vestYears ? annualEquity : 0;
      const cashFlow = offer.baseSalary + offer.annualBonusTarget + equityForYear;
      npvNominal += cashFlow / Math.pow(1 + discountRate, y);
    }

    const npvColaAdjusted = npvNominal / colaFactor;
    const annualizedNominalComp = offer.baseSalary + offer.annualBonusTarget + annualEquity;
    const year1TotalComp =
      annualizedNominalComp + offer.signOnBonus + (offer.relocationBonus ?? 0);
    const effectiveAnnualColaAdjusted = npvColaAdjusted / horizon;

    return {
      id: offer.id,
      company: offer.company,
      annualizedNominalComp: Math.round(annualizedNominalComp),
      year1TotalComp: Math.round(year1TotalComp),
      npvNominal: Math.round(npvNominal),
      npvColaAdjusted: Math.round(npvColaAdjusted),
      effectiveAnnualColaAdjusted: Math.round(effectiveAnnualColaAdjusted),
    };
  });

  return valuations.sort((a, b) => b.npvColaAdjusted - a.npvColaAdjusted);
}
