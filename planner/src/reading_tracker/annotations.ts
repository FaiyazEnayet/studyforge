/**
 * Reading annotation tagger and spaced digest/summary queue.
 */

export interface ReadingAnnotation {
  readonly id: string;
  readonly sourceId: string;
  readonly page: number;
  readonly text: string;
  readonly tags: readonly string[];
  readonly importance: 1 | 2 | 3 | 4 | 5;
  readonly createdAtDay: number;
}

export interface AnnotationDigestBatch {
  readonly tag: string;
  readonly items: readonly ReadingAnnotation[];
  readonly avgImportance: number;
}

const KEYWORD_TAG_RULES: readonly { readonly tag: string; readonly re: RegExp }[] = [
  { tag: "definition", re: /\b(defined as|definition|is a|refers to)\b/i },
  { tag: "theorem", re: /\b(theorem|lemma|corollary|proof|proposition)\b/i },
  { tag: "method", re: /\b(algorithm|method|procedure|pipeline|baseline)\b/i },
  { tag: "finding", re: /\b(found that|results show|outperforms|significant|ablation)\b/i },
  { tag: "limitation", re: /\b(limitation|caveat|fails when|future work|bottleneck)\b/i },
];

/**
 * Automatically infer semantic tags for a highlight annotation.
 */
export function autoTagAnnotation(text: string, existingTags: readonly string[] = []): readonly string[] {
  const tags = new Set(existingTags.map((t) => t.toLowerCase()));
  for (const rule of KEYWORD_TAG_RULES) {
    if (rule.re.test(text)) tags.add(rule.tag);
  }
  return [...tags].sort();
}

/**
 * Group annotations into digest batches by tag ordered by importance.
 */
export function buildAnnotationDigestQueue(
  annotations: readonly ReadingAnnotation[],
): readonly AnnotationDigestBatch[] {
  const byTag = new Map<string, ReadingAnnotation[]>();
  for (const a of annotations) {
    const tags = a.tags.length > 0 ? a.tags : ["untagged"];
    for (const tag of tags) {
      const list = byTag.get(tag) ?? [];
      list.push(a);
      byTag.set(tag, list);
    }
  }

  return [...byTag.entries()]
    .map(([tag, items]) => {
      const sorted = [...items].sort(
        (a, b) => b.importance - a.importance || a.createdAtDay - b.createdAtDay,
      );
      const avg = items.reduce((s, x) => s + x.importance, 0) / items.length;
      return {
        tag,
        items: sorted,
        avgImportance: Math.round(avg * 100) / 100,
      };
    })
    .sort((a, b) => b.avgImportance - a.avgImportance || a.tag.localeCompare(b.tag));
}
