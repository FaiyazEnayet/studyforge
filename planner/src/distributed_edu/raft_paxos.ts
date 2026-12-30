export type RaftRole = "follower" | "candidate" | "leader";

export interface RaftLogEntry {
  readonly term: number;
  readonly command: string;
}

export interface RaftNode {
  readonly id: string;
  term: number;
  role: RaftRole;
  votedFor: string | null;
  log: RaftLogEntry[];
  commitIndex: number;
}

export class RaftClusterSim {
  private readonly nodes = new Map<string, RaftNode>();

  constructor(nodeIds: ReadonlyArray<string>) {
    if (nodeIds.length === 0) throw new Error("Raft cluster requires at least one node");
    for (const id of nodeIds) {
      this.nodes.set(id, {
        id,
        term: 0,
        role: "follower",
        votedFor: null,
        log: [],
        commitIndex: -1,
      });
    }
  }

  getNode(id: string): RaftNode | undefined {
    return this.nodes.get(id);
  }

  listNodes(): RaftNode[] {
    return Array.from(this.nodes.values());
  }

  private isLogUpToDate(candidate: RaftNode, voter: RaftNode): boolean {
    const cLastTerm = candidate.log.at(-1)?.term ?? 0;
    const vLastTerm = voter.log.at(-1)?.term ?? 0;
    if (cLastTerm !== vLastTerm) return cLastTerm > vLastTerm;
    return candidate.log.length >= voter.log.length;
  }

  startElection(candidateId: string, reachableIds?: ReadonlyArray<string>): {
    elected: boolean;
    term: number;
    votesGranted: string[];
  } {
    const candidate = this.nodes.get(candidateId);
    if (!candidate) throw new Error(`Unknown Raft node: ${candidateId}`);

    for (const node of this.nodes.values()) {
      if (node.role === "leader") node.role = "follower";
    }
    candidate.term += 1;
    candidate.role = "candidate";
    candidate.votedFor = candidateId;

    const allowed = reachableIds ? new Set(reachableIds) : new Set(this.nodes.keys());
    const votesGranted: string[] = [candidateId];

    for (const [id, voter] of this.nodes.entries()) {
      if (id === candidateId || !allowed.has(id)) continue;
      if (voter.term < candidate.term) {
        voter.term = candidate.term;
        voter.votedFor = null;
        voter.role = "follower";
      }
      if (
        voter.term === candidate.term &&
        (voter.votedFor === null || voter.votedFor === candidateId) &&
        this.isLogUpToDate(candidate, voter)
      ) {
        voter.votedFor = candidateId;
        votesGranted.push(id);
      }
    }

    const majority = Math.floor(this.nodes.size / 2) + 1;
    const elected = votesGranted.length >= majority;
    candidate.role = elected ? "leader" : "follower";
    return { elected, term: candidate.term, votesGranted };
  }

  appendAndReplicate(leaderId: string, command: string, reachableIds?: ReadonlyArray<string>): {
    committed: boolean;
    replicatedTo: string[];
    logIndex: number;
  } {
    const leader = this.nodes.get(leaderId);
    if (!leader || leader.role !== "leader") {
      throw new Error(`Node '${leaderId}' is not the active leader`);
    }
    const entry: RaftLogEntry = { term: leader.term, command };
    leader.log.push(entry);
    const logIndex = leader.log.length - 1;
    const allowed = reachableIds ? new Set(reachableIds) : new Set(this.nodes.keys());
    const replicatedTo: string[] = [leaderId];

    for (const [id, follower] of this.nodes.entries()) {
      if (id === leaderId || !allowed.has(id)) continue;
      follower.term = leader.term;
      follower.role = "follower";
      follower.log = leader.log.map((e) => ({ ...e }));
      replicatedTo.push(id);
    }

    const majority = Math.floor(this.nodes.size / 2) + 1;
    const committed = replicatedTo.length >= majority;
    if (committed) {
      for (const id of replicatedTo) {
        const node = this.nodes.get(id);
        if (node) node.commitIndex = logIndex;
      }
    }
    return { committed, replicatedTo, logIndex };
  }
}

export interface PaxosAcceptorState {
  readonly id: string;
  promisedN: number;
  acceptedN: number;
  acceptedValue: string | null;
}

export class SingleDecreePaxos {
  private readonly acceptors: PaxosAcceptorState[];

  constructor(acceptorIds: ReadonlyArray<string>) {
    if (acceptorIds.length === 0) throw new Error("Paxos requires at least one acceptor");
    this.acceptors = acceptorIds.map((id) => ({
      id,
      promisedN: -1,
      acceptedN: -1,
      acceptedValue: null,
    }));
  }

  propose(proposalNumber: number, value: string): {
    chosen: boolean;
    chosenValue: string | null;
    promises: number;
    accepts: number;
  } {
    const majority = Math.floor(this.acceptors.length / 2) + 1;
    let promises = 0;
    let highestAcceptedN = -1;
    let adoptedValue: string | null = null;

    for (const acc of this.acceptors) {
      if (proposalNumber > acc.promisedN) {
        acc.promisedN = proposalNumber;
        promises += 1;
        if (acc.acceptedN > highestAcceptedN) {
          highestAcceptedN = acc.acceptedN;
          adoptedValue = acc.acceptedValue;
        }
      }
    }
    if (promises < majority) {
      return { chosen: false, chosenValue: null, promises, accepts: 0 };
    }

    const valueToPropose = adoptedValue ?? value;
    let accepts = 0;
    for (const acc of this.acceptors) {
      if (proposalNumber >= acc.promisedN) {
        acc.promisedN = proposalNumber;
        acc.acceptedN = proposalNumber;
        acc.acceptedValue = valueToPropose;
        accepts += 1;
      }
    }
    const chosen = accepts >= majority;
    return { chosen, chosenValue: chosen ? valueToPropose : null, promises, accepts };
  }
}
