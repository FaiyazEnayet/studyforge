export function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  if (mod === 1n) return 0n;
  let result = 1n;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    e >>= 1n;
    b = (b * b) % mod;
  }
  return result;
}

export function extendedGcd(a: bigint, b: bigint): { gcd: bigint; x: bigint; y: bigint } {
  let oldR = a;
  let r = b;
  let oldS = 1n;
  let s = 0n;
  let oldT = 0n;
  let t = 1n;

  while (r !== 0n) {
    const q = oldR / r;
    [oldR, r] = [r, oldR - q * r];
    [oldS, s] = [s, oldS - q * s];
    [oldT, t] = [t, oldT - q * t];
  }
  return { gcd: oldR, x: oldS, y: oldT };
}

export function modInverse(a: bigint, mod: bigint): bigint {
  const { gcd, x } = extendedGcd(a, mod);
  if (gcd !== 1n) {
    throw new Error(`Modular inverse does not exist for ${a} mod ${mod}`);
  }
  return ((x % mod) + mod) % mod;
}

export function solveCrt(
  congruences: ReadonlyArray<{ readonly remainder: bigint; readonly modulus: bigint }>,
): bigint {
  if (congruences.length === 0) throw new Error("At least one congruence required");
  let totalMod = 1n;
  for (const c of congruences) totalMod *= c.modulus;
  let sum = 0n;
  for (const c of congruences) {
    const ni = totalMod / c.modulus;
    const inv = modInverse(ni, c.modulus);
    sum += c.remainder * ni * inv;
  }
  return ((sum % totalMod) + totalMod) % totalMod;
}

export interface RsaKeyPair {
  readonly n: bigint;
  readonly e: bigint;
  readonly d: bigint;
  readonly phi: bigint;
}

export function generateRsaKeysFromPrimes(p: bigint, q: bigint, e = 65537n): RsaKeyPair {
  if (p === q) throw new Error("Primes p and q must be distinct");
  const n = p * q;
  const phi = (p - 1n) * (q - 1n);
  const chosenE = extendedGcd(e, phi).gcd === 1n ? e : 17n;
  const d = modInverse(chosenE, phi);
  return { n, e: chosenE, d, phi };
}

export function rsaEncrypt(message: bigint, e: bigint, n: bigint): bigint {
  return modPow(message, e, n);
}

export function rsaDecrypt(ciphertext: bigint, d: bigint, n: bigint): bigint {
  return modPow(ciphertext, d, n);
}

export function diffieHellmanExchange(
  p: bigint,
  g: bigint,
  aliceSecret: bigint,
  bobSecret: bigint,
): {
  alicePublic: bigint;
  bobPublic: bigint;
  aliceShared: bigint;
  bobShared: bigint;
  secretsMatch: boolean;
} {
  const alicePublic = modPow(g, aliceSecret, p);
  const bobPublic = modPow(g, bobSecret, p);
  const aliceShared = modPow(bobPublic, aliceSecret, p);
  const bobShared = modPow(alicePublic, bobSecret, p);
  return {
    alicePublic,
    bobPublic,
    aliceShared,
    bobShared,
    secretsMatch: aliceShared === bobShared,
  };
}
