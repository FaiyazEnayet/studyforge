export interface FunctionalDependency {
  readonly lhs: readonly string[];
  readonly rhs: readonly string[];
}

export function computeAttributeClosure(
  seed: ReadonlyArray<string>,
  fds: ReadonlyArray<FunctionalDependency>,
): Set<string> {
  const closure = new Set(seed);
  let changed = true;
  while (changed) {
    changed = false;
    for (const fd of fds) {
      if (fd.lhs.every((a) => closure.has(a))) {
        for (const b of fd.rhs) {
          if (!closure.has(b)) {
            closure.add(b);
            changed = true;
          }
        }
      }
    }
  }
  return closure;
}

export function isSuperkey(
  candidate: ReadonlyArray<string>,
  allAttributes: ReadonlyArray<string>,
  fds: ReadonlyArray<FunctionalDependency>,
): boolean {
  const closure = computeAttributeClosure(candidate, fds);
  return allAttributes.every((a) => closure.has(a));
}

export function findCandidateKeys(
  allAttributes: ReadonlyArray<string>,
  fds: ReadonlyArray<FunctionalDependency>,
): string[][] {
  const attrs = Array.from(new Set(allAttributes)).sort();
  const rhsAttrs = new Set<string>();
  for (const fd of fds) {
    for (const r of fd.rhs) rhsAttrs.add(r);
  }
  const essential = attrs.filter((a) => !rhsAttrs.has(a));
  if (isSuperkey(essential, attrs, fds)) {
    return [essential];
  }

  const optional = attrs.filter((a) => !essential.includes(a));
  const keys: string[][] = [];

  const isMinimal = (cand: string[]): boolean =>
    !keys.some((k) => k.every((attr) => cand.includes(attr)));

  const queue: string[][] = [essential];
  const visited = new Set<string>([essential.join(",")]);

  while (queue.length > 0 && keys.length < 16) {
    const curr = queue.shift()!;
    if (!isMinimal(curr)) continue;
    if (isSuperkey(curr, attrs, fds)) {
      keys.push(curr);
      continue;
    }
    for (const opt of optional) {
      if (!curr.includes(opt)) {
        const next = [...curr, opt].sort();
        const sig = next.join(",");
        if (!visited.has(sig)) {
          visited.add(sig);
          queue.push(next);
        }
      }
    }
  }
  return keys;
}

export function checkBcnfViolations(
  allAttributes: ReadonlyArray<string>,
  fds: ReadonlyArray<FunctionalDependency>,
): FunctionalDependency[] {
  const violations: FunctionalDependency[] = [];
  for (const fd of fds) {
    const isTrivial = fd.rhs.every((r) => fd.lhs.includes(r));
    if (isTrivial) continue;
    if (!isSuperkey(fd.lhs, allAttributes, fds)) {
      violations.push(fd);
    }
  }
  return violations;
}

export function decomposeBcnf(
  allAttributes: ReadonlyArray<string>,
  fds: ReadonlyArray<FunctionalDependency>,
): string[][] {
  const attrs = Array.from(new Set(allAttributes)).sort();
  const projectFds = (subset: string[]): FunctionalDependency[] => {
    const set = new Set(subset);
    return fds.filter((fd) => fd.lhs.every((a) => set.has(a)) && fd.rhs.every((b) => set.has(b)));
  };

  const results: string[][] = [];
  const stack: string[][] = [attrs];

  while (stack.length > 0) {
    const rel = stack.pop()!;
    const relFds = projectFds(rel);
    const violation = relFds.find((fd) => {
      const nontrivial = fd.rhs.some((r) => !fd.lhs.includes(r));
      return nontrivial && !isSuperkey(fd.lhs, rel, relFds);
    });
    if (!violation) {
      results.push(rel.sort());
      continue;
    }
    const closure = computeAttributeClosure(violation.lhs, relFds);
    const r1 = rel.filter((a) => closure.has(a));
    const r2 = rel.filter((a) => violation.lhs.includes(a) || !closure.has(a));
    if (r1.length === rel.length || r2.length === rel.length) {
      results.push(rel.sort());
    } else {
      stack.push(r1, r2);
    }
  }

  return results;
}
