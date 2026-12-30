/**
 * Textbook and course-material cost tracker comparing purchase, rental,
 * library loan, and digital bundle options.
 */

export interface CourseMaterialItem {
  readonly id: string;
  readonly course: string;
  readonly title: string;
  readonly purchasePrice: number;
  readonly rentalPrice?: number;
  readonly libraryAvailable: boolean;
  readonly resaleEstimate?: number;
  readonly required: boolean;
}

export interface MaterialRecommendation {
  readonly id: string;
  readonly title: string;
  readonly recommendedOption: "library" | "rent" | "buy_new_or_used" | "skip_optional";
  readonly estimatedNetCost: number;
}

export function recommendMaterialOption(item: CourseMaterialItem): MaterialRecommendation {
  if (!item.required && !item.libraryAvailable) {
    const net = Math.min(item.rentalPrice ?? item.purchasePrice, item.purchasePrice);
    if (net > 40) {
      return {
        id: item.id,
        title: item.title,
        recommendedOption: "skip_optional",
        estimatedNetCost: 0,
      };
    }
  }
  if (item.libraryAvailable) {
    return {
      id: item.id,
      title: item.title,
      recommendedOption: "library",
      estimatedNetCost: 0,
    };
  }
  const buyNet = Math.max(0, item.purchasePrice - (item.resaleEstimate ?? 0));
  const rent = item.rentalPrice;
  if (rent !== undefined && rent < buyNet) {
    return {
      id: item.id,
      title: item.title,
      recommendedOption: "rent",
      estimatedNetCost: Math.round(rent * 100) / 100,
    };
  }
  return {
    id: item.id,
    title: item.title,
    recommendedOption: "buy_new_or_used",
    estimatedNetCost: Math.round(buyNet * 100) / 100,
  };
}

export function summarizeCourseMaterialBudget(
  items: readonly CourseMaterialItem[],
): {
  readonly totalPurchaseCost: number;
  readonly totalRecommendedCost: number;
  readonly savings: number;
  readonly recommendations: readonly MaterialRecommendation[];
} {
  const recommendations = items.map(recommendMaterialOption);
  const totalPurchaseCost = Math.round(items.reduce((s, i) => s + i.purchasePrice, 0) * 100) / 100;
  const totalRecommendedCost =
    Math.round(recommendations.reduce((s, r) => s + r.estimatedNetCost, 0) * 100) / 100;
  return {
    totalPurchaseCost,
    totalRecommendedCost,
    savings: Math.round((totalPurchaseCost - totalRecommendedCost) * 100) / 100,
    recommendations,
  };
}
