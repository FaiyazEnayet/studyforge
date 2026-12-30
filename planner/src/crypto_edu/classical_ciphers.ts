const ENGLISH_FREQ: Readonly<Record<string, number>> = {
  E: 12.7, T: 9.1, A: 8.2, O: 7.5, I: 7.0, N: 6.7, S: 6.3, H: 6.1, R: 6.0, D: 4.3,
  L: 4.0, C: 2.8, U: 2.8, M: 2.4, W: 2.4, F: 2.2, G: 2.0, Y: 2.0, P: 1.9, B: 1.5,
  V: 1.0, K: 0.8, J: 0.15, X: 0.15, Q: 0.1, Z: 0.07,
};

function shiftChar(ch: string, shift: number): string {
  const code = ch.charCodeAt(0);
  if (code >= 65 && code <= 90) {
    return String.fromCharCode((((code - 65 + shift) % 26) + 26) % 26 + 65);
  }
  if (code >= 97 && code <= 122) {
    return String.fromCharCode((((code - 97 + shift) % 26) + 26) % 26 + 97);
  }
  return ch;
}

export function caesarCipher(text: string, shift: number): string {
  return text.split("").map((ch) => shiftChar(ch, shift)).join("");
}

export function vigenereCipher(text: string, key: string, mode: "encrypt" | "decrypt"): string {
  const cleanKey = key.toUpperCase().replace(/[^A-Z]/g, "");
  if (!cleanKey) throw new Error("Vigenere key must contain letters");
  let keyIdx = 0;
  const sign = mode === "encrypt" ? 1 : -1;
  return text
    .split("")
    .map((ch) => {
      if (!/[A-Za-z]/.test(ch)) return ch;
      const shift = (cleanKey.charCodeAt(keyIdx % cleanKey.length) - 65) * sign;
      keyIdx += 1;
      return shiftChar(ch, shift);
    })
    .join("");
}

export function letterFrequencies(text: string): Record<string, number> {
  const counts: Record<string, number> = {};
  let total = 0;
  for (const ch of text.toUpperCase()) {
    if (ch >= "A" && ch <= "Z") {
      counts[ch] = (counts[ch] ?? 0) + 1;
      total += 1;
    }
  }
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(counts)) {
    out[k] = total === 0 ? 0 : Math.round((v / total) * 10000) / 100;
  }
  return out;
}

export function indexOfCoincidence(text: string): number {
  const letters = text.toUpperCase().replace(/[^A-Z]/g, "");
  const n = letters.length;
  if (n < 2) return 0;
  const counts = new Map<string, number>();
  for (const ch of letters) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let num = 0;
  for (const c of counts.values()) num += c * (c - 1);
  return Math.round((num / (n * (n - 1))) * 10000) / 10000;
}

export function breakCaesarByFrequency(ciphertext: string): {
  shift: number;
  plaintext: string;
  chiSquared: number;
} {
  let bestShift = 0;
  let bestChi = Infinity;
  let bestPlain = ciphertext;

  for (let shift = 0; shift < 26; shift += 1) {
    const candidate = caesarCipher(ciphertext, -shift);
    const freq = letterFrequencies(candidate);
    let chi = 0;
    for (const [letter, expected] of Object.entries(ENGLISH_FREQ)) {
      const observed = freq[letter] ?? 0;
      const diff = observed - expected;
      chi += (diff * diff) / expected;
    }
    if (chi < bestChi) {
      bestChi = chi;
      bestShift = shift;
      bestPlain = candidate;
    }
  }

  return {
    shift: bestShift,
    plaintext: bestPlain,
    chiSquared: Math.round(bestChi * 100) / 100,
  };
}
