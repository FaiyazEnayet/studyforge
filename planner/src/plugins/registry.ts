/**
 * Deterministic plugin registry with dependency ordering, lifecycle hooks, and
 * isolated error capture for extending StudyForge planning pipelines.
 */

import type { ScheduledBlock, ScheduleDiagnosticsReport } from "../core/types.js";

export interface PlannerPlugin {
  readonly id: string;
  readonly version: string;
  readonly dependsOn?: readonly string[];
  readonly onBeforeDiagnose?: (blocks: readonly ScheduledBlock[]) => readonly ScheduledBlock[];
  readonly onAfterDiagnose?: (report: ScheduleDiagnosticsReport) => void;
  readonly onTransformExport?: (content: string, format: string) => string;
}

export interface PluginHookError {
  readonly pluginId: string;
  readonly hook: string;
  readonly message: string;
}

export class PluginRegistry {
  private readonly plugins = new Map<string, PlannerPlugin>();
  private orderedIds: string[] = [];

  register(plugin: PlannerPlugin): void {
    if (!plugin.id.trim()) {
      throw new Error("Plugin id must be non-empty");
    }
    this.plugins.set(plugin.id, plugin);
    this.rebuildOrder();
  }

  unregister(pluginId: string): boolean {
    const removed = this.plugins.delete(pluginId);
    if (removed) this.rebuildOrder();
    return removed;
  }

  listOrder(): readonly string[] {
    return [...this.orderedIds];
  }

  private rebuildOrder(): void {
    const visited = new Set<string>();
    const visiting = new Set<string>();
    const order: string[] = [];

    const visit = (id: string): void => {
      if (visited.has(id)) return;
      if (visiting.has(id)) {
        throw new Error(`Circular plugin dependency involving '${id}'`);
      }
      const plugin = this.plugins.get(id);
      if (!plugin) return;
      visiting.add(id);
      for (const dep of plugin.dependsOn ?? []) {
        if (this.plugins.has(dep)) visit(dep);
      }
      visiting.delete(id);
      visited.add(id);
      order.push(id);
    };

    for (const id of [...this.plugins.keys()].sort()) {
      visit(id);
    }
    this.orderedIds = order;
  }

  runBeforeDiagnose(
    blocks: readonly ScheduledBlock[],
  ): { readonly blocks: readonly ScheduledBlock[]; readonly errors: readonly PluginHookError[] } {
    let current = blocks;
    const errors: PluginHookError[] = [];
    for (const id of this.orderedIds) {
      const plugin = this.plugins.get(id);
      if (!plugin?.onBeforeDiagnose) continue;
      try {
        current = plugin.onBeforeDiagnose(current);
      } catch (err) {
        errors.push({
          pluginId: id,
          hook: "onBeforeDiagnose",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return { blocks: current, errors };
  }

  runAfterDiagnose(report: ScheduleDiagnosticsReport): readonly PluginHookError[] {
    const errors: PluginHookError[] = [];
    for (const id of this.orderedIds) {
      const plugin = this.plugins.get(id);
      if (!plugin?.onAfterDiagnose) continue;
      try {
        plugin.onAfterDiagnose(report);
      } catch (err) {
        errors.push({
          pluginId: id,
          hook: "onAfterDiagnose",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return errors;
  }

  runTransformExport(
    content: string,
    format: string,
  ): { readonly content: string; readonly errors: readonly PluginHookError[] } {
    let current = content;
    const errors: PluginHookError[] = [];
    for (const id of this.orderedIds) {
      const plugin = this.plugins.get(id);
      if (!plugin?.onTransformExport) continue;
      try {
        current = plugin.onTransformExport(current, format);
      } catch (err) {
        errors.push({
          pluginId: id,
          hook: "onTransformExport",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return { content: current, errors };
  }
}
