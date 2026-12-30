/**
 * Prefix Trie supporting weighted autocomplete suggestions, frequency
 * tracking, and fast exact/prefix checks.
 */

interface TrieNode {
  readonly children: Map<string, TrieNode>;
  isEnd: boolean;
  weight: number;
  originalTerm?: string;
}

export interface AutocompleteSuggestion {
  readonly term: string;
  readonly weight: number;
}

function createNode(): TrieNode {
  return { children: new Map(), isEnd: false, weight: 0 };
}

/**
 * Case-insensitive prefix trie for instant command and topic autocomplete.
 */
export class PrefixTrie {
  private readonly root = createNode();
  private sizeCount = 0;

  insert(term: string, weight = 1): void {
    const key = term.trim().toLowerCase();
    if (!key) return;
    let node = this.root;
    for (const ch of key) {
      let child = node.children.get(ch);
      if (!child) {
        child = createNode();
        node.children.set(ch, child);
      }
      node = child;
    }
    if (!node.isEnd) {
      node.isEnd = true;
      this.sizeCount += 1;
    }
    node.weight += weight;
    node.originalTerm = term.trim();
  }

  has(term: string): boolean {
    const node = this.findNode(term);
    return Boolean(node && node.isEnd);
  }

  size(): number {
    return this.sizeCount;
  }

  suggest(prefix: string, limit = 8): AutocompleteSuggestion[] {
    const startNode = this.findNode(prefix);
    if (!startNode) return [];

    const results: AutocompleteSuggestion[] = [];
    const collect = (node: TrieNode): void => {
      if (node.isEnd && node.originalTerm) {
        results.push({ term: node.originalTerm, weight: node.weight });
      }
      for (const child of node.children.values()) {
        collect(child);
      }
    };
    collect(startNode);

    return results
      .sort((a, b) => b.weight - a.weight || a.term.localeCompare(b.term))
      .slice(0, Math.max(1, limit));
  }

  private findNode(prefix: string): TrieNode | null {
    const key = prefix.trim().toLowerCase();
    let node = this.root;
    for (const ch of key) {
      const next = node.children.get(ch);
      if (!next) return null;
      node = next;
    }
    return node;
  }
}
