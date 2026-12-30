export type ApplicationStage =
  | "saved"
  | "applied"
  | "phone_screen"
  | "technical"
  | "onsite"
  | "offer"
  | "rejected"
  | "withdrawn";

export interface JobApplication {
  id: string;
  company: string;
  role: string;
  stage: ApplicationStage;
  location: string;
  appliedDate: string;
  referralName?: string;
  notes?: string;
  history: Array<{ stage: ApplicationStage; date: string; note?: string }>;
}

export interface InterviewSlot {
  id: string;
  applicationId: string;
  roundName: string;
  startMinute: number;
  endMinute: number;
  dayIso: string;
  interviewer?: string;
}

export interface PipelineMetrics {
  total: number;
  byStage: Record<ApplicationStage, number>;
  responseRate: number;
  interviewConversionRate: number;
  offerRate: number;
}

const ALL_STAGES: ReadonlyArray<ApplicationStage> = [
  "saved",
  "applied",
  "phone_screen",
  "technical",
  "onsite",
  "offer",
  "rejected",
  "withdrawn",
];

const ALLOWED_TRANSITIONS: Record<ApplicationStage, ReadonlyArray<ApplicationStage>> = {
  saved: ["applied", "withdrawn"],
  applied: ["phone_screen", "technical", "rejected", "withdrawn"],
  phone_screen: ["technical", "onsite", "offer", "rejected", "withdrawn"],
  technical: ["technical", "onsite", "offer", "rejected", "withdrawn"],
  onsite: ["offer", "rejected", "withdrawn"],
  offer: ["withdrawn"],
  rejected: [],
  withdrawn: [],
};

export class ApplicationPipeline {
  private readonly apps = new Map<string, JobApplication>();
  private readonly interviews: InterviewSlot[] = [];

  addApplication(
    app: Omit<JobApplication, "history">,
  ): JobApplication {
    if (this.apps.has(app.id)) {
      throw new Error(`Application already exists: ${app.id}`);
    }
    const stored: JobApplication = {
      ...app,
      history: [{ stage: app.stage, date: app.appliedDate }],
    };
    this.apps.set(app.id, stored);
    return stored;
  }

  transitionStage(
    id: string,
    nextStage: ApplicationStage,
    date: string,
    note?: string,
  ): JobApplication {
    const app = this.apps.get(id);
    if (!app) {
      throw new Error(`Application not found: ${id}`);
    }
    const allowed = ALLOWED_TRANSITIONS[app.stage];
    if (!allowed.includes(nextStage)) {
      throw new Error(`Invalid stage transition from ${app.stage} to ${nextStage}`);
    }
    app.stage = nextStage;
    app.history.push({ stage: nextStage, date, note });
    return app;
  }

  getApplication(id: string): JobApplication | undefined {
    return this.apps.get(id);
  }

  listByStage(stage: ApplicationStage): JobApplication[] {
    return Array.from(this.apps.values()).filter((a) => a.stage === stage);
  }

  scheduleInterview(
    slot: InterviewSlot,
    bufferMinutes = 15,
  ): { scheduled: boolean; conflicts: InterviewSlot[] } {
    if (slot.endMinute <= slot.startMinute) {
      throw new Error("Interview endMinute must be greater than startMinute");
    }
    const conflicts = this.interviews.filter((existing) => {
      if (existing.dayIso !== slot.dayIso) {
        return false;
      }
      return (
        slot.startMinute < existing.endMinute + bufferMinutes &&
        slot.endMinute + bufferMinutes > existing.startMinute
      );
    });
    if (conflicts.length > 0) {
      return { scheduled: false, conflicts };
    }
    this.interviews.push(slot);
    this.interviews.sort((a, b) =>
      a.dayIso === b.dayIso ? a.startMinute - b.startMinute : a.dayIso.localeCompare(b.dayIso),
    );
    return { scheduled: true, conflicts: [] };
  }

  getInterviewsForDay(dayIso: string): InterviewSlot[] {
    return this.interviews.filter((i) => i.dayIso === dayIso);
  }

  computeMetrics(): PipelineMetrics {
    const byStage = Object.fromEntries(ALL_STAGES.map((s) => [s, 0])) as Record<
      ApplicationStage,
      number
    >;
    const all = Array.from(this.apps.values());
    let appliedOrLater = 0;
    let reachedScreen = 0;
    let reachedTechnical = 0;
    let reachedOffer = 0;

    for (const app of all) {
      byStage[app.stage] += 1;
      const visited = new Set(app.history.map((h) => h.stage));
      if (visited.has("applied") || visited.size > 1 || app.stage !== "saved") {
        appliedOrLater += 1;
      }
      if (
        visited.has("phone_screen") ||
        visited.has("technical") ||
        visited.has("onsite") ||
        visited.has("offer")
      ) {
        reachedScreen += 1;
      }
      if (visited.has("technical") || visited.has("onsite") || visited.has("offer")) {
        reachedTechnical += 1;
      }
      if (visited.has("offer")) {
        reachedOffer += 1;
      }
    }

    const denom = Math.max(1, appliedOrLater);
    return {
      total: all.length,
      byStage,
      responseRate: Math.round((reachedScreen / denom) * 1000) / 1000,
      interviewConversionRate: Math.round((reachedTechnical / denom) * 1000) / 1000,
      offerRate: Math.round((reachedOffer / denom) * 1000) / 1000,
    };
  }
}
